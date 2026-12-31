import calendar
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import logging
import secrets
from typing import Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin, require_roles
from routers.invoices import (
    _adjust_stock,
    _compute_line_tax,
    _generate_invoice_number,
    _is_unique_violation,
    _normalize_state,
)
from schemas import (
    RecurringRunDueResponse,
    RecurringSalesCreateRequest,
    RecurringSalesResponse,
    SalesAnalyticsResponse,
    SalesApprovalRulesResponse,
    SalesApprovalRulesUpsertRequest,
    SalesChatterEntryResponse,
    SalesChatterPostRequest,
    SalesCreateInvoiceRequest,
    SalesCreditNoteRequest,
    SalesDeliverRequest,
    SalesLeadConvertQuoteRequest,
    SalesLeadStageUpdate,
    SalesOrderCreate,
    SalesOrderItemResponse,
    SalesOrderResponse,
    SalesOrderStateUpdate,
    SalesPricelistResponse,
    SalesPricelistUpsertRequest,
    SalesTeamResponse,
    SalesTeamUpsertRequest,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/sales", tags=["sales"])

SALES_ACTIONS = [
    "sales_order_create",
    "sales_order_state",
    "sales_order_approve",
    "sales_order_deliver",
    "sales_order_invoice",
    "sales_order_credit_note",
    "sales_pricelist_upsert",
    "sales_approval_rules_upsert",
    "sales_team_upsert",
    "sales_chatter",
    "sales_lead_stage",
    "sales_lead_convert_quote",
    "sales_recurring_upsert",
    "sales_recurring_run",
]

SALES_ROLES = ("sales", "accountant", "staff")
VALID_GST_RATES = [Decimal("0"), Decimal("5"), Decimal("12"), Decimal("18"), Decimal("28")]

ALLOWED_STATE_TRANSITIONS = {
    "draft": {"sent", "pending_approval", "confirmed", "cancelled"},
    "sent": {"pending_approval", "confirmed", "cancelled"},
    "pending_approval": {"confirmed", "cancelled"},
    "confirmed": {"partially_delivered", "delivered", "invoiced", "locked", "cancelled"},
    "partially_delivered": {"delivered", "invoiced", "locked", "cancelled"},
    "delivered": {"invoiced", "locked", "cancelled"},
    "invoiced": {"locked", "cancelled"},
    "locked": set(),
    "cancelled": set(),
}

DEFAULT_APPROVAL_RULES = {
    "max_auto_discount_pct": 10.0,
    "max_auto_order_value": None,
    "owner_discount_threshold_pct": 25.0,
    "owner_value_threshold": None,
}

DEFAULT_STAGE_PROBABILITY = {
    "new": 15,
    "contacted": 25,
    "qualified": 40,
    "proposal": 65,
    "negotiation": 80,
    "won": 100,
    "lost": 0,
}

DB_STAGE_MAP = {
    "new": "new",
    "contacted": "contacted",
    "qualified": "qualified",
    "proposal": "qualified",
    "negotiation": "qualified",
    "won": "won",
    "lost": "lost",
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
            detail=f"Failed to persist sales event ({action}): {exc}",
        ) from exc


def _fetch_sales_events(admin_client, company_id: str, limit: int = 3000) -> list[dict]:
    res = (
        admin_client.table("audit_logs")
        .select("id, action, entity_id, user_id, metadata, created_at")
        .eq("company_id", company_id)
        .in_("action", SALES_ACTIONS)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return res.data or []


def _load_approval_rules(events_desc: list[dict]) -> dict:
    for ev in events_desc:
        if ev["action"] == "sales_approval_rules_upsert":
            meta = ev.get("metadata") or {}
            return {
                "max_auto_discount_pct": float(_d(meta.get("max_auto_discount_pct", 10.0))),
                "max_auto_order_value": (
                    float(_d(meta["max_auto_order_value"]))
                    if meta.get("max_auto_order_value") is not None
                    else None
                ),
                "owner_discount_threshold_pct": float(
                    _d(meta.get("owner_discount_threshold_pct", 25.0))
                ),
                "owner_value_threshold": (
                    float(_d(meta["owner_value_threshold"]))
                    if meta.get("owner_value_threshold") is not None
                    else None
                ),
            }
    return dict(DEFAULT_APPROVAL_RULES)


def _evaluate_approval(
    rules: dict, max_discount_pct: Decimal, grand_total: Decimal
) -> tuple[bool, Optional[str]]:
    disc = float(max_discount_pct)
    val = float(grand_total)
    owner_disc = float(rules.get("owner_discount_threshold_pct", 25.0))
    owner_val = rules.get("owner_value_threshold")
    admin_disc = float(rules.get("max_auto_discount_pct", 10.0))
    admin_val = rules.get("max_auto_order_value")

    if disc > owner_disc or (owner_val is not None and val > float(owner_val)):
        return True, "owner"
    if disc > admin_disc or (admin_val is not None and val > float(admin_val)):
        return True, "admin"
    return False, None


def _compute_match_status(ordered: Decimal, delivered: Decimal, invoiced: Decimal) -> str:
    if delivered <= Decimal("0.00") and invoiced <= Decimal("0.00"):
        return "pending_delivery"
    if invoiced > Decimal("0.00") and ordered == delivered and delivered == invoiced:
        return "matched"
    if invoiced > Decimal("0.00") and (invoiced != delivered or delivered != ordered):
        return "qty_mismatch"
    if delivered >= ordered and ordered > Decimal("0.00"):
        return "ready_to_invoice"
    return "partially_delivered"


def _load_pricelists(events_desc: list[dict]) -> dict[str, dict]:
    result: dict[str, dict] = {}
    for ev in reversed(events_desc):
        if ev["action"] == "sales_pricelist_upsert":
            meta = ev.get("metadata") or {}
            pid = str(meta.get("id") or "")
            if pid:
                result[pid] = {
                    **meta,
                    "id": pid,
                    "updated_at": str(ev.get("created_at") or ""),
                }
    return result


def _load_teams(events_desc: list[dict]) -> dict[str, dict]:
    result: dict[str, dict] = {}
    for ev in reversed(events_desc):
        if ev["action"] == "sales_team_upsert":
            meta = ev.get("metadata") or {}
            tid = str(meta.get("id") or "")
            if tid:
                result[tid] = {
                    **meta,
                    "id": tid,
                    "updated_at": str(ev.get("created_at") or ""),
                }
    return result


def _next_doc_number(prefix_tag: str, existing_numbers: set[str], doc_date: date) -> str:
    prefix = f"{prefix_tag}-{doc_date.strftime('%Y%m%d')}-"
    max_seq = 0
    for num in existing_numbers:
        if isinstance(num, str) and num.startswith(prefix):
            suffix = num[len(prefix) :]
            if suffix.isdigit():
                max_seq = max(max_seq, int(suffix))
    return f"{prefix}{max_seq + 1:04d}"


def _fetch_company_context(admin_client, company_id: str) -> dict:
    res = (
        admin_client.table("companies")
        .select("id, state_code, currency_code, tax_regime, is_active")
        .eq("id", company_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    if not rows[0].get("is_active", False):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Company account is inactive")
    return rows[0]


def _reconstruct_orders(events_desc: list[dict]) -> dict[str, dict]:
    orders: dict[str, dict] = {}
    events_asc = list(reversed(events_desc))

    for ev in events_asc:
        action = ev["action"]
        meta = ev.get("metadata") or {}
        oid = str(ev.get("entity_id") or meta.get("order_id") or "")
        if not oid:
            continue
        ts = str(ev.get("created_at") or "")

        if action == "sales_order_create":
            items_map = {}
            for raw in meta.get("items") or []:
                pid = str(raw["product_id"])
                items_map[pid] = {
                    **raw,
                    "product_id": pid,
                    "delivered_qty": 0.0,
                    "invoiced_qty": 0.0,
                    "returned_qty": 0.0,
                }
            orders[oid] = {
                **meta,
                "id": oid,
                "items_map": items_map,
                "linked_invoice_ids": [],
                "linked_invoice_numbers": [],
                "deliveries": [],
                "credit_notes": [],
                "approved_by": None,
                "approved_at": None,
                "created_at": ts,
                "updated_at": ts,
            }
        elif oid not in orders:
            continue
        else:
            order = orders[oid]
            order["updated_at"] = ts
            if action == "sales_order_state":
                order["status"] = meta.get("status", order["status"])
            elif action == "sales_order_approve":
                order["approved_by"] = meta.get("approved_by_name")
                order["approved_at"] = ts
                order["requires_approval"] = False
                order["status"] = meta.get("status", "confirmed")
            elif action == "sales_order_deliver":
                order["deliveries"].append(
                    {
                        "dn_number": meta.get("dn_number"),
                        "date": ts,
                        "note": meta.get("note"),
                        "delivered_by": meta.get("delivered_by"),
                        "items": meta.get("items") or [],
                    }
                )
                for line in meta.get("items") or []:
                    pid = str(line["product_id"])
                    if pid in order["items_map"]:
                        order["items_map"][pid]["delivered_qty"] = float(
                            _q2(
                                _d(order["items_map"][pid]["delivered_qty"])
                                + _d(line["deliver_qty"])
                            )
                        )
                order["status"] = meta.get("new_status", order["status"])
            elif action == "sales_order_invoice":
                inv_id = meta.get("invoice_id")
                inv_num = meta.get("invoice_number")
                if inv_id and inv_id not in order["linked_invoice_ids"]:
                    order["linked_invoice_ids"].append(inv_id)
                if inv_num and inv_num not in order["linked_invoice_numbers"]:
                    order["linked_invoice_numbers"].append(inv_num)
                for line in meta.get("items") or []:
                    pid = str(line["product_id"])
                    if pid in order["items_map"]:
                        order["items_map"][pid]["invoiced_qty"] = float(
                            _q2(
                                _d(order["items_map"][pid]["invoiced_qty"])
                                + _d(line["qty"])
                            )
                        )
                order["status"] = meta.get("new_status", order["status"])
            elif action == "sales_order_credit_note":
                order["credit_notes"].append(
                    {
                        "cn_number": meta.get("cn_number"),
                        "date": ts,
                        "reason": meta.get("reason"),
                        "total_amount": meta.get("total_amount", 0.0),
                        "items": meta.get("items") or [],
                    }
                )
                for line in meta.get("items") or []:
                    pid = str(line["product_id"])
                    if pid in order["items_map"]:
                        order["items_map"][pid]["returned_qty"] = float(
                            _q2(
                                _d(order["items_map"][pid]["returned_qty"])
                                + _d(line["return_qty"])
                            )
                        )

    return orders


def _serialize_order(order: dict) -> SalesOrderResponse:
    items_list = []
    tot_ord = Decimal("0.00")
    tot_del = Decimal("0.00")
    tot_inv = Decimal("0.00")
    for raw in order["items_map"].values():
        tot_ord += _d(raw.get("ordered_qty"))
        tot_del += _d(raw.get("delivered_qty"))
        tot_inv += _d(raw.get("invoiced_qty"))
        items_list.append(SalesOrderItemResponse(**raw))

    return SalesOrderResponse(
        id=order["id"],
        order_number=order["order_number"],
        status=order["status"],
        customer_id=order["customer_id"],
        customer_name=order.get("customer_name") or "Customer",
        customer_email=order.get("customer_email"),
        customer_phone=order.get("customer_phone"),
        customer_gstin=order.get("customer_gstin"),
        customer_state_code=order.get("customer_state_code"),
        currency_code=order.get("currency_code") or "INR",
        salesperson_id=order.get("salesperson_id"),
        salesperson_name=order.get("salesperson_name"),
        team_id=order.get("team_id"),
        team_name=order.get("team_name"),
        payment_terms=order.get("payment_terms") or "immediate",
        validity_date=order.get("validity_date"),
        expected_delivery_date=order.get("expected_delivery_date"),
        pricelist_id=order.get("pricelist_id"),
        pricelist_name=order.get("pricelist_name"),
        shipping_address=order.get("shipping_address"),
        place_of_supply=order.get("place_of_supply"),
        source_lead_id=order.get("source_lead_id"),
        subtotal=float(_d(order.get("subtotal"))),
        discount_total=float(_d(order.get("discount_total"))),
        max_discount_pct=float(_d(order.get("max_discount_pct"))),
        cgst_total=float(_d(order.get("cgst_total"))),
        sgst_total=float(_d(order.get("sgst_total"))),
        igst_total=float(_d(order.get("igst_total"))),
        tax_total=float(_d(order.get("tax_total"))),
        grand_total=float(_d(order.get("grand_total"))),
        requires_approval=bool(order.get("requires_approval")),
        required_approval_role=order.get("required_approval_role"),
        approved_by=order.get("approved_by"),
        approved_at=order.get("approved_at"),
        match_status=_compute_match_status(tot_ord, tot_del, tot_inv),
        linked_invoice_ids=order.get("linked_invoice_ids") or [],
        linked_invoice_numbers=order.get("linked_invoice_numbers") or [],
        deliveries=order.get("deliveries") or [],
        credit_notes=order.get("credit_notes") or [],
        notes=order.get("notes"),
        created_at=order["created_at"],
        updated_at=order.get("updated_at"),
        items=items_list,
    )


def _create_sales_order_internal(
    admin_client,
    *,
    company_id: str,
    user: UserProfile,
    payload: SalesOrderCreate,
    events_desc: list[dict],
) -> SalesOrderResponse:
    company = _fetch_company_context(admin_client, company_id)
    company_state = _normalize_state(company.get("state_code"))
    company_tax_regime = (company.get("tax_regime") or "gst").lower()
    currency_code = payload.currency_code or company.get("currency_code") or "INR"

    cust_res = (
        admin_client.table("customers")
        .select("id, name, email, phone, gstin, state_code, billing_address, is_active")
        .eq("id", str(payload.customer_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    cust_rows = cust_res.data or []
    if not cust_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found")
    cust = cust_rows[0]
    if not cust.get("is_active", False):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot create sales order for an inactive customer",
        )

    effective_supply_state = _normalize_state(payload.place_of_supply or cust.get("state_code"))

    pricelists = _load_pricelists(events_desc)
    active_pricelist = pricelists.get(payload.pricelist_id) if payload.pricelist_id else None

    teams = _load_teams(events_desc)
    active_team = teams.get(payload.team_id) if payload.team_id else None

    product_ids = list({str(item.product_id) for item in payload.items})
    prod_res = (
        admin_client.table("products")
        .select("id, name, sku, hsn_code, sale_price, gst_rate, is_active")
        .eq("company_id", company_id)
        .in_("id", product_ids)
        .execute()
    )
    prod_map = {str(p["id"]): p for p in (prod_res.data or [])}
    missing = [pid for pid in product_ids if pid not in prod_map]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Products not found: {', '.join(missing)}",
        )

    subtotal = Decimal("0.00")
    discount_total = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    grand_total = Decimal("0.00")
    max_discount_pct = Decimal("0.00")

    merged_items: dict[str, dict] = {}
    for item in payload.items:
        pid = str(item.product_id)
        prod = prod_map[pid]
        if not prod.get("is_active", False):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product '{prod['name']}' is inactive",
            )

        base_price = _q2(_d(prod["sale_price"]))
        if item.unit_price is not None:
            unit_price = _q2(item.unit_price)
        elif active_pricelist and pid in (active_pricelist.get("overrides") or {}):
            unit_price = _q2(_d(active_pricelist["overrides"][pid]))
        else:
            unit_price = base_price

        disc_pct = _q2(item.discount_pct)
        if disc_pct == Decimal("0.00") and active_pricelist and not (
            pid in (active_pricelist.get("overrides") or {})
        ):
            disc_pct = _q2(_d(active_pricelist.get("discount_pct")))

        if disc_pct > max_discount_pct:
            max_discount_pct = disc_pct

        tax_rate = (
            _q2(item.tax_rate) if item.tax_rate is not None else _q2(_d(prod["gst_rate"]))
        )

        gross_line = _q2(item.ordered_qty * unit_price)
        line_disc = _q2(gross_line * disc_pct / Decimal("100"))
        net_unit_price = (
            _q2((gross_line - line_disc) / item.ordered_qty)
            if item.ordered_qty > 0
            else unit_price
        )

        taxable, cgst, sgst, igst, line_total = _compute_line_tax(
            qty=item.ordered_qty,
            unit_price=net_unit_price,
            gst_rate=tax_rate,
            company_state=company_state,
            supply_state=effective_supply_state,
            tax_regime=company_tax_regime,
        )

        subtotal += taxable
        discount_total += line_disc
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        grand_total += line_total

        if pid in merged_items:
            existing = merged_items[pid]
            existing["ordered_qty"] = float(_q2(_d(existing["ordered_qty"]) + item.ordered_qty))
            existing["taxable_amount"] = float(_q2(_d(existing["taxable_amount"]) + taxable))
            existing["cgst_amount"] = float(_q2(_d(existing["cgst_amount"]) + cgst))
            existing["sgst_amount"] = float(_q2(_d(existing["sgst_amount"]) + sgst))
            existing["igst_amount"] = float(_q2(_d(existing["igst_amount"]) + igst))
            existing["line_total"] = float(_q2(_d(existing["line_total"]) + line_total))
        else:
            merged_items[pid] = {
                "product_id": pid,
                "description": item.description or prod["name"],
                "sku": prod.get("sku"),
                "hsn_code": prod.get("hsn_code"),
                "ordered_qty": float(_q2(item.ordered_qty)),
                "delivered_qty": 0.0,
                "invoiced_qty": 0.0,
                "returned_qty": 0.0,
                "unit_price": float(unit_price),
                "original_unit_price": float(base_price),
                "discount_pct": float(disc_pct),
                "tax_rate": float(tax_rate),
                "taxable_amount": float(taxable),
                "cgst_amount": float(cgst),
                "sgst_amount": float(sgst),
                "igst_amount": float(igst),
                "line_total": float(line_total),
            }

    rules = _load_approval_rules(events_desc)
    requires_approval, required_role = _evaluate_approval(rules, max_discount_pct, grand_total)

    existing_orders = _reconstruct_orders(events_desc)
    existing_nums = {o["order_number"] for o in existing_orders.values()}
    order_number = _next_doc_number("SO", existing_nums, date.today())
    order_id = str(uuid4())

    sp_name = payload.salesperson_name or user.full_name or user.email
    sp_id = str(payload.salesperson_id) if payload.salesperson_id else user.id
    team_name = payload.team_name or (active_team.get("name") if active_team else None)

    tax_total = _q2(cgst_total + sgst_total + igst_total)
    validity = payload.validity_date or (date.today() + timedelta(days=14)).isoformat()

    meta = {
        "order_id": order_id,
        "order_number": order_number,
        "status": "draft",
        "customer_id": str(cust["id"]),
        "customer_name": cust["name"],
        "customer_email": cust.get("email"),
        "customer_phone": cust.get("phone"),
        "customer_gstin": cust.get("gstin"),
        "customer_state_code": cust.get("state_code"),
        "currency_code": currency_code,
        "salesperson_id": sp_id,
        "salesperson_name": sp_name,
        "team_id": payload.team_id,
        "team_name": team_name,
        "payment_terms": payload.payment_terms,
        "validity_date": validity,
        "expected_delivery_date": payload.expected_delivery_date,
        "pricelist_id": payload.pricelist_id,
        "pricelist_name": active_pricelist.get("name") if active_pricelist else None,
        "shipping_address": payload.shipping_address or cust.get("billing_address"),
        "place_of_supply": effective_supply_state,
        "source_lead_id": str(payload.source_lead_id) if payload.source_lead_id else None,
        "subtotal": float(_q2(subtotal)),
        "discount_total": float(_q2(discount_total)),
        "max_discount_pct": float(max_discount_pct),
        "cgst_total": float(_q2(cgst_total)),
        "sgst_total": float(_q2(sgst_total)),
        "igst_total": float(_q2(igst_total)),
        "tax_total": float(tax_total),
        "grand_total": float(_q2(grand_total)),
        "requires_approval": requires_approval,
        "required_approval_role": required_role,
        "notes": payload.notes,
        "items": list(merged_items.values()),
    }

    ev = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=user.id,
        action="sales_order_create",
        entity_type="sales_order",
        entity_id=order_id,
        summary=f"Created quotation/order {order_number} for {cust['name']} ({currency_code} {grand_total})",
        metadata=meta,
    )

    reconstructed = {
        **meta,
        "id": order_id,
        "items_map": merged_items,
        "linked_invoice_ids": [],
        "linked_invoice_numbers": [],
        "deliveries": [],
        "credit_notes": [],
        "approved_by": None,
        "approved_at": None,
        "created_at": str(ev.get("created_at") or _now_iso()),
        "updated_at": str(ev.get("created_at") or _now_iso()),
    }
    return _serialize_order(reconstructed)


# =========================================================
# Sales Orders & Quotations Lifecycle
# =========================================================


@router.get("/orders", response_model=list[SalesOrderResponse])
def list_sales_orders(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    customer_id: Optional[UUID] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    orders_map = _reconstruct_orders(events_desc)

    results = list(orders_map.values())
    if status_filter:
        results = [o for o in results if o["status"] == status_filter]
    if customer_id:
        results = [o for o in results if o["customer_id"] == str(customer_id)]
    results.sort(key=lambda o: o["created_at"], reverse=True)
    return [_serialize_order(o) for o in results]


@router.post("/orders", response_model=SalesOrderResponse, status_code=status.HTTP_201_CREATED)
def create_sales_order(
    payload: SalesOrderCreate,
    current_user: UserProfile = Depends(require_roles(*SALES_ROLES)),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    return _create_sales_order_internal(
        admin_client,
        company_id=current_user.company_id,
        user=current_user,
        payload=payload,
        events_desc=events_desc,
    )


@router.patch("/orders/{order_id}/state", response_model=SalesOrderResponse)
def update_sales_order_state(
    order_id: UUID,
    payload: SalesOrderStateUpdate,
    current_user: UserProfile = Depends(require_roles(*SALES_ROLES)),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    orders_map = _reconstruct_orders(events_desc)
    oid = str(order_id)
    if oid not in orders_map:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sales order not found")

    order = orders_map[oid]
    current_state = order["status"]
    target = payload.status

    if target == current_state:
        return _serialize_order(order)

    if target not in ALLOWED_STATE_TRANSITIONS.get(current_state, set()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot transition sales order from '{current_state}' to '{target}'",
        )

    # Gate confirmation if discount/value exceeds approval rules
    if target == "confirmed" and order.get("requires_approval") and not order.get("approved_at"):
        req_role = order.get("required_approval_role") or "admin"
        if current_user.role == "owner" or (current_user.role == "admin" and req_role == "admin"):
            pass
        else:
            target = "pending_approval"

    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_order_state",
        entity_type="sales_order",
        entity_id=oid,
        summary=f"Order {order['order_number']} state: {current_state} -> {target}",
        metadata={
            "order_id": oid,
            "previous_status": current_state,
            "status": target,
            "reason": payload.reason,
        },
    )
    order["status"] = target
    order["updated_at"] = _now_iso()
    return _serialize_order(order)


@router.post("/orders/{order_id}/approve", response_model=SalesOrderResponse)
def approve_sales_order(
    order_id: UUID,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    orders_map = _reconstruct_orders(events_desc)
    oid = str(order_id)
    if oid not in orders_map:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sales order not found")

    order = orders_map[oid]
    if order["status"] in ("locked", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot approve order in '{order['status']}' state",
        )

    req_role = order.get("required_approval_role") or "admin"
    if req_role == "owner" and current_user.role != "owner":
        # Graceful fallback if company only has admins and no owner
        owners_res = (
            admin_client.table("users")
            .select("id")
            .eq("company_id", current_user.company_id)
            .eq("role", "owner")
            .eq("is_active", True)
            .limit(1)
            .execute()
        )
        if owners_res.data:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Owner approval required for this discount/order threshold",
            )

    approver_name = current_user.full_name or current_user.email
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_order_approve",
        entity_type="sales_order",
        entity_id=oid,
        summary=f"Approved sales order {order['order_number']} by {approver_name}",
        metadata={
            "order_id": oid,
            "approved_by_id": current_user.id,
            "approved_by_name": approver_name,
            "status": "confirmed",
        },
    )
    order["approved_by"] = approver_name
    order["approved_at"] = _now_iso()
    order["requires_approval"] = False
    order["status"] = "confirmed"
    return _serialize_order(order)


# =========================================================
# Delivery Notes (DO / DN) & Partial Fulfillment
# =========================================================


@router.post("/orders/{order_id}/deliver", response_model=SalesOrderResponse)
def deliver_sales_order(
    order_id: UUID,
    payload: SalesDeliverRequest,
    current_user: UserProfile = Depends(require_roles("sales", "inventory_manager", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    orders_map = _reconstruct_orders(events_desc)
    oid = str(order_id)
    if oid not in orders_map:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sales order not found")

    order = orders_map[oid]
    if order["status"] not in ("confirmed", "partially_delivered", "invoiced"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Order must be confirmed before delivery (current: {order['status']})",
        )

    qty_by_product: dict[str, Decimal] = {}
    delivered_lines = []
    for line in payload.items:
        pid = str(line.product_id)
        if pid not in order["items_map"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product {pid} is not part of sales order {order['order_number']}",
            )
        item = order["items_map"][pid]
        remaining = _q2(_d(item["ordered_qty"]) - _d(item["delivered_qty"]))
        req_qty = _q2(line.deliver_qty)
        already_in_req = qty_by_product.get(pid, Decimal("0.00"))
        if already_in_req + req_qty > remaining:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot deliver {already_in_req + req_qty} of '{item['description']}'; remaining is {remaining}",
            )
        qty_by_product[pid] = already_in_req + req_qty
        delivered_lines.append(
            {
                "product_id": pid,
                "description": item["description"],
                "deliver_qty": float(req_qty),
                "lot_note": line.lot_note,
            }
        )

    # Collect existing DN numbers
    dn_nums = {
        str(d.get("dn_number"))
        for o in orders_map.values()
        for d in (o.get("deliveries") or [])
        if d.get("dn_number")
    }
    dn_number = _next_doc_number("DN-S", dn_nums, date.today())

    _adjust_stock(
        admin_client,
        current_user.company_id,
        qty_by_product,
        "deduct",
        movement_type="sale",
        reference_type="sales_delivery",
        reference_id=oid,
        reason=f"Delivery {dn_number} for {order['order_number']}",
        created_by=current_user.id,
    )

    for pid, qty in qty_by_product.items():
        order["items_map"][pid]["delivered_qty"] = float(
            _q2(_d(order["items_map"][pid]["delivered_qty"]) + qty)
        )

    all_delivered = all(
        _d(it["delivered_qty"]) >= _d(it["ordered_qty"]) for it in order["items_map"].values()
    )
    new_status = "delivered" if all_delivered else "partially_delivered"
    if order["status"] == "invoiced" and not all_delivered:
        new_status = "invoiced"

    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_order_deliver",
        entity_type="sales_order",
        entity_id=oid,
        summary=f"Issued delivery note {dn_number} for {order['order_number']}",
        metadata={
            "order_id": oid,
            "dn_number": dn_number,
            "note": payload.note,
            "delivered_by": current_user.full_name or current_user.email,
            "items": delivered_lines,
            "new_status": new_status,
        },
    )

    order["status"] = new_status
    order["deliveries"].append(
        {
            "dn_number": dn_number,
            "date": _now_iso(),
            "note": payload.note,
            "delivered_by": current_user.full_name or current_user.email,
            "items": delivered_lines,
        }
    )
    return _serialize_order(order)


# =========================================================
# Convert Sales Order -> Real Tax Invoice
# =========================================================


@router.post("/orders/{order_id}/create-invoice")
def create_invoice_from_sales_order(
    order_id: UUID,
    payload: SalesCreateInvoiceRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_sales_events(admin_client, company_id)
    orders_map = _reconstruct_orders(events_desc)
    oid = str(order_id)
    if oid not in orders_map:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sales order not found")

    order = orders_map[oid]
    if order["status"] in ("draft", "sent", "pending_approval", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Confirm the sales order before invoicing (current: {order['status']})",
        )

    company = _fetch_company_context(admin_client, company_id)
    company_state = _normalize_state(company.get("state_code"))
    company_tax_regime = (company.get("tax_regime") or "gst").lower()
    supply_state = _normalize_state(order.get("place_of_supply") or order.get("customer_state_code"))

    lines_to_invoice: list[dict] = []
    inv_items_meta: list[dict] = []
    subtotal = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    grand_total = Decimal("0.00")

    for pid, it in order["items_map"].items():
        base_qty = (
            _d(it["delivered_qty"])
            if payload.invoice_mode == "delivered"
            else _d(it["ordered_qty"])
        )
        bill_qty = _q2(base_qty - _d(it["invoiced_qty"]))
        if bill_qty <= Decimal("0.00"):
            continue

        unit_price = _q2(_d(it["unit_price"]))
        disc_pct = _q2(_d(it.get("discount_pct")))
        net_price = _q2(unit_price * (Decimal("100") - disc_pct) / Decimal("100"))
        gst_rate = _snap_gst_rate(_d(it.get("tax_rate")))

        taxable, cgst, sgst, igst, line_total = _compute_line_tax(
            qty=bill_qty,
            unit_price=net_price,
            gst_rate=gst_rate,
            company_state=company_state,
            supply_state=supply_state,
            tax_regime=company_tax_regime,
        )
        subtotal += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        grand_total += line_total

        lines_to_invoice.append(
            {
                "company_id": company_id,
                "product_id": pid,
                "description": it["description"],
                "hsn_code": it.get("hsn_code"),
                "qty": float(bill_qty),
                "unit_price": float(net_price),
                "gst_rate": float(gst_rate),
                "taxable_amount": float(taxable),
                "cgst_amount": float(cgst),
                "sgst_amount": float(sgst),
                "igst_amount": float(igst),
                "line_total": float(line_total),
            }
        )
        inv_items_meta.append({"product_id": pid, "qty": float(bill_qty)})

    if not lines_to_invoice:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "No delivered quantities left to invoice. Deliver goods first or switch invoice mode to 'ordered'."
                if payload.invoice_mode == "delivered"
                else "All ordered quantities have already been invoiced."
            ),
        )

    inv_date = date.today()
    if payload.invoice_date:
        try:
            inv_date = date.fromisoformat(payload.invoice_date[:10])
        except ValueError:
            pass

    note_prefix = f"From Sales Order {order['order_number']}"
    final_notes = f"{note_prefix}\n{payload.notes}" if payload.notes else note_prefix

    invoice_row = None
    for attempt in range(5):
        inv_number = (
            _generate_invoice_number(admin_client, company_id, inv_date)
            if attempt == 0
            else f"INV-{inv_date.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
        )
        try:
            res = (
                admin_client.table("invoices")
                .insert(
                    {
                        "company_id": company_id,
                        "customer_id": order["customer_id"],
                        "invoice_number": inv_number,
                        "invoice_date": inv_date.isoformat(),
                        "status": payload.status,
                        "place_of_supply": supply_state,
                        "subtotal": float(_q2(subtotal)),
                        "cgst_total": float(_q2(cgst_total)),
                        "sgst_total": float(_q2(sgst_total)),
                        "igst_total": float(_q2(igst_total)),
                        "grand_total": float(_q2(grand_total)),
                        "notes": final_notes,
                    }
                )
                .execute()
            )
            if res.data:
                invoice_row = res.data[0]
                break
        except Exception as exc:
            if _is_unique_violation(exc) and attempt < 4:
                continue
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to create invoice: {exc}",
            ) from exc

    if not invoice_row:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create invoice record",
        )

    invoice_id = str(invoice_row["id"])
    for item in lines_to_invoice:
        item["invoice_id"] = invoice_id

    try:
        admin_client.table("invoice_items").insert(lines_to_invoice).execute()
    except Exception as exc:
        try:
            admin_client.table("invoices").delete().eq("id", invoice_id).eq(
                "company_id", company_id
            ).execute()
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to insert invoice line items: {exc}",
        ) from exc

    for m in inv_items_meta:
        pid = m["product_id"]
        order["items_map"][pid]["invoiced_qty"] = float(
            _q2(_d(order["items_map"][pid]["invoiced_qty"]) + _d(m["qty"]))
        )

    all_invoiced = all(
        _d(it["invoiced_qty"]) >= _d(it["ordered_qty"]) for it in order["items_map"].values()
    )
    new_status = "invoiced" if all_invoiced else order["status"]

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="sales_order_invoice",
        entity_type="sales_order",
        entity_id=oid,
        summary=f"Created invoice {invoice_row['invoice_number']} from {order['order_number']}",
        metadata={
            "order_id": oid,
            "invoice_id": invoice_id,
            "invoice_number": invoice_row["invoice_number"],
            "invoice_mode": payload.invoice_mode,
            "items": inv_items_meta,
            "new_status": new_status,
        },
    )

    order["status"] = new_status
    order["linked_invoice_ids"].append(invoice_id)
    order["linked_invoice_numbers"].append(invoice_row["invoice_number"])

    tot_ord = sum(_d(it["ordered_qty"]) for it in order["items_map"].values())
    tot_del = sum(_d(it["delivered_qty"]) for it in order["items_map"].values())
    tot_inv = sum(_d(it["invoiced_qty"]) for it in order["items_map"].values())

    return {
        "invoice_id": invoice_id,
        "invoice_number": invoice_row["invoice_number"],
        "grand_total": float(invoice_row["grand_total"]),
        "match_summary": {
            "ordered_qty": float(tot_ord),
            "delivered_qty": float(tot_del),
            "invoiced_qty": float(tot_inv),
            "match_status": _compute_match_status(tot_ord, tot_del, tot_inv),
        },
        "order": _serialize_order(order),
    }


# =========================================================
# Customer Returns / Credit Notes
# =========================================================


@router.post("/orders/{order_id}/credit-note", response_model=SalesOrderResponse)
def create_credit_note(
    order_id: UUID,
    payload: SalesCreditNoteRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "inventory_manager", "staff")),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    orders_map = _reconstruct_orders(events_desc)
    oid = str(order_id)
    if oid not in orders_map:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sales order not found")

    order = orders_map[oid]
    qty_by_product: dict[str, Decimal] = {}
    return_lines = []
    total_credit = Decimal("0.00")

    for line in payload.items:
        pid = str(line.product_id)
        if pid not in order["items_map"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product {pid} is not part of sales order {order['order_number']}",
            )
        it = order["items_map"][pid]
        max_returnable = _q2(_d(it["delivered_qty"]) - _d(it["returned_qty"]))
        req_qty = _q2(line.return_qty)
        acc = qty_by_product.get(pid, Decimal("0.00"))
        if acc + req_qty > max_returnable:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot return {acc + req_qty} of '{it['description']}'; max returnable is {max_returnable}",
            )
        qty_by_product[pid] = acc + req_qty
        unit_net = _q2(_d(it["unit_price"]) * (Decimal("100") - _d(it.get("discount_pct"))) / Decimal("100"))
        line_taxable = _q2(req_qty * unit_net)
        line_tax = _q2(line_taxable * _d(it.get("tax_rate")) / Decimal("100"))
        line_total = _q2(line_taxable + line_tax)
        total_credit += line_total

        return_lines.append(
            {
                "product_id": pid,
                "description": it["description"],
                "return_qty": float(req_qty),
                "unit_price": float(unit_net),
                "tax_rate": float(_d(it.get("tax_rate"))),
                "line_total": float(line_total),
                "reason": line.reason or payload.reason,
            }
        )

    cn_nums = {
        str(c.get("cn_number"))
        for o in orders_map.values()
        for c in (o.get("credit_notes") or [])
        if c.get("cn_number")
    }
    cn_number = _next_doc_number("CN", cn_nums, date.today())

    _adjust_stock(
        admin_client,
        current_user.company_id,
        qty_by_product,
        "restore",
        movement_type="return",
        reference_type="credit_note",
        reference_id=oid,
        reason=f"Credit Note {cn_number} for {order['order_number']}",
        created_by=current_user.id,
    )

    for pid, qty in qty_by_product.items():
        order["items_map"][pid]["returned_qty"] = float(
            _q2(_d(order["items_map"][pid]["returned_qty"]) + qty)
        )

    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_order_credit_note",
        entity_type="sales_order",
        entity_id=oid,
        summary=f"Issued credit note {cn_number} for {order['order_number']} ({order['currency_code']} {total_credit})",
        metadata={
            "order_id": oid,
            "cn_number": cn_number,
            "customer_id": order["customer_id"],
            "reason": payload.reason,
            "total_amount": float(_q2(total_credit)),
            "items": return_lines,
        },
    )

    order["credit_notes"].append(
        {
            "cn_number": cn_number,
            "date": _now_iso(),
            "reason": payload.reason,
            "total_amount": float(_q2(total_credit)),
            "items": return_lines,
        }
    )
    return _serialize_order(order)


# =========================================================
# Pricelists, Approval Rules & Sales Teams
# =========================================================


@router.get("/pricelists", response_model=list[SalesPricelistResponse])
def list_sales_pricelists(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    pricelists = _load_pricelists(events_desc)
    return [SalesPricelistResponse(**p) for p in pricelists.values()]


@router.post("/pricelists", response_model=SalesPricelistResponse)
def upsert_sales_pricelist(
    payload: SalesPricelistUpsertRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    pid = payload.id or f"pl_{secrets.token_hex(4)}"
    meta = {
        "id": pid,
        "name": payload.name.strip(),
        "customer_tier": payload.customer_tier.strip() if payload.customer_tier else None,
        "discount_pct": float(_q2(payload.discount_pct)),
        "active": payload.active,
        "overrides": {k: float(_q2(v)) for k, v in (payload.overrides or {}).items()},
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_pricelist_upsert",
        entity_type="sales_pricelist",
        entity_id=None,
        summary=f"Saved sales pricelist '{meta['name']}' ({meta['discount_pct']}% off)",
        metadata=meta,
    )
    return SalesPricelistResponse(**meta, updated_at=str(ev.get("created_at") or _now_iso()))


@router.get("/approval-rules", response_model=SalesApprovalRulesResponse)
def get_sales_approval_rules(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    return SalesApprovalRulesResponse(**_load_approval_rules(events_desc))


@router.post("/approval-rules", response_model=SalesApprovalRulesResponse)
def save_sales_approval_rules(
    payload: SalesApprovalRulesUpsertRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    meta = {
        "max_auto_discount_pct": float(_q2(payload.max_auto_discount_pct)),
        "max_auto_order_value": (
            float(_q2(payload.max_auto_order_value))
            if payload.max_auto_order_value is not None
            else None
        ),
        "owner_discount_threshold_pct": float(_q2(payload.owner_discount_threshold_pct)),
        "owner_value_threshold": (
            float(_q2(payload.owner_value_threshold))
            if payload.owner_value_threshold is not None
            else None
        ),
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_approval_rules_upsert",
        entity_type="sales_config",
        entity_id=None,
        summary=f"Updated sales discount approval rules (auto max {meta['max_auto_discount_pct']}%)",
        metadata=meta,
    )
    return SalesApprovalRulesResponse(**meta)


@router.get("/teams", response_model=list[SalesTeamResponse])
def list_sales_teams(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    teams = _load_teams(events_desc)

    users_res = (
        admin_client.table("users")
        .select("id, full_name, email")
        .eq("company_id", current_user.company_id)
        .execute()
    )
    user_map = {str(u["id"]): (u.get("full_name") or u["email"]) for u in (users_res.data or [])}

    out = []
    for t in teams.values():
        mids = [str(m) for m in (t.get("member_ids") or [])]
        out.append(
            SalesTeamResponse(
                id=t["id"],
                name=t["name"],
                member_ids=mids,
                member_names=[user_map.get(m, "Member") for m in mids],
                monthly_target=float(_d(t.get("monthly_target"))),
                commission_pct=float(_d(t.get("commission_pct"))),
                active=bool(t.get("active", True)),
                updated_at=t.get("updated_at"),
            )
        )
    return out


@router.post("/teams", response_model=SalesTeamResponse)
def upsert_sales_team(
    payload: SalesTeamUpsertRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    tid = payload.id or f"team_{secrets.token_hex(4)}"
    meta = {
        "id": tid,
        "name": payload.name.strip(),
        "member_ids": [str(m) for m in payload.member_ids],
        "monthly_target": float(_q2(payload.monthly_target)),
        "commission_pct": float(_q2(payload.commission_pct)),
        "active": payload.active,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_team_upsert",
        entity_type="sales_team",
        entity_id=None,
        summary=f"Saved sales team '{meta['name']}' (target {meta['monthly_target']})",
        metadata=meta,
    )
    users_res = (
        admin_client.table("users")
        .select("id, full_name, email")
        .eq("company_id", current_user.company_id)
        .execute()
    )
    user_map = {str(u["id"]): (u.get("full_name") or u["email"]) for u in (users_res.data or [])}
    return SalesTeamResponse(
        **meta,
        member_names=[user_map.get(m, "Member") for m in meta["member_ids"]],
        updated_at=str(ev.get("created_at") or _now_iso()),
    )


# =========================================================
# Odoo-Style Chatter & Activities (Orders & Leads)
# =========================================================


@router.get("/chatter/{entity_type}/{entity_id}", response_model=list[SalesChatterEntryResponse])
def get_sales_chatter(
    entity_type: Literal["order", "lead"],
    entity_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    res = (
        admin_client.table("audit_logs")
        .select("id, metadata, created_at")
        .eq("company_id", current_user.company_id)
        .eq("action", "sales_chatter")
        .eq("entity_id", str(entity_id))
        .order("created_at", desc=True)
        .limit(200)
        .execute()
    )
    out = []
    for ev in res.data or []:
        meta = ev.get("metadata") or {}
        if meta.get("entity_type") and meta.get("entity_type") != entity_type:
            continue
        out.append(
            SalesChatterEntryResponse(
                id=str(ev["id"]),
                entity_type=meta.get("entity_type") or entity_type,
                entity_id=str(entity_id),
                entry_type=meta.get("entry_type") or "note",
                activity_kind=meta.get("activity_kind"),
                due_date=meta.get("due_date"),
                message=meta.get("message") or "",
                author_name=meta.get("author_name"),
                attachment=meta.get("attachment"),
                created_at=str(ev.get("created_at") or ""),
            )
        )
    return out


@router.post("/chatter/{entity_type}/{entity_id}", response_model=SalesChatterEntryResponse, status_code=status.HTTP_201_CREATED)
def post_sales_chatter(
    entity_type: Literal["order", "lead"],
    entity_id: UUID,
    payload: SalesChatterPostRequest,
    current_user: UserProfile = Depends(require_roles(*SALES_ROLES)),
):
    admin_client = _get_client_or_503()
    author = current_user.full_name or current_user.email
    meta = {
        "entity_type": entity_type,
        "entity_id": str(entity_id),
        "entry_type": payload.entry_type,
        "activity_kind": payload.activity_kind,
        "due_date": payload.due_date,
        "message": payload.message.strip(),
        "author_name": author,
        "attachment": payload.attachment.model_dump() if payload.attachment else None,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_chatter",
        entity_type=f"sales_{entity_type}",
        entity_id=str(entity_id),
        summary=f"[{payload.entry_type}] {payload.message.strip()[:80]}",
        metadata=meta,
    )
    return SalesChatterEntryResponse(
        id=str(ev["id"]),
        entity_type=entity_type,
        entity_id=str(entity_id),
        entry_type=payload.entry_type,
        activity_kind=payload.activity_kind,
        due_date=payload.due_date,
        message=meta["message"],
        author_name=author,
        attachment=meta["attachment"],
        created_at=str(ev.get("created_at") or _now_iso()),
    )


# =========================================================
# CRM Pipeline Enhancements (Leads)
# =========================================================


def _load_lead_meta_map(events_desc: list[dict]) -> dict[str, dict]:
    meta_map: dict[str, dict] = {}
    for ev in reversed(events_desc):
        if ev["action"] == "sales_lead_stage":
            lid = str(ev.get("entity_id") or "")
            if lid:
                prev = meta_map.get(lid, {})
                meta_map[lid] = {**prev, **(ev.get("metadata") or {})}
        elif ev["action"] == "sales_lead_convert_quote":
            lid = str(ev.get("entity_id") or "")
            if lid:
                prev = meta_map.get(lid, {})
                meta_map[lid] = {
                    **prev,
                    "converted_quote_id": (ev.get("metadata") or {}).get("order_id"),
                    "converted_quote_number": (ev.get("metadata") or {}).get("order_number"),
                }
    return meta_map


@router.get("/leads")
def list_enriched_leads(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    leads_res = (
        admin_client.table("leads")
        .select(
            "id, company_id, name, contact_name, phone, email, company_name, source, "
            "expected_value, stage, notes, converted_customer_id, assigned_to, created_at, updated_at"
        )
        .eq("company_id", current_user.company_id)
        .order("updated_at", desc=True)
        .execute()
    )
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    meta_map = _load_lead_meta_map(events_desc)

    enriched = []
    for row in leads_res.data or []:
        lid = str(row["id"])
        m = meta_map.get(lid, {})
        pipeline_stage = m.get("stage") or row.get("stage") or "new"
        prob = (
            int(m["probability_pct"])
            if m.get("probability_pct") is not None
            else DEFAULT_STAGE_PROBABILITY.get(pipeline_stage, 20)
        )
        exp_rev = (
            float(_d(m["expected_revenue"]))
            if m.get("expected_revenue") is not None
            else float(_d(row.get("expected_value")))
        )
        enriched.append(
            {
                **row,
                "id": lid,
                "company_id": str(row["company_id"]),
                "stage": pipeline_stage,
                "db_stage": row.get("stage") or "new",
                "probability_pct": prob,
                "expected_revenue": exp_rev,
                "expected_value": float(_d(row.get("expected_value"))),
                "next_activity": m.get("next_activity"),
                "next_activity_date": m.get("next_activity_date"),
                "lost_reason": m.get("lost_reason"),
                "converted_quote_id": m.get("converted_quote_id"),
                "converted_quote_number": m.get("converted_quote_number"),
            }
        )
    return enriched


@router.patch("/leads/{lead_id}/stage")
def update_lead_pipeline_stage(
    lead_id: UUID,
    payload: SalesLeadStageUpdate,
    current_user: UserProfile = Depends(require_roles(*SALES_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    lid = str(lead_id)

    lead_res = (
        admin_client.table("leads")
        .select("id, name, expected_value, stage")
        .eq("id", lid)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not lead_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

    db_stage = DB_STAGE_MAP.get(payload.stage, "qualified")
    update_fields: dict = {"stage": db_stage}
    if payload.expected_revenue is not None:
        update_fields["expected_value"] = float(_q2(payload.expected_revenue))

    admin_client.table("leads").update(update_fields).eq("id", lid).eq(
        "company_id", company_id
    ).execute()

    prob = (
        payload.probability_pct
        if payload.probability_pct is not None
        else DEFAULT_STAGE_PROBABILITY.get(payload.stage, 25)
    )
    meta = {
        "lead_id": lid,
        "stage": payload.stage,
        "probability_pct": prob,
        "expected_revenue": (
            float(_q2(payload.expected_revenue))
            if payload.expected_revenue is not None
            else float(_d(lead_res.data[0].get("expected_value")))
        ),
        "next_activity": payload.next_activity,
        "next_activity_date": payload.next_activity_date,
        "lost_reason": payload.lost_reason if payload.stage == "lost" else None,
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="sales_lead_stage",
        entity_type="lead",
        entity_id=lid,
        summary=f"Moved lead '{lead_res.data[0]['name']}' to {payload.stage} ({prob}%)",
        metadata=meta,
    )
    return {
        "id": lid,
        **meta,
        "db_stage": db_stage,
    }


@router.post("/leads/{lead_id}/convert-to-quote", status_code=status.HTTP_201_CREATED)
def convert_lead_to_quote(
    lead_id: UUID,
    payload: SalesLeadConvertQuoteRequest,
    current_user: UserProfile = Depends(require_roles(*SALES_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    lid = str(lead_id)

    lead_res = (
        admin_client.table("leads")
        .select("id, name, contact_name, company_name, phone, email, expected_value, converted_customer_id, notes")
        .eq("id", lid)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not lead_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")
    lead = lead_res.data[0]

    customer_id = lead.get("converted_customer_id")
    if not customer_id:
        customer_name = (
            (lead.get("company_name") or "").strip()
            or (lead.get("contact_name") or "").strip()
            or lead["name"]
        )
        cust_res = (
            admin_client.table("customers")
            .insert(
                {
                    "company_id": company_id,
                    "name": customer_name,
                    "phone": lead.get("phone"),
                    "email": lead.get("email"),
                    "is_active": True,
                }
            )
            .execute()
        )
        if not cust_res.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to create customer for lead",
            )
        customer_id = str(cust_res.data[0]["id"])
        admin_client.table("leads").update(
            {"converted_customer_id": customer_id, "stage": "qualified"}
        ).eq("id", lid).eq("company_id", company_id).execute()

    items = list(payload.items)
    if not items:
        prod_res = (
            admin_client.table("products")
            .select("id, sale_price, gst_rate")
            .eq("company_id", company_id)
            .eq("is_active", True)
            .limit(1)
            .execute()
        )
        if not prod_res.data:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please add at least one product before converting a lead to a quotation.",
            )
        first_prod = prod_res.data[0]
        from schemas import SalesOrderItemCreate

        exp_val = _q2(_d(lead.get("expected_value")))
        items = [
            SalesOrderItemCreate(
                product_id=UUID(str(first_prod["id"])),
                description=lead["name"],
                ordered_qty=Decimal("1.00"),
                unit_price=exp_val if exp_val > 0 else _q2(_d(first_prod["sale_price"])),
                tax_rate=_q2(_d(first_prod.get("gst_rate") or 18)),
                discount_pct=Decimal("0.00"),
            )
        ]

    events_desc = _fetch_sales_events(admin_client, company_id)
    order_payload = SalesOrderCreate(
        customer_id=UUID(str(customer_id)),
        payment_terms=payload.payment_terms,
        validity_date=payload.validity_date,
        source_lead_id=lead_id,
        notes=payload.notes or lead.get("notes") or f"Converted from CRM lead: {lead['name']}",
        items=items,
    )
    order = _create_sales_order_internal(
        admin_client,
        company_id=company_id,
        user=current_user,
        payload=order_payload,
        events_desc=events_desc,
    )

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="sales_lead_convert_quote",
        entity_type="lead",
        entity_id=lid,
        summary=f"Converted lead '{lead['name']}' to quotation {order.order_number}",
        metadata={
            "lead_id": lid,
            "order_id": order.id,
            "order_number": order.order_number,
            "customer_id": str(customer_id),
        },
    )
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="sales_lead_stage",
        entity_type="lead",
        entity_id=lid,
        summary=f"Lead '{lead['name']}' moved to proposal ({order.order_number})",
        metadata={
            "lead_id": lid,
            "stage": "proposal",
            "probability_pct": 65,
            "expected_revenue": order.grand_total,
        },
    )

    return {"lead_id": lid, "customer_id": str(customer_id), "order": order}


# =========================================================
# Recurring Sales Orders / Subscriptions
# =========================================================


def _load_recurring_templates(events_desc: list[dict]) -> dict[str, dict]:
    templates: dict[str, dict] = {}
    run_counts: dict[str, int] = {}
    last_dates: dict[str, str] = {}
    ran_keys: set[tuple[str, str]] = set()

    for ev in reversed(events_desc):
        if ev["action"] == "sales_recurring_upsert":
            meta = ev.get("metadata") or {}
            tid = str(ev.get("entity_id") or meta.get("id") or "")
            if tid:
                templates[tid] = {**meta, "id": tid}
        elif ev["action"] == "sales_recurring_run":
            meta = ev.get("metadata") or {}
            tid = str(ev.get("entity_id") or meta.get("template_id") or "")
            sched = str(meta.get("scheduled_date") or "")
            if tid:
                run_counts[tid] = run_counts.get(tid, 0) + 1
                last_dates[tid] = str(ev.get("created_at") or "")[:10]
                if sched:
                    ran_keys.add((tid, sched))
                if tid in templates and meta.get("next_run_date"):
                    templates[tid]["next_run_date"] = meta["next_run_date"]

    for tid, t in templates.items():
        t["created_count"] = run_counts.get(tid, 0)
        t["last_run_date"] = last_dates.get(tid)
        t["_ran_keys"] = ran_keys
    return templates


@router.get("/recurring", response_model=list[RecurringSalesResponse])
def list_recurring_sales(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_sales_events(admin_client, current_user.company_id)
    templates = _load_recurring_templates(events_desc)

    cust_res = (
        admin_client.table("customers")
        .select("id, name")
        .eq("company_id", current_user.company_id)
        .execute()
    )
    cust_map = {str(c["id"]): c["name"] for c in (cust_res.data or [])}

    out = []
    for t in templates.values():
        out.append(
            RecurringSalesResponse(
                id=t["id"],
                name=t["name"],
                customer_id=t["customer_id"],
                customer_name=cust_map.get(t["customer_id"], "Customer"),
                frequency=t["frequency"],
                next_run_date=t["next_run_date"],
                last_run_date=t.get("last_run_date"),
                payment_terms=t.get("payment_terms") or "net_15",
                notes=t.get("notes"),
                active=bool(t.get("active", True)),
                created_count=int(t.get("created_count", 0)),
                items=t.get("items") or [],
            )
        )
    out.sort(key=lambda x: x.next_run_date)
    return out


@router.post("/recurring", response_model=RecurringSalesResponse)
def upsert_recurring_sales(
    payload: RecurringSalesCreateRequest,
    current_user: UserProfile = Depends(require_roles(*SALES_ROLES)),
):
    admin_client = _get_client_or_503()
    cust_res = (
        admin_client.table("customers")
        .select("id, name")
        .eq("id", str(payload.customer_id))
        .eq("company_id", current_user.company_id)
        .limit(1)
        .execute()
    )
    if not cust_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found")

    tid = str(payload.id) if payload.id else str(uuid4())
    items_json = [
        {
            "product_id": str(it.product_id),
            "description": it.description,
            "ordered_qty": float(_q2(it.ordered_qty)),
            "unit_price": float(_q2(it.unit_price)) if it.unit_price is not None else None,
            "tax_rate": float(_q2(it.tax_rate)) if it.tax_rate is not None else None,
            "discount_pct": float(_q2(it.discount_pct)),
        }
        for it in payload.items
    ]
    meta = {
        "id": tid,
        "name": payload.name.strip(),
        "customer_id": str(payload.customer_id),
        "frequency": payload.frequency,
        "next_run_date": payload.next_run_date,
        "payment_terms": payload.payment_terms,
        "notes": payload.notes,
        "active": payload.active,
        "items": items_json,
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="sales_recurring_upsert",
        entity_type="sales_recurring",
        entity_id=tid,
        summary=f"Saved recurring sales template '{meta['name']}' ({meta['frequency']})",
        metadata=meta,
    )
    return RecurringSalesResponse(
        **meta,
        customer_name=cust_res.data[0]["name"],
        created_count=0,
        last_run_date=None,
    )


@router.post("/recurring/run-due", response_model=RecurringRunDueResponse)
def run_due_recurring_sales(
    current_user: UserProfile = Depends(require_roles(*SALES_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_sales_events(admin_client, company_id)
    templates = _load_recurring_templates(events_desc)
    today_iso = date.today().isoformat()
    generated: list[dict] = []

    from schemas import SalesOrderItemCreate

    for tid, t in templates.items():
        if not t.get("active", True):
            continue
        sched_date = str(t.get("next_run_date") or "")[:10]
        if not sched_date or sched_date > today_iso:
            continue
        ran_keys = t.get("_ran_keys") or set()
        if (tid, sched_date) in ran_keys:
            continue

        order_items = [
            SalesOrderItemCreate(
                product_id=UUID(str(it["product_id"])),
                description=it.get("description"),
                ordered_qty=_d(it["ordered_qty"]),
                unit_price=_d(it["unit_price"]) if it.get("unit_price") is not None else None,
                tax_rate=_d(it["tax_rate"]) if it.get("tax_rate") is not None else None,
                discount_pct=_d(it.get("discount_pct") or 0),
            )
            for it in (t.get("items") or [])
        ]
        if not order_items:
            continue

        order_payload = SalesOrderCreate(
            customer_id=UUID(str(t["customer_id"])),
            payment_terms=t.get("payment_terms") or "net_15",
            notes=f"Auto-generated from recurring template: {t['name']} ({sched_date})",
            items=order_items,
        )
        refreshed_events = _fetch_sales_events(admin_client, company_id)
        order = _create_sales_order_internal(
            admin_client,
            company_id=company_id,
            user=current_user,
            payload=order_payload,
            events_desc=refreshed_events,
        )

        next_date = _advance_date(sched_date, t["frequency"])
        _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            action="sales_recurring_run",
            entity_type="sales_recurring",
            entity_id=tid,
            summary=f"Generated {order.order_number} from recurring template '{t['name']}'",
            metadata={
                "template_id": tid,
                "scheduled_date": sched_date,
                "next_run_date": next_date,
                "order_id": order.id,
                "order_number": order.order_number,
            },
        )
        generated.append(
            {
                "template_id": tid,
                "template_name": t["name"],
                "order_id": order.id,
                "order_number": order.order_number,
                "grand_total": order.grand_total,
                "next_run_date": next_date,
            }
        )

    return RecurringRunDueResponse(
        generated_count=len(generated),
        generated_orders=generated,
    )


# =========================================================
# Sales Analytics & Conversion Reports
# =========================================================


@router.get("/analytics", response_model=SalesAnalyticsResponse)
def get_sales_analytics(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_sales_events(admin_client, company_id)
    orders_map = _reconstruct_orders(events_desc)
    teams = _load_teams(events_desc)
    lead_meta = _load_lead_meta_map(events_desc)

    inv_res = (
        admin_client.table("invoices")
        .select("id, customer_id, invoice_date, grand_total, status")
        .eq("company_id", company_id)
        .neq("status", "cancelled")
        .execute()
    )
    prod_res = (
        admin_client.table("products")
        .select("id, name, purchase_price, sale_price")
        .eq("company_id", company_id)
        .execute()
    )
    prod_cost_map = {str(p["id"]): _d(p.get("purchase_price")) for p in (prod_res.data or [])}

    leads_res = (
        admin_client.table("leads")
        .select("id, stage, expected_value")
        .eq("company_id", company_id)
        .execute()
    )

    cust_res = (
        admin_client.table("customers")
        .select("id, name")
        .eq("company_id", company_id)
        .execute()
    )
    cust_name_map = {str(c["id"]): c["name"] for c in (cust_res.data or [])}

    invoiced_revenue = sum((_d(r.get("grand_total")) for r in (inv_res.data or [])), Decimal("0.00"))
    non_cancelled_orders = [o for o in orders_map.values() if o["status"] != "cancelled"]
    confirmed_orders = [
        o for o in non_cancelled_orders if o["status"] not in ("draft", "sent", "pending_approval")
    ]
    total_quotes = len(non_cancelled_orders)
    confirmed_count = len(confirmed_orders)
    win_rate_pct = round((confirmed_count / total_quotes) * 100, 1) if total_quotes > 0 else 0.0

    order_revenue = sum((_d(o.get("grand_total")) for o in confirmed_orders), Decimal("0.00"))
    effective_revenue = order_revenue if order_revenue > 0 else invoiced_revenue
    avg_order_value = (
        float(_q2(order_revenue / confirmed_count))
        if confirmed_count > 0
        else (float(_q2(invoiced_revenue / len(inv_res.data))) if inv_res.data else 0.0)
    )

    credit_notes_total = Decimal("0.00")
    est_cost = Decimal("0.00")
    est_rev_for_margin = Decimal("0.00")

    monthly_buckets: dict[str, Decimal] = {}
    cust_totals: dict[str, dict] = {}
    prod_totals: dict[str, dict] = {}
    team_rev: dict[str, Decimal] = {}
    sp_rev: dict[str, dict] = {}

    for o in confirmed_orders:
        ym = str(o.get("created_at") or "")[:7] or date.today().strftime("%Y-%m")
        gt = _d(o.get("grand_total"))
        monthly_buckets[ym] = monthly_buckets.get(ym, Decimal("0.00")) + gt

        cid = o["customer_id"]
        entry = cust_totals.setdefault(
            cid, {"customer_id": cid, "name": o.get("customer_name") or cust_name_map.get(cid, "Customer"), "revenue": Decimal("0.00"), "orders": 0}
        )
        entry["revenue"] += gt
        entry["orders"] += 1

        tid = o.get("team_id") or ""
        if tid:
            team_rev[tid] = team_rev.get(tid, Decimal("0.00")) + gt

        sp_name = o.get("salesperson_name") or "Unassigned"
        sp_entry = sp_rev.setdefault(sp_name, {"name": sp_name, "revenue": Decimal("0.00"), "orders": 0})
        sp_entry["revenue"] += gt
        sp_entry["orders"] += 1

        for cn in o.get("credit_notes") or []:
            credit_notes_total += _d(cn.get("total_amount"))

        for pid, it in o["items_map"].items():
            qty = _d(it.get("ordered_qty"))
            taxable = _d(it.get("taxable_amount"))
            cost = prod_cost_map.get(pid, Decimal("0.00")) * qty
            est_rev_for_margin += taxable
            est_cost += cost
            pe = prod_totals.setdefault(
                pid, {"product_id": pid, "name": it["description"], "qty": Decimal("0.00"), "revenue": Decimal("0.00")}
            )
            pe["qty"] += qty
            pe["revenue"] += _d(it.get("line_total"))

    # Supplement monthly/customer stats from direct invoices if no confirmed sales orders yet
    if not confirmed_orders and inv_res.data:
        for inv in inv_res.data:
            ym = str(inv.get("invoice_date") or "")[:7]
            gt = _d(inv.get("grand_total"))
            if ym:
                monthly_buckets[ym] = monthly_buckets.get(ym, Decimal("0.00")) + gt
            cid = str(inv["customer_id"])
            entry = cust_totals.setdefault(
                cid, {"customer_id": cid, "name": cust_name_map.get(cid, "Customer"), "revenue": Decimal("0.00"), "orders": 0}
            )
            entry["revenue"] += gt
            entry["orders"] += 1

    # CRM Pipeline Breakdown
    stage_buckets: dict[str, dict] = {}
    pipeline_raw = Decimal("0.00")
    pipeline_weighted = Decimal("0.00")
    for row in leads_res.data or []:
        lid = str(row["id"])
        m = lead_meta.get(lid, {})
        st = m.get("stage") or row.get("stage") or "new"
        val = _d(m.get("expected_revenue") if m.get("expected_revenue") is not None else row.get("expected_value"))
        prob = int(m["probability_pct"]) if m.get("probability_pct") is not None else DEFAULT_STAGE_PROBABILITY.get(st, 20)
        b = stage_buckets.setdefault(st, {"stage": st, "count": 0, "raw_value": Decimal("0.00"), "weighted_value": Decimal("0.00")})
        b["count"] += 1
        b["raw_value"] += val
        if st not in ("won", "lost"):
            w = _q2(val * Decimal(prob) / Decimal("100"))
            b["weighted_value"] += w
            pipeline_raw += val
            pipeline_weighted += w

    est_margin = _q2(est_rev_for_margin - est_cost)
    est_margin_pct = (
        round(float(est_margin / est_rev_for_margin * Decimal("100")), 1)
        if est_rev_for_margin > 0
        else 0.0
    )

    team_perf = []
    for tid, t in teams.items():
        rev = team_rev.get(tid, Decimal("0.00"))
        target = _d(t.get("monthly_target"))
        pct = round(float(rev / target * Decimal("100")), 1) if target > 0 else 0.0
        team_perf.append(
            {
                "team_id": tid,
                "name": t["name"],
                "revenue": float(_q2(rev)),
                "monthly_target": float(_q2(target)),
                "achievement_pct": pct,
                "commission_est": float(_q2(rev * _d(t.get("commission_pct")) / Decimal("100"))),
            }
        )

    return SalesAnalyticsResponse(
        total_revenue=float(_q2(effective_revenue)),
        invoiced_revenue=float(_q2(invoiced_revenue)),
        total_orders=len(non_cancelled_orders),
        total_quotes=total_quotes,
        confirmed_orders=confirmed_count,
        win_rate_pct=win_rate_pct,
        avg_order_value=avg_order_value,
        pipeline_raw_value=float(_q2(pipeline_raw)),
        pipeline_weighted_value=float(_q2(pipeline_weighted)),
        credit_notes_total=float(_q2(credit_notes_total)),
        estimated_margin=float(est_margin),
        estimated_margin_pct=est_margin_pct,
        monthly_revenue=[
            {"month": ym, "revenue": float(_q2(val))}
            for ym, val in sorted(monthly_buckets.items())[-12:]
        ],
        top_customers=[
            {
                "customer_id": v["customer_id"],
                "name": v["name"],
                "revenue": float(_q2(v["revenue"])),
                "orders": v["orders"],
            }
            for v in sorted(cust_totals.values(), key=lambda x: x["revenue"], reverse=True)[:8]
        ],
        top_products=[
            {
                "product_id": v["product_id"],
                "name": v["name"],
                "qty": float(_q2(v["qty"])),
                "revenue": float(_q2(v["revenue"])),
            }
            for v in sorted(prod_totals.values(), key=lambda x: x["revenue"], reverse=True)[:8]
        ],
        team_performance=team_perf,
        salesperson_performance=[
            {"name": v["name"], "revenue": float(_q2(v["revenue"])), "orders": v["orders"]}
            for v in sorted(sp_rev.values(), key=lambda x: x["revenue"], reverse=True)[:8]
        ],
        crm_stage_breakdown=[
            {
                "stage": b["stage"],
                "count": b["count"],
                "raw_value": float(_q2(b["raw_value"])),
                "weighted_value": float(_q2(b["weighted_value"])),
            }
            for b in stage_buckets.values()
        ],
    )
