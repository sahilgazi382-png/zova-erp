from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from auth import ADMIN_ROLES, get_supabase_client, require_admin
from routers.enterprise import log_audit_event
from schemas import (
    TeamMemberCreate,
    TeamMemberResponse,
    TeamMemberUpdate,
    UserProfile,
)

router = APIRouter(prefix="/team", tags=["team"])

TEAM_SELECT = "id, company_id, email, full_name, role, is_active, created_at, updated_at"


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _is_existing_user_error(exc: Exception) -> bool:
    status_code = getattr(exc, "status", None)
    message = str(exc).lower()
    return (
        (status_code == 422 and ("already" in message or "exists" in message))
        or "already been registered" in message
        or "already registered" in message
        or "user already exists" in message
    )


def _is_unique_violation(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    message = str(exc).lower()
    return code == "23505" or "duplicate key" in message or "unique constraint" in message


def _serialize_member(row: dict) -> TeamMemberResponse:
    return TeamMemberResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        email=row["email"],
        full_name=row.get("full_name"),
        role=row["role"],
        is_active=bool(row.get("is_active", True)),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
        updated_at=str(row["updated_at"]) if row.get("updated_at") else None,
    )


def _get_seat_usage(admin_client, company_id: str) -> tuple[int, int]:
    sub_res = (
        admin_client.table("subscriptions")
        .select("max_users")
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    sub_rows = sub_res.data or []
    max_users = int(sub_rows[0]["max_users"]) if sub_rows else 5

    users_res = (
        admin_client.table("users")
        .select("id")
        .eq("company_id", company_id)
        .eq("is_active", True)
        .execute()
    )
    active_count = len(users_res.data or [])
    return active_count, max_users


@router.get("", response_model=list[TeamMemberResponse])
def list_team_members(current_user: UserProfile = Depends(require_admin)):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("users")
            .select(TEAM_SELECT)
            .eq("company_id", current_user.company_id)
            .order("created_at", desc=False)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list team members: {exc}",
        ) from exc

    return [_serialize_member(row) for row in (res.data or [])]


@router.post("", response_model=TeamMemberResponse, status_code=status.HTTP_201_CREATED)
def add_team_member(
    payload: TeamMemberCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    if payload.role == "owner" and current_user.role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a workspace owner can assign the owner role",
        )

    try:
        active_count, max_users = _get_seat_usage(admin_client, company_id)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to check subscription seat limit: {exc}",
        ) from exc

    if active_count >= max_users:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Team seat limit reached ({active_count}/{max_users} active users). "
                "Upgrade your plan or deactivate an existing member."
            ),
        )

    created_auth_user_id: Optional[str] = None
    try:
        auth_res = admin_client.auth.admin.create_user(
            {
                "email": payload.email,
                "password": payload.password,
                "email_confirm": True,
                "user_metadata": {"full_name": payload.full_name},
            }
        )
        auth_user = getattr(auth_res, "user", None)
        if auth_user is None or not getattr(auth_user, "id", None):
            raise RuntimeError("Supabase Auth did not return a user ID")
        created_auth_user_id = str(auth_user.id)
    except HTTPException:
        raise
    except Exception as exc:
        if _is_existing_user_error(exc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Could not create auth user: {exc}",
        ) from exc

    try:
        insert_res = (
            admin_client.table("users")
            .insert(
                {
                    "id": created_auth_user_id,
                    "company_id": company_id,
                    "email": payload.email,
                    "full_name": payload.full_name,
                    "role": payload.role,
                    "is_active": True,
                }
            )
            .execute()
        )
        rows = insert_res.data or []
        if not rows:
            raise RuntimeError("Failed to create team member profile")
        member_row = rows[0]
    except Exception as exc:
        if created_auth_user_id:
            try:
                admin_client.auth.admin.delete_user(created_auth_user_id)
            except Exception:
                pass
        if _is_unique_violation(exc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A user with this email already exists",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to add team member and rolled back auth user: {exc}",
        ) from exc

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "created",
        "team",
        str(member_row["id"]),
        f"Added team member {payload.full_name} ({payload.email}) as {payload.role}",
        {"email": payload.email, "role": payload.role},
    )
    return _serialize_member(member_row)


@router.patch("/{user_id}", response_model=TeamMemberResponse)
def update_team_member(
    user_id: UUID,
    payload: TeamMemberUpdate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    target_id = str(user_id)

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No fields provided for update",
        )

    for non_null_field in ("role", "is_active"):
        if non_null_field in updates and updates[non_null_field] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"{non_null_field} cannot be null",
            )

    if target_id == current_user.id:
        if updates.get("is_active") is False:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You cannot deactivate your own admin account",
            )
        if "role" in updates and updates["role"] not in ADMIN_ROLES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You cannot demote your own owner/admin account",
            )

    existing_res = (
        admin_client.table("users")
        .select(TEAM_SELECT)
        .eq("id", target_id)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    existing_rows = existing_res.data or []
    if not existing_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Team member not found",
        )

    existing = existing_rows[0]
    if existing.get("role") == "owner" and current_user.role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a workspace owner can modify another owner",
        )
    if updates.get("role") == "owner" and current_user.role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a workspace owner can promote a member to owner",
        )

    if not existing.get("is_active", False) and updates.get("is_active") is True:
        active_count, max_users = _get_seat_usage(admin_client, company_id)
        if active_count >= max_users:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Team seat limit reached ({active_count}/{max_users} active users). "
                    "Upgrade your plan or deactivate another member first."
                ),
            )

    try:
        update_res = (
            admin_client.table("users")
            .update(updates)
            .eq("id", target_id)
            .eq("company_id", company_id)
            .execute()
        )
        rows = update_res.data or []
        if not rows:
            raise RuntimeError("Update returned no row")
        updated_row = rows[0]
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update team member: {exc}",
        ) from exc

    changes = []
    if "role" in updates and updates["role"] != existing.get("role"):
        changes.append(f"role {existing.get('role')} → {updates['role']}")
    if "is_active" in updates and updates["is_active"] != existing.get("is_active"):
        changes.append("reactivated" if updates["is_active"] else "deactivated")
    change_text = ", ".join(changes) if changes else "updated access"
    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "updated",
        "team",
        target_id,
        f"Updated team member {existing.get('full_name') or existing['email']} ({change_text})",
        {"changes": updates, "email": existing["email"]},
    )
    return _serialize_member(updated_row)
