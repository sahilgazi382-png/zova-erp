import re
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import CustomerCreate, CustomerResponse, CustomerUpdate, UserProfile

router = APIRouter(prefix="/customers", tags=["customers"])

CUSTOMER_SELECT = (
    "id, company_id, name, phone, email, gstin, state_code, billing_address, "
    "is_active, created_at, updated_at"
)


def _serialize_customer(row: dict) -> CustomerResponse:
    return CustomerResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        name=row["name"],
        phone=row.get("phone"),
        email=row.get("email"),
        gstin=row.get("gstin"),
        state_code=row.get("state_code"),
        billing_address=row.get("billing_address"),
        is_active=bool(row.get("is_active", True)),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
        updated_at=str(row["updated_at"]) if row.get("updated_at") else None,
    )


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


@router.post("", response_model=CustomerResponse, status_code=status.HTTP_201_CREATED)
def create_customer(
    payload: CustomerCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    insert_data = {
        "company_id": current_user.company_id,
        "name": payload.name,
        "phone": payload.phone,
        "email": payload.email,
        "gstin": payload.gstin,
        "state_code": payload.state_code,
        "billing_address": payload.billing_address,
        "is_active": True,
    }

    try:
        res = admin_client.table("customers").insert(insert_data).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create customer: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create customer",
        )
    return _serialize_customer(rows[0])


@router.get("", response_model=list[CustomerResponse])
def list_customers(
    search: Optional[str] = Query(default=None, max_length=120),
    include_inactive: bool = Query(default=False),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    query = (
        admin_client.table("customers")
        .select(CUSTOMER_SELECT)
        .eq("company_id", current_user.company_id)
    )

    if not include_inactive:
        query = query.eq("is_active", True)

    if search:
        sanitized = re.sub(r"[,()%*\\]", " ", search).strip()
        if sanitized:
            pattern = f"%{sanitized}%"
            query = query.or_(
                f"name.ilike.{pattern},phone.ilike.{pattern},email.ilike.{pattern},gstin.ilike.{pattern}"
            )

    try:
        res = query.order("created_at", desc=True).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list customers: {exc}",
        ) from exc

    return [_serialize_customer(row) for row in (res.data or [])]


@router.get("/{customer_id}", response_model=CustomerResponse)
def get_customer(
    customer_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("customers")
            .select(CUSTOMER_SELECT)
            .eq("id", str(customer_id))
            .eq("company_id", current_user.company_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch customer: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Customer not found",
        )
    return _serialize_customer(rows[0])


@router.patch("/{customer_id}", response_model=CustomerResponse)
def update_customer(
    customer_id: UUID,
    payload: CustomerUpdate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No fields provided for update",
        )

    for non_null_field in ("name", "is_active"):
        if non_null_field in updates and updates[non_null_field] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"{non_null_field} cannot be null",
            )

    try:
        res = (
            admin_client.table("customers")
            .update(updates)
            .eq("id", str(customer_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update customer: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Customer not found",
        )
    return _serialize_customer(rows[0])


@router.delete("/{customer_id}", response_model=CustomerResponse)
def delete_customer(
    customer_id: UUID,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("customers")
            .update({"is_active": False})
            .eq("id", str(customer_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete customer: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Customer not found",
        )
    return _serialize_customer(rows[0])
