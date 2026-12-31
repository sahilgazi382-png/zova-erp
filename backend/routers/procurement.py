from datetime import date, datetime, timezone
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
    ProcurementCreateBillRequest,
    ProcurementLandedCostRequest,
    ProcurementOrderCreate,
    ProcurementOrderItemResponse,
    ProcurementOrderResponse,
    ProcurementReceiveRequest,
    ProcurementReturnRequest,
    ProcurementStateUpdate,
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
]

VALID_GST_RATES = [Decimal("0"), Decimal("5"), Decimal("12"), Decimal("18"), Decimal("28")]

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


def _fetch_proc_events(admin_client, company_id: str, limit: int = 2000) -> list[dict]:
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
            status_val = "confirmed"
            approved_by_name = meta.get("approved_by_name")
            approved_at = ts
        elif action == "proc_order_grn":
            grn_history.append(
                {
                    "grn_number": meta.get("grn_number"),
                    "received_at": ts,
                    "received_by": meta.get("received_by_name"),
                    "note": meta.get("note"),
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


# =========================================================
# RFQ -> PO Lifecycle Endpoints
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
        if ev["action"] == "proc_vendor_pricelist_upsert":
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
    company_id = current_user.company_id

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
    initial_status = (
        "pending_approval"
        if payload.approval_limit is not None and grand_total > payload.approval_limit
        else "rfq"
    )
    created_by_name = current_user.full_name or current_user.email

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_create",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"RFQ {po_number} created for {supplier['name']} ({grand_total:.2f})",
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
            "items": items_meta,
        },
    )
    return _load_order(admin_client, company_id, order_id)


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
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot approve order in '{order.status}' state",
        )
    approver = current_user.full_name or current_user.email
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_approve",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"Order {order.po_number} approved & confirmed by {approver}",
        metadata={
            "approved_by_name": approver,
            "created_at": _now_iso(),
        },
    )
    return _load_order(admin_client, company_id, order_id)


# =========================================================
# Goods Receipt (GRN) & Partial Receiving
# =========================================================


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
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Confirm PO before receiving goods (current status: '{order.status}')",
        )

    items_by_pid = {i.product_id: i for i in order.items}
    qty_by_pid: dict[str, Decimal] = {}
    grn_items: list[dict] = []

    for req_item in payload.items:
        pid = str(req_item.product_id)
        line = items_by_pid.get(pid)
        if not line:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product {pid} is not part of order {order.po_number}",
            )
        remaining = _q2(_d(line.ordered_qty) - _d(line.received_qty))
        rec_qty = _q2(req_item.receive_qty)
        if rec_qty > remaining:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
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
    # Stock movement uses existing valid check constraint value 'purchase'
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

    all_received = True
    for line in order.items:
        added = qty_by_pid.get(line.product_id, Decimal("0.00"))
        if _q2(_d(line.received_qty) + added) < _d(line.ordered_qty):
            all_received = False
            break
    next_status = "received" if all_received else "partially_received"
    if order.status == "billed":
        next_status = "billed"

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="proc_order_grn",
        entity_type="procurement_order",
        entity_id=order_id,
        summary=f"Goods received ({grn_number}) for {order.po_number}",
        metadata={
            "grn_number": grn_number,
            "received_by_name": current_user.full_name or current_user.email,
            "status": next_status,
            "note": payload.note,
            "items": grn_items,
            "created_at": _now_iso(),
        },
    )
    return _load_order(admin_client, company_id, order_id)


# =========================================================
# 3-Way Matching & Vendor Bill Conversion
# =========================================================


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
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot create Vendor Bill while order is '{order.status}'",
        )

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
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="All received/ordered quantities are already billed",
        )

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
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to create vendor bill: {exc}",
            ) from exc

    if not bill_row:
        raise HTTPException(status_code=500, detail="Could not create vendor bill")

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


# =========================================================
# Vendor Returns / Debit Notes & Landed Costs
# =========================================================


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
            raise HTTPException(
                status_code=400,
                detail=f"Cannot return {ret_qty} of '{line.description}': only {max_ret} returnable",
            )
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
# Vendor Pricelists & Reorder Suggestions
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
    low_products = [
        p for p in (prod_res.data or []) if _d(p["stock_qty"]) <= _d(p["low_stock_threshold"])
    ]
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
