from decimal import Decimal
import re
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import ProductCreate, ProductResponse, ProductUpdate, UserProfile

router = APIRouter(prefix="/products", tags=["products"])

PRODUCT_SELECT = (
    "id, company_id, name, sku, hsn_code, unit, sale_price, purchase_price, "
    "gst_rate, stock_qty, low_stock_threshold, is_active, created_at, updated_at"
)

NON_NULLABLE_UPDATE_FIELDS = {
    "name",
    "unit",
    "sale_price",
    "purchase_price",
    "gst_rate",
    "stock_qty",
    "low_stock_threshold",
    "is_active",
}

NUMERIC_FIELDS = {
    "sale_price",
    "purchase_price",
    "gst_rate",
    "stock_qty",
    "low_stock_threshold",
}


def _is_unique_violation(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    message = str(exc).lower()
    return code == "23505" or "duplicate key" in message or "unique constraint" in message


def _serialize_product(row: dict) -> ProductResponse:
    return ProductResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        name=row["name"],
        sku=row.get("sku"),
        hsn_code=row.get("hsn_code"),
        unit=row["unit"],
        sale_price=float(row["sale_price"]),
        purchase_price=float(row["purchase_price"]),
        gst_rate=float(row["gst_rate"]),
        stock_qty=float(row["stock_qty"]),
        low_stock_threshold=float(row["low_stock_threshold"]),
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


@router.post("", response_model=ProductResponse, status_code=status.HTTP_201_CREATED)
def create_product(
    payload: ProductCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    insert_data = {
        "company_id": current_user.company_id,
        "name": payload.name,
        "sku": payload.sku,
        "hsn_code": payload.hsn_code,
        "unit": payload.unit,
        "sale_price": float(payload.sale_price),
        "purchase_price": float(payload.purchase_price),
        "gst_rate": float(payload.gst_rate),
        "stock_qty": float(payload.stock_qty),
        "low_stock_threshold": float(payload.low_stock_threshold),
        "is_active": True,
    }

    try:
        res = admin_client.table("products").insert(insert_data).execute()
    except Exception as exc:
        if _is_unique_violation(exc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A product with this SKU already exists in your company",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create product: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create product",
        )
    return _serialize_product(rows[0])


@router.get("", response_model=list[ProductResponse])
def list_products(
    search: Optional[str] = Query(default=None, max_length=120),
    low_stock: bool = Query(default=False),
    include_inactive: bool = Query(default=False),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    query = (
        admin_client.table("products")
        .select(PRODUCT_SELECT)
        .eq("company_id", current_user.company_id)
    )

    if not include_inactive:
        query = query.eq("is_active", True)

    if search:
        # Strip characters that could break PostgREST `.or_` filter syntax.
        sanitized = re.sub(r"[,()%*\\]", " ", search).strip()
        if sanitized:
            pattern = f"%{sanitized}%"
            query = query.or_(
                f"name.ilike.{pattern},sku.ilike.{pattern},hsn_code.ilike.{pattern}"
            )

    try:
        res = query.order("created_at", desc=True).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list products: {exc}",
        ) from exc

    rows = res.data or []
    if low_stock:
        rows = [
            row
            for row in rows
            if Decimal(str(row["stock_qty"])) <= Decimal(str(row["low_stock_threshold"]))
        ]

    return [_serialize_product(row) for row in rows]


@router.get("/{product_id}", response_model=ProductResponse)
def get_product(
    product_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("products")
            .select(PRODUCT_SELECT)
            .eq("id", str(product_id))
            .eq("company_id", current_user.company_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch product: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Product not found",
        )
    return _serialize_product(rows[0])


@router.patch("/{product_id}", response_model=ProductResponse)
def update_product(
    product_id: UUID,
    payload: ProductUpdate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No fields provided for update",
        )

    for field in NON_NULLABLE_UPDATE_FIELDS:
        if field in updates and updates[field] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"{field} cannot be null",
            )

    for field in NUMERIC_FIELDS:
        if field in updates and updates[field] is not None:
            updates[field] = float(updates[field])

    try:
        res = (
            admin_client.table("products")
            .update(updates)
            .eq("id", str(product_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        if _is_unique_violation(exc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A product with this SKU already exists in your company",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update product: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Product not found",
        )
    return _serialize_product(rows[0])


@router.delete("/{product_id}", response_model=ProductResponse)
def delete_product(
    product_id: UUID,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("products")
            .update({"is_active": False})
            .eq("id", str(product_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete product: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Product not found",
        )
    return _serialize_product(rows[0])
