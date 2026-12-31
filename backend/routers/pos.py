from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
import logging
import re
import secrets
from typing import Optional
from uuid import uuid4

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
    PosCashMoveRequest,
    PosCashMoveResponse,
    PosCatalogMetaEntry,
    PosCatalogMetaUpsertRequest,
    PosCheckoutRequest,
    PosCheckoutResponse,
    PosLoyaltyResponse,
    PosPricelistResponse,
    PosPricelistUpsertRequest,
    PosPromotionResponse,
    PosPromotionUpsertRequest,
    PosPromotionValidateRequest,
    PosPromotionValidateResponse,
    PosReceiptItem,
    PosReceiptPayment,
    PosReceiptResponse,
    PosRefundItemReceipt,
    PosRefundReceiptResponse,
    PosRefundRequest,
    PosRegisterResponse,
    PosRegisterUpsertRequest,
    PosSessionCloseRequest,
    PosSessionOpenRequest,
    PosSessionSummary,
    PosTableResponse,
    PosTableUpsertRequest,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/pos", tags=["pos"])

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

BUCKET_FOR_METHOD = {
    "cash": "cash",
    "card": "card",
    "bank": "bank",
    "bank_transfer": "bank",
    "digital": "digital",
    "upi": "digital",
    "cheque": "bank",
}

POS_SESSION_ACTIONS = [
    "pos_session_open",
    "pos_session_close",
    "pos_cash_move",
    "pos_checkout",
    "pos_refund",
]

ALL_POS_ACTIONS = [
    *POS_SESSION_ACTIONS,
    "pos_register_upsert",
    "pos_pricelist_upsert",
    "pos_promotion_upsert",
    "pos_catalog_meta_upsert",
    "pos_table_upsert",
]


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _d(value) -> Decimal:
    return Decimal(str(value or 0))


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _slug_id(text: str, prefix: str = "item") -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")[:32]
    return cleaned or f"{prefix}-{secrets.token_hex(2)}"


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
    """Persist POS config/event in audit_logs. entity_id MUST be a valid UUID or None."""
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
            detail=f"Failed to persist POS record ({action}): {exc}",
        ) from exc


def _fetch_pos_audit_rows(
    admin_client,
    company_id: str,
    actions: Optional[list[str]] = None,
    limit: int = 1500,
) -> list[dict]:
    res = (
        admin_client.table("audit_logs")
        .select("id, action, entity_id, metadata, created_at")
        .eq("company_id", company_id)
        .in_("action", actions or POS_SESSION_ACTIONS)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return res.data or []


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
    target_due: Decimal,
    change_due: Decimal,
) -> list[dict]:
    remaining_change = _q2(change_due)
    settled: list[dict] = []
    working = [dict(p) for p in raw_payments]

    for p in working:
        if remaining_change <= Decimal("0.00"):
            break
        if p["db_mode"] == "cash":
            deduct = min(p["amount"], remaining_change)
            p["amount"] = _q2(p["amount"] - deduct)
            remaining_change = _q2(remaining_change - deduct)

    for p in reversed(working):
        if remaining_change <= Decimal("0.00"):
            break
        deduct = min(p["amount"], remaining_change)
        p["amount"] = _q2(p["amount"] - deduct)
        remaining_change = _q2(remaining_change - deduct)

    for p in working:
        if p["amount"] > Decimal("0.00"):
            settled.append(p)

    if target_due > Decimal("0.00") and settled:
        diff = _q2(target_due - sum((p["amount"] for p in settled), Decimal("0.00")))
        if diff != Decimal("0.00"):
            adjusted = _q2(settled[-1]["amount"] + diff)
            if adjusted > Decimal("0.00"):
                settled[-1]["amount"] = adjusted

    return settled


# =========================================================
# Config Resolvers (Registers, Pricelists, Promotions, Tables)
# =========================================================


def _row_register_id(row: dict) -> str:
    meta = row.get("metadata") or {}
    return str(meta.get("register_id") or "main").strip().lower() or "main"


def _load_registers_map(admin_client, company_id: str) -> dict[str, dict]:
    rows = _fetch_pos_audit_rows(admin_client, company_id, ["pos_register_upsert"], limit=500)
    reg_map: dict[str, dict] = {
        "main": {
            "id": "main",
            "name": "Main Counter",
            "location": "Primary Store",
            "mode": "retail",
            "active": True,
        }
    }
    # Apply oldest -> newest so latest update wins
    for r in reversed(rows):
        meta = r.get("metadata") or {}
        rid = str(meta.get("register_id") or "").strip().lower()
        if not rid:
            continue
        reg_map[rid] = {
            "id": rid,
            "name": str(meta.get("name") or rid),
            "location": meta.get("location"),
            "mode": "restaurant" if meta.get("mode") == "restaurant" else "retail",
            "active": bool(meta.get("active", True)),
        }
    return reg_map


def _load_pricelists_map(admin_client, company_id: str) -> dict[str, dict]:
    rows = _fetch_pos_audit_rows(admin_client, company_id, ["pos_pricelist_upsert"], limit=500)
    pl_map: dict[str, dict] = {
        "retail": {
            "id": "retail",
            "name": "Retail (Standard)",
            "discount_pct": 0.0,
            "customer_tier": "retail",
            "overrides": {},
            "active": True,
        }
    }
    for r in reversed(rows):
        meta = r.get("metadata") or {}
        pid = str(meta.get("pricelist_id") or "").strip().lower()
        if not pid:
            continue
        raw_ov = meta.get("overrides") or {}
        overrides = {
            str(k): float(_q2(_d(v)))
            for k, v in raw_ov.items()
            if isinstance(raw_ov, dict)
        }
        pl_map[pid] = {
            "id": pid,
            "name": str(meta.get("name") or pid),
            "discount_pct": float(_q2(_d(meta.get("discount_pct")))),
            "customer_tier": str(meta.get("customer_tier") or "retail"),
            "overrides": overrides,
            "active": bool(meta.get("active", True)),
        }
    return pl_map


def _load_promotions_state(admin_client, company_id: str) -> dict[str, dict]:
    """Return latest promotion/gift card definitions keyed by UPPERCASE code with live gift-card balances."""
    rows = _fetch_pos_audit_rows(
        admin_client, company_id, ["pos_promotion_upsert", "pos_checkout"], limit=2000
    )
    by_code: dict[str, dict] = {}
    spent_by_gc: dict[str, Decimal] = {}

    for r in reversed(rows):
        meta = r.get("metadata") or {}
        if r.get("action") == "pos_promotion_upsert":
            code = str(meta.get("code") or "").strip().upper()
            if not code:
                continue
            by_code[code] = {
                "id": str(meta.get("promo_id") or code.lower()),
                "kind": "gift_card" if meta.get("kind") == "gift_card" else "coupon",
                "code": code,
                "type": "fixed" if meta.get("type") == "fixed" else "percent",
                "value": float(_q2(_d(meta.get("value")))),
                "min_order": float(_q2(_d(meta.get("min_order")))),
                "issued_to": meta.get("issued_to"),
                "expiry": meta.get("expiry"),
                "active": bool(meta.get("active", True)),
            }
        elif r.get("action") == "pos_checkout":
            gc_code = str(meta.get("gift_card_code") or "").strip().upper()
            gc_amt = _q2(_d(meta.get("gift_card_amount")))
            if gc_code and gc_amt > Decimal("0.00"):
                spent_by_gc[gc_code] = _q2(spent_by_gc.get(gc_code, Decimal("0.00")) + gc_amt)

    for code, entry in by_code.items():
        if entry["kind"] == "gift_card":
            initial = _q2(_d(entry["value"]))
            used = spent_by_gc.get(code, Decimal("0.00"))
            entry["balance"] = float(max(_q2(initial - used), Decimal("0.00")))
        else:
            entry["balance"] = None
    return by_code


def _evaluate_promo(
    promo: Optional[dict],
    code: str,
    subtotal: Decimal,
) -> tuple[bool, Decimal, Optional[float], str]:
    if not promo:
        return False, Decimal("0.00"), None, f"Code '{code}' not found"
    if not promo.get("active", True):
        return False, Decimal("0.00"), promo.get("balance"), f"Code '{code}' is inactive"
    expiry = promo.get("expiry")
    if expiry:
        try:
            exp_date = date.fromisoformat(str(expiry)[:10])
            if exp_date < date.today():
                return False, Decimal("0.00"), promo.get("balance"), f"Code '{code}' expired on {expiry}"
        except ValueError:
            pass

    if promo["kind"] == "gift_card":
        bal = _q2(_d(promo.get("balance")))
        if bal <= Decimal("0.00"):
            return False, Decimal("0.00"), 0.0, f"Gift card '{code}' has zero balance"
        return True, Decimal("0.00"), float(bal), f"Gift card active (balance {bal:.2f})"

    min_order = _q2(_d(promo.get("min_order")))
    if subtotal < min_order:
        return (
            False,
            Decimal("0.00"),
            None,
            f"Minimum order {min_order:.2f} required for coupon '{code}'",
        )
    val = _d(promo.get("value"))
    if promo["type"] == "fixed":
        disc = min(_q2(val), subtotal)
    else:
        disc = min(_q2(subtotal * val / Decimal("100")), subtotal)
    return True, disc, None, f"Coupon applied (-{disc:.2f})"


def _compute_customer_loyalty(
    admin_client,
    company_id: str,
    customer_id: str,
) -> tuple[int, int, int]:
    rows = _fetch_pos_audit_rows(admin_client, company_id, ["pos_checkout"], limit=2000)
    earned = 0
    redeemed = 0
    for r in rows:
        meta = r.get("metadata") or {}
        if str(meta.get("customer_id") or "") == str(customer_id):
            earned += int(meta.get("loyalty_points_earned") or 0)
            redeemed += int(meta.get("loyalty_points_redeemed") or 0)
    balance = max(earned - redeemed, 0)
    return balance, earned, redeemed


def _load_tables_map(admin_client, company_id: str) -> dict[str, dict]:
    rows = _fetch_pos_audit_rows(admin_client, company_id, ["pos_table_upsert"], limit=500)
    if not rows:
        return {
            f"t{i}": {
                "id": f"t{i}",
                "name": f"T{i}",
                "floor": "Main Floor",
                "seats": 4,
                "status": "free",
            }
            for i in range(1, 9)
        }
    t_map: dict[str, dict] = {}
    for r in reversed(rows):
        meta = r.get("metadata") or {}
        tid = str(meta.get("table_id") or "").strip().lower()
        if not tid:
            continue
        t_map[tid] = {
            "id": tid,
            "name": str(meta.get("name") or tid.upper()),
            "floor": str(meta.get("floor") or "Main Floor"),
            "seats": int(meta.get("seats") or 4),
            "status": meta.get("status") if meta.get("status") in ("free", "occupied", "reserved") else "free",
        }
    return t_map


# =========================================================
# Stage 14.2 Config Endpoints
# =========================================================


@router.get("/registers", response_model=list[PosRegisterResponse])
def list_pos_registers(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    reg_map = _load_registers_map(admin_client, company_id)
    sess_rows = _fetch_pos_audit_rows(
        admin_client, company_id, ["pos_session_open", "pos_session_close"], limit=500
    )
    closed_sids = {
        str(r.get("entity_id"))
        for r in sess_rows
        if r.get("action") == "pos_session_close" and r.get("entity_id")
    }
    open_reg_ids = {
        _row_register_id(r)
        for r in sess_rows
        if r.get("action") == "pos_session_open"
        and str(r.get("entity_id") or "") not in closed_sids
    }
    return [
        PosRegisterResponse(**reg, has_open_session=(reg["id"] in open_reg_ids))
        for reg in reg_map.values()
    ]


@router.post("/registers", response_model=PosRegisterResponse, status_code=status.HTTP_201_CREATED)
def upsert_pos_register(
    payload: PosRegisterUpsertRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    reg_id = _slug_id(payload.id or payload.name, "reg")
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_register_upsert",
        entity_type="pos_register",
        entity_id=None,
        summary=f"POS register '{payload.name}' ({payload.mode}) saved",
        metadata={
            "register_id": reg_id,
            "name": payload.name,
            "location": payload.location,
            "mode": payload.mode,
            "active": payload.active,
        },
    )
    return PosRegisterResponse(
        id=reg_id,
        name=payload.name,
        location=payload.location,
        mode=payload.mode,
        active=payload.active,
        has_open_session=False,
    )


@router.get("/pricelists", response_model=list[PosPricelistResponse])
def list_pos_pricelists(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    pl_map = _load_pricelists_map(admin_client, current_user.company_id)
    return [PosPricelistResponse(**pl) for pl in pl_map.values()]


@router.post("/pricelists", response_model=PosPricelistResponse, status_code=status.HTTP_201_CREATED)
def upsert_pos_pricelist(
    payload: PosPricelistUpsertRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    pl_id = _slug_id(payload.id or payload.name, "pl")
    overrides_clean = {str(k): float(_q2(_d(v))) for k, v in (payload.overrides or {}).items()}
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_pricelist_upsert",
        entity_type="pos_pricelist",
        entity_id=None,
        summary=f"POS pricelist '{payload.name}' ({payload.discount_pct}% off) saved",
        metadata={
            "pricelist_id": pl_id,
            "name": payload.name,
            "discount_pct": float(_q2(payload.discount_pct)),
            "customer_tier": payload.customer_tier or "retail",
            "overrides": overrides_clean,
            "active": payload.active,
        },
    )
    return PosPricelistResponse(
        id=pl_id,
        name=payload.name,
        discount_pct=float(_q2(payload.discount_pct)),
        customer_tier=payload.customer_tier or "retail",
        overrides=overrides_clean,
        active=payload.active,
    )


@router.get("/promotions", response_model=list[PosPromotionResponse])
def list_pos_promotions(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    by_code = _load_promotions_state(admin_client, current_user.company_id)
    return [PosPromotionResponse(**p) for p in by_code.values()]


@router.post("/promotions", response_model=PosPromotionResponse, status_code=status.HTTP_201_CREATED)
def upsert_pos_promotion(
    payload: PosPromotionUpsertRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    promo_id = _slug_id(payload.id or payload.code, "promo")
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_promotion_upsert",
        entity_type="pos_promotion",
        entity_id=None,
        summary=f"POS {payload.kind} '{payload.code}' ({payload.value}) saved",
        metadata={
            "promo_id": promo_id,
            "kind": payload.kind,
            "code": payload.code,
            "type": payload.type,
            "value": float(_q2(payload.value)),
            "min_order": float(_q2(payload.min_order)),
            "issued_to": payload.issued_to,
            "expiry": payload.expiry,
            "active": payload.active,
        },
    )
    by_code = _load_promotions_state(admin_client, company_id)
    entry = by_code.get(payload.code)
    if entry:
        return PosPromotionResponse(**entry)
    return PosPromotionResponse(
        id=promo_id,
        kind=payload.kind,
        code=payload.code,
        type=payload.type,
        value=float(_q2(payload.value)),
        balance=float(_q2(payload.value)) if payload.kind == "gift_card" else None,
        min_order=float(_q2(payload.min_order)),
        issued_to=payload.issued_to,
        expiry=payload.expiry,
        active=payload.active,
    )


@router.post("/promotions/validate", response_model=PosPromotionValidateResponse)
def validate_pos_promotion(
    payload: PosPromotionValidateRequest,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    by_code = _load_promotions_state(admin_client, current_user.company_id)
    promo = by_code.get(payload.code)
    valid, disc, bal, msg = _evaluate_promo(promo, payload.code, _q2(payload.order_subtotal))
    return PosPromotionValidateResponse(
        valid=valid,
        kind=promo["kind"] if promo else None,
        code=payload.code,
        discount_amount=float(disc),
        balance=bal,
        message=msg,
    )


@router.get("/loyalty/{customer_id}", response_model=PosLoyaltyResponse)
def get_customer_loyalty(
    customer_id: str,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    cust_res = (
        admin_client.table("customers")
        .select("id, name")
        .eq("id", customer_id)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not cust_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found")
    bal, earned, redeemed = _compute_customer_loyalty(admin_client, company_id, customer_id)
    return PosLoyaltyResponse(
        customer_id=customer_id,
        customer_name=cust_res.data[0]["name"],
        points_balance=bal,
        total_earned=earned,
        total_redeemed=redeemed,
        earn_rate_per_100=1,
        redeem_value_per_point=1.0,
    )


@router.get("/catalog-meta", response_model=list[PosCatalogMetaEntry])
def get_pos_catalog_meta(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    rows = _fetch_pos_audit_rows(
        admin_client, current_user.company_id, ["pos_catalog_meta_upsert"], limit=1000
    )
    meta_map: dict[str, PosCatalogMetaEntry] = {}
    for r in reversed(rows):
        pid = str(r.get("entity_id") or "")
        meta = r.get("metadata") or {}
        if not pid:
            continue
        meta_map[pid] = PosCatalogMetaEntry(
            product_id=pid,
            variants=meta.get("variants") or [],
            combo_items=meta.get("combo_items") or [],
        )
    return list(meta_map.values())


@router.post("/catalog-meta", response_model=PosCatalogMetaEntry, status_code=status.HTTP_201_CREATED)
def upsert_pos_catalog_meta(
    payload: PosCatalogMetaUpsertRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    pid = str(payload.product_id)
    prod_res = (
        admin_client.table("products")
        .select("id, name")
        .eq("id", pid)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not prod_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")
    variants_clean = [
        {"label": v.label.strip(), "price_delta": float(_q2(v.price_delta))}
        for v in payload.variants
        if v.label.strip()
    ]
    combo_clean = [c.strip() for c in payload.combo_items if c.strip()]
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_catalog_meta_upsert",
        entity_type="pos_catalog_meta",
        entity_id=pid,
        summary=f"POS variants/combos updated for '{prod_res.data[0]['name']}'",
        metadata={"product_id": pid, "variants": variants_clean, "combo_items": combo_clean},
    )
    return PosCatalogMetaEntry(product_id=pid, variants=variants_clean, combo_items=combo_clean)


@router.get("/tables", response_model=list[PosTableResponse])
def list_pos_tables(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    t_map = _load_tables_map(admin_client, current_user.company_id)
    return [PosTableResponse(**t) for t in t_map.values()]


@router.post("/tables", response_model=PosTableResponse, status_code=status.HTTP_201_CREATED)
def upsert_pos_table(
    payload: PosTableUpsertRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    tid = _slug_id(payload.id or payload.name, "tbl")
    floor = (payload.floor or "Main Floor").strip() or "Main Floor"
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_table_upsert",
        entity_type="pos_table",
        entity_id=None,
        summary=f"POS table '{payload.name}' ({payload.seats} seats) saved",
        metadata={
            "table_id": tid,
            "name": payload.name.strip(),
            "floor": floor,
            "seats": payload.seats,
            "status": payload.status,
        },
    )
    return PosTableResponse(
        id=tid, name=payload.name.strip(), floor=floor, seats=payload.seats, status=payload.status
    )


# =========================================================
# POS Session Management Endpoints (Multi-Register Aware)
# =========================================================


def _find_open_session_row(rows: list[dict], register_id: str = "main") -> Optional[dict]:
    target_reg = (register_id or "main").strip().lower() or "main"
    closed_ids = {
        str(r.get("entity_id"))
        for r in rows
        if r.get("action") == "pos_session_close" and r.get("entity_id")
    }
    for r in rows:
        if r.get("action") == "pos_session_open":
            sid = str(r.get("entity_id") or "")
            if sid and sid not in closed_ids and _row_register_id(r) == target_reg:
                return r
    return None


def _build_session_summary(
    open_row: dict,
    close_row: Optional[dict],
    all_rows: list[dict],
    reg_map: Optional[dict[str, dict]] = None,
) -> PosSessionSummary:
    session_id = str(open_row["entity_id"])
    reg_id = _row_register_id(open_row)
    reg_name = (reg_map.get(reg_id, {}).get("name") if reg_map else None) or (
        "Main Counter" if reg_id == "main" else reg_id
    )
    open_meta = open_row.get("metadata") or {}
    close_meta = (close_row.get("metadata") or {}) if close_row else {}

    opening_cash = _q2(_d(open_meta.get("opening_cash")))
    order_count = 0
    refund_count = 0
    total_sales = Decimal("0.00")
    total_tax = Decimal("0.00")
    total_discount = Decimal("0.00")
    total_refunds = Decimal("0.00")

    sales_buckets = {"cash": Decimal("0.00"), "card": Decimal("0.00"), "bank": Decimal("0.00"), "digital": Decimal("0.00")}
    refund_buckets = {"cash": Decimal("0.00"), "card": Decimal("0.00"), "bank": Decimal("0.00"), "digital": Decimal("0.00")}
    cash_in = Decimal("0.00")
    cash_out = Decimal("0.00")
    cash_moves: list[PosCashMoveResponse] = []

    for r in reversed(all_rows):
        action = r.get("action")
        meta = r.get("metadata") or {}
        if action == "pos_cash_move" and str(r.get("entity_id") or "") == session_id:
            move_type = meta.get("move_type")
            amt = _q2(_d(meta.get("amount")))
            if move_type == "in":
                cash_in += amt
            elif move_type == "out":
                cash_out += amt
            if move_type in ("in", "out"):
                cash_moves.append(
                    PosCashMoveResponse(
                        id=str(r["id"]),
                        session_id=session_id,
                        type=move_type,
                        amount=float(amt),
                        reason=str(meta.get("reason") or ""),
                        by_name=meta.get("by_name"),
                        created_at=str(r.get("created_at") or meta.get("created_at") or ""),
                    )
                )
        elif action == "pos_checkout" and str(meta.get("session_id") or "") == session_id:
            order_count += 1
            order_total = _q2(_d(meta.get("grand_total")))
            order_tax = _q2(_d(meta.get("tax_total")))
            order_disc = _q2(
                _d(meta.get("discount_total"))
                + _d(meta.get("order_discount_total"))
                + _d(meta.get("coupon_discount"))
            )
            total_sales += order_total
            total_tax += order_tax
            total_discount += order_disc

            settled_splits = meta.get("settled_splits")
            if isinstance(settled_splits, list) and settled_splits:
                for p in settled_splits:
                    if not isinstance(p, dict):
                        continue
                    bucket = BUCKET_FOR_METHOD.get(str(p.get("method", "cash")), "cash")
                    sales_buckets[bucket] += _q2(_d(p.get("amount")))
            else:
                tendered_splits = meta.get("payment_splits") or []
                chg = _q2(_d(meta.get("change_due")))
                rem_chg = chg
                for p in tendered_splits:
                    if not isinstance(p, dict):
                        continue
                    bucket = BUCKET_FOR_METHOD.get(str(p.get("method", "cash")), "cash")
                    amt = _q2(_d(p.get("amount")))
                    if bucket == "cash" and rem_chg > Decimal("0.00"):
                        ded = min(amt, rem_chg)
                        amt = _q2(amt - ded)
                        rem_chg = _q2(rem_chg - ded)
                    sales_buckets[bucket] += amt
        elif action == "pos_refund" and str(meta.get("session_id") or "") == session_id:
            refund_count += 1
            ref_total = _q2(_d(meta.get("refund_total")))
            total_refunds += ref_total
            bucket = BUCKET_FOR_METHOD.get(str(meta.get("refund_method", "cash")), "cash")
            refund_buckets[bucket] += ref_total

    expected_cash = _q2(opening_cash + sales_buckets["cash"] - refund_buckets["cash"] + cash_in - cash_out)
    net_sales = _q2(total_sales - total_refunds)

    counted_cash_val: Optional[float] = None
    cash_diff_val: Optional[float] = None
    if close_row:
        counted_dec = _q2(_d(close_meta.get("counted_cash")))
        counted_cash_val = float(counted_dec)
        cash_diff_val = float(_q2(counted_dec - expected_cash))

    return PosSessionSummary(
        session_id=session_id,
        register_id=reg_id,
        register_name=reg_name,
        status="closed" if close_row else "open",
        opened_by_name=open_meta.get("opened_by_name"),
        closed_by_name=close_meta.get("closed_by_name") if close_row else None,
        opened_at=str(open_row.get("created_at") or open_meta.get("opened_at") or ""),
        closed_at=(
            str(close_row.get("created_at") or close_meta.get("closed_at") or "")
            if close_row
            else None
        ),
        opening_cash=float(opening_cash),
        opening_note=open_meta.get("note"),
        closing_note=close_meta.get("closing_note") if close_row else None,
        order_count=order_count,
        refund_count=refund_count,
        total_sales=float(_q2(total_sales)),
        total_tax=float(_q2(total_tax)),
        total_discount=float(_q2(total_discount)),
        total_refunds=float(_q2(total_refunds)),
        net_sales=float(net_sales),
        cash_sales=float(_q2(sales_buckets["cash"])),
        card_sales=float(_q2(sales_buckets["card"])),
        bank_sales=float(_q2(sales_buckets["bank"])),
        digital_sales=float(_q2(sales_buckets["digital"])),
        cash_refunds=float(_q2(refund_buckets["cash"])),
        card_refunds=float(_q2(refund_buckets["card"])),
        bank_refunds=float(_q2(refund_buckets["bank"])),
        digital_refunds=float(_q2(refund_buckets["digital"])),
        cash_in=float(_q2(cash_in)),
        cash_out=float(_q2(cash_out)),
        expected_cash=float(expected_cash),
        counted_cash=counted_cash_val,
        cash_difference=cash_diff_val,
        cash_moves=list(reversed(cash_moves)),
    )


@router.get("/session/active", response_model=Optional[PosSessionSummary])
def get_active_pos_session(
    register_id: str = Query(default="main"),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    rows = _fetch_pos_audit_rows(admin_client, company_id)
    open_row = _find_open_session_row(rows, register_id)
    if not open_row:
        return None
    reg_map = _load_registers_map(admin_client, company_id)
    return _build_session_summary(open_row, None, rows, reg_map)


@router.post("/session/open", response_model=PosSessionSummary, status_code=status.HTTP_201_CREATED)
def open_pos_session(
    payload: PosSessionOpenRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    reg_id = payload.register_id or "main"
    rows = _fetch_pos_audit_rows(admin_client, company_id)
    if _find_open_session_row(rows, reg_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Register '{reg_id}' already has an open session. Close it first.",
        )

    reg_map = _load_registers_map(admin_client, company_id)
    session_id = str(uuid4())
    opening_cash = _q2(payload.opening_cash)
    opened_by_name = current_user.full_name or current_user.email
    open_row = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_session_open",
        entity_type="pos_session",
        entity_id=session_id,
        summary=f"POS register '{reg_id}' opened with {opening_cash:.2f} by {opened_by_name}",
        metadata={
            "session_id": session_id,
            "register_id": reg_id,
            "opened_by_id": current_user.id,
            "opened_by_name": opened_by_name,
            "opening_cash": float(opening_cash),
            "note": payload.note,
            "opened_at": _now_iso(),
        },
    )
    return _build_session_summary(open_row, None, [open_row], reg_map)


@router.post("/session/cash-move", response_model=PosSessionSummary, status_code=status.HTTP_201_CREATED)
def record_pos_cash_move(
    payload: PosCashMoveRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    reg_id = payload.register_id or "main"
    rows = _fetch_pos_audit_rows(admin_client, company_id)
    open_row = _find_open_session_row(rows, reg_id)
    if not open_row:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No open session on register '{reg_id}'.",
        )
    session_id = str(open_row["entity_id"])
    amount = _q2(payload.amount)
    by_name = current_user.full_name or current_user.email
    label = "Cash In" if payload.type == "in" else "Cash Out"
    move_row = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_cash_move",
        entity_type="pos_session",
        entity_id=session_id,
        summary=f"POS [{reg_id}] {label}: {amount:.2f} — {payload.reason}",
        metadata={
            "session_id": session_id,
            "register_id": reg_id,
            "move_type": payload.type,
            "amount": float(amount),
            "reason": payload.reason,
            "by_name": by_name,
            "created_at": _now_iso(),
        },
    )
    reg_map = _load_registers_map(admin_client, company_id)
    return _build_session_summary(open_row, None, [move_row, *rows], reg_map)


@router.post("/session/close", response_model=PosSessionSummary)
def close_pos_session(
    payload: PosSessionCloseRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    reg_id = payload.register_id or "main"
    rows = _fetch_pos_audit_rows(admin_client, company_id)
    open_row = _find_open_session_row(rows, reg_id)
    if not open_row:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No open session found on register '{reg_id}'.",
        )
    reg_map = _load_registers_map(admin_client, company_id)
    session_id = str(open_row["entity_id"])
    live_summary = _build_session_summary(open_row, None, rows, reg_map)
    counted_cash = _q2(payload.counted_cash)
    expected_cash = _q2(_d(live_summary.expected_cash))
    cash_difference = _q2(counted_cash - expected_cash)
    closed_by_name = current_user.full_name or current_user.email
    close_row = _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_session_close",
        entity_type="pos_session",
        entity_id=session_id,
        summary=f"POS [{reg_id}] closed by {closed_by_name} — Sales: {live_summary.total_sales:.2f}, Diff: {cash_difference:+.2f}",
        metadata={
            "session_id": session_id,
            "register_id": reg_id,
            "closed_by_id": current_user.id,
            "closed_by_name": closed_by_name,
            "closed_at": _now_iso(),
            "closing_note": payload.closing_note,
            "counted_cash": float(counted_cash),
            "expected_cash": float(expected_cash),
            "cash_difference": float(cash_difference),
            "order_count": live_summary.order_count,
            "refund_count": live_summary.refund_count,
            "total_sales": live_summary.total_sales,
            "total_refunds": live_summary.total_refunds,
            "net_sales": live_summary.net_sales,
            "total_tax": live_summary.total_tax,
        },
    )
    return _build_session_summary(open_row, close_row, [close_row, *rows], reg_map)


@router.get("/sessions", response_model=list[PosSessionSummary])
def list_pos_sessions(
    register_id: Optional[str] = Query(default=None),
    limit: int = Query(default=20, ge=1, le=50),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    rows = _fetch_pos_audit_rows(admin_client, company_id)
    reg_map = _load_registers_map(admin_client, company_id)
    closes_by_sid = {
        str(r["entity_id"]): r
        for r in rows
        if r.get("action") == "pos_session_close" and r.get("entity_id")
    }
    filter_reg = register_id.strip().lower() if register_id else None
    summaries: list[PosSessionSummary] = []
    for r in rows:
        if r.get("action") != "pos_session_open":
            continue
        if filter_reg and _row_register_id(r) != filter_reg:
            continue
        sid = str(r.get("entity_id") or "")
        if not sid:
            continue
        summaries.append(_build_session_summary(r, closes_by_sid.get(sid), rows, reg_map))
        if len(summaries) >= limit:
            break
    return summaries


# =========================================================
# POS Checkout (Full Enterprise v1.4.0)
# =========================================================


@router.post("/checkout", response_model=PosCheckoutResponse, status_code=status.HTTP_201_CREATED)
def pos_checkout(
    payload: PosCheckoutRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    reg_id = payload.register_id or "main"

    reg_map = _load_registers_map(admin_client, company_id)
    reg_name = reg_map.get(reg_id, {}).get("name") or ("Main Counter" if reg_id == "main" else reg_id)
    audit_rows = _fetch_pos_audit_rows(admin_client, company_id, limit=500)
    open_session_row = _find_open_session_row(audit_rows, reg_id)
    active_session_id = str(open_session_row["entity_id"]) if open_session_row else None

    comp_res = (
        admin_client.table("companies")
        .select("id, name, state_code, tax_regime, currency_code, is_active")
        .eq("id", company_id)
        .limit(1)
        .execute()
    )
    if not comp_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    company = comp_res.data[0]
    company_state = _normalize_state(company.get("state_code"))
    tax_regime = (company.get("tax_regime") or "gst").lower()

    customer = _resolve_customer(
        admin_client,
        company_id,
        str(payload.customer_id) if payload.customer_id else None,
        payload.customer_name or "Walk-in Customer",
    )
    customer_id = str(customer["id"])
    customer_name = customer["name"]
    supply_state = _normalize_state(customer.get("state_code"))

    # Resolve pricelist
    pl_map = _load_pricelists_map(admin_client, company_id)
    active_pl = pl_map.get((payload.pricelist_id or "retail").strip().lower()) if payload.pricelist_id else None
    pricelist_id = active_pl["id"] if active_pl else None
    pricelist_name = active_pl["name"] if active_pl else None
    pl_disc_pct = _d(active_pl["discount_pct"]) if active_pl else Decimal("0.00")
    pl_overrides = active_pl.get("overrides") or {} if active_pl else {}

    # Load products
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

    for pid, total_qty in qty_by_product.items():
        prod = products_map[pid]
        available = _d(prod["stock_qty"])
        if available < total_qty:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Insufficient stock for '{prod['name']}': available {available}, requested {total_qty}",
            )

    # First pass: apply pricelist + variant price delta + line discount
    line_drafts: list[dict] = []
    line_discount_total = Decimal("0.00")
    total_pre_order_taxable = Decimal("0.00")

    for item in payload.items:
        pid = str(item.product_id)
        prod = products_map[pid]
        qty = _q2(item.qty)
        base_price = _d(prod["sale_price"])
        if item.unit_price is not None:
            resolved_price = _q2(item.unit_price)
        elif pid in pl_overrides:
            resolved_price = _q2(_d(pl_overrides[pid]))
        elif pl_disc_pct > Decimal("0.00"):
            resolved_price = _q2(base_price * (Decimal("1") - pl_disc_pct / Decimal("100")))
        else:
            resolved_price = _q2(base_price)

        variant_delta = _q2(item.variant_price_delta or Decimal("0.00"))
        unit_with_variant = max(_q2(resolved_price + variant_delta), Decimal("0.00"))
        discount_pct = _q2(item.discount_pct or Decimal("0.00"))
        line_gross = _q2(qty * unit_with_variant)
        discount_amt = _q2(line_gross * discount_pct / Decimal("100"))
        pre_order_taxable = max(_q2(line_gross - discount_amt), Decimal("0.00"))

        line_discount_total += discount_amt
        total_pre_order_taxable += pre_order_taxable
        line_drafts.append(
            {
                "pid": pid,
                "prod": prod,
                "qty": qty,
                "original_price": unit_with_variant,
                "variant_label": item.variant_label,
                "discount_pct": discount_pct,
                "discount_amt": discount_amt,
                "pre_order_taxable": pre_order_taxable,
            }
        )

    # Order discount + Promo Coupon
    order_disc_pct = _q2(payload.order_discount_pct or Decimal("0.00"))
    order_disc_flat = _q2(payload.order_discount_amount or Decimal("0.00"))
    raw_order_disc = _q2(total_pre_order_taxable * order_disc_pct / Decimal("100")) + order_disc_flat
    order_discount_total = min(max(_q2(raw_order_disc), Decimal("0.00")), total_pre_order_taxable)

    coupon_code = payload.coupon_code
    coupon_discount = Decimal("0.00")
    promo_map = _load_promotions_state(admin_client, company_id) if (coupon_code or payload.gift_card_code) else {}

    if coupon_code:
        promo = promo_map.get(coupon_code)
        if not promo or promo["kind"] != "coupon":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid coupon code '{coupon_code}'",
            )
        valid, c_disc, _, msg = _evaluate_promo(promo, coupon_code, total_pre_order_taxable)
        if not valid:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg)
        coupon_discount = min(c_disc, max(_q2(total_pre_order_taxable - order_discount_total), Decimal("0.00")))

    combined_order_level_disc = min(
        _q2(order_discount_total + coupon_discount), total_pre_order_taxable
    )

    allocated = Decimal("0.00")
    for idx, draft in enumerate(line_drafts):
        if combined_order_level_disc <= Decimal("0.00") or total_pre_order_taxable <= Decimal("0.00"):
            share = Decimal("0.00")
        elif idx == len(line_drafts) - 1:
            share = max(_q2(combined_order_level_disc - allocated), Decimal("0.00"))
        else:
            share = min(
                draft["pre_order_taxable"],
                _q2(combined_order_level_disc * draft["pre_order_taxable"] / total_pre_order_taxable),
            )
        allocated += share
        draft["final_taxable"] = max(_q2(draft["pre_order_taxable"] - share), Decimal("0.00"))

    subtotal = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    grand_total = Decimal("0.00")
    item_rows_to_insert: list[dict] = []
    receipt_items: list[PosReceiptItem] = []

    for draft in line_drafts:
        pid = draft["pid"]
        prod = draft["prod"]
        qty = draft["qty"]
        taxable = draft["final_taxable"]
        has_disc = draft["discount_pct"] > Decimal("0.00") or combined_order_level_disc > Decimal("0.00")
        effective_unit_price = _q2(taxable / qty) if has_disc else draft["original_price"]
        gst_rate = _d(prod["gst_rate"])
        cgst, sgst, igst, line_total = _compute_tax_from_taxable(
            taxable=taxable,
            gst_rate=gst_rate,
            company_state=company_state,
            supply_state=supply_state,
            tax_regime=tax_regime,
        )
        subtotal += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        grand_total += line_total

        desc = (
            f"{prod['name']} ({draft['variant_label']})"
            if draft["variant_label"]
            else prod["name"]
        )
        item_rows_to_insert.append(
            {
                "company_id": company_id,
                "product_id": pid,
                "description": desc,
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
                variant_label=draft["variant_label"],
                qty=float(qty),
                refunded_qty=0.0,
                unit_price=float(effective_unit_price),
                original_unit_price=float(draft["original_price"]),
                discount_pct=float(draft["discount_pct"]),
                discount_amount=float(draft["discount_amt"]),
                gst_rate=float(gst_rate),
                taxable_amount=float(taxable),
                cgst_amount=float(cgst),
                sgst_amount=float(sgst),
                igst_amount=float(igst),
                line_total=float(line_total),
            )
        )

    subtotal = _q2(subtotal)
    line_discount_total = _q2(line_discount_total)
    order_discount_total = _q2(order_discount_total)
    coupon_discount = _q2(coupon_discount)
    cgst_total = _q2(cgst_total)
    sgst_total = _q2(sgst_total)
    igst_total = _q2(igst_total)
    tax_total = _q2(cgst_total + sgst_total + igst_total)
    grand_total = _q2(grand_total)

    # Loyalty points redemption (1 pt = 1 currency unit)
    loyalty_redeemed = int(payload.loyalty_points_redeem or 0)
    loyalty_discount = Decimal("0.00")
    if loyalty_redeemed > 0:
        if customer_name.strip().lower() == "walk-in customer":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Select a registered customer to redeem loyalty points",
            )
        bal, _, _ = _compute_customer_loyalty(admin_client, company_id, customer_id)
        if loyalty_redeemed > bal:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Insufficient loyalty points (available: {bal})",
            )
        loyalty_discount = min(_q2(_d(loyalty_redeemed)), grand_total)
        loyalty_redeemed = int(loyalty_discount)

    # Gift card redemption
    gift_card_code = payload.gift_card_code
    gift_card_applied = Decimal("0.00")
    due_after_loyalty = max(_q2(grand_total - loyalty_discount), Decimal("0.00"))
    if gift_card_code:
        gc = promo_map.get(gift_card_code)
        if not gc or gc["kind"] != "gift_card":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid gift card '{gift_card_code}'",
            )
        valid, _, bal_float, msg = _evaluate_promo(gc, gift_card_code, grand_total)
        if not valid:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg)
        gc_bal = _q2(_d(bal_float))
        requested_gc = _q2(payload.gift_card_amount) if payload.gift_card_amount > 0 else gc_bal
        if requested_gc > gc_bal:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Gift card balance ({gc_bal:.2f}) is lower than requested ({requested_gc:.2f})",
            )
        gift_card_applied = min(requested_gc, due_after_loyalty)

    amount_due_after_credits = max(_q2(due_after_loyalty - gift_card_applied), Decimal("0.00"))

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
    if amount_tendered < amount_due_after_credits:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Insufficient payment tendered ({amount_tendered}) for remaining due ({amount_due_after_credits})",
        )
    change_due = max(_q2(amount_tendered - amount_due_after_credits), Decimal("0.00"))
    settled_payments = _allocate_settled_payments(raw_payments, amount_due_after_credits, change_due)

    # Award loyalty points (1 pt per 100 spent for named customers)
    loyalty_earned = (
        int(grand_total // Decimal("100"))
        if customer_name.strip().lower() != "walk-in customer" and grand_total >= Decimal("100")
        else 0
    )

    inv_date = date.today()
    merged_note = payload.order_note or payload.notes
    note_parts = [f"POS ({reg_name})"]
    if payload.table_name:
        note_parts.append(f"Table: {payload.table_name}")
    if pricelist_name and pricelist_id != "retail":
        note_parts.append(f"Pricelist: {pricelist_name}")
    if coupon_code:
        note_parts.append(f"Coupon: {coupon_code}")
    if gift_card_code and gift_card_applied > 0:
        note_parts.append(f"Gift Card: {gift_card_code} (-{gift_card_applied:.2f})")
    if merged_note:
        note_parts.append(merged_note)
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

    try:
        items_res = (
            admin_client.table("invoice_items")
            .insert([{**row, "invoice_id": invoice_id} for row in item_rows_to_insert])
            .execute()
        )
        created_items = items_res.data or []
        if not created_items:
            raise RuntimeError("Failed to insert POS line items")

        if settled_payments:
            admin_client.table("payments").insert(
                [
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
            ).execute()

        variant_notes = ", ".join(
            f"{ri.description} ({ri.variant_label})" for ri in receipt_items if ri.variant_label
        )
        stock_reason = f"POS sale {invoice_number}" + (f" [{variant_notes}]" if variant_notes else "")
        _adjust_stock(
            admin_client,
            company_id,
            qty_by_product,
            "deduct",
            movement_type="sale",
            reference_type="invoice",
            reference_id=invoice_id,
            reason=stock_reason,
            created_by=current_user.id,
        )
    except Exception as exc:
        try:
            admin_client.table("invoices").delete().eq("id", invoice_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("POS rollback failed for invoice %s: %s", invoice_id, cleanup_exc)
        if isinstance(exc, HTTPException):
            raise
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
    settled_splits_meta = [
        {"method": p["method"], "db_mode": p["db_mode"], "amount": float(p["amount"])}
        for p in settled_payments
    ]

    log_audit_event(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_checkout",
        entity_type="invoice",
        entity_id=invoice_id,
        summary=f"POS [{reg_name}] {invoice_number} ({grand_total:.2f}) for {customer_name}",
        metadata={
            "register_id": reg_id,
            "register_name": reg_name,
            "session_id": active_session_id,
            "invoice_number": invoice_number,
            "cashier_name": cashier_name,
            "customer_id": customer_id,
            "customer_name": customer_name,
            "pricelist_id": pricelist_id,
            "pricelist_name": pricelist_name,
            "coupon_code": coupon_code,
            "coupon_discount": float(coupon_discount),
            "gift_card_code": gift_card_code if gift_card_applied > 0 else None,
            "gift_card_amount": float(gift_card_applied),
            "loyalty_points_redeemed": loyalty_redeemed,
            "loyalty_discount": float(loyalty_discount),
            "loyalty_points_earned": loyalty_earned,
            "table_id": payload.table_id,
            "table_name": payload.table_name,
            "guest_count": payload.guest_count,
            "kot_printed": payload.kot_printed,
            "grand_total": float(grand_total),
            "tax_total": float(tax_total),
            "discount_total": float(line_discount_total),
            "order_discount_total": float(order_discount_total),
            "order_note": merged_note,
            "amount_tendered": float(amount_tendered),
            "change_due": float(change_due),
            "payment_splits": [p.model_dump() for p in payment_splits_receipt],
            "settled_splits": settled_splits_meta,
            "items_meta": [
                {
                    "product_id": ri.product_id,
                    "sku": ri.sku,
                    "variant_label": ri.variant_label,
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
        register_id=reg_id,
        register_name=reg_name,
        session_id=active_session_id,
        customer_id=customer_id,
        customer_name=customer_name,
        cashier_name=cashier_name,
        pricelist_id=pricelist_id,
        pricelist_name=pricelist_name,
        coupon_code=coupon_code,
        coupon_discount=float(coupon_discount),
        gift_card_code=gift_card_code if gift_card_applied > 0 else None,
        gift_card_amount=float(gift_card_applied),
        loyalty_points_redeemed=loyalty_redeemed,
        loyalty_discount=float(loyalty_discount),
        loyalty_points_earned=loyalty_earned,
        table_id=payload.table_id,
        table_name=payload.table_name,
        guest_count=payload.guest_count,
        kot_printed=payload.kot_printed,
        subtotal=float(subtotal),
        discount_total=float(line_discount_total),
        order_discount_total=float(order_discount_total),
        cgst_total=float(cgst_total),
        sgst_total=float(sgst_total),
        igst_total=float(igst_total),
        tax_total=float(tax_total),
        grand_total=float(grand_total),
        amount_tendered=float(amount_tendered),
        change_due=float(change_due),
        total_refunded=0.0,
        refund_count=0,
        order_note=merged_note,
        notes=invoice_notes,
        items=receipt_items,
        payments=payment_splits_receipt,
    )

    return PosCheckoutResponse(
        invoice=_serialize_invoice(invoice_row, created_items),
        receipt=receipt,
        change_due=float(change_due),
        amount_tendered=float(amount_tendered),
        discount_total=float(line_discount_total),
        order_discount_total=float(order_discount_total),
        coupon_discount=float(coupon_discount),
        gift_card_amount=float(gift_card_applied),
        loyalty_discount=float(loyalty_discount),
        loyalty_points_earned=loyalty_earned,
    )


# =========================================================
# POS Refunds / Returns
# =========================================================


@router.post("/refund", response_model=PosRefundReceiptResponse, status_code=status.HTTP_201_CREATED)
def pos_refund(
    payload: PosRefundRequest,
    current_user: UserProfile = Depends(require_roles("sales", "accountant", "staff")),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    invoice_id = str(payload.invoice_id)

    inv_res = (
        admin_client.table("invoices")
        .select(INVOICE_SELECT)
        .eq("id", invoice_id)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    if not inv_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Original POS invoice not found")
    inv = inv_res.data[0]
    invoice_number = str(inv["invoice_number"])
    if not invoice_number.upper().startswith("POS-"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only POS receipts can be refunded through counter returns",
        )

    cust_res = (
        admin_client.table("customers")
        .select("name")
        .eq("id", str(inv["customer_id"]))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    customer_name = (cust_res.data[0]["name"] if cust_res.data else None) or "Walk-in Customer"

    items_res = (
        admin_client.table("invoice_items")
        .select(INVOICE_ITEM_SELECT)
        .eq("company_id", company_id)
        .eq("invoice_id", invoice_id)
        .execute()
    )
    sold_by_pid: dict[str, dict] = {}
    for row in items_res.data or []:
        pid = str(row["product_id"])
        if pid not in sold_by_pid:
            sold_by_pid[pid] = {
                "product_id": pid,
                "description": row["description"],
                "qty": _d(row["qty"]),
                "taxable_amount": _d(row["taxable_amount"]),
                "cgst_amount": _d(row["cgst_amount"]),
                "sgst_amount": _d(row["sgst_amount"]),
                "igst_amount": _d(row["igst_amount"]),
                "line_total": _d(row["line_total"]),
            }
        else:
            ex = sold_by_pid[pid]
            ex["qty"] += _d(row["qty"])
            ex["taxable_amount"] += _d(row["taxable_amount"])
            ex["cgst_amount"] += _d(row["cgst_amount"])
            ex["sgst_amount"] += _d(row["sgst_amount"])
            ex["igst_amount"] += _d(row["igst_amount"])
            ex["line_total"] += _d(row["line_total"])

    prior_res = (
        admin_client.table("audit_logs")
        .select("metadata")
        .eq("company_id", company_id)
        .eq("action", "pos_refund")
        .eq("entity_id", invoice_id)
        .execute()
    )
    refunded_so_far: dict[str, Decimal] = {}
    for r in prior_res.data or []:
        for item in (r.get("metadata") or {}).get("items") or []:
            if isinstance(item, dict) and item.get("product_id"):
                pid = str(item["product_id"])
                refunded_so_far[pid] = _q2(refunded_so_far.get(pid, Decimal("0.00")) + _d(item.get("qty")))

    req_by_pid: dict[str, Decimal] = {}
    for item in payload.items:
        pid = str(item.product_id)
        req_by_pid[pid] = _q2(req_by_pid.get(pid, Decimal("0.00")) + item.qty)

    subtotal = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    refund_total = Decimal("0.00")
    receipt_items: list[PosRefundItemReceipt] = []

    for pid, req_qty in req_by_pid.items():
        sold = sold_by_pid.get(pid)
        if not sold:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product {pid} was not part of receipt {invoice_number}",
            )
        remaining = _q2(sold["qty"] - refunded_so_far.get(pid, Decimal("0.00")))
        if req_qty > remaining:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot refund {req_qty} of '{sold['description']}': only {remaining} refundable",
            )
        ratio = req_qty / sold["qty"]
        taxable = _q2(sold["taxable_amount"] * ratio)
        cgst = _q2(sold["cgst_amount"] * ratio)
        sgst = _q2(sold["sgst_amount"] * ratio)
        igst = _q2(sold["igst_amount"] * ratio)
        line_total = _q2(taxable + cgst + sgst + igst)

        subtotal += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        refund_total += line_total
        receipt_items.append(
            PosRefundItemReceipt(
                product_id=pid,
                description=sold["description"],
                qty=float(req_qty),
                taxable_amount=float(taxable),
                cgst_amount=float(cgst),
                sgst_amount=float(sgst),
                igst_amount=float(igst),
                refund_line_total=float(line_total),
            )
        )

    audit_rows = _fetch_pos_audit_rows(admin_client, company_id, limit=300)
    open_session_row = _find_open_session_row(audit_rows, payload.register_id or "main")
    active_session_id = str(open_session_row["entity_id"]) if open_session_row else None
    refund_number = f"RFD-{date.today().strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
    cashier_name = current_user.full_name or current_user.email
    created_at = _now_iso()
    tax_total = _q2(cgst_total + sgst_total + igst_total)

    _adjust_stock(
        admin_client,
        company_id,
        req_by_pid,
        "restore",
        movement_type="return",
        reference_type="invoice",
        reference_id=invoice_id,
        reason=f"POS refund {refund_number} ({invoice_number})" + (f" — {payload.reason}" if payload.reason else ""),
        created_by=current_user.id,
    )

    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="pos_refund",
        entity_type="invoice",
        entity_id=invoice_id,
        summary=f"POS refund {refund_number} for {invoice_number} ({_q2(refund_total):.2f} via {payload.refund_method})",
        metadata={
            "refund_number": refund_number,
            "register_id": payload.register_id or "main",
            "session_id": active_session_id,
            "invoice_id": invoice_id,
            "invoice_number": invoice_number,
            "customer_name": customer_name,
            "cashier_name": cashier_name,
            "refund_method": payload.refund_method,
            "reason": payload.reason,
            "created_at": created_at,
            "subtotal": float(_q2(subtotal)),
            "cgst_total": float(_q2(cgst_total)),
            "sgst_total": float(_q2(sgst_total)),
            "igst_total": float(_q2(igst_total)),
            "tax_total": float(tax_total),
            "refund_total": float(_q2(refund_total)),
            "items": [ri.model_dump() for ri in receipt_items],
        },
    )

    return PosRefundReceiptResponse(
        refund_number=refund_number,
        invoice_id=invoice_id,
        invoice_number=invoice_number,
        session_id=active_session_id,
        customer_name=customer_name,
        cashier_name=cashier_name,
        refund_method=payload.refund_method,
        reason=payload.reason,
        created_at=created_at,
        subtotal=float(_q2(subtotal)),
        cgst_total=float(_q2(cgst_total)),
        sgst_total=float(_q2(sgst_total)),
        igst_total=float(_q2(igst_total)),
        tax_total=float(tax_total),
        refund_total=float(_q2(refund_total)),
        items=receipt_items,
    )


# =========================================================
# Recent POS Orders
# =========================================================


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
    refunded_qty_by_inv: dict[str, dict[str, Decimal]] = {}
    refund_total_by_inv: dict[str, Decimal] = {}
    refund_count_by_inv: dict[str, int] = {}

    try:
        audit_res = (
            admin_client.table("audit_logs")
            .select("entity_id, action, metadata")
            .eq("company_id", company_id)
            .in_("action", ["pos_checkout", "pos_refund"])
            .in_("entity_id", invoice_ids)
            .execute()
        )
        for row in audit_res.data or []:
            eid = str(row.get("entity_id") or "")
            if not eid:
                continue
            meta = row.get("metadata") or {}
            if row.get("action") == "pos_checkout":
                audit_by_inv[eid] = meta
            elif row.get("action") == "pos_refund":
                refund_count_by_inv[eid] = refund_count_by_inv.get(eid, 0) + 1
                refund_total_by_inv[eid] = _q2(
                    refund_total_by_inv.get(eid, Decimal("0.00")) + _d(meta.get("refund_total"))
                )
                qty_map = refunded_qty_by_inv.setdefault(eid, {})
                for item in meta.get("items") or []:
                    if isinstance(item, dict) and item.get("product_id"):
                        pid = str(item["product_id"])
                        qty_map[pid] = _q2(qty_map.get(pid, Decimal("0.00")) + _d(item.get("qty")))
    except Exception as exc:
        logger.warning("Failed to load POS audit metadata: %s", exc)

    results: list[PosReceiptResponse] = []
    for inv in invoices:
        inv_id = str(inv["id"])
        meta = audit_by_inv.get(inv_id, {})
        meta_items = meta.get("items_meta") or []
        meta_items_by_pid = {str(mi.get("product_id")): mi for mi in meta_items if isinstance(mi, dict)}
        ref_qty_map = refunded_qty_by_inv.get(inv_id, {})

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
                    variant_label=mi.get("variant_label"),
                    qty=float(row["qty"]),
                    refunded_qty=float(ref_qty_map.get(pid, Decimal("0.00"))),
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
            _q2(_d(inv["cgst_total"]) + _d(inv["sgst_total"]) + _d(inv["igst_total"]))
        )
        grand_total = float(inv["grand_total"])

        results.append(
            PosReceiptResponse(
                id=inv_id,
                invoice_number=inv["invoice_number"],
                invoice_date=str(inv["invoice_date"]),
                created_at=str(inv["created_at"]) if inv.get("created_at") else None,
                status=inv["status"],
                register_id=str(meta.get("register_id") or "main"),
                register_name=meta.get("register_name"),
                session_id=meta.get("session_id"),
                customer_id=str(inv["customer_id"]),
                customer_name=meta.get("customer_name")
                or cust_map.get(str(inv["customer_id"]), "Walk-in Customer"),
                cashier_name=meta.get("cashier_name"),
                pricelist_id=meta.get("pricelist_id"),
                pricelist_name=meta.get("pricelist_name"),
                coupon_code=meta.get("coupon_code"),
                coupon_discount=float(meta.get("coupon_discount", 0.0)),
                gift_card_code=meta.get("gift_card_code"),
                gift_card_amount=float(meta.get("gift_card_amount", 0.0)),
                loyalty_points_redeemed=int(meta.get("loyalty_points_redeemed", 0)),
                loyalty_discount=float(meta.get("loyalty_discount", 0.0)),
                loyalty_points_earned=int(meta.get("loyalty_points_earned", 0)),
                table_id=meta.get("table_id"),
                table_name=meta.get("table_name"),
                guest_count=meta.get("guest_count"),
                kot_printed=bool(meta.get("kot_printed", False)),
                subtotal=float(inv["subtotal"]),
                discount_total=float(meta.get("discount_total", 0.0)),
                order_discount_total=float(meta.get("order_discount_total", 0.0)),
                cgst_total=float(inv["cgst_total"]),
                sgst_total=float(inv["sgst_total"]),
                igst_total=float(inv["igst_total"]),
                tax_total=tax_total,
                grand_total=grand_total,
                amount_tendered=float(meta.get("amount_tendered", grand_total)),
                change_due=float(meta.get("change_due", 0.0)),
                total_refunded=float(refund_total_by_inv.get(inv_id, Decimal("0.00"))),
                refund_count=refund_count_by_inv.get(inv_id, 0),
                order_note=meta.get("order_note"),
                notes=inv.get("notes"),
                items=receipt_items,
                payments=receipt_payments,
            )
        )

    return results
