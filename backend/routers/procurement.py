import calendar
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import logging
import secrets
from typing import Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin, require_roles
from routers.purchases import (
    _adjust_stock,
    _compute_line_tax,
    _is_unique_violation,
    _normalize_state,
)
from schemas import (
    AgreementCompareResponse,
    AgreementCreatePoRequest,
    ApprovalRulesResponse,
    ApprovalRulesUpsertRequest,
    ChatterEntryResponse,
    ChatterPostRequest,
    ProcurementCreateBillRequest,
    ProcurementLandedCostRequest,
    ProcurementOrderCreate,
    ProcurementOrderItemResponse,
    ProcurementOrderResponse,
    ProcurementReceiveRequest,
    ProcurementReturnRequest,
    ProcurementStateUpdate,
    PurchaseAgreementCreate,
    PurchaseAgreementItemResponse,
    PurchaseAgreementResponse,
    PurchaseAnalyticsResponse,
    RecurringPoCreateRequest,
    RecurringPoResponse,
    RecurringRunDueResponse,
    ReorderSuggestionResponse,
    UserProfile,
    VendorPricelistResponse,
    VendorPricelistUpsertRequest,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/procurement", tags=["procurement"])

PROC_ACTIONS = [
    "proc_order_create",
    "proc_order_state",
    "proc_order_approve",
    "proc_order_grn",
    "proc_order_bill",
    "proc_order_return",
    "proc_order_landed_cost",
    "proc_vendor_pricelist_upsert",
    "proc_agreement_create",
    "proc_agreement_award",
    "proc_approval_rules_upsert",
    "proc_order_chatter",
    "proc_recurring_upsert",
    "proc_recurring_run",
]

VALID_GST_RATES = [Decimal("0"), Decimal("5"), Decimal("12"), Decimal("18"), Decimal("28")]

DEFAULT_APPROVAL_TIERS = [
    {"min_amount": 50000.0, "required_role": "admin"},
    {"min_amount": 200000.0, "required_role": "owner"},
]

ALLOWED_STATE_TRANSITIONS = {
    "rfq": {"sent", "pending_approval", "confirmed", "cancelled"},
    "sent": {"pending_approval", "confirmed", "cancelled"},
    "pending_approval": {"confirmed", "cancelled"},
    "confirmed": {"partially_received", "received", "billed", "locked", "cancelled"},
    "partially_received": {"received", "billed", "locked", "cancelled"},
    "received": {"billed", "locked", "cancelled"},
    "billed": {"locked", "cancelled"},
    "locked": set(),
    "cancelled": set(),
}


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _d(value) -> Decimal:
    return Decimal(str(value or 0))


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _snap_gst_rate(rate: Decimal) -> Decimal:
    closest = min(VALID_GST_RATES, key=lambda r: abs(r - rate))
    return closest.quantize(Decimal("0.01"))


def _add_months(d_obj: date, months: int) -> date:
    month_idx = d_obj.month - 1 + months
    year = d_obj.year + month_idx // 12
    month = month_idx % 12 + 1
    day = min(d_obj.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def _advance_date(iso_date: str, frequency: str) -> str:
    try:
        dt = date.fromisoformat(iso_date[:10])
    except ValueError:
        dt = date.today()
    if frequency == "weekly":
        return (dt + timedelta(days=7)).isoformat()
    if frequency == "quarterly":
        return _add_months(dt, 3).isoformat()
    return _add_months(dt, 1).isoformat()


def _parse_date_safe(value: Optional[str]) -> Optional[date]:
    if not value:
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _insert_audit_strict(
    admin_client,
    *,
    company_id: str,
    user_id: Optional[str],
    action: str,
    entity_type: str,
    entity_id: Optional[str],
    summary: str,
    metadata: dict,
) -> dict:
    try:
        res = (
            admin_client.table("audit_logs")
            .insert(
                {
                    "company_id": company_id,
                    "user_id": user_id,
                    "action": action,
                    "entity_type": entity_type,
                    "entity_id": entity_id,
                    "summary": summary,
                    "metadata": metadata,
                }
            )
            .execute()
        )
        rows = res.data or []
        if not rows:
            raise RuntimeError("Audit insert returned no row")
        return rows[0]
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to persist procurement event ({action}): {exc}",
        ) from exc


def _fetch_proc_events(admin_client, company_id: str, limit: int = 2500) -> list[dict]:
    res = (
        admin_client.table("audit_logs")
        .select("id, action, entity_id, metadata, created_at")
        .eq("company_id", company_id)
        .in_("action", PROC_ACTIONS)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return res.data or []


def _compute_match_status(ordered: Decimal, received: Decimal, billed: Decimal) -> str:
    if received <= Decimal("0.00"):
        return "pending_receipt"
    if billed > Decimal("0.00") and ordered == received and received == billed:
        return "matched"
    if billed > Decimal("0.00") and (billed != received or received != ordered):
        return "qty_mismatch"
    if received == ordered:
        return "matched"
    return "pending_receipt"


def _load_approval_rules(events_desc: list[dict]) -> dict:
    for ev in events_desc:
        if ev["action"] == "proc_approval_rules_upsert":
            meta = ev.get("metadata") or {}
            tiers = meta.get("tiers")
            if not isinstance(tiers, list):
                tiers = DEFAULT_APPROVAL_TIERS
            return {
                "tiers": sorted(
                    [{"min_amount": float(_d(t.get("min_amount"))), "required_role": str(t.get("required_role", "admin"))} for t in tiers],
                    key=lambda x: x["min_amount"],
                ),
                "monthly_budget_cap": float(_d(meta["monthly_budget_cap"])) if meta.get("monthly_budget_cap") is not None else None,
                "warning_pct": int(meta.get("warning_pct") or 80),
            }
    return {
        "tiers": DEFAULT_APPROVAL_TIERS,
        "monthly_budget_cap": None,
        "warning_pct": 80,
    }


def _compute_month_spend(events_desc: list[dict]) -> Decimal:
    ym = date.today().strftime("%Y-%m")
    cancelled_ids = {
        str(ev.get("entity_id"))
        for ev in events_desc
        if ev["action"] == "proc_order_state" and (ev.get("metadata") or {}).get("status") == "cancelled"
    }
    total = Decimal("0.00")
    for ev in events_desc:
        if ev["action"] != "proc_order_create":
            continue
        oid = str(ev.get("entity_id") or "")
        if oid in cancelled_ids:
            continue
        ts = str(ev.get("created_at") or "")
        if ts.startswith(ym):
            total += _q2(_d((ev.get("metadata") or {}).get("grand_total")))
    return _q2(total)


def _evaluate_budget_and_approvals(
    events_desc: list[dict],
    grand_total: Decimal,
    explicit_limit: Optional[Decimal] = None,
) -> tuple[str, list[dict]]:
    rules = _load_approval_rules(events_desc)
    budget_cap = rules.get("monthly_budget_cap")
    warning_pct = int(rules.get("warning_pct") or 80)
    month_spend = _compute_month_spend(events_desc)

    budget_status = "within_budget"
    if budget_cap and budget_cap > 0:
        projected = month_spend + grand_total
        cap_dec = _d(budget_cap)
        if projected > cap_dec:
            budget_status = "exceeded"
        elif projected >= cap_dec * _d(warning_pct) / Decimal("100"):
            budget_status = "warning"

    steps: list[dict] = []
    if explicit_limit is not None and grand_total > explicit_limit:
        steps.append({"required_role": "admin", "status": "pending", "min_amount": float(explicit_limit)})
    else:
        for tier in rules.get("tiers") or []:
            if grand_total > _d(tier["min_amount"]):
                steps.append(
                    {
                        "required_role": tier["required_role"],
                        "status": "pending",
                        "min_amount": float(tier["min_amount"]),
                    }
                )
    return budget_status, steps


def _build_order_from_events(
    order_id: str,
    events_chrono: list[dict],
    supplier_map: dict[str, dict],
) -> Optional[ProcurementOrderResponse]:
    create_ev = next((e for e in events_chrono if e["action"] == "proc_order_create"), None)
    if not create_ev:
        return None
    base = create_ev.get("metadata") or {}
    supplier_id = str(base.get("supplier_id") or "")
    sup = supplier_map.get(supplier_id, {})

    status_val = str(base.get("status") or "rfq")
    approved_by_name = None
    approved_at = None
    updated_at = str(create_ev.get("created_at") or "")
    grn_history: list[dict] = []
    debit_notes: list[dict] = []
    linked_bill_ids: list[str] = []
    landed_cost_details: Optional[dict] = None
    landed_cost_total = _q2(_d(base.get("landed_cost_estimate")))
    approval_steps = [dict(s) for s in (base.get("approval_steps") or []) if isinstance(s, dict)]
    budget_status = str(base.get("budget_status") or "within_budget")

    received_by_pid: dict[str, Decimal] = {}
    returned_by_pid: dict[str, Decimal] = {}
    billed_by_pid: dict[str, Decimal] = {}
    landed_by_pid: dict[str, Decimal] = {}

    for ev in events_chrono:
        action = ev["action"]
        meta = ev.get("metadata") or {}
        ts = str(ev.get("created_at") or meta.get("created_at") or "")
        if ts:
            updated_at = ts

        if action == "proc_order_state":
            next_st = meta.get("status")
            if next_st:
                status_val = str(next_st)
        elif action == "proc_order_approve":
            approved_by_name = meta.get("approved_by_name")
            approved_at = ts
            if isinstance(meta.get("approval_steps"), list):
                approval_steps = meta["approval_steps"]
            if meta.get("status"):
                status_val = str(meta["status"])
            else:
                status_val = "confirmed"
        elif action == "proc_order_grn":
            grn_history.append(
                {
                    "grn_number": meta.get("grn_number"),
                    "received_at": ts,
                    "received_by": meta.get("received_by_name"),
                    "note": meta.get("note"),
                    "is_dropship": bool(meta.get("is_dropship", False)),
                    "items": meta.get("items") or [],
                }
            )
            for item in meta.get("items") or []:
                pid = str(item.get("product_id"))
                received_by_pid[pid] = _q2(received_by_pid.get(pid, Decimal("0.00")) + _d(item.get("receive_qty")))
            if meta.get("status"):
                status_val = str(meta["status"])
        elif action == "proc_order_bill":
            bill_id = meta.get("bill_id")
            if bill_id:
                linked_bill_ids.append(str(bill_id))
            for item in meta.get("items") or []:
                pid = str(item.get("product_id"))
                billed_by_pid[pid] = _q2(billed_by_pid.get(pid, Decimal("0.00")) + _d(item.get("billed_qty")))
            if status_val not in ("locked", "cancelled"):
                status_val = "billed"
        elif action == "proc_order_return":
            debit_notes.append(
                {
                    "debit_note_number": meta.get("debit_note_number"),
                    "returned_at": ts,
                    "returned_by": meta.get("returned_by_name"),
                    "debit_total": float(_q2(_d(meta.get("debit_total")))),
                    "note": meta.get("note"),
                    "items": meta.get("items") or [],
                }
            )
            for item in meta.get("items") or []:
                pid = str(item.get("product_id"))
                returned_by_pid[pid] = _q2(returned_by_pid.get(pid, Decimal("0.00")) + _d(item.get("return_qty")))
        elif action == "proc_order_landed_cost":
            landed_cost_details = {
                "freight": float(_q2(_d(meta.get("freight")))),
                "customs": float(_q2(_d(meta.get("customs")))),
                "handling": float(_q2(_d(meta.get("handling")))),
                "total": float(_q2(_d(meta.get("total")))),
                "allocation_method": meta.get("allocation_method") or "by_value",
                "note": meta.get("note"),
                "updated_at": ts,
            }
            landed_cost_total = _q2(_d(meta.get("total")))
            raw_alloc = meta.get("allocated_by_product") or {}
            landed_by_pid = {str(k): _q2(_d(v)) for k, v in raw_alloc.items()}

    raw_items = base.get("items") or []
    items_out: list[ProcurementOrderItemResponse] = []
    sum_ord = Decimal("0.00")
    sum_rec = Decimal("0.00")
    sum_bill = Decimal("0.00")

    for row in raw_items:
        pid = str(row["product_id"])
        ordered = _q2(_d(row["ordered_qty"]))
        received = _q2(received_by_pid.get(pid, Decimal("0.00")))
        returned = _q2(returned_by_pid.get(pid, Decimal("0.00")))
        billed = _q2(billed_by_pid.get(pid, Decimal("0.00")))
        sum_ord += ordered
        sum_rec += received
        sum_bill += billed

        items_out.append(
            ProcurementOrderItemResponse(
                product_id=pid,
                description=str(row["description"]),
                sku=row.get("sku"),
                hsn_code=row.get("hsn_code"),
                ordered_qty=float(ordered),
                received_qty=float(received),
                returned_qty=float(returned),
                billed_qty=float(billed),
                unit_price=float(_q2(_d(row["unit_price"]))),
                tax_rate=float(_q2(_d(row["tax_rate"]))),
                discount_pct=float(_q2(_d(row.get("discount_pct", 0)))),
                taxable_amount=float(_q2(_d(row["taxable_amount"]))),
                cgst_amount=float(_q2(_d(row.get("cgst_amount", 0)))),
                sgst_amount=float(_q2(_d(row.get("sgst_amount", 0)))),
                igst_amount=float(_q2(_d(row.get("igst_amount", 0)))),
                landed_cost_allocated=float(_q2(landed_by_pid.get(pid, Decimal("0.00")))),
                line_total=float(_q2(_d(row["line_total"]))),
                match_status=_compute_match_status(ordered, received, billed),
            )
        )

    overall_match = _compute_match_status(sum_ord, sum_rec, sum_bill)
    subtotal = _q2(_d(base.get("subtotal")))
    cgst_total = _q2(_d(base.get("cgst_total")))
    sgst_total = _q2(_d(base.get("sgst_total")))
    igst_total = _q2(_d(base.get("igst_total")))
    tax_total = _q2(cgst_total + sgst_total + igst_total)
    grand_total = _q2(subtotal + tax_total)

    return ProcurementOrderResponse(
        id=order_id,
        po_number=str(base.get("po_number") or f"RFQ-{order_id[:6].upper()}"),
        status=status_val,
        supplier_id=supplier_id,
        supplier_name=str(sup.get("name") or base.get("supplier_name") or "Supplier"),
        supplier_email=sup.get("email"),
        supplier_phone=sup.get("phone"),
        supplier_gstin=sup.get("gstin"),
        supplier_state_code=sup.get("state_code"),
        currency_code=str(base.get("currency_code") or "INR"),
        expected_delivery_date=base.get("expected_delivery_date"),
        payment_terms=base.get("payment_terms"),
        landed_cost_estimate=float(_q2(_d(base.get("landed_cost_estimate")))),
        landed_cost_total=float(landed_cost_total),
        subtotal=float(subtotal),
        cgst_total=float(cgst_total),
        sgst_total=float(sgst_total),
        igst_total=float(igst_total),
        tax_total=float(tax_total),
        grand_total=float(grand_total),
        notes=base.get("notes"),
        created_by_name=base.get("created_by_name"),
        approved_by_name=approved_by_name,
        approved_at=approved_at,
        agreement_id=base.get("agreement_id"),
        agreement_number=base.get("agreement_number"),
        is_dropship=bool(base.get("is_dropship", False)),
        customer_id=base.get("customer_id"),
        customer_name=base.get("customer_name"),
        dropship_address=base.get("dropship_address"),
        linked_invoice_id=base.get("linked_invoice_id"),
        budget_status=budget_status if budget_status in ("within_budget", "warning", "exceeded") else "within_budget",
        approval_steps=approval_steps,
        created_at=str(create_ev.get("created_at") or ""),
        updated_at=updated_at,
        match_status=overall_match,
        grn_history=list(reversed(grn_history)),
        debit_notes=list(reversed(debit_notes)),
        linked_bill_ids=linked_bill_ids,
        landed_cost_details=landed_cost_details,
        items=items_out,
    )


def _load_order(admin_client, company_id: str, order_id: str) -> ProcurementOrderResponse:
    events = _fetch_proc_events(admin_client, company_id)
    order_events = [e for e in reversed(events) if str(e.get("entity_id") or "") == str(order_id)]
    if not order_events:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Procurement order not found")

    sup_res = (
        admin_client.table("suppliers")
        .select("id, name, email, phone, gstin, state_code")
        .eq("company_id", company_id)
        .execute()
    )
    sup_map = {str(s["id"]): s for s in (sup_res.data or [])}
    order = _build_order_from_events(str(order_id), order_events, sup_map)
    if not order:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Procurement order not found")
    return order


def _load_vendor_pricelists(admin_client, company_id: str) -> dict[str, dict]:
    events = _fetch_proc_events(admin_client, company_id)
    latest_by_pair: dict[str, dict] = {}
    for ev in reversed(events):
        if ev["action"] != "proc_vendor_pricelist_upsert":
            continue
        meta = ev.get("metadata") or {}
        sid = str(meta.get("supplier_id") or "")
        pid = str(meta.get("product_id") or "")
        if not sid or not pid:
            continue
        key = f"{sid}::{pid}"
        latest_by_pair[key] = {
            "id": key,
            "supplier_id": sid,
            "product_id": pid,
            "unit_price": float(_q2(_d(meta.get("unit_price")))),
            "min_qty": float(_q2(_d(meta.get("min_qty", 1)))),
            "lead_time_days": int(meta.get("lead_time_days", 7)),
            "currency_code": str(meta.get("currency_code") or "INR"),
        }
    return latest_by_pair


def _create_order_internal(
    admin_client,
    company_id: str,
    current_user: UserProfile,
    payload: ProcurementOrderCreate,
    *,
    force_status: Optional[str] = None,
    agreement_number: Optional[str] = None,
) -> ProcurementOrderResponse:
    events_desc = _fetch_proc_events(admin_client, company_id)
    comp_res = (
        admin_client.table("companies")
        .select("id, state_code, tax_regime, currency_code")
        .eq("id", company_id)
        .limit(1)
        .execute()
    )
    if not comp_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    company = comp_res.data[0]
    company_state = _normalize_state(company.get("state_code"))
    tax_regime = (company.get("tax_regime") or "gst").lower()
    currency_code = payload.currency_code or company.get("currency_code") or "INR"

    sup_res = (
        admin_client.table("suppliers")
        .select("id, name, email, phone, gstin, state_code")
        .eq("id", str(payload.supplier_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not sup_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Supplier not found")
    supplier = sup_res.data[0]
    supplier_state = _normalize_state(supplier.get("state_code"))

    customer_name = None
    if payload.customer_id:
        c_res = (
            admin_client.table("customers")
            .select("name, billing_address")
            .eq("id", str(payload.customer_id))
            .eq("company_id", company_id)
            .limit(1)
            .execute()
        )
        if c_res.data:
            customer_name = c_res.data[0]["name"]

    product_ids = list({str(i.product_id) for i in payload.items})
    prod_res = (
        admin_client.table("products")
        .select("id, name, sku, hsn_code, purchase_price, gst_rate")
        .eq("company_id", company_id)
        .in_("id", product_ids)
        .execute()
    )
    prod_map = {str(p["id"]): p for p in (prod_res.data or [])}
    vpl_map = _load_vendor_pricelists(admin_client, company_id)

    subtotal = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    items_meta: list[dict] = []

    for item in payload.items:
        pid = str(item.product_id)
        prod = prod_map.get(pid)
        if not prod:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Product {pid} not found")
        vpl = vpl_map.get(f"{supplier['id']}::{pid}")
        unit_price = _q2(
            item.unit_price
            if item.unit_price is not None
            else _d(vpl["unit_price"] if vpl else prod["purchase_price"])
        )
        tax_rate = _q2(item.tax_rate if item.tax_rate is not None else _d(prod["gst_rate"]))
        disc_pct = _q2(item.discount_pct or Decimal("0.00"))
        ordered_qty = _q2(item.ordered_qty)
        net_unit = _q2(unit_price * (Decimal("1") - disc_pct / Decimal("100")))
        taxable, cgst, sgst, igst, line_total = _compute_line_tax(
            qty=ordered_qty,
            unit_cost=net_unit,
            gst_rate=tax_rate,
            company_state=company_state,
            supplier_state=supplier_state,
            tax_regime=tax_regime,
        )
        subtotal += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        items_meta.append(
            {
                "product_id": pid,
                "description": item.description or prod["name"],
                "sku": prod.get("sku"),
                "hsn_code": prod.get("hsn_code"),
                "ordered_qty": float(ordered_qty),
                "unit_price": float(unit_price),
                "tax_rate": float(tax_rate),
                "discount_pct": float(disc_pct),
                "taxable_amount": float(taxable),
                "cgst_amount": float(cgst),
                "sgst_amount": float(sgst),
                "igst_amount": float(igst),
                "line_total": float(line_total),
            }
        )

    order_id = str(uuid4())
    po_number = f"PO-{date.today().strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    grand_total = _q2(subtotal + cgst_total + sgst_total + igst_total)
    budget_status, approval_steps = _evaluate_budget_and_approvals(
        events_desc, grand_total, payload.approval_limit
    )
    initial_status = force_status or ("pending_approval" if approval_steps else "rfq")
    created_by_name = current_user.full_name or current_user.email

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_create",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"{'Dropship ' if payload.is_dropship else ''}RFQ {po_number} created for {supplier['name']} ({grand_total:.2f})",
        metadata={
            "po_number": po_number,
            "status": initial_status,
            "supplier_id": str(supplier["id"]),
            "supplier_name": supplier["name"],
            "currency_code": currency_code,
            "expected_delivery_date": payload.expected_delivery_date,
            "payment_terms": payload.payment_terms,
            "landed_cost_estimate": float(_q2(payload.landed_cost_estimate)),
            "subtotal": float(_q2(subtotal)),
            "cgst_total": float(_q2(cgst_total)),
            "sgst_total": float(_q2(sgst_total)),
            "igst_total": float(_q2(igst_total)),
            "grand_total": float(grand_total),
            "notes": payload.notes,
            "created_by_name": created_by_name,
            "agreement_id": str(payload.agreement_id) if payload.agreement_id else None,
            "agreement_number": agreement_number,
            "is_dropship": bool(payload.is_dropship),
            "customer_id": str(payload.customer_id) if payload.customer_id else None,
            "customer_name": customer_name,
            "dropship_address": payload.dropship_address,
            "linked_invoice_id": str(payload.linked_invoice_id) if payload.linked_invoice_id else None,
            "budget_status": budget_status,
            "approval_steps": approval_steps,
            "items": items_meta,
        },
    )
    return _load_order(admin_client, company_id, order_id)


# =========================================================
# Stage 15 RFQ -> PO Lifecycle Endpoints
# =========================================================


@router.get("/orders", response_model=list[ProcurementOrderResponse])
def list_procurement_orders(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_proc_events(admin_client, company_id)

    sup_res = (
        admin_client.table("suppliers")
        .select("id, name, email, phone, gstin, state_code")
        .eq("company_id", company_id)
        .execute()
    )
    sup_map = {str(s["id"]): s for s in (sup_res.data or [])}

    events_by_oid: dict[str, list[dict]] = {}
    for ev in reversed(events):
        if not ev["action"].startswith("proc_order_"):
            continue
        eid = str(ev.get("entity_id") or "")
        if eid:
            events_by_oid.setdefault(eid, []).append(ev)

    orders: list[ProcurementOrderResponse] = []
    for oid, evs in events_by_oid.items():
        built = _build_order_from_events(oid, evs, sup_map)
        if built:
            orders.append(built)

    orders.sort(key=lambda o: o.created_at, reverse=True)
    if status_filter and status_filter.lower() != "all":
        target = status_filter.lower().strip()
        if target == "approved":
            orders = [o for o in orders if o.approved_at or o.status in ("confirmed", "partially_received", "received", "billed", "locked")]
        else:
            orders = [o for o in orders if o.status == target]
    return orders


@router.post("/orders", response_model=ProcurementOrderResponse, status_code=status.HTTP_201_CREATED)
def create_procurement_order(
    payload: ProcurementOrderCreate,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    return _create_order_internal(admin_client, current_user.company_id, current_user, payload)


@router.patch("/orders/{order_id}/state", response_model=ProcurementOrderResponse)
def update_procurement_state(
    order_id: str,
    payload: ProcurementStateUpdate,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    order = _load_order(admin_client, company_id, order_id)
    allowed = ALLOWED_STATE_TRANSITIONS.get(order.status, set())
    if payload.status not in allowed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot transition order from '{order.status}' to '{payload.status}'",
        )
    if payload.status == "confirmed" and order.status == "pending_approval" and current_user.role not in ("owner", "admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner or admin approval is required for this order",
        )
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_state",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"Order {order.po_number} moved {order.status} -> {payload.status}",
        metadata={
            "status": payload.status,
            "note": payload.note,
            "by_name": current_user.full_name or current_user.email,
            "created_at": _now_iso(),
        },
    )
    return _load_order(admin_client, company_id, order_id)


@router.post("/orders/{order_id}/approve", response_model=ProcurementOrderResponse)
def approve_procurement_order(
    order_id: str,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    order = _load_order(admin_client, company_id, order_id)
    if order.status in ("locked", "cancelled"):
        raise HTTPException(status_code=400, detail=f"Cannot approve order in '{order.status}' state")

    approver = current_user.full_name or current_user.email
    now_iso = _now_iso()
    steps = [dict(s) for s in (order.approval_steps or [])]
    pending_idx = next((i for i, s in enumerate(steps) if s.get("status") != "approved"), None)

    if pending_idx is not None:
        req_role = steps[pending_idx].get("required_role", "admin")
        if req_role == "owner" and current_user.role != "owner":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Owner approval is required for this tier",
            )
        steps[pending_idx]["status"] = "approved"
        steps[pending_idx]["approved_by"] = approver
        steps[pending_idx]["approved_at"] = now_iso
        # Owner approval also satisfies any lower admin steps still pending if needed
        still_pending = any(s.get("status") != "approved" for s in steps)
        next_status = "pending_approval" if still_pending else "confirmed"
    else:
        next_status = "confirmed"

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_approve",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"Order {order.po_number} step approved by {approver} -> {next_status}",
        metadata={
            "approved_by_name": approver,
            "approval_steps": steps,
            "status": next_status,
            "created_at": now_iso,
        },
    )
    return _load_order(admin_client, company_id, order_id)


@router.post("/orders/{order_id}/receive", response_model=ProcurementOrderResponse)
def receive_procurement_goods(
    order_id: str,
    payload: ProcurementReceiveRequest,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    order = _load_order(admin_client, company_id, order_id)
    if order.status in ("rfq", "sent", "pending_approval", "locked", "cancelled"):
        raise HTTPException(
            status_code=400,
            detail=f"Confirm PO before receiving goods (current status: '{order.status}')",
        )

    items_by_pid = {i.product_id: i for i in order.items}
    qty_by_pid: dict[str, Decimal] = {}
    grn_items: list[dict] = []

    for req_item in payload.items:
        pid = str(req_item.product_id)
        line = items_by_pid.get(pid)
        if not line:
            raise HTTPException(status_code=400, detail=f"Product {pid} is not part of order {order.po_number}")
        remaining = _q2(_d(line.ordered_qty) - _d(line.received_qty))
        rec_qty = _q2(req_item.receive_qty)
        if rec_qty > remaining:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot receive {rec_qty} of '{line.description}': only {remaining} remaining",
            )
        qty_by_pid[pid] = _q2(qty_by_pid.get(pid, Decimal("0.00")) + rec_qty)
        grn_items.append(
            {
                "product_id": pid,
                "description": line.description,
                "receive_qty": float(rec_qty),
                "lot_note": req_item.lot_note,
            }
        )

    grn_number = f"GRN-{date.today().strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    # Dropshipping bypasses warehouse stock increment
    if not order.is_dropship:
        _adjust_stock(
            admin_client,
            company_id,
            qty_by_pid,
            "add",
            movement_type="purchase",
            reference_type="procurement_order",
            reference_id=order_id,
            reason=f"{grn_number} ({order.po_number})" + (f" — {payload.note}" if payload.note else ""),
            created_by=current_user.id,
        )

    all_received = all(
        _q2(_d(line.received_qty) + qty_by_pid.get(line.product_id, Decimal("0.00"))) >= _d(line.ordered_qty)
        for line in order.items
    )
    next_status = "received" if all_received else "partially_received"
    if order.status == "billed":
        next_status = "billed"

    summary_prefix = "Dropship delivery confirmed" if order.is_dropship else "Goods received"
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_grn",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"{summary_prefix} ({grn_number}) for {order.po_number}",
        metadata={
            "grn_number": grn_number,
            "received_by_name": current_user.full_name or current_user.email,
            "status": next_status,
            "is_dropship": order.is_dropship,
            "note": payload.note or (f"Delivered directly to {order.customer_name or 'customer'}" if order.is_dropship else None),
            "items": grn_items,
            "created_at": _now_iso(),
        },
    )
    return _load_order(admin_client, company_id, order_id)


@router.post("/orders/{order_id}/create-bill", response_model=ProcurementOrderResponse)
def create_vendor_bill_from_po(
    order_id: str,
    payload: ProcurementCreateBillRequest,
    current_user: UserProfile = Depends(require_roles("accountant", "inventory_manager", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    order = _load_order(admin_client, company_id, order_id)
    if order.status in ("rfq", "sent", "pending_approval", "cancelled", "locked"):
        raise HTTPException(status_code=400, detail=f"Cannot create Vendor Bill while order is '{order.status}'")

    bill_items_to_bill: list[dict] = []
    billed_meta: list[dict] = []
    subtotal = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")

    for line in order.items:
        target_qty = _d(line.received_qty) if line.received_qty > 0 else _d(line.ordered_qty)
        qty_to_bill = max(_q2(target_qty - _d(line.billed_qty)), Decimal("0.00"))
        if qty_to_bill <= Decimal("0.00"):
            continue
        snapped_rate = _snap_gst_rate(_d(line.tax_rate))
        net_unit = _q2(_d(line.unit_price) * (Decimal("1") - _d(line.discount_pct) / Decimal("100")))
        taxable = _q2(qty_to_bill * net_unit)
        total_tax = _q2(taxable * snapped_rate / Decimal("100"))
        if _d(order.igst_total) > Decimal("0.00"):
            cgst, sgst, igst = Decimal("0.00"), Decimal("0.00"), total_tax
        else:
            cgst = _q2(total_tax / Decimal("2"))
            sgst = total_tax - cgst
            igst = Decimal("0.00")
        lt = _q2(taxable + cgst + sgst + igst)
        subtotal += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        bill_items_to_bill.append(
            {
                "company_id": company_id,
                "product_id": line.product_id,
                "description": line.description,
                "hsn_code": line.hsn_code,
                "qty": float(qty_to_bill),
                "unit_cost": float(net_unit),
                "gst_rate": float(snapped_rate),
                "taxable_amount": float(taxable),
                "cgst_amount": float(cgst),
                "sgst_amount": float(sgst),
                "igst_amount": float(igst),
                "line_total": float(lt),
            }
        )
        billed_meta.append({"product_id": line.product_id, "billed_qty": float(qty_to_bill)})

    if not bill_items_to_bill:
        raise HTTPException(status_code=400, detail="All received/ordered quantities are already billed")

    b_date = payload.bill_date or date.today()
    bill_number = payload.bill_number or f"BILL-{order.po_number}-{secrets.token_hex(1).upper()}"
    grand_total = _q2(subtotal + cgst_total + sgst_total + igst_total)
    bill_notes = payload.notes or f"Generated from PO {order.po_number}"

    bill_row = None
    for attempt in range(3):
        candidate = bill_number if attempt == 0 else f"{bill_number}-{secrets.token_hex(1).upper()}"
        try:
            res = (
                admin_client.table("purchase_bills")
                .insert(
                    {
                        "company_id": company_id,
                        "supplier_id": order.supplier_id,
                        "bill_number": candidate,
                        "bill_date": b_date.isoformat(),
                        "status": "received",
                        "subtotal": float(_q2(subtotal)),
                        "cgst_total": float(_q2(cgst_total)),
                        "sgst_total": float(_q2(sgst_total)),
                        "igst_total": float(_q2(igst_total)),
                        "grand_total": float(grand_total),
                        "notes": bill_notes,
                    }
                )
                .execute()
            )
            if res.data:
                bill_row = res.data[0]
                break
        except Exception as exc:
            if _is_unique_violation(exc) and attempt < 2:
                continue
            raise HTTPException(status_code=500, detail=f"Failed to create vendor bill: {exc}") from exc

    bill_id = str(bill_row["id"])
    try:
        admin_client.table("purchase_bill_items").insert(
            [{**row, "bill_id": bill_id} for row in bill_items_to_bill]
        ).execute()
    except Exception as exc:
        try:
            admin_client.table("purchase_bills").delete().eq("id", bill_id).execute()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail=f"Failed to save vendor bill lines: {exc}") from exc

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_bill",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"Vendor bill {bill_row['bill_number']} created from {order.po_number} ({grand_total:.2f})",
        metadata={
            "bill_id": bill_id,
            "bill_number": bill_row["bill_number"],
            "grand_total": float(grand_total),
            "items": billed_meta,
            "created_at": _now_iso(),
        },
    )
    return _load_order(admin_client, company_id, order_id)


@router.post("/orders/{order_id}/return", response_model=ProcurementOrderResponse)
def return_procurement_goods(
    order_id: str,
    payload: ProcurementReturnRequest,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    order = _load_order(admin_client, company_id, order_id)
    items_by_pid = {i.product_id: i for i in order.items}
    qty_by_pid: dict[str, Decimal] = {}
    return_items: list[dict] = []
    debit_total = Decimal("0.00")

    for req_item in payload.items:
        pid = str(req_item.product_id)
        line = items_by_pid.get(pid)
        if not line:
            raise HTTPException(status_code=400, detail=f"Product {pid} not in PO {order.po_number}")
        max_ret = max(_q2(_d(line.received_qty) - _d(line.returned_qty)), Decimal("0.00"))
        ret_qty = _q2(req_item.return_qty)
        if ret_qty > max_ret:
            raise HTTPException(status_code=400, detail=f"Cannot return {ret_qty}: only {max_ret} returnable")
        qty_by_pid[pid] = _q2(qty_by_pid.get(pid, Decimal("0.00")) + ret_qty)
        ratio = ret_qty / _d(line.ordered_qty) if line.ordered_qty > 0 else Decimal("0")
        line_debit = _q2(_d(line.line_total) * ratio)
        debit_total += line_debit
        return_items.append(
            {
                "product_id": pid,
                "description": line.description,
                "return_qty": float(ret_qty),
                "debit_amount": float(line_debit),
                "reason": req_item.reason,
            }
        )

    dn_number = f"DN-{date.today().strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    if not order.is_dropship:
        _adjust_stock(
            admin_client,
            company_id,
            qty_by_pid,
            "deduct",
            movement_type="return",
            reference_type="procurement_order",
            reference_id=order_id,
            reason=f"{dn_number} ({order.po_number})" + (f" — {payload.note}" if payload.note else ""),
            created_by=current_user.id,
        )

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_return",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"Debit Note {dn_number} issued for {order.po_number} ({_q2(debit_total):.2f})",
        metadata={
            "debit_note_number": dn_number,
            "returned_by_name": current_user.full_name or current_user.email,
            "debit_total": float(_q2(debit_total)),
            "note": payload.note,
            "items": return_items,
            "created_at": _now_iso(),
        },
    )
    return _load_order(admin_client, company_id, order_id)


@router.post("/orders/{order_id}/landed-costs", response_model=ProcurementOrderResponse)
def allocate_landed_costs(
    order_id: str,
    payload: ProcurementLandedCostRequest,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    order = _load_order(admin_client, company_id, order_id)
    total = _q2(payload.freight + payload.customs + payload.handling)
    weights = [
        _d(i.ordered_qty) if payload.allocation_method == "by_qty" else _d(i.taxable_amount)
        for i in order.items
    ]
    total_weight = sum(weights, Decimal("0.00"))
    allocated_by_product: dict[str, float] = {}
    running = Decimal("0.00")
    for idx, line in enumerate(order.items):
        if total <= Decimal("0.00") or total_weight <= Decimal("0.00"):
            share = Decimal("0.00")
        elif idx == len(order.items) - 1:
            share = max(_q2(total - running), Decimal("0.00"))
        else:
            share = _q2(total * weights[idx] / total_weight)
        running += share
        allocated_by_product[line.product_id] = float(share)

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_landed_cost",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"Landed costs ({total:.2f}, {payload.allocation_method}) allocated on {order.po_number}",
        metadata={
            "freight": float(_q2(payload.freight)),
            "customs": float(_q2(payload.customs)),
            "handling": float(_q2(payload.handling)),
            "total": float(total),
            "allocation_method": payload.allocation_method,
            "note": payload.note,
            "allocated_by_product": allocated_by_product,
            "created_at": _now_iso(),
        },
    )
    return _load_order(admin_client, company_id, order_id)


# =========================================================
# Stage 15.1: Agreements (Blanket Orders & Call for Tenders)
# =========================================================


def _load_agreements(admin_client, company_id: str) -> list[PurchaseAgreementResponse]:
    events = _fetch_proc_events(admin_client, company_id)
    sup_res = admin_client.table("suppliers").select("id, name").eq("company_id", company_id).execute()
    sup_map = {str(s["id"]): s["name"] for s in (sup_res.data or [])}

    # Gather linked orders per agreement_id
    linked_orders_by_ag: dict[str, list[dict]] = {}
    ordered_qty_by_ag_pid: dict[str, dict[str, Decimal]] = {}
    award_by_ag: dict[str, dict] = {}
    for ev in reversed(events):
        meta = ev.get("metadata") or {}
        if ev["action"] == "proc_order_create" and meta.get("agreement_id"):
            ag_id = str(meta["agreement_id"])
            linked_orders_by_ag.setdefault(ag_id, []).append(ev)
            qty_map = ordered_qty_by_ag_pid.setdefault(ag_id, {})
            for item in meta.get("items") or []:
                pid = str(item.get("product_id"))
                qty_map[pid] = _q2(qty_map.get(pid, Decimal("0.00")) + _d(item.get("ordered_qty")))
        elif ev["action"] == "proc_agreement_award" and ev.get("entity_id"):
            award_by_ag[str(ev["entity_id"])] = meta

    agreements: list[PurchaseAgreementResponse] = []
    for ev in events:
        if ev["action"] != "proc_agreement_create":
            continue
        ag_id = str(ev["entity_id"])
        meta = ev.get("metadata") or {}
        qty_map = ordered_qty_by_ag_pid.get(ag_id, {})
        award = award_by_ag.get(ag_id, {})
        linked = linked_orders_by_ag.get(ag_id, [])

        items_out = []
        for row in meta.get("items") or []:
            pid = str(row["product_id"])
            t_qty = _q2(_d(row["target_qty"]))
            o_qty = _q2(qty_map.get(pid, Decimal("0.00")))
            items_out.append(
                PurchaseAgreementItemResponse(
                    product_id=pid,
                    description=str(row.get("description") or pid),
                    target_qty=float(t_qty),
                    ordered_qty=float(o_qty),
                    remaining_qty=float(max(_q2(t_qty - o_qty), Decimal("0.00"))),
                    unit_price=float(_q2(_d(row["unit_price"]))),
                    tax_rate=float(_q2(_d(row.get("tax_rate", 18)))),
                )
            )

        agreements.append(
            PurchaseAgreementResponse(
                id=ag_id,
                agreement_number=str(meta.get("agreement_number") or ag_id[:8].upper()),
                agreement_type=meta.get("agreement_type", "blanket"),
                title=str(meta.get("title") or "Agreement"),
                status="awarded" if award.get("winning_order_id") else str(meta.get("status") or "open"),
                supplier_id=meta.get("supplier_id"),
                supplier_name=sup_map.get(str(meta.get("supplier_id") or "")),
                valid_from=meta.get("valid_from"),
                valid_until=meta.get("valid_until"),
                payment_terms=meta.get("payment_terms"),
                notes=meta.get("notes"),
                winning_order_id=award.get("winning_order_id"),
                linked_order_ids=[str(o["entity_id"]) for o in linked if o.get("entity_id")],
                created_at=str(ev.get("created_at") or ""),
                items=items_out,
            )
        )
    return agreements


@router.get("/agreements", response_model=list[PurchaseAgreementResponse])
def list_purchase_agreements(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    return _load_agreements(admin_client, current_user.company_id)


@router.post("/agreements", response_model=PurchaseAgreementResponse, status_code=status.HTTP_201_CREATED)
def create_purchase_agreement(
    payload: PurchaseAgreementCreate,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    pids = list({str(i.product_id) for i in payload.items})
    prod_res = admin_client.table("products").select("id, name").eq("company_id", company_id).in_("id", pids).execute()
    prod_map = {str(p["id"]): p["name"] for p in (prod_res.data or [])}

    ag_id = str(uuid4())
    prefix = "BO" if payload.agreement_type == "blanket" else "TND"
    ag_num = f"{prefix}-{date.today().strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    items_meta = [
        {
            "product_id": str(i.product_id),
            "description": prod_map.get(str(i.product_id), "Product"),
            "target_qty": float(_q2(i.target_qty)),
            "unit_price": float(_q2(i.unit_price)),
            "tax_rate": float(_q2(i.tax_rate)),
        }
        for i in payload.items
    ]
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_agreement_create",
        entity_type="purchase_agreement",
        entity_id=ag_id,
        summary=f"{payload.agreement_type.title()} {ag_num}: {payload.title}",
        metadata={
            "agreement_number": ag_num,
            "agreement_type": payload.agreement_type,
            "title": payload.title,
            "status": "open",
            "supplier_id": str(payload.supplier_id) if payload.supplier_id else None,
            "valid_from": payload.valid_from,
            "valid_until": payload.valid_until,
            "payment_terms": payload.payment_terms,
            "notes": payload.notes,
            "items": items_meta,
        },
    )
    return next(a for a in _load_agreements(admin_client, company_id) if a.id == ag_id)


@router.get("/agreements/{agreement_id}/compare", response_model=AgreementCompareResponse)
def compare_tender_quotes(agreement_id: str, current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    ag = next((a for a in _load_agreements(admin_client, company_id) if a.id == agreement_id), None)
    if not ag:
        raise HTTPException(status_code=404, detail="Agreement not found")

    sup_res = admin_client.table("suppliers").select("id, name, email, phone, gstin, state_code").eq("company_id", company_id).execute()
    sup_map = {str(s["id"]): s for s in (sup_res.data or [])}
    events = _fetch_proc_events(admin_client, company_id)

    quotes = []
    best_price_oid = None
    best_price = None
    fastest_oid = None
    fastest_date = None

    for oid in ag.linked_order_ids:
        oevs = [e for e in reversed(events) if str(e.get("entity_id") or "") == oid]
        ord_obj = _build_order_from_events(oid, oevs, sup_map)
        if not ord_obj or ord_obj.status == "cancelled":
            continue
        quotes.append(
            {
                "order_id": ord_obj.id,
                "po_number": ord_obj.po_number,
                "supplier_id": ord_obj.supplier_id,
                "supplier_name": ord_obj.supplier_name,
                "status": ord_obj.status,
                "grand_total": ord_obj.grand_total,
                "expected_delivery_date": ord_obj.expected_delivery_date,
                "payment_terms": ord_obj.payment_terms,
                "items": [{"product_id": i.product_id, "description": i.description, "unit_price": i.unit_price, "ordered_qty": i.ordered_qty} for i in ord_obj.items],
            }
        )
        if best_price is None or ord_obj.grand_total < best_price:
            best_price = ord_obj.grand_total
            best_price_oid = ord_obj.id
        exp_dt = _parse_date_safe(ord_obj.expected_delivery_date)
        if exp_dt and (fastest_date is None or exp_dt < fastest_date):
            fastest_date = exp_dt
            fastest_oid = ord_obj.id

    return AgreementCompareResponse(
        agreement_id=ag.id,
        agreement_number=ag.agreement_number,
        title=ag.title,
        best_price_order_id=best_price_oid,
        fastest_delivery_order_id=fastest_oid,
        quotes=quotes,
    )


@router.post("/agreements/{agreement_id}/create-po", response_model=ProcurementOrderResponse)
def create_po_from_agreement(
    agreement_id: str,
    payload: AgreementCreatePoRequest,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    ag = next((a for a in _load_agreements(admin_client, company_id) if a.id == agreement_id), None)
    if not ag:
        raise HTTPException(status_code=404, detail="Agreement not found")

    if ag.agreement_type == "tender" and payload.winning_order_id:
        win_id = str(payload.winning_order_id)
        if win_id not in ag.linked_order_ids:
            raise HTTPException(status_code=400, detail="Selected RFQ does not belong to this tender")
        _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            action="proc_order_state",
            entity_type="procurement_order",
            entity_id=win_id,
            summary=f"Tender {ag.agreement_number} awarded to {win_id}",
            metadata={"status": "confirmed", "by_name": current_user.full_name or current_user.email, "created_at": _now_iso()},
        )
        for other_id in ag.linked_order_ids:
            if other_id != win_id:
                _insert_audit_strict(
                    admin_client,
                    company_id=company_id,
                    user_id=current_user.id,
                    action="proc_order_state",
                    entity_type="procurement_order",
                    entity_id=other_id,
                    summary=f"Competing RFQ cancelled after tender {ag.agreement_number} award",
                    metadata={"status": "cancelled", "by_name": current_user.full_name or current_user.email, "created_at": _now_iso()},
                )
        _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            action="proc_agreement_award",
            entity_type="purchase_agreement",
            entity_id=agreement_id,
            summary=f"Tender {ag.agreement_number} awarded",
            metadata={"winning_order_id": win_id, "created_at": _now_iso()},
        )
        return _load_order(admin_client, company_id, win_id)

    # Blanket order allocation
    sup_id = str(payload.supplier_id) if payload.supplier_id else ag.supplier_id
    if not sup_id:
        raise HTTPException(status_code=400, detail="Supplier is required to create a PO from this agreement")
    items_payload = []
    for item in ag.items:
        req_qty = _q2(_d(payload.quantities.get(item.product_id, item.remaining_qty)))
        if req_qty <= Decimal("0.00"):
            continue
        if ag.agreement_type == "blanket" and req_qty > _d(item.remaining_qty):
            raise HTTPException(
                status_code=400,
                detail=f"Qty {req_qty} exceeds remaining blanket qty ({item.remaining_qty}) for {item.description}",
            )
        items_payload.append(
            {
                "product_id": item.product_id,
                "description": item.description,
                "ordered_qty": req_qty,
                "unit_price": _d(item.unit_price),
                "tax_rate": _d(item.tax_rate),
            }
        )
    if not items_payload:
        raise HTTPException(status_code=400, detail="No remaining quantities to order from agreement")

    order_req = ProcurementOrderCreate(
        supplier_id=sup_id,
        agreement_id=agreement_id,
        expected_delivery_date=payload.expected_delivery_date,
        payment_terms=ag.payment_terms,
        notes=payload.notes or f"From {ag.agreement_type} {ag.agreement_number}",
        items=items_payload,
    )
    return _create_order_internal(
        admin_client,
        company_id,
        current_user,
        order_req,
        force_status="confirmed" if ag.agreement_type == "blanket" else "rfq",
        agreement_number=ag.agreement_number,
    )


# =========================================================
# Stage 15.1: Multi-Step Approval Rules & Budget Cap
# =========================================================


@router.get("/approval-rules", response_model=ApprovalRulesResponse)
def get_approval_rules(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events = _fetch_proc_events(admin_client, current_user.company_id)
    rules = _load_approval_rules(events)
    month_spend = float(_compute_month_spend(events))
    cap = rules.get("monthly_budget_cap")
    used_pct = round((month_spend / cap) * 100, 1) if cap and cap > 0 else None
    return ApprovalRulesResponse(
        tiers=rules["tiers"],
        monthly_budget_cap=cap,
        warning_pct=rules["warning_pct"],
        this_month_spend=month_spend,
        budget_used_pct=used_pct,
    )


@router.post("/approval-rules", response_model=ApprovalRulesResponse)
def save_approval_rules(
    payload: ApprovalRulesUpsertRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    tiers_clean = sorted(
        [{"min_amount": float(_q2(t.min_amount)), "required_role": t.required_role} for t in payload.tiers],
        key=lambda x: x["min_amount"],
    )
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_approval_rules_upsert",
        entity_type="procurement_config",
        entity_id=None,
        summary="Procurement approval tiers & monthly budget updated",
        metadata={
            "tiers": tiers_clean,
            "monthly_budget_cap": float(_q2(payload.monthly_budget_cap)) if payload.monthly_budget_cap is not None else None,
            "warning_pct": payload.warning_pct,
        },
    )
    return get_approval_rules(current_user)


# =========================================================
# Stage 15.1: PO Chatter & Bill Attachments
# =========================================================


@router.get("/orders/{order_id}/chatter", response_model=list[ChatterEntryResponse])
def get_order_chatter(order_id: str, current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    res = (
        admin_client.table("audit_logs")
        .select("id, action, summary, metadata, created_at")
        .eq("company_id", company_id)
        .eq("entity_id", order_id)
        .order("created_at", desc=True)
        .limit(100)
        .execute()
    )
    entries: list[ChatterEntryResponse] = []
    for row in res.data or []:
        meta = row.get("metadata") or {}
        if row["action"] == "proc_order_chatter":
            entries.append(
                ChatterEntryResponse(
                    id=str(row["id"]),
                    entry_type=str(meta.get("entry_type") or "note"),
                    message=str(meta.get("message") or row.get("summary") or ""),
                    author_name=meta.get("author_name"),
                    attachment=meta.get("attachment"),
                    created_at=str(row.get("created_at") or ""),
                )
            )
        else:
            entries.append(
                ChatterEntryResponse(
                    id=str(row["id"]),
                    entry_type="activity",
                    message=str(row.get("summary") or row["action"]),
                    author_name=meta.get("by_name") or meta.get("approved_by_name") or meta.get("received_by_name") or meta.get("created_by_name"),
                    attachment=None,
                    created_at=str(row.get("created_at") or ""),
                )
            )
    return entries


@router.post("/orders/{order_id}/chatter", response_model=ChatterEntryResponse, status_code=status.HTTP_201_CREATED)
def post_order_chatter(
    order_id: str,
    payload: ChatterPostRequest,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    _load_order(admin_client, company_id, order_id)
    author = current_user.full_name or current_user.email
    att_dict = payload.attachment.model_dump() if payload.attachment else None
    row = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_chatter",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=payload.message[:180],
        metadata={
            "entry_type": payload.entry_type,
            "message": payload.message,
            "author_name": author,
            "attachment": att_dict,
            "created_at": _now_iso(),
        },
    )
    return ChatterEntryResponse(
        id=str(row["id"]),
        entry_type=payload.entry_type,
        message=payload.message,
        author_name=author,
        attachment=att_dict,
        created_at=str(row.get("created_at") or _now_iso()),
    )


# =========================================================
# Stage 15.1: Purchase Analytics & Vendor Performance
# =========================================================


@router.get("/analytics", response_model=PurchaseAnalyticsResponse)
def get_purchase_analytics(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events = _fetch_proc_events(admin_client, company_id)
    rules = _load_approval_rules(events)
    vpl_map = _load_vendor_pricelists(admin_client, company_id)

    sup_res = admin_client.table("suppliers").select("id, name, email, phone, gstin, state_code").eq("company_id", company_id).execute()
    sup_map = {str(s["id"]): s for s in (sup_res.data or [])}

    events_by_oid: dict[str, list[dict]] = {}
    for ev in reversed(events):
        if not ev["action"].startswith("proc_order_"):
            continue
        eid = str(ev.get("entity_id") or "")
        if eid:
            events_by_oid.setdefault(eid, []).append(ev)

    total_spend = Decimal("0.00")
    this_month_spend = Decimal("0.00")
    this_ym = date.today().strftime("%Y-%m")
    monthly: dict[str, dict] = {}
    sup_stats: dict[str, dict] = {}
    prod_stats: dict[str, dict] = {}
    cat_stats: dict[str, Decimal] = {}
    variances: list[dict] = []

    on_time_hits = 0
    on_time_total = 0
    lead_days_all: list[int] = []
    active_orders = 0

    for oid, evs in events_by_oid.items():
        ord_obj = _build_order_from_events(oid, evs, sup_map)
        if not ord_obj or ord_obj.status == "cancelled":
            continue
        active_orders += 1
        gt = _q2(_d(ord_obj.grand_total))
        total_spend += gt
        ym = ord_obj.created_at[:7]
        if ym == this_ym:
            this_month_spend += gt
        m_entry = monthly.setdefault(ym, {"month": ym, "spend": 0.0, "order_count": 0})
        m_entry["spend"] = float(_q2(_d(m_entry["spend"]) + gt))
        m_entry["order_count"] += 1

        s_entry = sup_stats.setdefault(
            ord_obj.supplier_id,
            {"supplier_id": ord_obj.supplier_id, "supplier_name": ord_obj.supplier_name, "spend": 0.0, "order_count": 0, "on_time": 0, "delivered": 0, "leads": []},
        )
        s_entry["spend"] = float(_q2(_d(s_entry["spend"]) + gt))
        s_entry["order_count"] += 1

        # Delivery timing metrics
        if ord_obj.grn_history:
            first_grn_dt = _parse_date_safe(ord_obj.grn_history[-1].get("received_at"))
            created_dt = _parse_date_safe(ord_obj.created_at)
            exp_dt = _parse_date_safe(ord_obj.expected_delivery_date)
            if first_grn_dt and created_dt:
                days = max(0, (first_grn_dt - created_dt).days)
                lead_days_all.append(days)
                s_entry["leads"].append(days)
            if first_grn_dt and exp_dt:
                on_time_total += 1
                s_entry["delivered"] += 1
                if first_grn_dt <= exp_dt:
                    on_time_hits += 1
                    s_entry["on_time"] += 1

        for item in ord_obj.items:
            p_entry = prod_stats.setdefault(
                item.product_id,
                {"product_id": item.product_id, "description": item.description, "qty": 0.0, "spend": 0.0},
            )
            p_entry["qty"] = float(_q2(_d(p_entry["qty"]) + _d(item.ordered_qty)))
            p_entry["spend"] = float(_q2(_d(p_entry["spend"]) + _d(item.line_total)))

            cat_key = f"HSN {item.hsn_code[:4]}" if item.hsn_code else "General"
            cat_stats[cat_key] = _q2(cat_stats.get(cat_key, Decimal("0.00")) + _d(item.line_total))

            vpl = vpl_map.get(f"{ord_obj.supplier_id}::{item.product_id}")
            if vpl and vpl["unit_price"] > 0 and item.unit_price != vpl["unit_price"]:
                diff = float(_q2(_d(item.unit_price) - _d(vpl["unit_price"])))
                variances.append(
                    {
                        "po_number": ord_obj.po_number,
                        "product": item.description,
                        "supplier": ord_obj.supplier_name,
                        "po_price": item.unit_price,
                        "pricelist_price": vpl["unit_price"],
                        "variance": diff,
                    }
                )

    top_suppliers = [
        {
            "supplier_id": s["supplier_id"],
            "supplier_name": s["supplier_name"],
            "spend": s["spend"],
            "order_count": s["order_count"],
            "on_time_pct": round((s["on_time"] / s["delivered"]) * 100, 1) if s["delivered"] > 0 else None,
            "avg_lead_time_days": round(sum(s["leads"]) / len(s["leads"]), 1) if s["leads"] else None,
        }
        for s in sorted(sup_stats.values(), key=lambda x: x["spend"], reverse=True)[:10]
    ]

    cap = rules.get("monthly_budget_cap")
    budget_used_pct = round((float(this_month_spend) / cap) * 100, 1) if cap and cap > 0 else None

    return PurchaseAnalyticsResponse(
        total_spend=float(_q2(total_spend)),
        this_month_spend=float(_q2(this_month_spend)),
        monthly_budget_cap=cap,
        budget_used_pct=budget_used_pct,
        total_orders=active_orders,
        on_time_delivery_pct=round((on_time_hits / on_time_total) * 100, 1) if on_time_total > 0 else None,
        avg_lead_time_days=round(sum(lead_days_all) / len(lead_days_all), 1) if lead_days_all else None,
        monthly_spend=sorted(monthly.values(), key=lambda x: x["month"]),
        top_suppliers=top_suppliers,
        top_products=sorted(prod_stats.values(), key=lambda x: x["spend"], reverse=True)[:10],
        category_spend=[{"category": k, "spend": float(v)} for k, v in sorted(cat_stats.items(), key=lambda kv: kv[1], reverse=True)],
        price_variances=variances[:20],
    )


# =========================================================
# Stage 15.1: Scheduled / Recurring POs
# =========================================================


def _load_recurring_templates(admin_client, company_id: str) -> list[RecurringPoResponse]:
    events = _fetch_proc_events(admin_client, company_id)
    sup_res = admin_client.table("suppliers").select("id, name").eq("company_id", company_id).execute()
    sup_map = {str(s["id"]): s["name"] for s in (sup_res.data or [])}

    latest_tpl: dict[str, dict] = {}
    run_counts: dict[str, int] = {}
    last_run_by_tpl: dict[str, str] = {}

    for ev in reversed(events):
        meta = ev.get("metadata") or {}
        if ev["action"] == "proc_recurring_upsert" and ev.get("entity_id"):
            tid = str(ev["entity_id"])
            latest_tpl[tid] = meta
        elif ev["action"] == "proc_recurring_run" and ev.get("entity_id"):
            tid = str(ev["entity_id"])
            run_counts[tid] = run_counts.get(tid, 0) + 1
            last_run_by_tpl[tid] = str(meta.get("scheduled_date") or ev.get("created_at") or "")[:10]

    out: list[RecurringPoResponse] = []
    for tid, meta in latest_tpl.items():
        next_dt = str(meta.get("next_run_date") or date.today().isoformat())
        last_dt = last_run_by_tpl.get(tid)
        out.append(
            RecurringPoResponse(
                id=tid,
                name=str(meta.get("name") or "Recurring PO"),
                supplier_id=str(meta.get("supplier_id") or ""),
                supplier_name=sup_map.get(str(meta.get("supplier_id") or "")),
                frequency=meta.get("frequency", "monthly"),
                next_run_date=next_dt,
                last_run_date=last_dt,
                payment_terms=meta.get("payment_terms"),
                notes=meta.get("notes"),
                active=bool(meta.get("active", True)),
                created_count=run_counts.get(tid, 0),
                items=meta.get("items") or [],
            )
        )
    return out


@router.get("/recurring", response_model=list[RecurringPoResponse])
def list_recurring_pos(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    return _load_recurring_templates(admin_client, current_user.company_id)


@router.post("/recurring", response_model=RecurringPoResponse, status_code=status.HTTP_201_CREATED)
def upsert_recurring_po(
    payload: RecurringPoCreateRequest,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    tid = str(payload.id) if payload.id else str(uuid4())
    items_clean = [
        {
            "product_id": str(i.product_id),
            "description": i.description,
            "ordered_qty": float(_q2(i.ordered_qty)),
            "unit_price": float(_q2(i.unit_price)) if i.unit_price is not None else None,
            "tax_rate": float(_q2(i.tax_rate)) if i.tax_rate is not None else None,
            "discount_pct": float(_q2(i.discount_pct)),
        }
        for i in payload.items
    ]
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_recurring_upsert",
        entity_type="recurring_po",
        entity_id=tid,
        summary=f"Recurring PO '{payload.name}' ({payload.frequency}) saved",
        metadata={
            "name": payload.name,
            "supplier_id": str(payload.supplier_id),
            "frequency": payload.frequency,
            "next_run_date": payload.next_run_date,
            "payment_terms": payload.payment_terms,
            "notes": payload.notes,
            "active": payload.active,
            "items": items_clean,
        },
    )
    return next(t for t in _load_recurring_templates(admin_client, company_id) if t.id == tid)


@router.post("/recurring/run-due", response_model=RecurringRunDueResponse)
def run_due_recurring_pos(
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    today_str = date.today().isoformat()
    templates = _load_recurring_templates(admin_client, company_id)
    events = _fetch_proc_events(admin_client, company_id)

    already_ran_keys = {
        f"{ev.get('entity_id')}::{(ev.get('metadata') or {}).get('scheduled_date')}"
        for ev in events
        if ev["action"] == "proc_recurring_run"
    }

    generated: list[dict] = []
    for tpl in templates:
        if not tpl.active or tpl.next_run_date > today_str:
            continue
        idem_key = f"{tpl.id}::{tpl.next_run_date}"
        if idem_key in already_ran_keys:
            continue
        order_req = ProcurementOrderCreate(
            supplier_id=tpl.supplier_id,
            payment_terms=tpl.payment_terms,
            notes=tpl.notes or f"Scheduled recurring RFQ: {tpl.name} ({tpl.next_run_date})",
            items=tpl.items,
        )
        created = _create_order_internal(admin_client, company_id, current_user, order_req)
        next_date = _advance_date(tpl.next_run_date, tpl.frequency)

        _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            action="proc_recurring_run",
            entity_type="recurring_po",
            entity_id=tpl.id,
            summary=f"Generated {created.po_number} from recurring template '{tpl.name}'",
            metadata={"scheduled_date": tpl.next_run_date, "order_id": created.id, "po_number": created.po_number},
        )
        _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            action="proc_recurring_upsert",
            entity_type="recurring_po",
            entity_id=tpl.id,
            summary=f"Advanced next run for '{tpl.name}' to {next_date}",
            metadata={
                "name": tpl.name,
                "supplier_id": tpl.supplier_id,
                "frequency": tpl.frequency,
                "next_run_date": next_date,
                "payment_terms": tpl.payment_terms,
                "notes": tpl.notes,
                "active": tpl.active,
                "items": tpl.items,
            },
        )
        generated.append({"template_name": tpl.name, "po_number": created.po_number, "order_id": created.id})

    return RecurringRunDueResponse(generated_count=len(generated), generated_orders=generated)


# =========================================================
# Stage 15: Vendor Pricelists & Reorder Suggestions
# =========================================================


@router.get("/vendor-pricelists", response_model=list[VendorPricelistResponse])
def list_vendor_pricelists(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    vpl_map = _load_vendor_pricelists(admin_client, company_id)
    if not vpl_map:
        return []
    sup_res = admin_client.table("suppliers").select("id, name").eq("company_id", company_id).execute()
    prod_res = admin_client.table("products").select("id, name, sku").eq("company_id", company_id).execute()
    sup_map = {str(s["id"]): s["name"] for s in (sup_res.data or [])}
    prod_map = {str(p["id"]): p for p in (prod_res.data or [])}
    return [
        VendorPricelistResponse(
            **entry,
            supplier_name=sup_map.get(entry["supplier_id"]),
            product_name=(prod_map.get(entry["product_id"]) or {}).get("name"),
            product_sku=(prod_map.get(entry["product_id"]) or {}).get("sku"),
        )
        for entry in vpl_map.values()
    ]


@router.post("/vendor-pricelists", response_model=VendorPricelistResponse, status_code=status.HTTP_201_CREATED)
def upsert_vendor_pricelist(
    payload: VendorPricelistUpsertRequest,
    current_user: UserProfile = Depends(require_roles("inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    sid = str(payload.supplier_id)
    pid = str(payload.product_id)
    sup_res = admin_client.table("suppliers").select("id, name").eq("id", sid).eq("company_id", company_id).limit(1).execute()
    prod_res = admin_client.table("products").select("id, name, sku").eq("id", pid).eq("company_id", company_id).limit(1).execute()
    if not sup_res.data:
        raise HTTPException(status_code=404, detail="Supplier not found")
    if not prod_res.data:
        raise HTTPException(status_code=404, detail="Product not found")
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_vendor_pricelist_upsert",
        entity_type="vendor_pricelist",
        entity_id=None,
        summary=f"Vendor price set: {sup_res.data[0]['name']} / {prod_res.data[0]['name']} @ {payload.unit_price}",
        metadata={
            "supplier_id": sid,
            "product_id": pid,
            "unit_price": float(_q2(payload.unit_price)),
            "min_qty": float(_q2(payload.min_qty)),
            "lead_time_days": payload.lead_time_days,
            "currency_code": payload.currency_code or "INR",
        },
    )
    return VendorPricelistResponse(
        id=f"{sid}::{pid}",
        supplier_id=sid,
        supplier_name=sup_res.data[0]["name"],
        product_id=pid,
        product_name=prod_res.data[0]["name"],
        product_sku=prod_res.data[0].get("sku"),
        unit_price=float(_q2(payload.unit_price)),
        min_qty=float(_q2(payload.min_qty)),
        lead_time_days=payload.lead_time_days,
        currency_code=payload.currency_code or "INR",
    )


@router.get("/reorder-suggestions", response_model=list[ReorderSuggestionResponse])
def get_reorder_suggestions(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    prod_res = (
        admin_client.table("products")
        .select("id, name, sku, stock_qty, low_stock_threshold, purchase_price, is_active")
        .eq("company_id", company_id)
        .eq("is_active", True)
        .execute()
    )
    low_products = [p for p in (prod_res.data or []) if _d(p["stock_qty"]) <= _d(p["low_stock_threshold"])]
    if not low_products:
        return []
    vpl_map = _load_vendor_pricelists(admin_client, company_id)
    sup_res = admin_client.table("suppliers").select("id, name").eq("company_id", company_id).eq("is_active", True).execute()
    sup_map = {str(s["id"]): s["name"] for s in (sup_res.data or [])}
    best_vpl_by_pid: dict[str, dict] = {}
    for entry in vpl_map.values():
        pid = entry["product_id"]
        if pid not in best_vpl_by_pid or entry["unit_price"] < best_vpl_by_pid[pid]["unit_price"]:
            best_vpl_by_pid[pid] = entry
    suggestions: list[ReorderSuggestionResponse] = []
    for p in low_products:
        pid = str(p["id"])
        stock = _q2(_d(p["stock_qty"]))
        thresh = _q2(_d(p["low_stock_threshold"]))
        vpl = best_vpl_by_pid.get(pid)
        target = max(_q2(thresh * Decimal("2") - stock), Decimal("1.00"))
        if vpl and _d(vpl["min_qty"]) > target:
            target = _q2(_d(vpl["min_qty"]))
        suggestions.append(
            ReorderSuggestionResponse(
                product_id=pid,
                product_name=p["name"],
                sku=p.get("sku"),
                stock_qty=float(stock),
                low_stock_threshold=float(thresh),
                suggested_qty=float(target),
                preferred_supplier_id=vpl["supplier_id"] if vpl else None,
                preferred_supplier_name=sup_map.get(vpl["supplier_id"]) if vpl else None,
                estimated_unit_price=float(vpl["unit_price"] if vpl else _d(p["purchase_price"])),
                lead_time_days=vpl["lead_time_days"] if vpl else None,
            )
        )
    suggestions.sort(key=lambda s: s.stock_qty)
    return suggestions
