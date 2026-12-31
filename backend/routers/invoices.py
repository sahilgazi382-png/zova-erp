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
    InvoiceCreate,
    InvoiceItemResponse,
    InvoiceResponse,
    InvoiceStatusUpdate,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/invoices", tags=["invoices"])

INVOICE_SELECT = (
    "id, company_id, customer_id, invoice_number, invoice_date, status, place_of_supply, "
    "subtotal, cgst_total, sgst_total, igst_total, grand_total, notes, created_at, updated_at"
)

INVOICE_ITEM_SELECT = (
    "id, company_id, invoice_id, product_id, description, hsn_code, qty, unit_price, "
    "gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total"
)

ALLOWED_STATUS_TRANSITIONS = {
    "draft": {"issued", "cancelled"},
    "issued": {"paid", "cancelled"},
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


def _serialize_item(row: dict) -> InvoiceItemResponse:
    return InvoiceItemResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        invoice_id=str(row["invoice_id"]),
        product_id=str(row["product_id"]),
        description=row["description"],
        hsn_code=row.get("hsn_code"),
        qty=float(row["qty"]),
        unit_price=float(row["unit_price"]),
        gst_rate=float(row["gst_rate"]),
        taxable_amount=float(row["taxable_amount"]),
        cgst_amount=float(row["cgst_amount"]),
        sgst_amount=float(row["sgst_amount"]),
        igst_amount=float(row["igst_amount"]),
        line_total=float(row["line_total"]),
    )


def _serialize_invoice(row: dict, items: Optional[list[dict]] = None) -> InvoiceResponse:
    return InvoiceResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        customer_id=str(row["customer_id"]),
        invoice_number=row["invoice_number"],
        invoice_date=str(row["invoice_date"]),
        status=row["status"],
        place_of_supply=row.get("place_of_supply"),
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


def _generate_invoice_number(admin_client, company_id: str, inv_date: date) -> str:
    prefix = f"INV-{inv_date.strftime('%Y%m%d')}-"
    res = (
        admin_client.table("invoices")
        .select("invoice_number")
        .eq("company_id", company_id)
        .ilike("invoice_number", f"{prefix}%")
        .execute()
    )

    max_seq = 0
    for row in res.data or []:
        number = str(row.get("invoice_number", ""))
        suffix = number[len(prefix) :]
        if suffix.isdigit():
            max_seq = max(max_seq, int(suffix))
    return f"{prefix}{max_seq + 1:04d}"


def _adjust_stock(
    admin_client,
    company_id: str,
    qty_by_product: dict[str, Decimal],
    direction: Literal["deduct", "restore"],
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
                    f"Insufficient stock for '{products_map[pid]['name']}': "
                    f"available {current_stock}, requested {qty}"
                ),
            )

    applied: list[tuple[str, Decimal]] = []
    try:
        for pid, qty in qty_by_product.items():
            current_stock = Decimal(str(products_map[pid]["stock_qty"]))
            new_stock = current_stock - qty if direction == "deduct" else current_stock + qty
            admin_client.table("products").update({"stock_qty": float(_q2(new_stock))}).eq(
                "id", pid
            ).eq("company_id", company_id).execute()
            applied.append((pid, current_stock))

            if movement_type:
                try:
                    signed_change = -qty if direction == "deduct" else qty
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


def _compute_line_tax(
    qty: Decimal,
    unit_price: Decimal,
    gst_rate: Decimal,
    company_state: Optional[str],
    supply_state: Optional[str],
    tax_regime: str = "gst",
) -> tuple[Decimal, Decimal, Decimal, Decimal, Decimal]:
    taxable = _q2(qty * unit_price)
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
        elif company_state and supply_state and company_state != supply_state:
            cgst = Decimal("0.00")
            sgst = Decimal("0.00")
            igst = total_tax
        else:
            cgst = _q2(total_tax / Decimal("2"))
            sgst = total_tax - cgst
            igst = Decimal("0.00")

    line_total = _q2(taxable + cgst + sgst + igst)
    return taxable, cgst, sgst, igst, line_total


def _normalize_state(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = re.sub(r"\s+", "", value).upper()
    return cleaned or None


@router.post("", response_model=InvoiceResponse, status_code=status.HTTP_201_CREATED)
def create_invoice(
    payload: InvoiceCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    # Fetch company state_code and tax_regime for GST/VAT/Sales Tax decision.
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

    # Fetch customer scoped strictly to company_id.
    customer_res = (
        admin_client.table("customers")
        .select("id, state_code, is_active")
        .eq("id", str(payload.customer_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    customer_rows = customer_res.data or []
    if not customer_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found")
    customer_row = customer_rows[0]
    if not customer_row.get("is_active", False):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot create invoice for an inactive customer",
        )

    effective_supply_state = _normalize_state(
        payload.place_of_supply or customer_row.get("state_code")
    )

    # Fetch all referenced products scoped strictly to company_id.
    product_ids = list({str(item.product_id) for item in payload.items})
    products_res = (
        admin_client.table("products")
        .select("id, name, hsn_code, sale_price, gst_rate, stock_qty, is_active")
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

    for pid, prod in products_map.items():
        if not prod.get("is_active", False):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product '{prod['name']}' is inactive",
            )

    # Aggregate requested quantities per product so duplicate line items cannot oversell stock.
    qty_by_product: dict[str, Decimal] = {}
    for item in payload.items:
        pid = str(item.product_id)
        qty_by_product[pid] = qty_by_product.get(pid, Decimal("0.00")) + item.qty

    if payload.status == "issued":
        for pid, total_qty in qty_by_product.items():
            available = Decimal(str(products_map[pid]["stock_qty"]))
            if available < total_qty:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Insufficient stock for '{products_map[pid]['name']}': "
                        f"available {available}, requested {total_qty}"
                    ),
                )

    # Compute exact GST totals in Decimal.
    subtotal = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    grand_total = Decimal("0.00")
    prepared_items: list[dict] = []

    for item in payload.items:
        prod = products_map[str(item.product_id)]
        unit_price = (
            _q2(item.unit_price)
            if item.unit_price is not None
            else _q2(Decimal(str(prod["sale_price"])))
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
            unit_price=unit_price,
            gst_rate=gst_rate,
            company_state=company_state,
            supply_state=effective_supply_state,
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
                "unit_price": float(unit_price),
                "gst_rate": float(gst_rate),
                "taxable_amount": float(taxable),
                "cgst_amount": float(cgst),
                "sgst_amount": float(sgst),
                "igst_amount": float(igst),
                "line_total": float(line_total),
            }
        )

    inv_date = payload.invoice_date or date.today()
    manual_number = payload.invoice_number

    invoice_row: Optional[dict] = None
    for attempt in range(5):
        if manual_number:
            inv_number = manual_number
        elif attempt == 0:
            inv_number = _generate_invoice_number(admin_client, company_id, inv_date)
        else:
            inv_number = f"INV-{inv_date.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"

        try:
            inv_res = (
                admin_client.table("invoices")
                .insert(
                    {
                        "company_id": company_id,
                        "customer_id": str(payload.customer_id),
                        "invoice_number": inv_number,
                        "invoice_date": inv_date.isoformat(),
                        "status": payload.status,
                        "place_of_supply": effective_supply_state,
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
            if inv_res.data:
                invoice_row = inv_res.data[0]
                break
        except Exception as exc:
            if _is_unique_violation(exc):
                if manual_number:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"Invoice number '{manual_number}' already exists in your company",
                    ) from exc
                if attempt < 4:
                    continue
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to create invoice: {exc}",
            ) from exc

    if invoice_row is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create invoice",
        )

    invoice_id = str(invoice_row["id"])
    for item_data in prepared_items:
        item_data["invoice_id"] = invoice_id

    try:
        items_res = admin_client.table("invoice_items").insert(prepared_items).execute()
        created_items = items_res.data or []
        if len(created_items) != len(prepared_items):
            raise RuntimeError("Not all invoice items were saved")

        if payload.status == "issued":
            _adjust_stock(
                admin_client,
                company_id,
                qty_by_product,
                direction="deduct",
                movement_type="sale",
                reference_type="invoice",
                reference_id=invoice_id,
                reason=f"Invoice {invoice_row['invoice_number']} issued",
                created_by=current_user.id,
            )
    except HTTPException:
        try:
            admin_client.table("invoices").delete().eq("id", invoice_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("Failed to roll back invoice %s: %s", invoice_id, cleanup_exc)
        raise
    except Exception as exc:
        try:
            admin_client.table("invoices").delete().eq("id", invoice_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("Failed to roll back invoice %s: %s", invoice_id, cleanup_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to save invoice items and was rolled back: {exc}",
        ) from exc

    from routers.enterprise import log_audit_event

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "created",
        "invoice",
        invoice_id,
        f"Created invoice {invoice_row['invoice_number']} ({payload.status}, total {float(_q2(grand_total)):.2f})",
        {
            "invoice_number": invoice_row["invoice_number"],
            "status": payload.status,
            "grand_total": float(_q2(grand_total)),
        },
    )

    return _serialize_invoice(invoice_row, items=created_items)


@router.get("", response_model=list[InvoiceResponse])
def list_invoices(
    invoice_status: Optional[Literal["draft", "issued", "paid", "cancelled"]] = Query(
        default=None, alias="status"
    ),
    customer_id: Optional[UUID] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    query = (
        admin_client.table("invoices")
        .select(INVOICE_SELECT)
        .eq("company_id", current_user.company_id)
    )
    if invoice_status is not None:
        query = query.eq("status", invoice_status)
    if customer_id is not None:
        query = query.eq("customer_id", str(customer_id))

    try:
        res = query.order("created_at", desc=True).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list invoices: {exc}",
        ) from exc

    return [_serialize_invoice(row) for row in (res.data or [])]


@router.get("/{invoice_id}", response_model=InvoiceResponse)
def get_invoice(
    invoice_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    try:
        inv_res = (
            admin_client.table("invoices")
            .select(INVOICE_SELECT)
            .eq("id", str(invoice_id))
            .eq("company_id", current_user.company_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch invoice: {exc}",
        ) from exc

    inv_rows = inv_res.data or []
    if not inv_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found")

    try:
        items_res = (
            admin_client.table("invoice_items")
            .select(INVOICE_ITEM_SELECT)
            .eq("invoice_id", str(invoice_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch invoice items: {exc}",
        ) from exc

    return _serialize_invoice(inv_rows[0], items=(items_res.data or []))


@router.patch("/{invoice_id}/status", response_model=InvoiceResponse)
def update_invoice_status(
    invoice_id: UUID,
    payload: InvoiceStatusUpdate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    inv_res = (
        admin_client.table("invoices")
        .select(INVOICE_SELECT)
        .eq("id", str(invoice_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    inv_rows = inv_res.data or []
    if not inv_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found")

    invoice_row = inv_rows[0]
    current_status = invoice_row["status"]
    target_status = payload.status

    if target_status not in ALLOWED_STATUS_TRANSITIONS.get(current_status, set()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid invoice status transition: '{current_status}' -> '{target_status}'",
        )

    items_res = (
        admin_client.table("invoice_items")
        .select(INVOICE_ITEM_SELECT)
        .eq("invoice_id", str(invoice_id))
        .eq("company_id", company_id)
        .execute()
    )
    items = items_res.data or []

    qty_by_product: dict[str, Decimal] = {}
    for item in items:
        pid = str(item["product_id"])
        qty_by_product[pid] = qty_by_product.get(pid, Decimal("0.00")) + Decimal(str(item["qty"]))

    stock_direction: Optional[Literal["deduct", "restore"]] = None
    if current_status == "draft" and target_status == "issued":
        stock_direction = "deduct"
    elif current_status == "issued" and target_status == "cancelled":
        stock_direction = "restore"

    if stock_direction and qty_by_product:
        m_type = "sale" if stock_direction == "deduct" else "return"
        reason_text = (
            f"Invoice {invoice_row['invoice_number']} issued"
            if stock_direction == "deduct"
            else f"Invoice {invoice_row['invoice_number']} cancelled"
        )
        _adjust_stock(
            admin_client,
            company_id,
            qty_by_product,
            direction=stock_direction,
            movement_type=m_type,
            reference_type="invoice",
            reference_id=str(invoice_id),
            reason=reason_text,
            created_by=current_user.id,
        )

    try:
        update_res = (
            admin_client.table("invoices")
            .update({"status": target_status})
            .eq("id", str(invoice_id))
            .eq("company_id", company_id)
            .execute()
        )
        updated_rows = update_res.data or []
        if not updated_rows:
            raise RuntimeError("Invoice status update returned no row")
    except Exception as exc:
        if stock_direction and qty_by_product:
            reverse_dir: Literal["deduct", "restore"] = (
                "restore" if stock_direction == "deduct" else "deduct"
            )
            try:
                _adjust_stock(admin_client, company_id, qty_by_product, direction=reverse_dir)
            except Exception as rollback_exc:
                logger.error("Failed to roll back stock for invoice %s: %s", invoice_id, rollback_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update invoice status: {exc}",
        ) from exc

    from routers.enterprise import log_audit_event

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "status_changed",
        "invoice",
        str(invoice_id),
        f"Invoice {invoice_row['invoice_number']} status changed: {current_status} → {target_status}",
        {
            "invoice_number": invoice_row["invoice_number"],
            "from_status": current_status,
            "to_status": target_status,
        },
    )

    return _serialize_invoice(updated_rows[0], items=items)
