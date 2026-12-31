import re
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import SupplierCreate, SupplierResponse, SupplierUpdate, UserProfile

router = APIRouter(prefix="/suppliers", tags=["suppliers"])

SUPPLIER_SELECT = (
    "id, company_id, name, phone, email, gstin, state_code, address, "
    "is_active, created_at, updated_at"
)


def _serialize_supplier(row: dict) -> SupplierResponse:
    return SupplierResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        name=row["name"],
        phone=row.get("phone"),
        email=row.get("email"),
        gstin=row.get("gstin"),
        state_code=row.get("state_code"),
        address=row.get("address"),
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


@router.post("", response_model=SupplierResponse, status_code=status.HTTP_201_CREATED)
def create_supplier(
    payload: SupplierCreate,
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
        "address": payload.address,
        "is_active": True,
    }

    try:
        res = admin_client.table("suppliers").insert(insert_data).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create supplier: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create supplier",
        )
    return _serialize_supplier(rows[0])


@router.get("", response_model=list[SupplierResponse])
def list_suppliers(
    search: Optional[str] = Query(default=None, max_length=120),
    include_inactive: bool = Query(default=False),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    query = (
        admin_client.table("suppliers")
        .select(SUPPLIER_SELECT)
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
            detail=f"Failed to list suppliers: {exc}",
        ) from exc

    return [_serialize_supplier(row) for row in (res.data or [])]


@router.get("/{supplier_id}", response_model=SupplierResponse)
def get_supplier(
    supplier_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("suppliers")
            .select(SUPPLIER_SELECT)
            .eq("id", str(supplier_id))
            .eq("company_id", current_user.company_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch supplier: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Supplier not found",
        )
    return _serialize_supplier(rows[0])


@router.patch("/{supplier_id}", response_model=SupplierResponse)
def update_supplier(
    supplier_id: UUID,
    payload: SupplierUpdate,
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
            admin_client.table("suppliers")
            .update(updates)
            .eq("id", str(supplier_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update supplier: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Supplier not found",
        )
    return _serialize_supplier(rows[0])


@router.delete("/{supplier_id}", response_model=SupplierResponse)
def delete_supplier(
    supplier_id: UUID,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("suppliers")
            .update({"is_active": False})
            .eq("id", str(supplier_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete supplier: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Supplier not found",
        )
    return _serialize_supplier(rows[0])
