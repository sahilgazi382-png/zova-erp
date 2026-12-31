from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from auth import get_current_user, get_supabase_client
from schemas import UserProfile

router = APIRouter(prefix="/ledger", tags=["ledger"])


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _to_dec(value) -> Decimal:
    try:
        return Decimal(str(value or 0))
    except Exception:
        return Decimal("0.00")


def _parse_iso_date(value: Optional[str]) -> Optional[date]:
    if not value:
        return None
    raw = str(value)[:10]
    try:
        return date.fromisoformat(raw)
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


def _empty_ageing() -> dict[str, Decimal]:
    return {
        "0_30": Decimal("0.00"),
        "31_60": Decimal("0.00"),
        "61_90": Decimal("0.00"),
        "90_plus": Decimal("0.00"),
    }


def _bucket_for_days(days_old: int) -> str:
    if days_old <= 30:
        return "0_30"
    if days_old <= 60:
        return "31_60"
    if days_old <= 90:
        return "61_90"
    return "90_plus"


def _serialize_ageing(buckets: dict[str, Decimal]) -> dict[str, float]:
    return {k: float(_q2(v)) for k, v in buckets.items()}


def _compute_customer_ageing(invoices: list[dict], total_paid: Decimal, today: date) -> dict[str, Decimal]:
    """Allocate recorded payments FIFO against oldest non-cancelled invoices."""
    buckets = _empty_ageing()
    remaining_payment = _q2(max(total_paid, Decimal("0.00")))

    sorted_invs = sorted(
        invoices,
        key=lambda r: (str(r.get("invoice_date") or ""), str(r.get("created_at") or "")),
    )
    for inv in sorted_invs:
        grand = _q2(_to_dec(inv.get("grand_total")))
        if inv.get("status") == "paid":
            # Respect explicit paid status if already marked settled
            paid_against = min(grand, remaining_payment)
            remaining_payment = max(Decimal("0.00"), remaining_payment - paid_against)
            continue

        if remaining_payment >= grand:
            remaining_payment -= grand
            outstanding = Decimal("0.00")
        else:
            outstanding = grand - remaining_payment
            remaining_payment = Decimal("0.00")

        if outstanding > Decimal("0.00"):
            inv_dt = _parse_iso_date(inv.get("invoice_date")) or today
            days_old = max(0, (today - inv_dt).days)
            buckets[_bucket_for_days(days_old)] += outstanding

    return buckets


def _compute_supplier_ageing(bills: list[dict], today: date) -> dict[str, Decimal]:
    buckets = _empty_ageing()
    for bill in bills:
        if bill.get("status") == "paid":
            continue
        amount = _q2(_to_dec(bill.get("grand_total")))
        if amount <= Decimal("0.00"):
            continue
        bill_dt = _parse_iso_date(bill.get("bill_date")) or today
        days_old = max(0, (today - bill_dt).days)
        buckets[_bucket_for_days(days_old)] += amount
    return buckets


class AgeingBuckets(BaseModel):
    days_0_30: float
    days_31_60: float
    days_61_90: float
    days_90_plus: float


def _ageing_model(buckets: dict[str, Decimal]) -> AgeingBuckets:
    s = _serialize_ageing(buckets)
    return AgeingBuckets(
        days_0_30=s["0_30"],
        days_31_60=s["31_60"],
        days_61_90=s["61_90"],
        days_90_plus=s["90_plus"],
    )


class LedgerEntry(BaseModel):
    id: str
    date: str
    ref_number: str
    entry_type: str
    description: str
    status: Optional[str] = None
    debit: float
    credit: float
    running_balance: float


class LedgerPartnerInfo(BaseModel):
    id: str
    name: str
    phone: Optional[str] = None
    email: Optional[str] = None
    gstin: Optional[str] = None
    state_code: Optional[str] = None
    address: Optional[str] = None


class CustomerLedgerResponse(BaseModel):
    partner_type: Literal["customer"] = "customer"
    partner: LedgerPartnerInfo
    from_date: Optional[str] = None
    to_date: Optional[str] = None
    opening_balance: float
    period_debit: float
    period_credit: float
    closing_balance: float
    total_invoiced: float
    total_paid: float
    net_balance_due: float
    ageing: AgeingBuckets
    entries: list[LedgerEntry]


class SupplierLedgerResponse(BaseModel):
    partner_type: Literal["supplier"] = "supplier"
    partner: LedgerPartnerInfo
    from_date: Optional[str] = None
    to_date: Optional[str] = None
    opening_balance: float
    period_debit: float
    period_credit: float
    closing_balance: float
    total_billed: float
    total_paid: float
    net_payable: float
    ageing: AgeingBuckets
    entries: list[LedgerEntry]


class LedgerCustomerSummaryRow(BaseModel):
    id: str
    name: str
    phone: Optional[str] = None
    email: Optional[str] = None
    gstin: Optional[str] = None
    state_code: Optional[str] = None
    total_invoiced: float
    total_paid: float
    balance_due: float
    invoice_count: int
    unpaid_count: int
    ageing: AgeingBuckets


class LedgerSupplierSummaryRow(BaseModel):
    id: str
    name: str
    phone: Optional[str] = None
    email: Optional[str] = None
    gstin: Optional[str] = None
    state_code: Optional[str] = None
    total_billed: float
    total_paid: float
    balance_payable: float
    bill_count: int
    unpaid_count: int
    ageing: AgeingBuckets


class LedgerSummaryResponse(BaseModel):
    total_receivable: float
    total_payable: float
    overdue_count: int
    receivable_ageing: AgeingBuckets
    payable_ageing: AgeingBuckets
    customers: list[LedgerCustomerSummaryRow]
    suppliers: list[LedgerSupplierSummaryRow]


@router.get("/summary", response_model=LedgerSummaryResponse)
def get_ledger_summary(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    today = date.today()

    try:
        cust_res = (
            admin_client.table("customers")
            .select("id, name, phone, email, gstin, state_code, is_active")
            .eq("company_id", company_id)
            .order("name", desc=False)
            .execute()
        )
        inv_res = (
            admin_client.table("invoices")
            .select("id, customer_id, invoice_date, status, grand_total, created_at")
            .eq("company_id", company_id)
            .neq("status", "cancelled")
            .execute()
        )
        pay_res = (
            admin_client.table("payments")
            .select("invoice_id, amount")
            .eq("company_id", company_id)
            .execute()
        )
        sup_res = (
            admin_client.table("suppliers")
            .select("id, name, phone, email, gstin, state_code, is_active")
            .eq("company_id", company_id)
            .order("name", desc=False)
            .execute()
        )
        bill_res = (
            admin_client.table("purchase_bills")
            .select("id, supplier_id, bill_date, status, grand_total")
            .eq("company_id", company_id)
            .neq("status", "cancelled")
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to compute ledger summary: {exc}",
        ) from exc

    invoices_by_customer: dict[str, list[dict]] = {}
    invoice_to_customer: dict[str, str] = {}
    overdue_count = 0

    for inv in inv_res.data or []:
        cid = str(inv["customer_id"])
        invoices_by_customer.setdefault(cid, []).append(inv)
        invoice_to_customer[str(inv["id"])] = cid

    payments_by_customer: dict[str, Decimal] = {}
    for pay in pay_res.data or []:
        inv_id = str(pay["invoice_id"])
        cid = invoice_to_customer.get(inv_id)
        if not cid:
            continue
        payments_by_customer[cid] = payments_by_customer.get(cid, Decimal("0.00")) + _to_dec(
            pay.get("amount")
        )

    total_receivable = Decimal("0.00")
    total_rec_ageing = _empty_ageing()
    customer_rows: list[LedgerCustomerSummaryRow] = []

    for cust in cust_res.data or []:
        cid = str(cust["id"])
        invs = invoices_by_customer.get(cid, [])
        total_invoiced = _q2(sum((_to_dec(i.get("grand_total")) for i in invs), Decimal("0.00")))

        # Include invoices explicitly marked paid with no payment row so balance stays accurate
        recorded_paid = _q2(payments_by_customer.get(cid, Decimal("0.00")))
        marked_paid_total = _q2(
            sum(
                (_to_dec(i.get("grand_total")) for i in invs if i.get("status") == "paid"),
                Decimal("0.00"),
            )
        )
        effective_paid = max(recorded_paid, marked_paid_total)
        effective_paid = min(effective_paid, total_invoiced)
        balance_due = _q2(max(Decimal("0.00"), total_invoiced - effective_paid))

        ageing = _compute_customer_ageing(invs, effective_paid, today)
        for k in total_rec_ageing:
            total_rec_ageing[k] += ageing[k]

        unpaid_count = sum(1 for i in invs if i.get("status") != "paid")
        for i in invs:
            if i.get("status") != "paid":
                inv_dt = _parse_iso_date(i.get("invoice_date")) or today
                if (today - inv_dt).days > 30:
                    overdue_count += 1

        total_receivable += balance_due
        customer_rows.append(
            LedgerCustomerSummaryRow(
                id=cid,
                name=cust["name"],
                phone=cust.get("phone"),
                email=cust.get("email"),
                gstin=cust.get("gstin"),
                state_code=cust.get("state_code"),
                total_invoiced=float(total_invoiced),
                total_paid=float(effective_paid),
                balance_due=float(balance_due),
                invoice_count=len(invs),
                unpaid_count=unpaid_count,
                ageing=_ageing_model(ageing),
            )
        )

    customer_rows.sort(key=lambda r: (-r.balance_due, r.name.lower()))

    bills_by_supplier: dict[str, list[dict]] = {}
    for bill in bill_res.data or []:
        sid = str(bill["supplier_id"])
        bills_by_supplier.setdefault(sid, []).append(bill)

    total_payable = Decimal("0.00")
    total_pay_ageing = _empty_ageing()
    supplier_rows: list[LedgerSupplierSummaryRow] = []

    for sup in sup_res.data or []:
        sid = str(sup["id"])
        bills = bills_by_supplier.get(sid, [])
        total_billed = _q2(sum((_to_dec(b.get("grand_total")) for b in bills), Decimal("0.00")))
        total_paid_sup = _q2(
            sum(
                (_to_dec(b.get("grand_total")) for b in bills if b.get("status") == "paid"),
                Decimal("0.00"),
            )
        )
        balance_payable = _q2(max(Decimal("0.00"), total_billed - total_paid_sup))
        ageing = _compute_supplier_ageing(bills, today)
        for k in total_pay_ageing:
            total_pay_ageing[k] += ageing[k]

        unpaid_count = sum(1 for b in bills if b.get("status") != "paid")
        total_payable += balance_payable
        supplier_rows.append(
            LedgerSupplierSummaryRow(
                id=sid,
                name=sup["name"],
                phone=sup.get("phone"),
                email=sup.get("email"),
                gstin=sup.get("gstin"),
                state_code=sup.get("state_code"),
                total_billed=float(total_billed),
                total_paid=float(total_paid_sup),
                balance_payable=float(balance_payable),
                bill_count=len(bills),
                unpaid_count=unpaid_count,
                ageing=_ageing_model(ageing),
            )
        )

    supplier_rows.sort(key=lambda r: (-r.balance_payable, r.name.lower()))

    return LedgerSummaryResponse(
        total_receivable=float(_q2(total_receivable)),
        total_payable=float(_q2(total_payable)),
        overdue_count=overdue_count,
        receivable_ageing=_ageing_model(total_rec_ageing),
        payable_ageing=_ageing_model(total_pay_ageing),
        customers=customer_rows,
        suppliers=supplier_rows,
    )


@router.get("/customers/{customer_id}", response_model=CustomerLedgerResponse)
def get_customer_ledger(
    customer_id: UUID,
    from_date: Optional[date] = Query(default=None),
    to_date: Optional[date] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="from_date cannot be after to_date",
        )

    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    cid = str(customer_id)
    today = date.today()

    try:
        cust_res = (
            admin_client.table("customers")
            .select("id, name, phone, email, gstin, state_code, billing_address")
            .eq("id", cid)
            .eq("company_id", company_id)
            .limit(1)
            .execute()
        )
        cust_rows = cust_res.data or []
        if not cust_rows:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Customer not found",
            )
        cust = cust_rows[0]

        inv_res = (
            admin_client.table("invoices")
            .select("id, invoice_number, invoice_date, status, grand_total, notes, created_at, updated_at")
            .eq("company_id", company_id)
            .eq("customer_id", cid)
            .neq("status", "cancelled")
            .execute()
        )
        invoices = inv_res.data or []
        invoice_ids = [str(i["id"]) for i in invoices]
        inv_map = {str(i["id"]): i for i in invoices}

        payments: list[dict] = []
        if invoice_ids:
            pay_res = (
                admin_client.table("payments")
                .select("id, invoice_id, amount, payment_date, mode, reference, notes, created_at")
                .eq("company_id", company_id)
                .in_("invoice_id", invoice_ids)
                .execute()
            )
            payments = pay_res.data or []
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load customer ledger: {exc}",
        ) from exc

    # Track recorded payments per invoice so invoices marked paid directly also appear settled
    recorded_by_inv: dict[str, Decimal] = {}
    raw_events: list[dict] = []

    for inv in invoices:
        inv_id = str(inv["id"])
        amount = _q2(_to_dec(inv.get("grand_total")))
        inv_date_str = str(inv.get("invoice_date") or today.isoformat())[:10]
        raw_events.append(
            {
                "id": f"inv-{inv_id}",
                "date": inv_date_str,
                "sort_order": 0,
                "created_at": str(inv.get("created_at") or ""),
                "ref_number": inv["invoice_number"],
                "entry_type": "invoice",
                "description": f"Sales Invoice ({inv.get('status', 'issued').title()})",
                "status": inv.get("status"),
                "debit": amount,
                "credit": Decimal("0.00"),
            }
        )

    for pay in payments:
        inv_id = str(pay["invoice_id"])
        amount = _q2(_to_dec(pay.get("amount")))
        recorded_by_inv[inv_id] = recorded_by_inv.get(inv_id, Decimal("0.00")) + amount
        inv_num = inv_map.get(inv_id, {}).get("invoice_number", "INV")
        pay_date_str = str(pay.get("payment_date") or today.isoformat())[:10]
        mode_label = str(pay.get("mode") or "payment").replace("_", " ").title()
        ref = pay.get("reference") or inv_num
        raw_events.append(
            {
                "id": f"pay-{pay['id']}",
                "date": pay_date_str,
                "sort_order": 1,
                "created_at": str(pay.get("created_at") or ""),
                "ref_number": str(ref),
                "entry_type": "payment",
                "description": f"Payment received via {mode_label} ({inv_num})",
                "status": "paid",
                "debit": Decimal("0.00"),
                "credit": amount,
            }
        )

    # Synthetic settlement credit if an invoice was manually marked 'paid' without a payment row
    for inv in invoices:
        if inv.get("status") != "paid":
            continue
        inv_id = str(inv["id"])
        grand = _q2(_to_dec(inv.get("grand_total")))
        rec = _q2(recorded_by_inv.get(inv_id, Decimal("0.00")))
        diff = _q2(grand - rec)
        if diff > Decimal("0.00"):
            settled_date = str(inv.get("updated_at") or inv.get("invoice_date") or today.isoformat())[:10]
            raw_events.append(
                {
                    "id": f"settle-{inv_id}",
                    "date": settled_date,
                    "sort_order": 2,
                    "created_at": str(inv.get("updated_at") or ""),
                    "ref_number": inv["invoice_number"],
                    "entry_type": "payment",
                    "description": f"Invoice marked Paid ({inv['invoice_number']})",
                    "status": "paid",
                    "debit": Decimal("0.00"),
                    "credit": diff,
                }
            )

    raw_events.sort(key=lambda e: (e["date"], e["sort_order"], e["created_at"], e["ref_number"]))

    total_invoiced = _q2(sum((e["debit"] for e in raw_events), Decimal("0.00")))
    total_paid = _q2(sum((e["credit"] for e in raw_events), Decimal("0.00")))
    net_balance_due = _q2(max(Decimal("0.00"), total_invoiced - total_paid))
    ageing = _compute_customer_ageing(invoices, total_paid, today)

    opening_balance = Decimal("0.00")
    period_debit = Decimal("0.00")
    period_credit = Decimal("0.00")
    entries: list[LedgerEntry] = []

    running = Decimal("0.00")
    for evt in raw_events:
        evt_dt = _parse_iso_date(evt["date"])
        if from_date and evt_dt and evt_dt < from_date:
            opening_balance += evt["debit"] - evt["credit"]
            continue
        if to_date and evt_dt and evt_dt > to_date:
            continue

        if not entries and opening_balance != Decimal("0.00") and from_date:
            running = _q2(opening_balance)
            entries.append(
                LedgerEntry(
                    id="opening-balance",
                    date=from_date.isoformat(),
                    ref_number="—",
                    entry_type="opening",
                    description="Opening Balance brought forward",
                    status=None,
                    debit=float(_q2(opening_balance)) if opening_balance > 0 else 0.0,
                    credit=float(_q2(-opening_balance)) if opening_balance < 0 else 0.0,
                    running_balance=float(running),
                )
            )

        period_debit += evt["debit"]
        period_credit += evt["credit"]
        running = _q2(running + evt["debit"] - evt["credit"])
        entries.append(
            LedgerEntry(
                id=evt["id"],
                date=evt["date"],
                ref_number=evt["ref_number"],
                entry_type=evt["entry_type"],
                description=evt["description"],
                status=evt["status"],
                debit=float(_q2(evt["debit"])),
                credit=float(_q2(evt["credit"])),
                running_balance=float(running),
            )
        )

    if not entries and from_date and opening_balance != Decimal("0.00"):
        running = _q2(opening_balance)
        entries.append(
            LedgerEntry(
                id="opening-balance",
                date=from_date.isoformat(),
                ref_number="—",
                entry_type="opening",
                description="Opening Balance brought forward",
                status=None,
                debit=float(_q2(opening_balance)) if opening_balance > 0 else 0.0,
                credit=float(_q2(-opening_balance)) if opening_balance < 0 else 0.0,
                running_balance=float(running),
            )
        )

    closing_balance = _q2(opening_balance + period_debit - period_credit)

    return CustomerLedgerResponse(
        partner=LedgerPartnerInfo(
            id=cid,
            name=cust["name"],
            phone=cust.get("phone"),
            email=cust.get("email"),
            gstin=cust.get("gstin"),
            state_code=cust.get("state_code"),
            address=cust.get("billing_address"),
        ),
        from_date=from_date.isoformat() if from_date else None,
        to_date=to_date.isoformat() if to_date else None,
        opening_balance=float(_q2(opening_balance)),
        period_debit=float(_q2(period_debit)),
        period_credit=float(_q2(period_credit)),
        closing_balance=float(closing_balance),
        total_invoiced=float(total_invoiced),
        total_paid=float(total_paid),
        net_balance_due=float(net_balance_due),
        ageing=_ageing_model(ageing),
        entries=entries,
    )


@router.get("/suppliers/{supplier_id}", response_model=SupplierLedgerResponse)
def get_supplier_ledger(
    supplier_id: UUID,
    from_date: Optional[date] = Query(default=None),
    to_date: Optional[date] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="from_date cannot be after to_date",
        )

    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    sid = str(supplier_id)
    today = date.today()

    try:
        sup_res = (
            admin_client.table("suppliers")
            .select("id, name, phone, email, gstin, state_code, address")
            .eq("id", sid)
            .eq("company_id", company_id)
            .limit(1)
            .execute()
        )
        sup_rows = sup_res.data or []
        if not sup_rows:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Supplier not found",
            )
        sup = sup_rows[0]

        bill_res = (
            admin_client.table("purchase_bills")
            .select("id, bill_number, bill_date, status, grand_total, notes, created_at, updated_at")
            .eq("company_id", company_id)
            .eq("supplier_id", sid)
            .neq("status", "cancelled")
            .execute()
        )
        bills = bill_res.data or []
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load supplier ledger: {exc}",
        ) from exc

    # For supplier payables: bill owed is CREDIT (+payable), bill settled/paid is DEBIT (-payable)
    raw_events: list[dict] = []
    for bill in bills:
        bid = str(bill["id"])
        amount = _q2(_to_dec(bill.get("grand_total")))
        bill_date_str = str(bill.get("bill_date") or today.isoformat())[:10]
        raw_events.append(
            {
                "id": f"bill-{bid}",
                "date": bill_date_str,
                "sort_order": 0,
                "created_at": str(bill.get("created_at") or ""),
                "ref_number": bill["bill_number"],
                "entry_type": "purchase_bill",
                "description": f"Purchase Bill ({bill.get('status', 'received').title()})",
                "status": bill.get("status"),
                "debit": Decimal("0.00"),
                "credit": amount,
            }
        )
        if bill.get("status") == "paid":
            paid_date_str = str(bill.get("updated_at") or bill.get("bill_date") or today.isoformat())[:10]
            raw_events.append(
                {
                    "id": f"paid-{bid}",
                    "date": paid_date_str,
                    "sort_order": 1,
                    "created_at": str(bill.get("updated_at") or ""),
                    "ref_number": bill["bill_number"],
                    "entry_type": "payment_out",
                    "description": f"Bill settled / paid ({bill['bill_number']})",
                    "status": "paid",
                    "debit": amount,
                    "credit": Decimal("0.00"),
                }
            )

    raw_events.sort(key=lambda e: (e["date"], e["sort_order"], e["created_at"], e["ref_number"]))

    total_billed = _q2(sum((e["credit"] for e in raw_events), Decimal("0.00")))
    total_paid = _q2(sum((e["debit"] for e in raw_events), Decimal("0.00")))
    net_payable = _q2(max(Decimal("0.00"), total_billed - total_paid))
    ageing = _compute_supplier_ageing(bills, today)

    opening_balance = Decimal("0.00")
    period_debit = Decimal("0.00")
    period_credit = Decimal("0.00")
    entries: list[LedgerEntry] = []

    running = Decimal("0.00")
    for evt in raw_events:
        evt_dt = _parse_iso_date(evt["date"])
        if from_date and evt_dt and evt_dt < from_date:
            opening_balance += evt["credit"] - evt["debit"]
            continue
        if to_date and evt_dt and evt_dt > to_date:
            continue

        if not entries and opening_balance != Decimal("0.00") and from_date:
            running = _q2(opening_balance)
            entries.append(
                LedgerEntry(
                    id="opening-balance",
                    date=from_date.isoformat(),
                    ref_number="—",
                    entry_type="opening",
                    description="Opening Payable Balance brought forward",
                    status=None,
                    debit=float(_q2(-opening_balance)) if opening_balance < 0 else 0.0,
                    credit=float(_q2(opening_balance)) if opening_balance > 0 else 0.0,
                    running_balance=float(running),
                )
            )

        period_debit += evt["debit"]
        period_credit += evt["credit"]
        running = _q2(running + evt["credit"] - evt["debit"])
        entries.append(
            LedgerEntry(
                id=evt["id"],
                date=evt["date"],
                ref_number=evt["ref_number"],
                entry_type=evt["entry_type"],
                description=evt["description"],
                status=evt["status"],
                debit=float(_q2(evt["debit"])),
                credit=float(_q2(evt["credit"])),
                running_balance=float(running),
            )
        )

    if not entries and from_date and opening_balance != Decimal("0.00"):
        running = _q2(opening_balance)
        entries.append(
            LedgerEntry(
                id="opening-balance",
                date=from_date.isoformat(),
                ref_number="—",
                entry_type="opening",
                description="Opening Payable Balance brought forward",
                status=None,
                debit=float(_q2(-opening_balance)) if opening_balance < 0 else 0.0,
                credit=float(_q2(opening_balance)) if opening_balance > 0 else 0.0,
                running_balance=float(running),
            )
        )

    closing_balance = _q2(opening_balance + period_credit - period_debit)

    return SupplierLedgerResponse(
        partner=LedgerPartnerInfo(
            id=sid,
            name=sup["name"],
            phone=sup.get("phone"),
            email=sup.get("email"),
            gstin=sup.get("gstin"),
            state_code=sup.get("state_code"),
            address=sup.get("address"),
        ),
        from_date=from_date.isoformat() if from_date else None,
        to_date=to_date.isoformat() if to_date else None,
        opening_balance=float(_q2(opening_balance)),
        period_debit=float(_q2(period_debit)),
        period_credit=float(_q2(period_credit)),
        closing_balance=float(closing_balance),
        total_billed=float(total_billed),
        total_paid=float(total_paid),
        net_payable=float(net_payable),
        ageing=_ageing_model(ageing),
        entries=entries,
    )
