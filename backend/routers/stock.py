from decimal import Decimal, ROUND_HALF_UP
import logging
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import StockAdjustRequest, StockMovementResponse, UserProfile

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/stock", tags=["stock"])

MOVEMENT_SELECT = (
    "id, company_id, product_id, movement_type, qty_change, balance_after, "
    "reference_type, reference_id, reason, created_by, created_at"
)


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def log_stock_movement(
    admin_client,
    *,
    company_id: str,
    product_id: str,
    movement_type: str,
    qty_change: Decimal,
    balance_after: Decimal,
    reference_type: Optional[str] = None,
    reference_id: Optional[str] = None,
    reason: Optional[str] = None,
    created_by: Optional[str] = None,
) -> Optional[dict]:
    """Insert a single stock movement audit row."""
    payload = {
        "company_id": company_id,
        "product_id": product_id,
        "movement_type": movement_type,
        "qty_change": float(_q2(qty_change)),
        "balance_after": float(_q2(balance_after)),
        "reference_type": reference_type,
        "reference_id": reference_id,
        "reason": reason,
        "created_by": created_by,
    }
    res = admin_client.table("stock_movements").insert(payload).execute()
    rows = res.data or []
    return rows[0] if rows else None


def _serialize_movement(
    row: dict,
    product_map: dict[str, dict],
    user_map: dict[str, dict],
) -> StockMovementResponse:
    prod = product_map.get(str(row["product_id"]), {})
    creator = user_map.get(str(row.get("created_by") or ""), {})
    return StockMovementResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        product_id=str(row["product_id"]),
        product_name=prod.get("name"),
        product_sku=prod.get("sku"),
        movement_type=row["movement_type"],
        qty_change=float(row["qty_change"]),
        balance_after=float(row["balance_after"]),
        reference_type=row.get("reference_type"),
        reference_id=str(row["reference_id"]) if row.get("reference_id") else None,
        reason=row.get("reason"),
        created_by=str(row["created_by"]) if row.get("created_by") else None,
        created_by_name=creator.get("full_name") or creator.get("email"),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
    )


@router.get("/movements", response_model=list[StockMovementResponse])
def list_stock_movements(
    product_id: Optional[UUID] = Query(default=None),
    movement_type: Optional[
        Literal["sale", "purchase", "adjustment_in", "adjustment_out", "return", "initial"]
    ] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    query = (
        admin_client.table("stock_movements")
        .select(MOVEMENT_SELECT)
        .eq("company_id", company_id)
    )
    if product_id is not None:
        query = query.eq("product_id", str(product_id))
    if movement_type is not None:
        query = query.eq("movement_type", movement_type)

    try:
        res = query.order("created_at", desc=True).limit(limit).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list stock movements: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        return []

    prod_ids = list({str(r["product_id"]) for r in rows})
    user_ids = list({str(r["created_by"]) for r in rows if r.get("created_by")})

    product_map: dict[str, dict] = {}
    user_map: dict[str, dict] = {}

    if prod_ids:
        prod_res = (
            admin_client.table("products")
            .select("id, name, sku")
            .eq("company_id", company_id)
            .in_("id", prod_ids)
            .execute()
        )
        product_map = {str(p["id"]): p for p in (prod_res.data or [])}

    if user_ids:
        user_res = (
            admin_client.table("users")
            .select("id, full_name, email")
            .eq("company_id", company_id)
            .in_("id", user_ids)
            .execute()
        )
        user_map = {str(u["id"]): u for u in (user_res.data or [])}

    return [_serialize_movement(r, product_map, user_map) for r in rows]


@router.post("/adjust", response_model=StockMovementResponse, status_code=status.HTTP_201_CREATED)
def adjust_stock_manual(
    payload: StockAdjustRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    pid = str(payload.product_id)

    prod_res = (
        admin_client.table("products")
        .select("id, name, sku, stock_qty, is_active")
        .eq("id", pid)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    prod_rows = prod_res.data or []
    if not prod_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Product not found",
        )

    prod = prod_rows[0]
    current_stock = _q2(Decimal(str(prod["stock_qty"])))
    qty = _q2(payload.qty)

    if payload.movement_type == "adjustment_out":
        if current_stock < qty:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Insufficient stock for '{prod['name']}': "
                    f"available {current_stock}, cannot deduct {qty}"
                ),
            )
        qty_change = -qty
    else:
        qty_change = qty

    new_balance = _q2(current_stock + qty_change)

    try:
        admin_client.table("products").update({"stock_qty": float(new_balance)}).eq(
            "id", pid
        ).eq("company_id", company_id).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update product stock: {exc}",
        ) from exc

    try:
        movement = log_stock_movement(
            admin_client,
            company_id=company_id,
            product_id=pid,
            movement_type=payload.movement_type,
            qty_change=qty_change,
            balance_after=new_balance,
            reference_type="manual_adjustment",
            reference_id=None,
            reason=payload.reason or f"Manual {payload.movement_type.replace('_', ' ')}",
            created_by=current_user.id,
        )
        if not movement:
            raise RuntimeError("Stock movement insert returned no row")
    except Exception as exc:
        # Roll back product stock if audit row failed so ledger stays consistent.
        try:
            admin_client.table("products").update({"stock_qty": float(current_stock)}).eq(
                "id", pid
            ).eq("company_id", company_id).execute()
        except Exception as rollback_exc:
            logger.error("Failed to roll back stock for product %s: %s", pid, rollback_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to record stock movement and rolled back stock: {exc}",
        ) from exc

    from routers.enterprise import log_audit_event

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "adjusted",
        "stock",
        pid,
        f"Adjusted stock for '{prod['name']}' by {float(qty_change):+.2f} ({payload.movement_type}, balance {float(new_balance):.2f})",
        {
            "product_id": pid,
            "movement_type": payload.movement_type,
            "qty_change": float(qty_change),
            "balance_after": float(new_balance),
            "reason": payload.reason,
        },
    )

    product_map = {pid: prod}
    user_map = {
        current_user.id: {
            "full_name": current_user.full_name,
            "email": current_user.email,
        }
    }
    return _serialize_movement(movement, product_map, user_map)
