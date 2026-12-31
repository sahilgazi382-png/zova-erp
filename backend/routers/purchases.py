from datetime import date
from decimal import Decimal, ROUND_HALF_UP
import logging
import re
import secrets
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import (
    PurchaseBillCreate,
    PurchaseBillItemResponse,
    PurchaseBillResponse,
    PurchaseBillStatusUpdate,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/purchases", tags=["purchases"])

BILL_SELECT = (
    "id, company_id, supplier_id, bill_number, bill_date, status, "
    "subtotal, cgst_total, sgst_total, igst_total, grand_total, notes, created_at, updated_at"
)

BILL_ITEM_SELECT = (
    "id, company_id, bill_id, product_id, description, hsn_code, qty, unit_cost, "
    "gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total"
)

ALLOWED_STATUS_TRANSITIONS = {
    "draft": {"received", "cancelled"},
    "received": {"paid", "cancelled"},
    "paid": set(),
    "cancelled": set(),
}


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _is_unique_violation(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    message = str(exc).lower()
    return code == "23505" or "duplicate key" in message or "unique constraint" in message


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _normalize_state(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = re.sub(r"\s+", "", value).upper()
    return cleaned or None


def _compute_line_tax(
    qty: Decimal,
    unit_cost: Decimal,
    gst_rate: Decimal,
    company_state: Optional[str],
    supplier_state: Optional[str],
    tax_regime: str = "gst",
) -> tuple[Decimal, Decimal, Decimal, Decimal, Decimal]:
    taxable = _q2(qty * unit_cost)
    regime = (tax_regime or "gst").lower()

    if regime == "none":
        cgst = Decimal("0.00")
        sgst = Decimal("0.00")
        igst = Decimal("0.00")
    else:
        total_tax = _q2(taxable * gst_rate / Decimal("100"))
        if regime in ("vat", "sales_tax"):
            cgst = Decimal("0.00")
            sgst = Decimal("0.00")
            igst = total_tax
        elif company_state and supplier_state and company_state != supplier_state:
            cgst = Decimal("0.00")
            sgst = Decimal("0.00")
            igst = total_tax
        else:
            cgst = _q2(total_tax / Decimal("2"))
            sgst = total_tax - cgst
            igst = Decimal("0.00")

    line_total = _q2(taxable + cgst + sgst + igst)
    return taxable, cgst, sgst, igst, line_total


def _serialize_item(row: dict) -> PurchaseBillItemResponse:
    return PurchaseBillItemResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        bill_id=str(row["bill_id"]),
        product_id=str(row["product_id"]),
        description=row["description"],
        hsn_code=row.get("hsn_code"),
        qty=float(row["qty"]),
        unit_cost=float(row["unit_cost"]),
        gst_rate=float(row["gst_rate"]),
        taxable_amount=float(row["taxable_amount"]),
        cgst_amount=float(row["cgst_amount"]),
        sgst_amount=float(row["sgst_amount"]),
        igst_amount=float(row["igst_amount"]),
        line_total=float(row["line_total"]),
    )


def _serialize_bill(row: dict, items: Optional[list[dict]] = None) -> PurchaseBillResponse:
    return PurchaseBillResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        supplier_id=str(row["supplier_id"]),
        bill_number=row["bill_number"],
        bill_date=str(row["bill_date"]),
        status=row["status"],
        subtotal=float(row["subtotal"]),
        cgst_total=float(row["cgst_total"]),
        sgst_total=float(row["sgst_total"]),
        igst_total=float(row["igst_total"]),
        grand_total=float(row["grand_total"]),
        notes=row.get("notes"),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
        updated_at=str(row["updated_at"]) if row.get("updated_at") else None,
        items=[_serialize_item(item) for item in items] if items is not None else None,
    )


def _generate_bill_number(admin_client, company_id: str, bill_date: date) -> str:
    prefix = f"PO-{bill_date.strftime('%Y%m%d')}-"
    res = (
        admin_client.table("purchase_bills")
        .select("bill_number")
        .eq("company_id", company_id)
        .ilike("bill_number", f"{prefix}%")
        .execute()
    )

    max_seq = 0
    for row in res.data or []:
        number = str(row.get("bill_number", ""))
        suffix = number[len(prefix) :]
        if suffix.isdigit():
            max_seq = max(max_seq, int(suffix))
    return f"{prefix}{max_seq + 1:04d}"


def _adjust_stock(
    admin_client,
    company_id: str,
    qty_by_product: dict[str, Decimal],
    direction: Literal["add", "deduct"],
    *,
    movement_type: Optional[str] = None,
    reference_type: Optional[str] = None,
    reference_id: Optional[str] = None,
    reason: Optional[str] = None,
    created_by: Optional[str] = None,
) -> None:
    from routers.stock import log_stock_movement

    product_ids = list(qty_by_product.keys())
    products_res = (
        admin_client.table("products")
        .select("id, name, stock_qty")
        .eq("company_id", company_id)
        .in_("id", product_ids)
        .execute()
    )
    products_map = {str(p["id"]): p for p in (products_res.data or [])}

    for pid, qty in qty_by_product.items():
        if pid not in products_map:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Product {pid} not found in your company",
            )
        current_stock = Decimal(str(products_map[pid]["stock_qty"]))
        if direction == "deduct" and current_stock < qty:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot reverse stock for '{products_map[pid]['name']}': "
                    f"available {current_stock}, required {qty}"
                ),
            )

    applied: list[tuple[str, Decimal]] = []
    try:
        for pid, qty in qty_by_product.items():
            current_stock = Decimal(str(products_map[pid]["stock_qty"]))
            new_stock = current_stock + qty if direction == "add" else current_stock - qty
            admin_client.table("products").update({"stock_qty": float(_q2(new_stock))}).eq(
                "id", pid
            ).eq("company_id", company_id).execute()
            applied.append((pid, current_stock))

            if movement_type:
                try:
                    signed_change = qty if direction == "add" else -qty
                    log_stock_movement(
                        admin_client,
                        company_id=company_id,
                        product_id=pid,
                        movement_type=movement_type,
                        qty_change=signed_change,
                        balance_after=new_stock,
                        reference_type=reference_type,
                        reference_id=reference_id,
                        reason=reason,
                        created_by=created_by,
                    )
                except Exception as audit_exc:
                    logger.error("Failed to log stock movement for product %s: %s", pid, audit_exc)
    except Exception as exc:
        for pid, old_stock in applied:
            try:
                admin_client.table("products").update({"stock_qty": float(_q2(old_stock))}).eq(
                    "id", pid
                ).eq("company_id", company_id).execute()
            except Exception as rollback_exc:
                logger.error("Failed to roll back stock for product %s: %s", pid, rollback_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update product stock: {exc}",
        ) from exc


@router.post("", response_model=PurchaseBillResponse, status_code=status.HTTP_201_CREATED)
def create_purchase_bill(
    payload: PurchaseBillCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    company_res = (
        admin_client.table("companies")
        .select("id, state_code, tax_regime, is_active")
        .eq("id", company_id)
        .limit(1)
        .execute()
    )
    company_rows = company_res.data or []
    if not company_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    if not company_rows[0].get("is_active", False):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Company account is inactive")
    company_state = _normalize_state(company_rows[0].get("state_code"))
    company_tax_regime = (company_rows[0].get("tax_regime") or "gst").lower()

    supplier_res = (
        admin_client.table("suppliers")
        .select("id, state_code, is_active")
        .eq("id", str(payload.supplier_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    supplier_rows = supplier_res.data or []
    if not supplier_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Supplier not found")
    supplier_row = supplier_rows[0]
    if not supplier_row.get("is_active", False):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot create purchase bill for an inactive supplier",
        )
    supplier_state = _normalize_state(supplier_row.get("state_code"))

    product_ids = list({str(item.product_id) for item in payload.items})
    products_res = (
        admin_client.table("products")
        .select("id, name, hsn_code, purchase_price, gst_rate, stock_qty, is_active")
        .eq("company_id", company_id)
        .in_("id", product_ids)
        .execute()
    )
    products_map = {str(p["id"]): p for p in (products_res.data or [])}

    missing_products = [pid for pid in product_ids if pid not in products_map]
    if missing_products:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Products not found in your company: {', '.join(missing_products)}",
        )

    for prod in products_map.values():
        if not prod.get("is_active", False):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product '{prod['name']}' is inactive",
            )

    qty_by_product: dict[str, Decimal] = {}
    for item in payload.items:
        pid = str(item.product_id)
        qty_by_product[pid] = qty_by_product.get(pid, Decimal("0.00")) + item.qty

    subtotal = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    grand_total = Decimal("0.00")
    prepared_items: list[dict] = []

    for item in payload.items:
        prod = products_map[str(item.product_id)]
        unit_cost = (
            _q2(item.unit_cost)
            if item.unit_cost is not None
            else _q2(Decimal(str(prod["purchase_price"])))
        )
        gst_rate = (
            _q2(item.gst_rate)
            if item.gst_rate is not None
            else _q2(Decimal(str(prod["gst_rate"])))
        )
        description = item.description or prod["name"]
        hsn_code = item.hsn_code if item.hsn_code is not None else prod.get("hsn_code")

        taxable, cgst, sgst, igst, line_total = _compute_line_tax(
            qty=item.qty,
            unit_cost=unit_cost,
            gst_rate=gst_rate,
            company_state=company_state,
            supplier_state=supplier_state,
            tax_regime=company_tax_regime,
        )

        subtotal += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        grand_total += line_total

        prepared_items.append(
            {
                "company_id": company_id,
                "product_id": str(item.product_id),
                "description": description,
                "hsn_code": hsn_code,
                "qty": float(_q2(item.qty)),
                "unit_cost": float(unit_cost),
                "gst_rate": float(gst_rate),
                "taxable_amount": float(taxable),
                "cgst_amount": float(cgst),
                "sgst_amount": float(sgst),
                "igst_amount": float(igst),
                "line_total": float(line_total),
            }
        )

    b_date = payload.bill_date or date.today()
    manual_number = payload.bill_number

    bill_row: Optional[dict] = None
    for attempt in range(5):
        if manual_number:
            bill_number = manual_number
        elif attempt == 0:
            bill_number = _generate_bill_number(admin_client, company_id, b_date)
        else:
            bill_number = f"PO-{b_date.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"

        try:
            bill_res = (
                admin_client.table("purchase_bills")
                .insert(
                    {
                        "company_id": company_id,
                        "supplier_id": str(payload.supplier_id),
                        "bill_number": bill_number,
                        "bill_date": b_date.isoformat(),
                        "status": payload.status,
                        "subtotal": float(_q2(subtotal)),
                        "cgst_total": float(_q2(cgst_total)),
                        "sgst_total": float(_q2(sgst_total)),
                        "igst_total": float(_q2(igst_total)),
                        "grand_total": float(_q2(grand_total)),
                        "notes": payload.notes,
                    }
                )
                .execute()
            )
            if bill_res.data:
                bill_row = bill_res.data[0]
                break
        except Exception as exc:
            if _is_unique_violation(exc):
                if manual_number:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"Bill number '{manual_number}' already exists in your company",
                    ) from exc
                if attempt < 4:
                    continue
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to create purchase bill: {exc}",
            ) from exc

    if bill_row is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create purchase bill",
        )

    bill_id = str(bill_row["id"])
    for item_data in prepared_items:
        item_data["bill_id"] = bill_id

    try:
        items_res = admin_client.table("purchase_bill_items").insert(prepared_items).execute()
        created_items = items_res.data or []
        if len(created_items) != len(prepared_items):
            raise RuntimeError("Not all purchase bill items were saved")

        if payload.status == "received":
            _adjust_stock(
                admin_client,
                company_id,
                qty_by_product,
                direction="add",
                movement_type="purchase",
                reference_type="purchase_bill",
                reference_id=bill_id,
                reason=f"Purchase bill {bill_row['bill_number']} received",
                created_by=current_user.id,
            )
    except HTTPException:
        try:
            admin_client.table("purchase_bills").delete().eq("id", bill_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("Failed to roll back purchase bill %s: %s", bill_id, cleanup_exc)
        raise
    except Exception as exc:
        try:
            admin_client.table("purchase_bills").delete().eq("id", bill_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("Failed to roll back purchase bill %s: %s", bill_id, cleanup_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to save purchase bill items and was rolled back: {exc}",
        ) from exc

    from routers.enterprise import log_audit_event

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "created",
        "purchase",
        bill_id,
        f"Created purchase bill {bill_row['bill_number']} ({payload.status}, total {float(_q2(grand_total)):.2f})",
        {
            "bill_number": bill_row["bill_number"],
            "status": payload.status,
            "grand_total": float(_q2(grand_total)),
        },
    )

    return _serialize_bill(bill_row, items=created_items)


@router.get("", response_model=list[PurchaseBillResponse])
def list_purchase_bills(
    bill_status: Optional[Literal["draft", "received", "paid", "cancelled"]] = Query(
        default=None, alias="status"
    ),
    supplier_id: Optional[UUID] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    query = (
        admin_client.table("purchase_bills")
        .select(BILL_SELECT)
        .eq("company_id", current_user.company_id)
    )
    if bill_status is not None:
        query = query.eq("status", bill_status)
    if supplier_id is not None:
        query = query.eq("supplier_id", str(supplier_id))

    try:
        res = query.order("created_at", desc=True).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list purchase bills: {exc}",
        ) from exc

    return [_serialize_bill(row) for row in (res.data or [])]


@router.get("/{bill_id}", response_model=PurchaseBillResponse)
def get_purchase_bill(
    bill_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    try:
        bill_res = (
            admin_client.table("purchase_bills")
            .select(BILL_SELECT)
            .eq("id", str(bill_id))
            .eq("company_id", current_user.company_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch purchase bill: {exc}",
        ) from exc

    bill_rows = bill_res.data or []
    if not bill_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Purchase bill not found")

    try:
        items_res = (
            admin_client.table("purchase_bill_items")
            .select(BILL_ITEM_SELECT)
            .eq("bill_id", str(bill_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch purchase bill items: {exc}",
        ) from exc

    return _serialize_bill(bill_rows[0], items=(items_res.data or []))


@router.patch("/{bill_id}/status", response_model=PurchaseBillResponse)
def update_purchase_bill_status(
    bill_id: UUID,
    payload: PurchaseBillStatusUpdate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    bill_res = (
        admin_client.table("purchase_bills")
        .select(BILL_SELECT)
        .eq("id", str(bill_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    bill_rows = bill_res.data or []
    if not bill_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Purchase bill not found")

    bill_row = bill_rows[0]
    current_status = bill_row["status"]
    target_status = payload.status

    if target_status not in ALLOWED_STATUS_TRANSITIONS.get(current_status, set()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid purchase bill status transition: '{current_status}' -> '{target_status}'",
        )

    items_res = (
        admin_client.table("purchase_bill_items")
        .select(BILL_ITEM_SELECT)
        .eq("bill_id", str(bill_id))
        .eq("company_id", company_id)
        .execute()
    )
    items = items_res.data or []

    qty_by_product: dict[str, Decimal] = {}
    for item in items:
        pid = str(item["product_id"])
        qty_by_product[pid] = qty_by_product.get(pid, Decimal("0.00")) + Decimal(str(item["qty"]))

    stock_direction: Optional[Literal["add", "deduct"]] = None
    if current_status == "draft" and target_status == "received":
        stock_direction = "add"
    elif current_status == "received" and target_status == "cancelled":
        stock_direction = "deduct"

    if stock_direction and qty_by_product:
        m_type = "purchase" if stock_direction == "add" else "return"
        reason_text = (
            f"Purchase bill {bill_row['bill_number']} received"
            if stock_direction == "add"
            else f"Purchase bill {bill_row['bill_number']} cancelled"
        )
        _adjust_stock(
            admin_client,
            company_id,
            qty_by_product,
            direction=stock_direction,
            movement_type=m_type,
            reference_type="purchase_bill",
            reference_id=str(bill_id),
            reason=reason_text,
            created_by=current_user.id,
        )

    try:
        update_res = (
            admin_client.table("purchase_bills")
            .update({"status": target_status})
            .eq("id", str(bill_id))
            .eq("company_id", company_id)
            .execute()
        )
        updated_rows = update_res.data or []
        if not updated_rows:
            raise RuntimeError("Purchase bill status update returned no row")
    except Exception as exc:
        if stock_direction and qty_by_product:
            reverse_dir: Literal["add", "deduct"] = (
                "deduct" if stock_direction == "add" else "add"
            )
            try:
                _adjust_stock(admin_client, company_id, qty_by_product, direction=reverse_dir)
            except Exception as rollback_exc:
                logger.error("Failed to roll back stock for bill %s: %s", bill_id, rollback_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update purchase bill status: {exc}",
        ) from exc

    from routers.enterprise import log_audit_event

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "status_changed",
        "purchase",
        str(bill_id),
        f"Purchase bill {bill_row['bill_number']} status changed: {current_status} → {target_status}",
        {
            "bill_number": bill_row["bill_number"],
            "from_status": current_status,
            "to_status": target_status,
        },
    )

    return _serialize_bill(updated_rows[0], items=items)
