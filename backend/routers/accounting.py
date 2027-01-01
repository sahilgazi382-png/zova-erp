import calendar
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import logging
import secrets
from typing import Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin, require_roles
from schemas import (
    AccountResponse,
    AccountUpsertRequest,
    AccountingChatterEntryResponse,
    AccountingChatterPostRequest,
    BankAccountResponse,
    BankAccountUpsertRequest,
    BankReconcileRequest,
    BankStatementBatchCreate,
    BankStatementLineResponse,
    FiscalLockRequest,
    FiscalLockResponse,
    FixedAssetCreate,
    FixedAssetResponse,
    JournalEntryCreate,
    JournalEntryResponse,
    JournalResponse,
    RecurringJournalCreate,
    RecurringJournalResponse,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/accounting", tags=["accounting"])

ACC_ACTIONS = [
    "acc_account_upsert",
    "acc_journal_create",
    "acc_journal_post",
    "acc_journal_reverse",
    "acc_bank_account_upsert",
    "acc_bank_stmt_create",
    "acc_bank_stmt_reconcile",
    "acc_asset_create",
    "acc_asset_depreciate",
    "acc_recurring_upsert",
    "acc_recurring_run",
    "acc_fiscal_lock",
    "acc_chatter",
]

ACC_ROLES = ("accountant", "staff")

STANDARD_COA = [
    {"code": "1000", "name": "Cash", "account_type": "asset", "parent_code": None, "is_system": True},
    {"code": "1010", "name": "Bank", "account_type": "asset", "parent_code": None, "is_system": True},
    {"code": "1100", "name": "Accounts Receivable", "account_type": "asset", "parent_code": None, "is_system": True},
    {"code": "1200", "name": "Inventory", "account_type": "asset", "parent_code": None, "is_system": True},
    {"code": "1300", "name": "Input GST / Tax Credit", "account_type": "asset", "parent_code": None, "is_system": True},
    {"code": "1500", "name": "Fixed Assets", "account_type": "asset", "parent_code": None, "is_system": True},
    {"code": "1510", "name": "Accumulated Depreciation", "account_type": "asset", "parent_code": "1500", "is_system": True},
    {"code": "2000", "name": "Accounts Payable", "account_type": "liability", "parent_code": None, "is_system": True},
    {"code": "2100", "name": "Output GST / Tax Payable", "account_type": "liability", "parent_code": None, "is_system": True},
    {"code": "3000", "name": "Owner's Equity", "account_type": "equity", "parent_code": None, "is_system": True},
    {"code": "3100", "name": "Retained Earnings", "account_type": "equity", "parent_code": None, "is_system": True},
    {"code": "4000", "name": "Sales Revenue", "account_type": "income", "parent_code": None, "is_system": True},
    {"code": "4100", "name": "Other Income", "account_type": "income", "parent_code": None, "is_system": True},
    {"code": "5000", "name": "Cost of Goods Sold", "account_type": "expense", "parent_code": None, "is_system": True},
    {"code": "5100", "name": "Operating Expenses", "account_type": "expense", "parent_code": None, "is_system": True},
    {"code": "5200", "name": "Depreciation Expense", "account_type": "expense", "parent_code": None, "is_system": True},
    {"code": "5300", "name": "Salaries & Wages", "account_type": "expense", "parent_code": None, "is_system": True},
]

DEFAULT_JOURNALS = [
    {"code": "SAL", "name": "Sales Journal", "journal_type": "sale"},
    {"code": "PUR", "name": "Purchases Journal", "journal_type": "purchase"},
    {"code": "BNK", "name": "Bank Journal", "journal_type": "bank"},
    {"code": "CSH", "name": "Cash Journal", "journal_type": "cash"},
    {"code": "MISC", "name": "Miscellaneous Journal", "journal_type": "general"},
]


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _d(value) -> Decimal:
    try:
        return Decimal(str(value or 0))
    except Exception:
        return Decimal("0.00")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_date(val: Optional[str]) -> Optional[date]:
    if not val:
        return None
    try:
        return date.fromisoformat(str(val)[:10])
    except ValueError:
        return None


def _add_months(d_obj: date, months: int) -> date:
    idx = d_obj.month - 1 + months
    y = d_obj.year + idx // 12
    m = idx % 12 + 1
    day = min(d_obj.day, calendar.monthrange(y, m)[1])
    return date(y, m, day)


def _advance_date(iso_date: str, frequency: str) -> str:
    dt = _parse_date(iso_date) or date.today()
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
            detail=f"Failed to persist accounting event ({action}): {exc}",
        ) from exc


def _fetch_acc_events(admin_client, company_id: str, limit: int = 3500) -> list[dict]:
    res = (
        admin_client.table("audit_logs")
        .select("id, action, entity_id, user_id, metadata, created_at")
        .eq("company_id", company_id)
        .in_("action", ACC_ACTIONS)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return res.data or []


def _load_accounts(events_desc: list[dict]) -> dict[str, dict]:
    accounts = {a["code"]: {**a, "is_active": True} for a in STANDARD_COA}
    for ev in reversed(events_desc):
        if ev["action"] == "acc_account_upsert":
            m = ev.get("metadata") or {}
            code = str(m.get("code") or "").upper()
            if code:
                accounts[code] = {
                    "code": code,
                    "name": m.get("name") or code,
                    "account_type": m.get("account_type") or "expense",
                    "parent_code": m.get("parent_code"),
                    "is_system": accounts.get(code, {}).get("is_system", False),
                    "is_active": bool(m.get("is_active", True)),
                }
    return accounts


def _load_fiscal_lock(events_desc: list[dict]) -> dict:
    for ev in events_desc:
        if ev["action"] == "acc_fiscal_lock":
            m = ev.get("metadata") or {}
            return {
                "lock_date": m.get("lock_date"),
                "note": m.get("note"),
                "updated_by": m.get("updated_by"),
                "updated_at": str(ev.get("created_at") or ""),
            }
    return {"lock_date": None, "note": None, "updated_by": None, "updated_at": None}


def _assert_not_locked(events_desc: list[dict], entry_date_str: str):
    lock = _load_fiscal_lock(events_desc)
    ld = _parse_date(lock.get("lock_date"))
    ed = _parse_date(entry_date_str)
    if ld and ed and ed <= ld:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Fiscal period is locked through {ld.isoformat()}. Entries on or before this date are blocked.",
        )


def _next_je_number(existing_nums: set[str], dt: date) -> str:
    prefix = f"JE-{dt.strftime('%Y%m%d')}-"
    max_seq = 0
    for n in existing_nums:
        if isinstance(n, str) and n.startswith(prefix):
            suf = n[len(prefix) :]
            if suf.isdigit():
                max_seq = max(max_seq, int(suf))
    return f"{prefix}{max_seq + 1:04d}"


def _reconstruct_entries(events_desc: list[dict]) -> dict[str, dict]:
    entries: dict[str, dict] = {}
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        eid = str(ev.get("entity_id") or m.get("id") or "")
        if not eid:
            continue
        ts = str(ev.get("created_at") or "")
        if act == "acc_journal_create":
            entries[eid] = {
                **m,
                "id": eid,
                "status": m.get("status") or "draft",
                "reversed_by_id": None,
                "posted_at": ts if m.get("status") == "posted" else None,
                "created_at": ts,
            }
        elif act == "acc_journal_post" and eid in entries:
            entries[eid]["status"] = "posted"
            entries[eid]["posted_at"] = ts
        elif act == "acc_journal_reverse" and eid in entries:
            entries[eid]["status"] = "reversed"
            entries[eid]["reversed_by_id"] = m.get("reversed_by_id")
    return entries


def _validate_balanced_lines(lines) -> tuple[Decimal, Decimal, list[dict]]:
    tot_dr = Decimal("0.00")
    tot_cr = Decimal("0.00")
    clean: list[dict] = []
    for l in lines:
        dr = _q2(_d(l.debit if hasattr(l, "debit") else l.get("debit")))
        cr = _q2(_d(l.credit if hasattr(l, "credit") else l.get("credit")))
        if dr > 0 and cr > 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A journal line cannot have both Debit and Credit > 0",
            )
        tot_dr += dr
        tot_cr += cr
        clean.append(
            {
                "account_code": str(l.account_code if hasattr(l, "account_code") else l.get("account_code")).strip().upper(),
                "partner_name": l.partner_name if hasattr(l, "partner_name") else l.get("partner_name"),
                "label": l.label if hasattr(l, "label") else l.get("label"),
                "debit": float(dr),
                "credit": float(cr),
            }
        )
    if tot_dr <= Decimal("0.00"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Journal entry total must be greater than zero",
        )
    if tot_dr != tot_cr:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unbalanced journal entry: Debit ({tot_dr}) must equal Credit ({tot_cr})",
        )
    return _q2(tot_dr), _q2(tot_cr), clean


def _create_je_internal(
    admin_client,
    *,
    company_id: str,
    user: UserProfile,
    journal_code: str,
    entry_date: str,
    reference: Optional[str],
    narration: Optional[str],
    lines: list,
    post_immediately: bool,
    events_desc: list[dict],
    reversal_of_id: Optional[str] = None,
) -> JournalEntryResponse:
    _assert_not_locked(events_desc, entry_date)
    tot_dr, tot_cr, clean_lines = _validate_balanced_lines(lines)
    existing = _reconstruct_entries(events_desc)
    dt = _parse_date(entry_date) or date.today()
    entry_num = _next_je_number({e["entry_number"] for e in existing.values()}, dt)
    eid = str(uuid4())
    status_val = "posted" if post_immediately else "draft"
    author = user.full_name or user.email
    meta = {
        "id": eid,
        "entry_number": entry_num,
        "journal_code": journal_code.upper(),
        "entry_date": dt.isoformat(),
        "reference": reference,
        "narration": narration,
        "status": status_val,
        "total_debit": float(tot_dr),
        "total_credit": float(tot_cr),
        "reversal_of_id": reversal_of_id,
        "lines": clean_lines,
        "created_by": author,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=user.id,
        action="acc_journal_create",
        entity_type="journal_entry",
        entity_id=eid,
        summary=f"{entry_num} ({status_val}): {narration or reference or journal_code} — {tot_dr}",
        metadata=meta,
    )
    ts = str(ev.get("created_at") or _now_iso())
    return JournalEntryResponse(
        **meta,
        reversed_by_id=None,
        posted_at=ts if status_val == "posted" else None,
        created_at=ts,
    )


def _in_range(dt_str: Optional[str], from_d: Optional[date], to_d: Optional[date]) -> bool:
    dt = _parse_date(dt_str)
    if not dt:
        return True
    if from_d and dt < from_d:
        return False
    if to_d and dt > to_d:
        return False
    return True


def _load_bank_accounts(events_desc: list[dict]) -> dict[str, dict]:
    result: dict[str, dict] = {}
    for ev in reversed(events_desc):
        if ev["action"] == "acc_bank_account_upsert":
            m = ev.get("metadata") or {}
            bid = str(m.get("id") or "")
            if bid:
                result[bid] = {**m, "id": bid}
    return result


def _reconstruct_statements(events_desc: list[dict]) -> dict[str, dict]:
    stmts: dict[str, dict] = {}
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        if act == "acc_bank_stmt_create":
            sid = str(ev.get("entity_id") or m.get("id") or "")
            if sid:
                stmts[sid] = {
                    **m,
                    "id": sid,
                    "status": "unmatched",
                    "matched_type": None,
                    "matched_ref": None,
                    "matched_note": None,
                    "reconciled_at": None,
                    "created_at": str(ev.get("created_at") or ""),
                }
        elif act == "acc_bank_stmt_reconcile":
            sid = str(ev.get("entity_id") or m.get("line_id") or "")
            if sid in stmts:
                stmts[sid]["status"] = "matched"
                stmts[sid]["matched_type"] = m.get("match_type")
                stmts[sid]["matched_ref"] = m.get("match_ref")
                stmts[sid]["matched_note"] = m.get("note")
                stmts[sid]["reconciled_at"] = str(ev.get("created_at") or "")
    return stmts


def _reconstruct_assets(events_desc: list[dict]) -> dict[str, dict]:
    assets: dict[str, dict] = {}
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        aid = str(ev.get("entity_id") or m.get("id") or "")
        if not aid:
            continue
        if act == "acc_asset_create":
            cost = _q2(_d(m.get("cost")))
            salvage = _q2(_d(m.get("salvage_value")))
            life = max(1, int(m.get("useful_life_months") or 12))
            monthly = _q2(max(Decimal("0.00"), cost - salvage) / Decimal(life))
            assets[aid] = {
                **m,
                "id": aid,
                "monthly_depreciation": float(monthly),
                "accumulated_depreciation": 0.0,
                "book_value": float(cost),
                "periods_posted": 0,
                "created_at": str(ev.get("created_at") or ""),
            }
        elif act == "acc_asset_depreciate" and aid in assets:
            dep_amt = _q2(_d(m.get("amount")))
            acc = _q2(_d(assets[aid]["accumulated_depreciation"]) + dep_amt)
            cost = _q2(_d(assets[aid]["cost"]))
            assets[aid]["accumulated_depreciation"] = float(acc)
            assets[aid]["book_value"] = float(_q2(max(Decimal("0.00"), cost - acc)))
            assets[aid]["periods_posted"] = int(assets[aid].get("periods_posted", 0)) + 1
    return assets


def _load_recurring_journals(events_desc: list[dict]) -> dict[str, dict]:
    tmps: dict[str, dict] = {}
    counts: dict[str, int] = {}
    last_dates: dict[str, str] = {}
    ran_keys: set[tuple[str, str]] = set()
    for ev in reversed(events_desc):
        if ev["action"] == "acc_recurring_upsert":
            m = ev.get("metadata") or {}
            tid = str(ev.get("entity_id") or m.get("id") or "")
            if tid:
                tmps[tid] = {**m, "id": tid}
        elif ev["action"] == "acc_recurring_run":
            m = ev.get("metadata") or {}
            tid = str(ev.get("entity_id") or m.get("template_id") or "")
            sched = str(m.get("scheduled_date") or "")
            if tid:
                counts[tid] = counts.get(tid, 0) + 1
                last_dates[tid] = str(ev.get("created_at") or "")[:10]
                if sched:
                    ran_keys.add((tid, sched))
                if tid in tmps and m.get("next_run_date"):
                    tmps[tid]["next_run_date"] = m["next_run_date"]
    for tid, t in tmps.items():
        t["created_count"] = counts.get(tid, 0)
        t["last_run_date"] = last_dates.get(tid)
        t["_ran_keys"] = ran_keys
    return tmps


def _compute_ledger_balances(
    admin_client,
    company_id: str,
    events_desc: list[dict],
    from_d: Optional[date] = None,
    to_d: Optional[date] = None,
) -> dict[str, dict]:
    """Compute live double-entry Debit/Credit per account code from DB docs + posted JEs."""
    accounts = _load_accounts(events_desc)
    balances: dict[str, dict] = {
        code: {
            "code": code,
            "name": acc["name"],
            "account_type": acc["account_type"],
            "debit": Decimal("0.00"),
            "credit": Decimal("0.00"),
        }
        for code, acc in accounts.items()
    }

    def post(code: str, dr: Decimal = Decimal("0.00"), cr: Decimal = Decimal("0.00")):
        if code not in balances:
            balances[code] = {
                "code": code,
                "name": f"Account {code}",
                "account_type": "expense",
                "debit": Decimal("0.00"),
                "credit": Decimal("0.00"),
            }
        balances[code]["debit"] += _q2(dr)
        balances[code]["credit"] += _q2(cr)

    # Invoices (non-cancelled)
    inv_res = (
        admin_client.table("invoices")
        .select("invoice_date, status, subtotal, cgst_total, sgst_total, igst_total, grand_total")
        .eq("company_id", company_id)
        .neq("status", "cancelled")
        .execute()
    )
    for inv in inv_res.data or []:
        if not _in_range(inv.get("invoice_date"), from_d, to_d):
            continue
        sub = _d(inv.get("subtotal"))
        tax = _d(inv.get("cgst_total")) + _d(inv.get("sgst_total")) + _d(inv.get("igst_total"))
        gt = _d(inv.get("grand_total"))
        post("1100", dr=gt)
        post("4000", cr=sub)
        if tax > 0:
            post("2100", cr=tax)

    # Payments received
    pay_res = (
        admin_client.table("payments")
        .select("payment_date, mode, amount")
        .eq("company_id", company_id)
        .execute()
    )
    for pay in pay_res.data or []:
        if not _in_range(pay.get("payment_date"), from_d, to_d):
            continue
        amt = _d(pay.get("amount"))
        cash_acc = "1000" if pay.get("mode") == "cash" else "1010"
        post(cash_acc, dr=amt)
        post("1100", cr=amt)

    # Purchase Bills (non-cancelled)
    bill_res = (
        admin_client.table("purchase_bills")
        .select("bill_date, status, subtotal, cgst_total, sgst_total, igst_total, grand_total")
        .eq("company_id", company_id)
        .neq("status", "cancelled")
        .execute()
    )
    for bill in bill_res.data or []:
        if not _in_range(bill.get("bill_date"), from_d, to_d):
            continue
        sub = _d(bill.get("subtotal"))
        tax = _d(bill.get("cgst_total")) + _d(bill.get("sgst_total")) + _d(bill.get("igst_total"))
        gt = _d(bill.get("grand_total"))
        post("5000", dr=sub)
        if tax > 0:
            post("1300", dr=tax)
        post("2000", cr=gt)
        if bill.get("status") == "paid":
            post("2000", dr=gt)
            post("1010", cr=gt)

    # Expenses
    exp_res = (
        admin_client.table("expenses")
        .select("expense_date, payment_mode, amount")
        .eq("company_id", company_id)
        .execute()
    )
    for exp in exp_res.data or []:
        if not _in_range(exp.get("expense_date"), from_d, to_d):
            continue
        amt = _d(exp.get("amount"))
        cash_acc = "1000" if exp.get("payment_mode") == "cash" else "1010"
        post("5100", dr=amt)
        post(cash_acc, cr=amt)

    # Posted manual / asset / recurring Journal Entries
    entries = _reconstruct_entries(events_desc)
    for e in entries.values():
        if e["status"] != "posted":
            continue
        if not _in_range(e.get("entry_date"), from_d, to_d):
            continue
        for l in e.get("lines") or []:
            post(str(l["account_code"]).upper(), dr=_d(l.get("debit")), cr=_d(l.get("credit")))

    return balances


# =========================================================
# Chart of Accounts & Journals
# =========================================================


@router.get("/accounts", response_model=list[AccountResponse])
def list_accounts(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    accounts = _load_accounts(events_desc)
    return [AccountResponse(**a) for a in sorted(accounts.values(), key=lambda x: x["code"])]


@router.post("/accounts", response_model=AccountResponse)
def upsert_account(
    payload: AccountUpsertRequest,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    meta = {
        "code": payload.code.upper(),
        "name": payload.name.strip(),
        "account_type": payload.account_type,
        "parent_code": payload.parent_code.strip().upper() if payload.parent_code else None,
        "is_active": payload.is_active,
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="acc_account_upsert",
        entity_type="account",
        entity_id=None,
        summary=f"Saved account {meta['code']} — {meta['name']}",
        metadata=meta,
    )
    return AccountResponse(**meta, is_system=False)


@router.get("/journals", response_model=list[JournalResponse])
def list_journals(current_user: UserProfile = Depends(get_current_user)):
    return [JournalResponse(**j) for j in DEFAULT_JOURNALS]


# =========================================================
# Double-Entry Journal Entries
# =========================================================


@router.get("/entries", response_model=list[JournalEntryResponse])
def list_journal_entries(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    entries = list(_reconstruct_entries(events_desc).values())
    if status_filter:
        entries = [e for e in entries if e["status"] == status_filter]
    entries.sort(key=lambda x: (x.get("entry_date") or "", x.get("created_at") or ""), reverse=True)
    return [JournalEntryResponse(**e) for e in entries]


@router.post("/entries", response_model=JournalEntryResponse, status_code=status.HTTP_201_CREATED)
def create_journal_entry(
    payload: JournalEntryCreate,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    return _create_je_internal(
        admin_client,
        company_id=current_user.company_id,
        user=current_user,
        journal_code=payload.journal_code,
        entry_date=payload.entry_date,
        reference=payload.reference,
        narration=payload.narration,
        lines=payload.lines,
        post_immediately=payload.post_immediately,
        events_desc=events_desc,
    )


@router.patch("/entries/{entry_id}/post", response_model=JournalEntryResponse)
def post_journal_entry(
    entry_id: UUID,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    entries = _reconstruct_entries(events_desc)
    eid = str(entry_id)
    if eid not in entries:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Journal entry not found")
    e = entries[eid]
    if e["status"] != "draft":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only draft entries can be posted")
    _assert_not_locked(events_desc, e["entry_date"])
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="acc_journal_post",
        entity_type="journal_entry",
        entity_id=eid,
        summary=f"Posted journal entry {e['entry_number']}",
        metadata={"id": eid, "posted_by": current_user.full_name or current_user.email},
    )
    e["status"] = "posted"
    e["posted_at"] = _now_iso()
    return JournalEntryResponse(**e)


@router.post("/entries/{entry_id}/reverse", response_model=JournalEntryResponse)
def reverse_journal_entry(
    entry_id: UUID,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    entries = _reconstruct_entries(events_desc)
    eid = str(entry_id)
    if eid not in entries:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Journal entry not found")
    e = entries[eid]
    if e["status"] != "posted":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only posted entries can be reversed")

    rev_lines = [
        {
            "account_code": l["account_code"],
            "partner_name": l.get("partner_name"),
            "label": f"Reversal: {l.get('label') or ''}".strip(),
            "debit": l.get("credit", 0),
            "credit": l.get("debit", 0),
        }
        for l in (e.get("lines") or [])
    ]
    rev = _create_je_internal(
        admin_client,
        company_id=current_user.company_id,
        user=current_user,
        journal_code=e["journal_code"],
        entry_date=date.today().isoformat(),
        reference=f"REV-{e['entry_number']}",
        narration=f"Reversal of {e['entry_number']}",
        lines=rev_lines,
        post_immediately=True,
        events_desc=events_desc,
        reversal_of_id=eid,
    )
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="acc_journal_reverse",
        entity_type="journal_entry",
        entity_id=eid,
        summary=f"Reversed {e['entry_number']} via {rev.entry_number}",
        metadata={"id": eid, "reversed_by_id": rev.id},
    )
    return rev


# =========================================================
# Bank Accounts & Reconciliation
# =========================================================


@router.get("/bank-accounts", response_model=list[BankAccountResponse])
def list_bank_accounts(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    banks = _load_bank_accounts(events_desc)
    stmts = list(_reconstruct_statements(events_desc).values())

    out = []
    for bid, b in banks.items():
        b_stmts = [s for s in stmts if s.get("bank_account_id") == bid]
        delta = sum((_d(s.get("amount")) for s in b_stmts), Decimal("0.00"))
        unmatched = sum(1 for s in b_stmts if s.get("status") == "unmatched")
        opening = _d(b.get("opening_balance"))
        out.append(
            BankAccountResponse(
                **b,
                current_balance=float(_q2(opening + delta)),
                unmatched_count=unmatched,
            )
        )
    return out


@router.post("/bank-accounts", response_model=BankAccountResponse)
def upsert_bank_account(
    payload: BankAccountUpsertRequest,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    bid = payload.id or f"bnk_{secrets.token_hex(4)}"
    meta = {
        "id": bid,
        "name": payload.name.strip(),
        "bank_name": payload.bank_name,
        "account_number_last4": payload.account_number_last4,
        "ifsc_or_swift": payload.ifsc_or_swift,
        "currency": payload.currency.upper(),
        "opening_balance": float(_q2(payload.opening_balance)),
        "account_code": payload.account_code.upper(),
        "is_active": payload.is_active,
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="acc_bank_account_upsert",
        entity_type="bank_account",
        entity_id=None,
        summary=f"Saved bank account '{meta['name']}'",
        metadata=meta,
    )
    return BankAccountResponse(**meta, current_balance=meta["opening_balance"], unmatched_count=0)


@router.get("/bank-statements", response_model=list[BankStatementLineResponse])
def list_bank_statements(
    bank_account_id: Optional[str] = Query(default=None),
    status_filter: Optional[Literal["unmatched", "matched"]] = Query(default=None, alias="status"),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    banks = _load_bank_accounts(events_desc)
    stmts = list(_reconstruct_statements(events_desc).values())
    out = []
    for s in stmts:
        if bank_account_id and s.get("bank_account_id") != bank_account_id:
            continue
        if status_filter and s.get("status") != status_filter:
            continue
        out.append(
            BankStatementLineResponse(
                **s,
                bank_account_name=banks.get(s.get("bank_account_id") or "", {}).get("name") or "Bank",
            )
        )
    out.sort(key=lambda x: (x.tx_date, x.created_at), reverse=True)
    return out


@router.post("/bank-statements", response_model=list[BankStatementLineResponse], status_code=status.HTTP_201_CREATED)
def add_bank_statements(
    payload: BankStatementBatchCreate,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_acc_events(admin_client, company_id)
    banks = _load_bank_accounts(events_desc)
    created: list[BankStatementLineResponse] = []
    for line in payload.lines:
        sid = str(uuid4())
        meta = {
            "id": sid,
            "bank_account_id": line.bank_account_id,
            "tx_date": line.tx_date,
            "description": line.description.strip(),
            "reference": line.reference,
            "amount": float(_q2(line.amount)),
        }
        ev = _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            action="acc_bank_stmt_create",
            entity_type="bank_statement",
            entity_id=sid,
            summary=f"Statement line: {line.description[:60]} ({line.amount})",
            metadata=meta,
        )
        created.append(
            BankStatementLineResponse(
                **meta,
                bank_account_name=banks.get(line.bank_account_id, {}).get("name") or "Bank",
                status="unmatched",
                created_at=str(ev.get("created_at") or _now_iso()),
            )
        )
    return created


@router.post("/bank-statements/{line_id}/reconcile", response_model=BankStatementLineResponse)
def reconcile_bank_statement(
    line_id: UUID,
    payload: BankReconcileRequest,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_acc_events(admin_client, company_id)
    banks = _load_bank_accounts(events_desc)
    stmts = _reconstruct_statements(events_desc)
    sid = str(line_id)
    if sid not in stmts:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Statement line not found")
    line = stmts[sid]

    if payload.match_type == "manual_account" and payload.account_code:
        amt = _q2(_d(line["amount"]))
        abs_amt = abs(amt)
        if abs_amt > 0:
            bank_acc = banks.get(line["bank_account_id"], {}).get("account_code") or "1010"
            je_lines = (
                [
                    {"account_code": bank_acc, "label": line["description"], "debit": abs_amt, "credit": Decimal("0.00")},
                    {"account_code": payload.account_code, "label": line["description"], "debit": Decimal("0.00"), "credit": abs_amt},
                ]
                if amt > 0
                else [
                    {"account_code": payload.account_code, "label": line["description"], "debit": abs_amt, "credit": Decimal("0.00")},
                    {"account_code": bank_acc, "label": line["description"], "debit": Decimal("0.00"), "credit": abs_amt},
                ]
            )
            _create_je_internal(
                admin_client,
                company_id=company_id,
                user=current_user,
                journal_code="BNK",
                entry_date=line["tx_date"],
                reference=line.get("reference") or payload.match_ref,
                narration=f"Bank recon: {line['description']}",
                lines=je_lines,
                post_immediately=True,
                events_desc=events_desc,
            )

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="acc_bank_stmt_reconcile",
        entity_type="bank_statement",
        entity_id=sid,
        summary=f"Reconciled '{line['description']}' with {payload.match_type} {payload.match_ref or payload.account_code or ''}",
        metadata={
            "line_id": sid,
            "match_type": payload.match_type,
            "match_id": payload.match_id,
            "match_ref": payload.match_ref or payload.account_code,
            "note": payload.note,
        },
    )
    line["status"] = "matched"
    line["matched_type"] = payload.match_type
    line["matched_ref"] = payload.match_ref or payload.account_code
    line["matched_note"] = payload.note
    line["reconciled_at"] = _now_iso()
    return BankStatementLineResponse(
        **line,
        bank_account_name=banks.get(line["bank_account_id"], {}).get("name") or "Bank",
    )


# =========================================================
# Financial Statements & Aged Reports
# =========================================================


@router.get("/reports/trial-balance")
def report_trial_balance(
    from_date: Optional[str] = Query(default=None),
    to_date: Optional[str] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    bal = _compute_ledger_balances(
        admin_client, current_user.company_id, events_desc, _parse_date(from_date), _parse_date(to_date)
    )
    rows = []
    tot_dr = Decimal("0.00")
    tot_cr = Decimal("0.00")
    for code in sorted(bal.keys()):
        b = bal[code]
        dr = _q2(b["debit"])
        cr = _q2(b["credit"])
        if dr == 0 and cr == 0:
            continue
        tot_dr += dr
        tot_cr += cr
        rows.append(
            {
                "code": code,
                "name": b["name"],
                "account_type": b["account_type"],
                "debit": float(dr),
                "credit": float(cr),
                "closing": float(_q2(dr - cr)),
            }
        )
    return {
        "from_date": from_date,
        "to_date": to_date,
        "rows": rows,
        "total_debit": float(_q2(tot_dr)),
        "total_credit": float(_q2(tot_cr)),
        "is_balanced": _q2(tot_dr) == _q2(tot_cr),
    }


@router.get("/reports/profit-loss")
def report_profit_loss(
    from_date: Optional[str] = Query(default=None),
    to_date: Optional[str] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    bal = _compute_ledger_balances(
        admin_client, current_user.company_id, events_desc, _parse_date(from_date), _parse_date(to_date)
    )
    income = Decimal("0.00")
    other_income = Decimal("0.00")
    cogs = Decimal("0.00")
    opex = Decimal("0.00")
    depreciation = Decimal("0.00")

    for code, b in bal.items():
        net_inc = b["credit"] - b["debit"]
        net_exp = b["debit"] - b["credit"]
        if code == "4000":
            income += net_inc
        elif b["account_type"] == "income":
            other_income += net_inc
        elif code == "5000":
            cogs += net_exp
        elif code == "5200":
            depreciation += net_exp
        elif b["account_type"] == "expense":
            opex += net_exp

    total_income = _q2(income + other_income)
    gross_profit = _q2(total_income - cogs)
    net_profit = _q2(gross_profit - opex - depreciation)
    return {
        "from_date": from_date,
        "to_date": to_date,
        "sales_revenue": float(_q2(income)),
        "other_income": float(_q2(other_income)),
        "total_income": float(total_income),
        "cogs": float(_q2(cogs)),
        "gross_profit": float(gross_profit),
        "operating_expenses": float(_q2(opex)),
        "depreciation": float(_q2(depreciation)),
        "net_profit": float(net_profit),
    }


@router.get("/reports/balance-sheet")
def report_balance_sheet(
    as_of_date: Optional[str] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_acc_events(admin_client, company_id)
    bal = _compute_ledger_balances(
        admin_client, company_id, events_desc, None, _parse_date(as_of_date)
    )

    # Include current stock valuation hint in inventory line if no explicit 1200 JEs posted
    prod_res = (
        admin_client.table("products")
        .select("stock_qty, purchase_price")
        .eq("company_id", company_id)
        .eq("is_active", True)
        .execute()
    )
    stock_val = sum((max(Decimal("0.00"), _d(p.get("stock_qty"))) * _d(p.get("purchase_price")) for p in (prod_res.data or [])), Decimal("0.00"))

    assets = []
    liabilities = []
    equity = []
    total_assets = Decimal("0.00")
    total_liabilities = Decimal("0.00")
    total_equity = Decimal("0.00")
    current_earnings = Decimal("0.00")

    for code in sorted(bal.keys()):
        b = bal[code]
        t = b["account_type"]
        if t == "asset":
            v = _q2(b["debit"] - b["credit"])
            if v != 0:
                assets.append({"code": code, "name": b["name"], "balance": float(v)})
                total_assets += v
        elif t == "liability":
            v = _q2(b["credit"] - b["debit"])
            if v != 0:
                liabilities.append({"code": code, "name": b["name"], "balance": float(v)})
                total_liabilities += v
        elif t == "equity":
            v = _q2(b["credit"] - b["debit"])
            if v != 0:
                equity.append({"code": code, "name": b["name"], "balance": float(v)})
                total_equity += v
        elif t == "income":
            current_earnings += b["credit"] - b["debit"]
        elif t == "expense":
            current_earnings -= b["debit"] - b["credit"]

    current_earnings = _q2(current_earnings)
    if current_earnings != 0:
        equity.append({"code": "CURR", "name": "Current Period Earnings", "balance": float(current_earnings)})
        total_equity += current_earnings

    return {
        "as_of_date": as_of_date or date.today().isoformat(),
        "assets": assets,
        "liabilities": liabilities,
        "equity": equity,
        "total_assets": float(_q2(total_assets)),
        "total_liabilities": float(_q2(total_liabilities)),
        "total_equity": float(_q2(total_equity)),
        "liabilities_and_equity": float(_q2(total_liabilities + total_equity)),
        "stock_valuation_memo": float(_q2(stock_val)),
        "is_balanced": _q2(total_assets) == _q2(total_liabilities + total_equity),
    }


@router.get("/reports/cash-flow")
def report_cash_flow(
    from_date: Optional[str] = Query(default=None),
    to_date: Optional[str] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    fd, td = _parse_date(from_date), _parse_date(to_date)

    pay_res = admin_client.table("payments").select("payment_date, amount").eq("company_id", company_id).execute()
    inflows = sum((_d(p.get("amount")) for p in (pay_res.data or []) if _in_range(p.get("payment_date"), fd, td)), Decimal("0.00"))

    bill_res = (
        admin_client.table("purchase_bills")
        .select("bill_date, grand_total")
        .eq("company_id", company_id)
        .eq("status", "paid")
        .execute()
    )
    supplier_out = sum((_d(b.get("grand_total")) for b in (bill_res.data or []) if _in_range(b.get("bill_date"), fd, td)), Decimal("0.00"))

    exp_res = admin_client.table("expenses").select("expense_date, amount").eq("company_id", company_id).execute()
    exp_out = sum((_d(e.get("amount")) for e in (exp_res.data or []) if _in_range(e.get("expense_date"), fd, td)), Decimal("0.00"))

    events_desc = _fetch_acc_events(admin_client, company_id)
    assets = _reconstruct_assets(events_desc)
    investing_out = sum((_d(a.get("cost")) for a in assets.values() if _in_range(a.get("purchase_date"), fd, td)), Decimal("0.00"))

    operating_net = _q2(inflows - supplier_out - exp_out)
    investing_net = _q2(-investing_out)
    financing_net = Decimal("0.00")
    return {
        "from_date": from_date,
        "to_date": to_date,
        "operating_inflows": float(_q2(inflows)),
        "operating_outflows": float(_q2(supplier_out + exp_out)),
        "operating_net": float(operating_net),
        "investing_net": float(investing_net),
        "financing_net": float(financing_net),
        "net_cash_change": float(_q2(operating_net + investing_net + financing_net)),
    }


@router.get("/reports/aged-partners")
def report_aged_partners(
    partner_type: Literal["customer", "supplier"] = Query(default="customer"),
    as_of_date: Optional[str] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    today = _parse_date(as_of_date) or date.today()

    def empty_row(pid, name):
        return {
            "partner_id": pid,
            "name": name,
            "current": Decimal("0.00"),
            "days_1_30": Decimal("0.00"),
            "days_31_60": Decimal("0.00"),
            "days_61_90": Decimal("0.00"),
            "days_90_plus": Decimal("0.00"),
            "total": Decimal("0.00"),
        }

    buckets: dict[str, dict] = {}
    if partner_type == "customer":
        c_res = admin_client.table("customers").select("id, name").eq("company_id", company_id).execute()
        name_map = {str(c["id"]): c["name"] for c in (c_res.data or [])}
        inv_res = (
            admin_client.table("invoices")
            .select("customer_id, invoice_date, grand_total, status")
            .eq("company_id", company_id)
            .in_("status", ["issued", "draft"])
            .execute()
        )
        for inv in inv_res.data or []:
            cid = str(inv["customer_id"])
            row = buckets.setdefault(cid, empty_row(cid, name_map.get(cid, "Customer")))
            amt = _q2(_d(inv.get("grand_total")))
            days = (today - (_parse_date(inv.get("invoice_date")) or today)).days
            if days <= 0:
                row["current"] += amt
            elif days <= 30:
                row["days_1_30"] += amt
            elif days <= 60:
                row["days_31_60"] += amt
            elif days <= 90:
                row["days_61_90"] += amt
            else:
                row["days_90_plus"] += amt
            row["total"] += amt
    else:
        s_res = admin_client.table("suppliers").select("id, name").eq("company_id", company_id).execute()
        name_map = {str(s["id"]): s["name"] for s in (s_res.data or [])}
        bill_res = (
            admin_client.table("purchase_bills")
            .select("supplier_id, bill_date, grand_total, status")
            .eq("company_id", company_id)
            .in_("status", ["received", "draft"])
            .execute()
        )
        for b in bill_res.data or []:
            sid = str(b["supplier_id"])
            row = buckets.setdefault(sid, empty_row(sid, name_map.get(sid, "Supplier")))
            amt = _q2(_d(b.get("grand_total")))
            days = (today - (_parse_date(b.get("bill_date")) or today)).days
            if days <= 0:
                row["current"] += amt
            elif days <= 30:
                row["days_1_30"] += amt
            elif days <= 60:
                row["days_31_60"] += amt
            elif days <= 90:
                row["days_61_90"] += amt
            else:
                row["days_90_plus"] += amt
            row["total"] += amt

    rows_out = [
        {
            "partner_id": r["partner_id"],
            "name": r["name"],
            "current": float(_q2(r["current"])),
            "days_1_30": float(_q2(r["days_1_30"])),
            "days_31_60": float(_q2(r["days_31_60"])),
            "days_61_90": float(_q2(r["days_61_90"])),
            "days_90_plus": float(_q2(r["days_90_plus"])),
            "total": float(_q2(r["total"])),
        }
        for r in sorted(buckets.values(), key=lambda x: x["total"], reverse=True)
    ]
    return {
        "partner_type": partner_type,
        "as_of_date": today.isoformat(),
        "rows": rows_out,
        "grand_total": float(_q2(sum((_d(r["total"]) for r in rows_out), Decimal("0.00")))),
    }


@router.get("/reports/tax-summary")
def report_tax_summary(
    from_date: Optional[str] = Query(default=None),
    to_date: Optional[str] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    fd, td = _parse_date(from_date), _parse_date(to_date)

    inv_res = (
        admin_client.table("invoices")
        .select("invoice_date, subtotal, cgst_total, sgst_total, igst_total")
        .eq("company_id", company_id)
        .neq("status", "cancelled")
        .execute()
    )
    out_taxable = out_cgst = out_sgst = out_igst = Decimal("0.00")
    for inv in inv_res.data or []:
        if not _in_range(inv.get("invoice_date"), fd, td):
            continue
        out_taxable += _d(inv.get("subtotal"))
        out_cgst += _d(inv.get("cgst_total"))
        out_sgst += _d(inv.get("sgst_total"))
        out_igst += _d(inv.get("igst_total"))

    bill_res = (
        admin_client.table("purchase_bills")
        .select("bill_date, subtotal, cgst_total, sgst_total, igst_total")
        .eq("company_id", company_id)
        .neq("status", "cancelled")
        .execute()
    )
    in_taxable = in_cgst = in_sgst = in_igst = Decimal("0.00")
    for b in bill_res.data or []:
        if not _in_range(b.get("bill_date"), fd, td):
            continue
        in_taxable += _d(b.get("subtotal"))
        in_cgst += _d(b.get("cgst_total"))
        in_sgst += _d(b.get("sgst_total"))
        in_igst += _d(b.get("igst_total"))

    out_total = _q2(out_cgst + out_sgst + out_igst)
    in_total = _q2(in_cgst + in_sgst + in_igst)
    return {
        "from_date": from_date,
        "to_date": to_date,
        "output_tax": {
            "taxable": float(_q2(out_taxable)),
            "cgst": float(_q2(out_cgst)),
            "sgst": float(_q2(out_sgst)),
            "igst": float(_q2(out_igst)),
            "total": float(out_total),
        },
        "input_tax_credit": {
            "taxable": float(_q2(in_taxable)),
            "cgst": float(_q2(in_cgst)),
            "sgst": float(_q2(in_sgst)),
            "igst": float(_q2(in_igst)),
            "total": float(in_total),
        },
        "net_tax_payable": float(_q2(out_total - in_total)),
    }


# =========================================================
# Fixed Assets & Straight-Line Depreciation
# =========================================================


@router.get("/assets", response_model=list[FixedAssetResponse])
def list_assets(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    assets = list(_reconstruct_assets(events_desc).values())
    assets.sort(key=lambda x: x["created_at"], reverse=True)
    return [FixedAssetResponse(**a) for a in assets]


@router.post("/assets", response_model=FixedAssetResponse, status_code=status.HTTP_201_CREATED)
def create_asset(
    payload: FixedAssetCreate,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    aid = str(uuid4())
    cost = _q2(payload.cost)
    salvage = _q2(payload.salvage_value)
    monthly = _q2(max(Decimal("0.00"), cost - salvage) / Decimal(payload.useful_life_months))
    meta = {
        "id": aid,
        "name": payload.name.strip(),
        "category": payload.category.strip(),
        "purchase_date": payload.purchase_date,
        "cost": float(cost),
        "salvage_value": float(salvage),
        "useful_life_months": payload.useful_life_months,
        "asset_account_code": payload.asset_account_code.upper(),
        "dep_expense_code": payload.dep_expense_code.upper(),
        "status": payload.status,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="acc_asset_create",
        entity_type="fixed_asset",
        entity_id=aid,
        summary=f"Registered fixed asset '{meta['name']}' (cost {cost})",
        metadata=meta,
    )
    return FixedAssetResponse(
        **meta,
        monthly_depreciation=float(monthly),
        accumulated_depreciation=0.0,
        book_value=float(cost),
        periods_posted=0,
        created_at=str(ev.get("created_at") or _now_iso()),
    )


@router.post("/assets/{asset_id}/post-depreciation", response_model=FixedAssetResponse)
def post_asset_depreciation(
    asset_id: UUID,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_acc_events(admin_client, company_id)
    assets = _reconstruct_assets(events_desc)
    aid = str(asset_id)
    if aid not in assets:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")
    a = assets[aid]
    remaining = _q2(max(Decimal("0.00"), _d(a["cost"]) - _d(a["salvage_value"]) - _d(a["accumulated_depreciation"])))
    if remaining <= Decimal("0.00"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Asset is already fully depreciated")

    dep_amt = min(remaining, _q2(_d(a["monthly_depreciation"])))
    je = _create_je_internal(
        admin_client,
        company_id=company_id,
        user=current_user,
        journal_code="MISC",
        entry_date=date.today().isoformat(),
        reference=f"DEP-{a['name'][:12].upper()}",
        narration=f"Monthly depreciation for {a['name']}",
        lines=[
            {"account_code": a["dep_expense_code"], "label": f"Depreciation: {a['name']}", "debit": dep_amt, "credit": Decimal("0.00")},
            {"account_code": "1510", "label": f"Accum. Dep: {a['name']}", "debit": Decimal("0.00"), "credit": dep_amt},
        ],
        post_immediately=True,
        events_desc=events_desc,
    )
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="acc_asset_depreciate",
        entity_type="fixed_asset",
        entity_id=aid,
        summary=f"Posted depreciation {dep_amt} for '{a['name']}' ({je.entry_number})",
        metadata={"id": aid, "amount": float(dep_amt), "je_number": je.entry_number},
    )
    a["accumulated_depreciation"] = float(_q2(_d(a["accumulated_depreciation"]) + dep_amt))
    a["book_value"] = float(_q2(max(Decimal("0.00"), _d(a["cost"]) - _d(a["accumulated_depreciation"]))))
    a["periods_posted"] = int(a.get("periods_posted", 0)) + 1
    return FixedAssetResponse(**a)


# =========================================================
# Recurring Journal Entries & Fiscal Lock
# =========================================================


@router.get("/recurring", response_model=list[RecurringJournalResponse])
def list_recurring_journals(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    tmps = _load_recurring_journals(events_desc)
    out = [
        RecurringJournalResponse(
            id=t["id"],
            name=t["name"],
            journal_code=t.get("journal_code") or "MISC",
            frequency=t["frequency"],
            next_run_date=t["next_run_date"],
            last_run_date=t.get("last_run_date"),
            narration=t.get("narration"),
            active=bool(t.get("active", True)),
            created_count=int(t.get("created_count", 0)),
            lines=t.get("lines") or [],
        )
        for t in tmps.values()
    ]
    out.sort(key=lambda x: x.next_run_date)
    return out


@router.post("/recurring", response_model=RecurringJournalResponse)
def upsert_recurring_journal(
    payload: RecurringJournalCreate,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    _, _, clean_lines = _validate_balanced_lines(payload.lines)
    tid = str(payload.id) if payload.id else str(uuid4())
    meta = {
        "id": tid,
        "name": payload.name.strip(),
        "journal_code": payload.journal_code.upper(),
        "frequency": payload.frequency,
        "next_run_date": payload.next_run_date,
        "narration": payload.narration,
        "active": payload.active,
        "lines": clean_lines,
    }
    _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="acc_recurring_upsert",
        entity_type="recurring_journal",
        entity_id=tid,
        summary=f"Saved recurring journal '{meta['name']}' ({meta['frequency']})",
        metadata=meta,
    )
    return RecurringJournalResponse(**meta, created_count=0, last_run_date=None)


@router.post("/recurring/run-due")
def run_due_recurring_journals(current_user: UserProfile = Depends(require_roles(*ACC_ROLES))):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_acc_events(admin_client, company_id)
    tmps = _load_recurring_journals(events_desc)
    today_iso = date.today().isoformat()
    generated = []

    for tid, t in tmps.items():
        if not t.get("active", True):
            continue
        sched = str(t.get("next_run_date") or "")[:10]
        if not sched or sched > today_iso or (tid, sched) in (t.get("_ran_keys") or set()):
            continue
        je = _create_je_internal(
            admin_client,
            company_id=company_id,
            user=current_user,
            journal_code=t.get("journal_code") or "MISC",
            entry_date=sched,
            reference=f"REC-{t['name'][:10].upper()}",
            narration=t.get("narration") or f"Recurring: {t['name']}",
            lines=t.get("lines") or [],
            post_immediately=False,
            events_desc=_fetch_acc_events(admin_client, company_id),
        )
        nxt = _advance_date(sched, t["frequency"])
        _insert_audit_strict(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            action="acc_recurring_run",
            entity_type="recurring_journal",
            entity_id=tid,
            summary=f"Generated {je.entry_number} from recurring '{t['name']}'",
            metadata={"template_id": tid, "scheduled_date": sched, "next_run_date": nxt, "je_id": je.id},
        )
        generated.append({"template_name": t["name"], "entry_number": je.entry_number, "next_run_date": nxt})

    return {"generated_count": len(generated), "generated_entries": generated}


@router.get("/fiscal-lock", response_model=FiscalLockResponse)
def get_fiscal_lock(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_acc_events(admin_client, current_user.company_id)
    return FiscalLockResponse(**_load_fiscal_lock(events_desc))


@router.post("/fiscal-lock", response_model=FiscalLockResponse)
def set_fiscal_lock(
    payload: FiscalLockRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    author = current_user.full_name or current_user.email
    meta = {
        "lock_date": payload.lock_date or None,
        "note": payload.note,
        "updated_by": author,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="acc_fiscal_lock",
        entity_type="fiscal_lock",
        entity_id=None,
        summary=f"Fiscal lock date set to {payload.lock_date or 'unlocked'}",
        metadata=meta,
    )
    return FiscalLockResponse(**meta, updated_at=str(ev.get("created_at") or _now_iso()))


# =========================================================
# Accounting Chatter
# =========================================================


@router.get("/chatter/{entity_id}", response_model=list[AccountingChatterEntryResponse])
def get_accounting_chatter(
    entity_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    res = (
        admin_client.table("audit_logs")
        .select("id, metadata, created_at")
        .eq("company_id", current_user.company_id)
        .eq("action", "acc_chatter")
        .eq("entity_id", str(entity_id))
        .order("created_at", desc=True)
        .limit(200)
        .execute()
    )
    return [
        AccountingChatterEntryResponse(
            id=str(ev["id"]),
            entity_id=str(entity_id),
            entry_type=(ev.get("metadata") or {}).get("entry_type") or "note",
            message=(ev.get("metadata") or {}).get("message") or "",
            author_name=(ev.get("metadata") or {}).get("author_name"),
            attachment=(ev.get("metadata") or {}).get("attachment"),
            created_at=str(ev.get("created_at") or ""),
        )
        for ev in (res.data or [])
    ]


@router.post("/chatter/{entity_id}", response_model=AccountingChatterEntryResponse, status_code=status.HTTP_201_CREATED)
def post_accounting_chatter(
    entity_id: UUID,
    payload: AccountingChatterPostRequest,
    current_user: UserProfile = Depends(require_roles(*ACC_ROLES)),
):
    admin_client = _get_client_or_503()
    author = current_user.full_name or current_user.email
    meta = {
        "entity_id": str(entity_id),
        "entry_type": payload.entry_type,
        "message": payload.message.strip(),
        "author_name": author,
        "attachment": payload.attachment.model_dump() if payload.attachment else None,
    }
    ev = _insert_audit_strict(
        admin_client,
        company_id=current_user.company_id,
        user_id=current_user.id,
        action="acc_chatter",
        entity_type="accounting_item",
        entity_id=str(entity_id),
        summary=f"[{payload.entry_type}] {payload.message.strip()[:80]}",
        metadata=meta,
    )
    return AccountingChatterEntryResponse(
        id=str(ev["id"]),
        entity_id=str(entity_id),
        entry_type=payload.entry_type,
        message=meta["message"],
        author_name=author,
        attachment=meta["attachment"],
        created_at=str(ev.get("created_at") or _now_iso()),
    )
