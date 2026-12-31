from datetime import date
from decimal import Decimal, ROUND_HALF_UP
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_roles
from routers.enterprise import log_audit_event
from routers.invoices import (
    INVOICE_ITEM_SELECT,
    INVOICE_SELECT,
    _adjust_stock,
    _is_unique_violation,
    _normalize_state,
    _serialize_invoice,
)
from schemas import (
    PosCheckoutRequest,
    PosCheckoutResponse,
    PosReceiptItem,
    PosReceiptPayment,
    PosReceiptResponse,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/pos", tags=["pos"])

# Map POS payment method aliases onto public.payments.mode CHECK values:
# ('cash', 'upi', 'bank_transfer', 'card', 'cheque')
PAYMENT_MODE_MAP = {
    "cash": "cash",
    "card": "card",
    "bank": "bank_transfer",
    "bank_transfer": "bank_transfer",
    "digital": "upi",
    "upi": "upi",
    "cheque": "cheque",
}

REVERSE_MODE_DISPLAY = {
    "cash": "cash",
    "card": "card",
    "bank_transfer": "bank",
    "upi": "digital",
    "cheque": "cheque",
}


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


def _generate_pos_number(admin_client, company_id: str, inv_date: date) -> str:
    prefix = f"POS-{inv_date.strftime('%Y%m%d')}-"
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


def _compute_tax_from_taxable(
    taxable: Decimal,
    gst_rate: Decimal,
    company_state: Optional[str],
    supply_state: Optional[str],
    tax_regime: str = "gst",
) -> tuple[Decimal, Decimal, Decimal, Decimal]:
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
    return cgst, sgst, igst, line_total


def _resolve_customer(
    admin_client,
    company_id: str,
    customer_id: Optional[str],
    customer_name: str,
) -> dict:
    if customer_id:
        res = (
            admin_client.table("customers")
            .select("id, name, state_code, gstin, is_active")
            .eq("id", customer_id)
            .eq("company_id", company_id)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Customer not found in your company",
            )
        return rows[0]

    target_name = (customer_name or "Walk-in Customer").strip() or "Walk-in Customer"
    existing = (
        admin_client.table("customers")
        .select("id, name, state_code, gstin, is_active")
        .eq("company_id", company_id)
        .ilike("name", target_name)
        .limit(1)
        .execute()
    )
    if existing.data:
        return existing.data[0]

    created = (
        admin_client.table("customers")
        .insert(
            {
                "company_id": company_id,
                "name": target_name,
                "is_active": True,
            }
        )
        .execute()
    )
    if not created.data:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to initialize walk-in customer record",
        )
    return created.data[0]


def _allocate_settled_payments(
    raw_payments: list[dict],
    grand_total: Decimal,
    change_due: Decimal,
) -> list[dict]:
    """Adjust payment splits by change_due so persisted DB payments equal grand_total."""
    remaining_change = _q2(change_due)
    settled: list[dict] = []

    # First deduct change from cash entries (real-world till behavior)
    working = [dict(p) for p in raw_payments]
    for p in working:
        if remaining_change <= Decimal("0.00"):
            break
        if p["db_mode"] == "cash":
            deduct = min(p["amount"], remaining_change)
            p["amount"] = _q2(p["amount"] - deduct)
            remaining_change = _q2(remaining_change - deduct)

    # Fallback: if non-cash exceeded grand total, trim from the last payment entry
    for p in reversed(working):
        if remaining_change <= Decimal("0.00"):
            break
        deduct = min(p["amount"], remaining_change)
        p["amount"] = _q2(p["amount"] - deduct)
        remaining_change = _q2(remaining_change - deduct)

    for p in working:
        if p["amount"] > Decimal("0.00"):
            settled.append(p)

    # Guard against any 0.01 rounding drift when grand_total > 0
    if grand_total > Decimal("0.00") and settled:
        diff = _q2(grand_total - sum((p["amount"] for p in settled), Decimal("0.00")))
        if diff != Decimal("0.00"):
            adjusted = _q2(settled[-1]["amount"] + diff)
            if adjusted > Decimal("0.00"):
                settled[-1]["amount"] = adjusted

    return settled


@router.post("/checkout", response_model=PosCheckoutResponse, status_code=status.HTTP_201_CREATED)
def pos_checkout(
    payload: PosCheckoutRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    # 1) Load company settings for tax calculation
    comp_res = (
        admin_client.table("companies")
        .select("id, name, state_code, tax_regime, currency_code, is_active")
        .eq("id", company_id)
        .limit(1)
        .execute()
    )
    comp_rows = comp_res.data or []
    if not comp_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    company = comp_rows[0]
    company_state = _normalize_state(company.get("state_code"))
    tax_regime = (company.get("tax_regime") or "gst").lower()

    # 2) Resolve customer (or walk-in customer record)
    customer = _resolve_customer(
        admin_client,
        company_id,
        str(payload.customer_id) if payload.customer_id else None,
        payload.customer_name or "Walk-in Customer",
    )
    customer_id = str(customer["id"])
    customer_name = customer["name"]
    supply_state = _normalize_state(customer.get("state_code"))

    # 3) Fetch & validate all products scoped to company_id
    product_ids = list({str(item.product_id) for item in payload.items})
    prod_res = (
        admin_client.table("products")
        .select("id, name, sku, hsn_code, sale_price, gst_rate, stock_qty, is_active")
        .eq("company_id", company_id)
        .in_("id", product_ids)
        .execute()
    )
    products_map = {str(p["id"]): p for p in (prod_res.data or [])}

    qty_by_product: dict[str, Decimal] = {}
    for item in payload.items:
        pid = str(item.product_id)
        prod = products_map.get(pid)
        if not prod:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Product {pid} not found in your company",
            )
        if not prod.get("is_active", True):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product '{prod['name']}' is inactive and cannot be sold",
            )
        qty_by_product[pid] = _q2(qty_by_product.get(pid, Decimal("0.00")) + item.qty)

    # Validate stock before inserting anything
    for pid, total_qty in qty_by_product.items():
        prod = products_map[pid]
        available = Decimal(str(prod["stock_qty"]))
        if available < total_qty:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Insufficient stock for '{prod['name']}': "
                    f"available {available}, requested {total_qty}"
                ),
            )

    # 4) Compute exact Decimal totals with per-line discount + tax regime
    subtotal = Decimal("0.00")
    discount_total = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    grand_total = Decimal("0.00")

    item_rows_to_insert: list[dict] = []
    receipt_items: list[PosReceiptItem] = []

    for item in payload.items:
        pid = str(item.product_id)
        prod = products_map[pid]
        qty = _q2(item.qty)
        original_price = _q2(
            item.unit_price if item.unit_price is not None else Decimal(str(prod["sale_price"]))
        )
        discount_pct = _q2(item.discount_pct or Decimal("0.00"))
        line_gross = _q2(qty * original_price)
        discount_amt = _q2(line_gross * discount_pct / Decimal("100"))
        taxable = max(_q2(line_gross - discount_amt), Decimal("0.00"))
        effective_unit_price = _q2(taxable / qty) if discount_pct > Decimal("0.00") else original_price
        gst_rate = Decimal(str(prod["gst_rate"]))

        cgst, sgst, igst, line_total = _compute_tax_from_taxable(
            taxable=taxable,
            gst_rate=gst_rate,
            company_state=company_state,
            supply_state=supply_state,
            tax_regime=tax_regime,
        )

        subtotal += taxable
        discount_total += discount_amt
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        grand_total += line_total

        item_rows_to_insert.append(
            {
                "company_id": company_id,
                "product_id": pid,
                "description": prod["name"],
                "hsn_code": prod.get("hsn_code"),
                "qty": float(qty),
                "unit_price": float(effective_unit_price),
                "gst_rate": float(gst_rate),
                "taxable_amount": float(taxable),
                "cgst_amount": float(cgst),
                "sgst_amount": float(sgst),
                "igst_amount": float(igst),
                "line_total": float(line_total),
            }
        )
        receipt_items.append(
            PosReceiptItem(
                product_id=pid,
                description=prod["name"],
                sku=prod.get("sku"),
                hsn_code=prod.get("hsn_code"),
                qty=float(qty),
                unit_price=float(effective_unit_price),
                original_unit_price=float(original_price),
                discount_pct=float(discount_pct),
                discount_amount=float(discount_amt),
                gst_rate=float(gst_rate),
                taxable_amount=float(taxable),
                cgst_amount=float(cgst),
                sgst_amount=float(sgst),
                igst_amount=float(igst),
                line_total=float(line_total),
            )
        )

    subtotal = _q2(subtotal)
    discount_total = _q2(discount_total)
    cgst_total = _q2(cgst_total)
    sgst_total = _q2(sgst_total)
    igst_total = _q2(igst_total)
    tax_total = _q2(cgst_total + sgst_total + igst_total)
    grand_total = _q2(grand_total)

    # 5) Validate tendered payments & split allocations
    raw_payments = [
        {
            "method": p.method,
            "db_mode": PAYMENT_MODE_MAP[p.method],
            "amount": _q2(p.amount),
            "reference": p.reference,
        }
        for p in payload.payments
    ]
    amount_tendered = _q2(sum((p["amount"] for p in raw_payments), Decimal("0.00")))
    if amount_tendered < grand_total:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Insufficient payment tendered ({amount_tendered}) "
                f"for total due ({grand_total})"
            ),
        )
    change_due = max(_q2(amount_tendered - grand_total), Decimal("0.00"))
    settled_payments = _allocate_settled_payments(raw_payments, grand_total, change_due)

    # 6) Create paid invoice with POS-YYYYMMDD-XXXX number (with unique retry)
    inv_date = date.today()
    note_parts = ["POS Counter Sale"]
    if discount_total > Decimal("0.00"):
        note_parts.append(f"Discount: {discount_total:.2f}")
    if payload.notes:
        note_parts.append(payload.notes)
    invoice_notes = " • ".join(note_parts)

    invoice_row = None
    for attempt in range(4):
        inv_number = _generate_pos_number(admin_client, company_id, inv_date)
        try:
            inv_res = (
                admin_client.table("invoices")
                .insert(
                    {
                        "company_id": company_id,
                        "customer_id": customer_id,
                        "invoice_number": inv_number,
                        "invoice_date": inv_date.isoformat(),
                        "status": "paid",
                        "place_of_supply": supply_state or company_state,
                        "subtotal": float(subtotal),
                        "cgst_total": float(cgst_total),
                        "sgst_total": float(sgst_total),
                        "igst_total": float(igst_total),
                        "grand_total": float(grand_total),
                        "notes": invoice_notes,
                    }
                )
                .execute()
            )
            if inv_res.data:
                invoice_row = inv_res.data[0]
                break
        except Exception as exc:
            if _is_unique_violation(exc) and attempt < 3:
                continue
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to create POS invoice: {exc}",
            ) from exc

    if not invoice_row:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not generate a unique POS invoice number",
        )

    invoice_id = str(invoice_row["id"])
    invoice_number = invoice_row["invoice_number"]

    # 7) Insert line items, record payments, deduct stock — rollback invoice if any step fails
    try:
        items_payload = [{**row, "invoice_id": invoice_id} for row in item_rows_to_insert]
        items_res = admin_client.table("invoice_items").insert(items_payload).execute()
        created_items = items_res.data or []
        if not created_items:
            raise RuntimeError("Failed to insert POS line items")

        if settled_payments:
            payment_payload = [
                {
                    "company_id": company_id,
                    "invoice_id": invoice_id,
                    "amount": float(p["amount"]),
                    "payment_date": inv_date.isoformat(),
                    "mode": p["db_mode"],
                    "reference": p["reference"] or f"{invoice_number} ({p['method'].upper()})",
                    "notes": f"POS payment ({p['method']})",
                }
                for p in settled_payments
            ]
            admin_client.table("payments").insert(payment_payload).execute()

        _adjust_stock(
            admin_client,
            company_id,
            qty_by_product,
            "deduct",
            movement_type="sale",
            reference_type="invoice",
            reference_id=invoice_id,
            reason=f"POS sale {invoice_number}",
            created_by=current_user.id,
        )
    except HTTPException:
        try:
            admin_client.table("invoices").delete().eq("id", invoice_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("POS rollback failed for invoice %s: %s", invoice_id, cleanup_exc)
        raise
    except Exception as exc:
        try:
            admin_client.table("invoices").delete().eq("id", invoice_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("POS rollback failed for invoice %s: %s", invoice_id, cleanup_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"POS checkout failed and was rolled back: {exc}",
        ) from exc

    cashier_name = current_user.full_name or current_user.email
    payment_splits_receipt = [
        PosReceiptPayment(
            method=p["method"],
            db_mode=p["db_mode"],
            amount=float(p["amount"]),
            reference=p["reference"],
        )
        for p in raw_payments
    ]

    # 8) Record audit event (also serves as metadata for instant thermal reprint)
    log_audit_event(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_checkout",
        entity_type="invoice",
        entity_id=invoice_id,
        summary=f"POS sale {invoice_number} completed ({grand_total:.2f}) for {customer_name}",
        metadata={
            "invoice_number": invoice_number,
            "cashier_name": cashier_name,
            "customer_name": customer_name,
            "discount_total": float(discount_total),
            "amount_tendered": float(amount_tendered),
            "change_due": float(change_due),
            "payment_splits": [p.model_dump() for p in payment_splits_receipt],
            "items_meta": [
                {
                    "product_id": ri.product_id,
                    "sku": ri.sku,
                    "original_unit_price": ri.original_unit_price,
                    "discount_pct": ri.discount_pct,
                    "discount_amount": ri.discount_amount,
                }
                for ri in receipt_items
            ],
        },
    )

    receipt = PosReceiptResponse(
        id=invoice_id,
        invoice_number=invoice_number,
        invoice_date=str(invoice_row["invoice_date"]),
        created_at=str(invoice_row["created_at"]) if invoice_row.get("created_at") else None,
        status="paid",
        customer_id=customer_id,
        customer_name=customer_name,
        cashier_name=cashier_name,
        subtotal=float(subtotal),
        discount_total=float(discount_total),
        cgst_total=float(cgst_total),
        sgst_total=float(sgst_total),
        igst_total=float(igst_total),
        tax_total=float(tax_total),
        grand_total=float(grand_total),
        amount_tendered=float(amount_tendered),
        change_due=float(change_due),
        notes=invoice_notes,
        items=receipt_items,
        payments=payment_splits_receipt,
    )

    return PosCheckoutResponse(
        invoice=_serialize_invoice(invoice_row, created_items),
        receipt=receipt,
        change_due=float(change_due),
        amount_tendered=float(amount_tendered),
        discount_total=float(discount_total),
    )


@router.get("/recent", response_model=list[PosReceiptResponse])
def get_recent_pos_orders(
    limit: int = Query(default=20, ge=1, le=100),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    inv_res = (
        admin_client.table("invoices")
        .select(INVOICE_SELECT)
        .eq("company_id", company_id)
        .ilike("invoice_number", "POS-%")
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    invoices = inv_res.data or []
    if not invoices:
        return []

    invoice_ids = [str(inv["id"]) for inv in invoices]
    customer_ids = list({str(inv["customer_id"]) for inv in invoices if inv.get("customer_id")})

    # Batch load related records
    cust_map: dict[str, str] = {}
    if customer_ids:
        cust_res = (
            admin_client.table("customers")
            .select("id, name")
            .eq("company_id", company_id)
            .in_("id", customer_ids)
            .execute()
        )
        cust_map = {str(c["id"]): c["name"] for c in (cust_res.data or [])}

    items_by_inv: dict[str, list[dict]] = {}
    items_res = (
        admin_client.table("invoice_items")
        .select(INVOICE_ITEM_SELECT)
        .eq("company_id", company_id)
        .in_("invoice_id", invoice_ids)
        .execute()
    )
    for row in items_res.data or []:
        items_by_inv.setdefault(str(row["invoice_id"]), []).append(row)

    pays_by_inv: dict[str, list[dict]] = {}
    pays_res = (
        admin_client.table("payments")
        .select("id, invoice_id, amount, mode, reference")
        .eq("company_id", company_id)
        .in_("invoice_id", invoice_ids)
        .execute()
    )
    for row in pays_res.data or []:
        pays_by_inv.setdefault(str(row["invoice_id"]), []).append(row)

    audit_by_inv: dict[str, dict] = {}
    try:
        audit_res = (
            admin_client.table("audit_logs")
            .select("entity_id, metadata")
            .eq("company_id", company_id)
            .eq("action", "pos_checkout")
            .in_("entity_id", invoice_ids)
            .execute()
        )
        for row in audit_res.data or []:
            if row.get("entity_id"):
                audit_by_inv[str(row["entity_id"])] = row.get("metadata") or {}
    except Exception as exc:
        logger.warning("Failed to load POS audit metadata: %s", exc)

    results: list[PosReceiptResponse] = []
    for inv in invoices:
        inv_id = str(inv["id"])
        meta = audit_by_inv.get(inv_id, {})
        meta_items = meta.get("items_meta") or []
        meta_items_by_pid = {str(mi.get("product_id")): mi for mi in meta_items if isinstance(mi, dict)}

        receipt_items: list[PosReceiptItem] = []
        for row in items_by_inv.get(inv_id, []):
            pid = str(row["product_id"])
            mi = meta_items_by_pid.get(pid, {})
            receipt_items.append(
                PosReceiptItem(
                    product_id=pid,
                    description=row["description"],
                    sku=mi.get("sku"),
                    hsn_code=row.get("hsn_code"),
                    qty=float(row["qty"]),
                    unit_price=float(row["unit_price"]),
                    original_unit_price=float(mi.get("original_unit_price", row["unit_price"])),
                    discount_pct=float(mi.get("discount_pct", 0.0)),
                    discount_amount=float(mi.get("discount_amount", 0.0)),
                    gst_rate=float(row["gst_rate"]),
                    taxable_amount=float(row["taxable_amount"]),
                    cgst_amount=float(row["cgst_amount"]),
                    sgst_amount=float(row["sgst_amount"]),
                    igst_amount=float(row["igst_amount"]),
                    line_total=float(row["line_total"]),
                )
            )

        meta_splits = meta.get("payment_splits")
        if isinstance(meta_splits, list) and meta_splits:
            receipt_payments = [
                PosReceiptPayment(
                    method=str(p.get("method", "cash")),
                    db_mode=str(p.get("db_mode", "cash")),
                    amount=float(p.get("amount", 0)),
                    reference=p.get("reference"),
                )
                for p in meta_splits
                if isinstance(p, dict)
            ]
        else:
            receipt_payments = [
                PosReceiptPayment(
                    method=REVERSE_MODE_DISPLAY.get(p["mode"], p["mode"]),
                    db_mode=p["mode"],
                    amount=float(p["amount"]),
                    reference=p.get("reference"),
                )
                for p in pays_by_inv.get(inv_id, [])
            ]

        tax_total = float(
            _q2(
                Decimal(str(inv["cgst_total"]))
                + Decimal(str(inv["sgst_total"]))
                + Decimal(str(inv["igst_total"]))
            )
        )
        grand_total = float(inv["grand_total"])
        amount_tendered = float(meta.get("amount_tendered", grand_total))
        change_due = float(meta.get("change_due", 0.0))

        results.append(
            PosReceiptResponse(
                id=inv_id,
                invoice_number=inv["invoice_number"],
                invoice_date=str(inv["invoice_date"]),
                created_at=str(inv["created_at"]) if inv.get("created_at") else None,
                status=inv["status"],
                customer_id=str(inv["customer_id"]),
                customer_name=meta.get("customer_name")
                or cust_map.get(str(inv["customer_id"]), "Walk-in Customer"),
                cashier_name=meta.get("cashier_name"),
                subtotal=float(inv["subtotal"]),
                discount_total=float(meta.get("discount_total", 0.0)),
                cgst_total=float(inv["cgst_total"]),
                sgst_total=float(inv["sgst_total"]),
                igst_total=float(inv["igst_total"]),
                tax_total=tax_total,
                grand_total=grand_total,
                amount_tendered=amount_tendered,
                change_due=change_due,
                notes=inv.get("notes"),
                items=receipt_items,
                payments=receipt_payments,
            )
        )

    return results
