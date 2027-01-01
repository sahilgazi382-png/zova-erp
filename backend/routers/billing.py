import base64
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import hashlib
import hmac
import json
import logging
import os
import secrets
from typing import Optional
import urllib.error
import urllib.parse
import urllib.request
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import (
    BillingCancelRequest,
    BillingCheckoutCreateRequest,
    BillingCheckoutVerifyRequest,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/billing", tags=["billing"])

BILLING_ACTIONS = [
    "billing_checkout_created",
    "billing_subscription_activated",
    "billing_subscription_cancelled",
    "billing_subscription_resumed",
    "billing_invoice_issued",
    "billing_webhook_event",
]

# Plan Catalog (annual ~20% discount vs 12 * monthly)
PLAN_CATALOG = {
    "free": {
        "id": "free",
        "name": "Free",
        "tagline": "For solo founders & small shops getting started",
        "pricing": {
            "INR": {"monthly": 0, "annual": 0},
            "USD": {"monthly": 0, "annual": 0},
        },
        "limits": {
            "max_users": 1,
            "max_warehouses": 1,
            "max_pos_registers": 1,
            "max_invoices_per_month": 50,
            "max_products": 100,
        },
        "features": {
            "core_erp": True,
            "api_keys": False,
            "recurring_automation": False,
            "landed_costs": False,
            "multi_step_approvals": False,
            "priority_analytics": False,
            "audit_export": False,
            "fixed_assets": False,
            "batch_payroll": False,
            "white_label": False,
            "dedicated_support": False,
        },
        "highlights": [
            "1 user seat, 1 warehouse, 1 POS register",
            "Up to 50 invoices/month & 100 products",
            "Core CRM, Sales, Purchases, Inventory, Accounting & HR",
            "A4 PDF invoices, thermal receipts & statements",
        ],
    },
    "pro": {
        "id": "pro",
        "name": "Pro",
        "tagline": "For growing teams automating multi-warehouse operations",
        "popular": True,
        "pricing": {
            "INR": {"monthly": 999, "annual": 9590},
            "USD": {"monthly": 19, "annual": 182},
        },
        "limits": {
            "max_users": 10,
            "max_warehouses": 5,
            "max_pos_registers": 5,
            "max_invoices_per_month": -1,
            "max_products": -1,
        },
        "features": {
            "core_erp": True,
            "api_keys": True,
            "recurring_automation": True,
            "landed_costs": True,
            "multi_step_approvals": True,
            "priority_analytics": True,
            "audit_export": True,
            "fixed_assets": False,
            "batch_payroll": True,
            "white_label": False,
            "dedicated_support": False,
        },
        "highlights": [
            "Up to 10 user seats, 5 warehouses, 5 POS registers",
            "Unlimited invoices & products",
            "Recurring orders, POs, journals & landed costs",
            "API keys, multi-step approvals & priority analytics",
        ],
    },
    "business": {
        "id": "business",
        "name": "Business",
        "tagline": "For multi-branch enterprises demanding full control",
        "pricing": {
            "INR": {"monthly": 2499, "annual": 23990},
            "USD": {"monthly": 49, "annual": 470},
        },
        "limits": {
            "max_users": -1,
            "max_warehouses": -1,
            "max_pos_registers": -1,
            "max_invoices_per_month": -1,
            "max_products": -1,
        },
        "features": {
            "core_erp": True,
            "api_keys": True,
            "recurring_automation": True,
            "landed_costs": True,
            "multi_step_approvals": True,
            "priority_analytics": True,
            "audit_export": True,
            "fixed_assets": True,
            "batch_payroll": True,
            "white_label": True,
            "dedicated_support": True,
        },
        "highlights": [
            "Unlimited seats, warehouses, POS registers & documents",
            "Full multi-country tax & complete audit JSON export",
            "Fixed assets depreciation & batch HR payroll runs",
            "White-label branding & dedicated support flag",
        ],
    },
}


def _q2(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _d(val) -> Decimal:
    try:
        return Decimal(str(val or 0))
    except Exception:
        return Decimal("0.00")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _gateway_flags() -> dict:
    return {
        "razorpay_configured": bool(
            os.getenv("RAZORPAY_KEY_ID") and os.getenv("RAZORPAY_KEY_SECRET")
        ),
        "stripe_configured": bool(os.getenv("STRIPE_SECRET_KEY")),
        "razorpay_key_id": os.getenv("RAZORPAY_KEY_ID") or None,
    }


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
            detail=f"Failed to persist billing event ({action}): {exc}",
        ) from exc


def _fetch_billing_events(admin_client, company_id: str, limit: int = 1000) -> list[dict]:
    res = (
        admin_client.table("audit_logs")
        .select("id, action, entity_id, user_id, metadata, created_at")
        .eq("company_id", company_id)
        .in_("action", BILLING_ACTIONS)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return res.data or []


def _compute_amounts(plan_id: str, billing_cycle: str, currency: str) -> tuple[Decimal, Decimal, Decimal, Decimal]:
    plan = PLAN_CATALOG[plan_id]
    subtotal = _q2(_d(plan["pricing"][currency][billing_cycle]))
    tax_rate = Decimal("18.00") if currency == "INR" and subtotal > 0 else Decimal("0.00")
    tax_amount = _q2(subtotal * tax_rate / Decimal("100"))
    grand_total = _q2(subtotal + tax_amount)
    return subtotal, tax_rate, tax_amount, grand_total


def _load_subscription_state(events_desc: list[dict], company_id: str) -> dict:
    state = {
        "company_id": company_id,
        "plan_id": "free",
        "billing_cycle": "monthly",
        "currency": "INR",
        "status": "active",
        "provider": None,
        "auto_renew": True,
        "cancel_at_period_end": False,
        "current_period_start": date.today().isoformat(),
        "current_period_end": (date.today() + timedelta(days=30)).isoformat(),
        "updated_at": None,
    }
    for ev in reversed(events_desc):
        act = ev["action"]
        m = ev.get("metadata") or {}
        ts = str(ev.get("created_at") or "")
        if act == "billing_subscription_activated":
            state.update(
                {
                    "plan_id": m.get("plan_id") or "free",
                    "billing_cycle": m.get("billing_cycle") or "monthly",
                    "currency": m.get("currency") or "INR",
                    "status": "active",
                    "provider": m.get("provider"),
                    "auto_renew": True,
                    "cancel_at_period_end": False,
                    "current_period_start": m.get("current_period_start") or ts[:10],
                    "current_period_end": m.get("current_period_end") or state["current_period_end"],
                    "updated_at": ts,
                }
            )
        elif act == "billing_subscription_cancelled":
            if m.get("immediate"):
                state.update(
                    {
                        "plan_id": "free",
                        "status": "active",
                        "auto_renew": False,
                        "cancel_at_period_end": False,
                        "updated_at": ts,
                    }
                )
            else:
                state["cancel_at_period_end"] = True
                state["auto_renew"] = False
                state["updated_at"] = ts
        elif act == "billing_subscription_resumed":
            state["cancel_at_period_end"] = False
            state["auto_renew"] = True
            state["status"] = "active"
            state["updated_at"] = ts
    return state


def _compute_usage(admin_client, company_id: str) -> dict:
    users_res = (
        admin_client.table("users")
        .select("id")
        .eq("company_id", company_id)
        .eq("is_active", True)
        .execute()
    )
    products_res = (
        admin_client.table("products")
        .select("id")
        .eq("company_id", company_id)
        .eq("is_active", True)
        .execute()
    )
    month_start = date.today().replace(day=1).isoformat()
    inv_res = (
        admin_client.table("invoices")
        .select("id")
        .eq("company_id", company_id)
        .gte("invoice_date", month_start)
        .execute()
    )
    audit_res = (
        admin_client.table("audit_logs")
        .select("action, metadata")
        .eq("company_id", company_id)
        .in_("action", ["inv_warehouse_upsert", "pos_register_upsert"])
        .limit(500)
        .execute()
    )
    wh_ids = set()
    reg_ids = set()
    for row in audit_res.data or []:
        m = row.get("metadata") or {}
        if row["action"] == "inv_warehouse_upsert" and m.get("id"):
            wh_ids.add(str(m["id"]))
        elif row["action"] == "pos_register_upsert" and m.get("id"):
            reg_ids.add(str(m["id"]))

    return {
        "users_used": len(users_res.data or []),
        "products_used": len(products_res.data or []),
        "invoices_this_month": len(inv_res.data or []),
        "warehouses_used": max(1, len(wh_ids)),
        "pos_registers_used": max(1, len(reg_ids)),
    }


def _check_within_limits(limits: dict, usage: dict) -> bool:
    checks = [
        ("max_users", "users_used"),
        ("max_warehouses", "warehouses_used"),
        ("max_pos_registers", "pos_registers_used"),
        ("max_invoices_per_month", "invoices_this_month"),
        ("max_products", "products_used"),
    ]
    for lim_k, use_k in checks:
        cap = int(limits.get(lim_k, -1))
        if cap >= 0 and int(usage.get(use_k, 0)) > cap:
            return False
    return True


def _sync_db_subscription(admin_client, company_id: str, plan_id: str, sub_status: str, start_d: str, end_d: str):
    """Best-effort sync with public.subscriptions table (never breaks activation)."""
    max_users_map = {"free": 5, "pro": 10, "business": 500}
    try:
        admin_client.table("subscriptions").update(
            {
                "plan": plan_id,
                "status": "active" if sub_status == "active" else sub_status,
                "max_users": max_users_map.get(plan_id, 5),
                "current_period_start": start_d,
                "current_period_end": end_d,
            }
        ).eq("company_id", company_id).execute()
    except Exception as exc:
        logger.warning("Could not sync public.subscriptions for %s: %s", company_id, exc)


def _next_sub_invoice_number(events_desc: list[dict], dt: date) -> str:
    prefix = f"SUB-{dt.strftime('%Y%m%d')}-"
    max_seq = 0
    for ev in events_desc:
        if ev["action"] == "billing_invoice_issued":
            num = str((ev.get("metadata") or {}).get("invoice_number") or "")
            if num.startswith(prefix):
                suf = num[len(prefix) :]
                if suf.isdigit():
                    max_seq = max(max_seq, int(suf))
    return f"{prefix}{max_seq + 1:04d}"


def _activate_subscription_and_issue_invoice(
    admin_client,
    *,
    company_id: str,
    user_id: Optional[str],
    plan_id: str,
    billing_cycle: str,
    currency: str,
    provider: str,
    payment_id: str,
    checkout_id: str,
    mode: str,
) -> dict:
    events_desc = _fetch_billing_events(admin_client, company_id)
    # Idempotency guard: if this checkout_id/payment_id already issued an invoice, return existing
    for ev in events_desc:
        if ev["action"] == "billing_invoice_issued":
            m = ev.get("metadata") or {}
            if m.get("checkout_id") == checkout_id or (payment_id and m.get("payment_id") == payment_id):
                return {"invoice": m, "subscription": _load_subscription_state(events_desc, company_id)}

    subtotal, tax_rate, tax_amount, grand_total = _compute_amounts(plan_id, billing_cycle, currency)
    today = date.today()
    period_days = 365 if billing_cycle == "annual" else 30
    end_date = today + timedelta(days=period_days)

    sub_meta = {
        "company_id": company_id,
        "plan_id": plan_id,
        "billing_cycle": billing_cycle,
        "currency": currency,
        "provider": provider,
        "mode": mode,
        "payment_id": payment_id,
        "checkout_id": checkout_id,
        "current_period_start": today.isoformat(),
        "current_period_end": end_date.isoformat(),
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=user_id,
        action="billing_subscription_activated",
        entity_type="subscription",
        entity_id=company_id,
        summary=f"Activated {plan_id.upper()} ({billing_cycle}) via {provider}",
        metadata=sub_meta,
    )

    inv_num = _next_sub_invoice_number(events_desc, today)
    inv_id = str(uuid4())
    inv_meta = {
        "id": inv_id,
        "invoice_number": inv_num,
        "plan_id": plan_id,
        "plan_name": PLAN_CATALOG[plan_id]["name"],
        "billing_cycle": billing_cycle,
        "currency": currency,
        "subtotal": float(subtotal),
        "tax_rate": float(tax_rate),
        "tax_amount": float(tax_amount),
        "grand_total": float(grand_total),
        "tax_note": "18% GST (India SaaS)" if currency == "INR" and subtotal > 0 else "0% Export / International",
        "provider": provider,
        "mode": mode,
        "payment_id": payment_id,
        "checkout_id": checkout_id,
        "period_start": today.isoformat(),
        "period_end": end_date.isoformat(),
        "status": "paid",
        "issued_at": _now_iso(),
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=user_id,
        action="billing_invoice_issued",
        entity_type="billing_invoice",
        entity_id=inv_id,
        summary=f"Issued SaaS invoice {inv_num} ({currency} {grand_total})",
        metadata=inv_meta,
    )
    _sync_db_subscription(admin_client, company_id, plan_id, "active", today.isoformat(), end_date.isoformat())

    return {
        "invoice": inv_meta,
        "subscription": {
            **sub_meta,
            "status": "active",
            "auto_renew": True,
            "cancel_at_period_end": False,
        },
    }


def _create_razorpay_order(amount_minor: int, currency: str, receipt: str, notes: dict) -> dict:
    key_id = os.getenv("RAZORPAY_KEY_ID", "")
    key_secret = os.getenv("RAZORPAY_KEY_SECRET", "")
    auth_header = base64.b64encode(f"{key_id}:{key_secret}".encode()).decode()
    body = json.dumps(
        {"amount": amount_minor, "currency": currency, "receipt": receipt, "notes": notes}
    ).encode()
    req = urllib.request.Request(
        "https://api.razorpay.com/v1/orders",
        data=body,
        headers={"Authorization": f"Basic {auth_header}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode())


def _create_stripe_session(
    *,
    plan_name: str,
    amount_minor: int,
    currency: str,
    success_url: str,
    cancel_url: str,
    metadata: dict,
) -> dict:
    secret_key = os.getenv("STRIPE_SECRET_KEY", "")
    form = {
        "mode": "payment",
        "success_url": success_url,
        "cancel_url": cancel_url,
        "line_items[0][price_data][currency]": currency.lower(),
        "line_items[0][price_data][product_data][name]": f"ZOVA ERP {plan_name} Subscription",
        "line_items[0][price_data][unit_amount]": str(amount_minor),
        "line_items[0][quantity]": "1",
    }
    for k, v in metadata.items():
        form[f"metadata[{k}]"] = str(v)
    req = urllib.request.Request(
        "https://api.stripe.com/v1/checkout/sessions",
        data=urllib.parse.urlencode(form).encode(),
        headers={"Authorization": f"Bearer {secret_key}", "Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode())


def _retrieve_stripe_session(session_id: str) -> dict:
    secret_key = os.getenv("STRIPE_SECRET_KEY", "")
    req = urllib.request.Request(
        f"https://api.stripe.com/v1/checkout/sessions/{session_id}",
        headers={"Authorization": f"Bearer {secret_key}"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode())


# =========================================================
# Public Plan Catalog & Tenant Subscription
# =========================================================


@router.get("/plans")
def list_plans():
    return {
        "plans": list(PLAN_CATALOG.values()),
        "gateways": _gateway_flags(),
        "gst_rate_inr": 18.0,
    }


@router.get("/subscription")
def get_subscription(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_billing_events(admin_client, company_id)
    state = _load_subscription_state(events_desc, company_id)
    usage = _compute_usage(admin_client, company_id)
    plan = PLAN_CATALOG.get(state["plan_id"], PLAN_CATALOG["free"])
    return {
        **state,
        "plan": plan,
        "usage": usage,
        "gateways": _gateway_flags(),
        "is_within_limits": _check_within_limits(plan["limits"], usage),
    }


@router.get("/entitlements")
def get_entitlements(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    events_desc = _fetch_billing_events(admin_client, company_id)
    state = _load_subscription_state(events_desc, company_id)
    usage = _compute_usage(admin_client, company_id)
    plan = PLAN_CATALOG.get(state["plan_id"], PLAN_CATALOG["free"])
    return {
        "plan_id": plan["id"],
        "plan_name": plan["name"],
        "features": plan["features"],
        "limits": plan["limits"],
        "usage": usage,
        "is_within_limits": _check_within_limits(plan["limits"], usage),
    }


# =========================================================
# Checkout Create & Verify (Razorpay + Stripe + Sandbox)
# =========================================================


@router.post("/checkout/create")
def create_checkout(
    payload: BillingCheckoutCreateRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    subtotal, tax_rate, tax_amount, grand_total = _compute_amounts(
        payload.plan_id, payload.billing_cycle, payload.currency
    )
    amount_minor = int(_q2(grand_total * Decimal("100")))
    gateways = _gateway_flags()
    receipt = f"zova_{company_id[:8]}_{secrets.token_hex(3)}"

    if payload.plan_id == "free":
        res = _activate_subscription_and_issue_invoice(
            admin_client,
            company_id=company_id,
            user_id=current_user.id,
            plan_id="free",
            billing_cycle=payload.billing_cycle,
            currency=payload.currency,
            provider=payload.provider,
            payment_id="FREE-TIER",
            checkout_id=f"free_{receipt}",
            mode="free",
        )
        return {"mode": "free", "checkout_id": f"free_{receipt}", **res}

    mode = "sandbox_demo"
    checkout_id = f"sbx_{secrets.token_hex(8)}"
    checkout_url = None
    razorpay_order = None

    if payload.provider == "razorpay" and gateways["razorpay_configured"]:
        try:
            razorpay_order = _create_razorpay_order(
                amount_minor=amount_minor,
                currency=payload.currency,
                receipt=receipt,
                notes={"company_id": company_id, "plan_id": payload.plan_id, "billing_cycle": payload.billing_cycle},
            )
            checkout_id = razorpay_order["id"]
            mode = "live"
        except Exception as exc:
            logger.error("Razorpay order creation failed: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Razorpay gateway error: {exc}",
            ) from exc
    elif payload.provider == "stripe" and gateways["stripe_configured"]:
        try:
            base_url = os.getenv("FRONTEND_URL", "https://zova-erp.vercel.app").rstrip("/")
            success = payload.success_url or f"{base_url}/billing?session_id={{CHECKOUT_SESSION_ID}}&plan={payload.plan_id}"
            cancel = payload.cancel_url or f"{base_url}/billing?cancelled=1"
            session = _create_stripe_session(
                plan_name=PLAN_CATALOG[payload.plan_id]["name"],
                amount_minor=amount_minor,
                currency=payload.currency,
                success_url=success,
                cancel_url=cancel,
                metadata={"company_id": company_id, "plan_id": payload.plan_id, "billing_cycle": payload.billing_cycle},
            )
            checkout_id = session["id"]
            checkout_url = session.get("url")
            mode = "live"
        except Exception as exc:
            logger.error("Stripe checkout creation failed: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Stripe gateway error: {exc}",
            ) from exc

    meta = {
        "checkout_id": checkout_id,
        "plan_id": payload.plan_id,
        "billing_cycle": payload.billing_cycle,
        "currency": payload.currency,
        "provider": payload.provider,
        "mode": mode,
        "subtotal": float(subtotal),
        "tax_rate": float(tax_rate),
        "tax_amount": float(tax_amount),
        "grand_total": float(grand_total),
        "amount_minor": amount_minor,
    }
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="billing_checkout_created",
        entity_type="billing_checkout",
        entity_id=None,
        summary=f"Initiated {mode} checkout for {payload.plan_id} ({payload.provider})",
        metadata=meta,
    )
    return {
        **meta,
        "checkout_url": checkout_url,
        "razorpay_key_id": gateways["razorpay_key_id"] if mode == "live" and payload.provider == "razorpay" else None,
        "razorpay_order": razorpay_order,
    }


@router.post("/checkout/verify")
def verify_checkout(
    payload: BillingCheckoutVerifyRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    gateways = _gateway_flags()
    is_sandbox = payload.checkout_id.startswith("sbx_") or payload.checkout_id.startswith("free_")
    mode = "sandbox_demo" if is_sandbox else "live"
    payment_id = payload.payment_id or f"pay_{secrets.token_hex(6)}"

    if not is_sandbox:
        if payload.provider == "razorpay" and gateways["razorpay_configured"]:
            secret = os.getenv("RAZORPAY_KEY_SECRET", "")
            expected = hmac.new(
                secret.encode(),
                f"{payload.checkout_id}|{payment_id}".encode(),
                hashlib.sha256,
            ).hexdigest()
            if not payload.signature or not hmac.compare_digest(expected, payload.signature):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid Razorpay payment signature",
                )
        elif payload.provider == "stripe" and gateways["stripe_configured"]:
            try:
                session = _retrieve_stripe_session(payload.checkout_id)
                if session.get("payment_status") != "paid":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Stripe session is not paid (status: {session.get('payment_status')})",
                    )
                payment_id = session.get("payment_intent") or payload.checkout_id
            except HTTPException:
                raise
            except Exception as exc:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"Could not verify Stripe session: {exc}",
                ) from exc

    return _activate_subscription_and_issue_invoice(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        plan_id=payload.plan_id,
        billing_cycle=payload.billing_cycle,
        currency=payload.currency,
        provider=payload.provider,
        payment_id=payment_id,
        checkout_id=payload.checkout_id,
        mode=mode,
    )


# =========================================================
# Webhooks (Idempotent)
# =========================================================


@router.post("/webhooks/razorpay")
async def webhook_razorpay(request: Request):
    raw_body = await request.body()
    secret = os.getenv("RAZORPAY_WEBHOOK_SECRET", "")
    if secret:
        sig = request.headers.get("X-Razorpay-Signature", "")
        expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
        if not sig or not hmac.compare_digest(expected, sig):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Razorpay webhook signature")

    try:
        event = json.loads(raw_body.decode() or "{}")
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON") from exc

    admin_client = _get_client_or_503()
    event_id = event.get("event", "unknown")
    entity = (((event.get("payload") or {}).get("payment") or {}).get("entity") or {})
    notes = entity.get("notes") or {}
    company_id = notes.get("company_id")
    if company_id and event_id in ("payment.captured", "order.paid"):
        _activate_subscription_and_issue_invoice(
            admin_client,
            company_id=company_id,
            user_id=None,
            plan_id=notes.get("plan_id") or "pro",
            billing_cycle=notes.get("billing_cycle") or "monthly",
            currency=entity.get("currency") or "INR",
            provider="razorpay",
            payment_id=entity.get("id") or f"rzp_{secrets.token_hex(4)}",
            checkout_id=entity.get("order_id") or f"ord_{secrets.token_hex(4)}",
            mode="live",
        )
    return {"received": True, "event": event_id}


@router.post("/webhooks/stripe")
async def webhook_stripe(request: Request):
    raw_body = await request.body()
    secret = os.getenv("STRIPE_WEBHOOK_SECRET", "")
    if secret:
        sig_header = request.headers.get("Stripe-Signature", "")
        parts = dict(item.split("=", 1) for item in sig_header.split(",") if "=" in item)
        ts = parts.get("t", "")
        v1 = parts.get("v1", "")
        signed = f"{ts}.{raw_body.decode()}"
        expected = hmac.new(secret.encode(), signed.encode(), hashlib.sha256).hexdigest()
        if not ts or not v1 or not hmac.compare_digest(expected, v1):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Stripe webhook signature")

    try:
        event = json.loads(raw_body.decode() or "{}")
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON") from exc

    admin_client = _get_client_or_503()
    event_type = event.get("type", "unknown")
    obj = ((event.get("data") or {}).get("object") or {})
    meta = obj.get("metadata") or {}
    company_id = meta.get("company_id")
    if company_id and event_type == "checkout.session.completed":
        _activate_subscription_and_issue_invoice(
            admin_client,
            company_id=company_id,
            user_id=None,
            plan_id=meta.get("plan_id") or "pro",
            billing_cycle=meta.get("billing_cycle") or "monthly",
            currency=(obj.get("currency") or "usd").upper(),
            provider="stripe",
            payment_id=obj.get("payment_intent") or obj.get("id") or f"str_{secrets.token_hex(4)}",
            checkout_id=obj.get("id") or f"cs_{secrets.token_hex(4)}",
            mode="live",
        )
    return {"received": True, "type": event_type}


# =========================================================
# Subscription Lifecycle & Billing Invoices
# =========================================================


@router.post("/subscription/cancel")
def cancel_subscription(
    payload: BillingCancelRequest,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="billing_subscription_cancelled",
        entity_type="subscription",
        entity_id=company_id,
        summary="Downgraded to Free immediately" if payload.immediate else "Scheduled cancellation at period end",
        metadata={"immediate": payload.immediate, "reason": payload.reason},
    )
    if payload.immediate:
        _sync_db_subscription(
            admin_client,
            company_id,
            "free",
            "active",
            date.today().isoformat(),
            (date.today() + timedelta(days=30)).isoformat(),
        )
    events_desc = _fetch_billing_events(admin_client, company_id)
    return _load_subscription_state(events_desc, company_id)


@router.post("/subscription/resume")
def resume_subscription(current_user: UserProfile = Depends(require_admin)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    _insert_audit_strict(
        admin_client,
        company_id=company_id,
        user_id=current_user.id,
        action="billing_subscription_resumed",
        entity_type="subscription",
        entity_id=company_id,
        summary="Resumed subscription auto-renewal",
        metadata={"resumed_at": _now_iso()},
    )
    events_desc = _fetch_billing_events(admin_client, company_id)
    return _load_subscription_state(events_desc, company_id)


@router.get("/invoices")
def list_billing_invoices(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    events_desc = _fetch_billing_events(admin_client, current_user.company_id)
    out = []
    for ev in events_desc:
        if ev["action"] == "billing_invoice_issued":
            m = ev.get("metadata") or {}
            out.append(m)
    return out
