import logging
import os
import re
import secrets
from typing import Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from auth import create_auth_client, get_current_user, get_supabase_client, require_admin
from routers.accounting import router as accounting_router
from routers.billing import router as billing_router
from routers.customers import router as customers_router
from routers.enterprise import log_audit_event, router as enterprise_router
from routers.expenses import router as expenses_router
from routers.hr import router as hr_router
from routers.inventory import router as inventory_router
from routers.invoices import router as invoices_router
from routers.leads import router as leads_router
from routers.ledger import router as ledger_router
from routers.mrp import router as mrp_router
from routers.payments import router as payments_router
from routers.pos import router as pos_router
from routers.procurement import router as procurement_router
from routers.products import router as products_router
from routers.purchases import router as purchases_router
from routers.quotations import router as quotations_router
from routers.reports import router as reports_router
from routers.sales import router as sales_router
from routers.stock import router as stock_router
from routers.suppliers import router as suppliers_router
from routers.team import router as team_router
from schemas import (
    AuthResponse,
    CompanyInfo,
    CompanyUpdate,
    ForgotPasswordRequest,
    LoginRequest,
    MeResponse,
    ResetPasswordRequest,
    SignupRequest,
    SubscriptionInfo,
    UserProfile,
)

load_dotenv()

logger = logging.getLogger(__name__)

app = FastAPI(title="ZOVA ERP API", version="2.1.0")


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    code = getattr(exc, "code", None)
    message = str(exc).lower()

    if code == "22P02" or "invalid input syntax for type uuid" in message:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"detail": "Invalid identifier or input format"},
        )
    if code == "23505" or "duplicate key" in message or "unique constraint" in message:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={"detail": "A record with these unique details already exists"},
        )
    if code == "23503" or "foreign key constraint" in message:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={"detail": "Operation references a missing or linked record"},
        )
    if code == "23514" or "check constraint" in message:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"detail": "One or more field values violate data constraints"},
        )

    logger.exception("Unhandled error on %s %s: %s", request.method, request.url.path, exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An unexpected internal error occurred. Please try again."},
    )


app.include_router(products_router)
app.include_router(inventory_router)
app.include_router(mrp_router)
app.include_router(stock_router)
app.include_router(customers_router)
app.include_router(leads_router)
app.include_router(invoices_router)
app.include_router(sales_router)
app.include_router(pos_router)
app.include_router(quotations_router)
app.include_router(payments_router)
app.include_router(expenses_router)
app.include_router(suppliers_router)
app.include_router(purchases_router)
app.include_router(procurement_router)
app.include_router(reports_router)
app.include_router(ledger_router)
app.include_router(accounting_router)
app.include_router(hr_router)
app.include_router(team_router)
app.include_router(enterprise_router)
app.include_router(billing_router)

raw_origins = os.getenv("ALLOWED_ORIGINS", "*")
allowed_origins = [origin.strip() for origin in raw_origins.split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials="*" not in allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    slug = slug[:48].rstrip("-")
    return slug or "company"


def _is_unique_violation(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    message = str(exc).lower()
    return code == "23505" or "duplicate key" in message or "unique constraint" in message


def _is_existing_user_error(exc: Exception) -> bool:
    status_code = getattr(exc, "status", None)
    message = str(exc).lower()
    return (
        status_code == 422
        and ("already" in message or "exists" in message)
        or "already been registered" in message
        or "already registered" in message
        or "user already exists" in message
    )


def _build_company_info(row: dict) -> CompanyInfo:
    return CompanyInfo(
        id=str(row["id"]),
        name=row["name"],
        slug=row["slug"],
        gstin=row.get("gstin"),
        state_code=row.get("state_code"),
        country_code=row.get("country_code") or "IN",
        currency_code=row.get("currency_code") or "INR",
        tax_regime=row.get("tax_regime") or "gst",
        tax_id_label=row.get("tax_id_label") or "GSTIN",
        date_format=row.get("date_format") or "DD/MM/YYYY",
        timezone=row.get("timezone") or "Asia/Kolkata",
        logo_url=row.get("logo_url"),
        invoice_footer=row.get("invoice_footer"),
        bank_name=row.get("bank_name"),
        bank_account_no=row.get("bank_account_no"),
        bank_ifsc_swift=row.get("bank_ifsc_swift"),
        bank_iban=row.get("bank_iban"),
        is_active=bool(row.get("is_active", True)),
    )


def _build_subscription_info(row: Optional[dict]) -> Optional[SubscriptionInfo]:
    if not row:
        return None
    return SubscriptionInfo(
        id=str(row["id"]),
        plan=row["plan"],
        status=row["status"],
        max_users=int(row["max_users"]),
        current_period_start=str(row["current_period_start"]) if row.get("current_period_start") else None,
        current_period_end=str(row["current_period_end"]) if row.get("current_period_end") else None,
    )


def _create_company_with_unique_slug(admin_client, company_name: str) -> dict:
    base_slug = _slugify(company_name)
    candidate = base_slug

    for attempt in range(6):
        if attempt > 0:
            candidate = f"{base_slug}-{secrets.token_hex(3)}"

        existing = (
            admin_client.table("companies")
            .select("id")
            .eq("slug", candidate)
            .limit(1)
            .execute()
        )
        if existing.data:
            continue

        try:
            res = (
                admin_client.table("companies")
                .insert(
                    {
                        "name": company_name,
                        "slug": candidate,
                        "is_active": True,
                    }
                )
                .execute()
            )
        except Exception as exc:
            if _is_unique_violation(exc) and attempt < 5:
                continue
            raise

        if not res.data:
            raise RuntimeError("Failed to create company record")
        return res.data[0]

    raise RuntimeError("Could not generate a unique company slug")


def _fetch_company_and_subscription(
    admin_client, company_id: str
) -> tuple[CompanyInfo, Optional[SubscriptionInfo]]:
    company_res = (
        admin_client.table("companies")
        .select(
            "id, name, slug, gstin, state_code, country_code, currency_code, "
            "tax_regime, tax_id_label, date_format, timezone, logo_url, invoice_footer, "
            "bank_name, bank_account_no, bank_ifsc_swift, bank_iban, is_active"
        )
        .eq("id", company_id)
        .limit(1)
        .execute()
    )
    company_rows = company_res.data or []
    if not company_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Company not found",
        )
    company_row = company_rows[0]
    if not company_row.get("is_active", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Company account is inactive",
        )

    sub_res = (
        admin_client.table("subscriptions")
        .select("id, plan, status, max_users, current_period_start, current_period_end")
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    sub_rows = sub_res.data or []
    subscription = _build_subscription_info(sub_rows[0] if sub_rows else None)
    return _build_company_info(company_row), subscription


@app.get("/")
def root():
    return {"service": "ZOVA ERP API", "status": "ok"}


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.get("/health/db")
def health_db():
    try:
        supabase = get_supabase_client()
        supabase.table("companies").select("id").limit(1).execute()
        return {"status": "ok", "database": "connected"}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Database check failed: {exc}") from exc


@app.post("/auth/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest):
    try:
        admin_client = get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    created_auth_user_id: Optional[str] = None
    created_company_id: Optional[str] = None

    try:
        auth_res = admin_client.auth.admin.create_user(
            {
                "email": payload.email,
                "password": payload.password,
                "email_confirm": True,
                "user_metadata": {"full_name": payload.full_name},
            }
        )
        auth_user = getattr(auth_res, "user", None)
        if auth_user is None or not getattr(auth_user, "id", None):
            raise RuntimeError("Supabase Auth did not return a user ID")
        created_auth_user_id = str(auth_user.id)
    except HTTPException:
        raise
    except Exception as exc:
        if _is_existing_user_error(exc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Could not create auth user: {exc}",
        ) from exc

    try:
        company_row = _create_company_with_unique_slug(admin_client, payload.company_name)
        created_company_id = str(company_row["id"])

        user_res = (
            admin_client.table("users")
            .insert(
                {
                    "id": created_auth_user_id,
                    "company_id": created_company_id,
                    "email": payload.email,
                    "full_name": payload.full_name,
                    "role": "admin",
                    "is_active": True,
                }
            )
            .execute()
        )
        if not user_res.data:
            raise RuntimeError("Failed to create user profile")
        user_row = user_res.data[0]

        sub_res = (
            admin_client.table("subscriptions")
            .insert(
                {
                    "company_id": created_company_id,
                    "plan": "free",
                    "status": "trialing",
                    "max_users": 5,
                }
            )
            .execute()
        )
        if not sub_res.data:
            raise RuntimeError("Failed to create initial subscription")
        sub_row = sub_res.data[0]

        auth_client = create_auth_client()
        sign_in_res = auth_client.auth.sign_in_with_password(
            {"email": payload.email, "password": payload.password}
        )
        session = getattr(sign_in_res, "session", None)
        if session is None or not getattr(session, "access_token", None):
            raise RuntimeError("Failed to create session after signup")

        return AuthResponse(
            access_token=session.access_token,
            refresh_token=getattr(session, "refresh_token", None),
            token_type=getattr(session, "token_type", None) or "bearer",
            expires_in=getattr(session, "expires_in", None),
            user=UserProfile(
                id=str(user_row["id"]),
                company_id=str(user_row["company_id"]),
                email=user_row["email"],
                full_name=user_row.get("full_name"),
                role=user_row["role"],
                is_active=bool(user_row.get("is_active", True)),
            ),
            company=_build_company_info(company_row),
            subscription=_build_subscription_info(sub_row),
        )
    except HTTPException as exc:
        _rollback_signup(admin_client, created_company_id, created_auth_user_id)
        raise exc
    except Exception as exc:
        _rollback_signup(admin_client, created_company_id, created_auth_user_id)
        if _is_unique_violation(exc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account or company with those details already exists",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Signup failed and was rolled back: {exc}",
        ) from exc


def _rollback_signup(
    admin_client, company_id: Optional[str], auth_user_id: Optional[str]
) -> None:
    if company_id:
        try:
            # ON DELETE CASCADE removes associated public.users and public.subscriptions rows.
            admin_client.table("companies").delete().eq("id", company_id).execute()
        except Exception as cleanup_exc:
            logger.error("Failed to roll back company %s: %s", company_id, cleanup_exc)

    if auth_user_id:
        try:
            admin_client.auth.admin.delete_user(auth_user_id)
        except Exception as cleanup_exc:
            logger.error("Failed to roll back auth user %s: %s", auth_user_id, cleanup_exc)


@app.post("/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest):
    try:
        auth_client = create_auth_client()
        admin_client = get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    try:
        sign_in_res = auth_client.auth.sign_in_with_password(
            {"email": payload.email, "password": payload.password}
        )
        session = getattr(sign_in_res, "session", None)
        auth_user = getattr(sign_in_res, "user", None)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        ) from exc

    if session is None or not getattr(session, "access_token", None) or auth_user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    profile_res = (
        admin_client.table("users")
        .select("id, company_id, role, email, full_name, is_active")
        .eq("id", str(auth_user.id))
        .limit(1)
        .execute()
    )
    profile_rows = profile_res.data or []
    if not profile_rows:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User profile not found",
        )
    profile_row = profile_rows[0]
    if not profile_row.get("is_active", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is inactive",
        )

    company, subscription = _fetch_company_and_subscription(
        admin_client, str(profile_row["company_id"])
    )

    return AuthResponse(
        access_token=session.access_token,
        refresh_token=getattr(session, "refresh_token", None),
        token_type=getattr(session, "token_type", None) or "bearer",
        expires_in=getattr(session, "expires_in", None),
        user=UserProfile(
            id=str(profile_row["id"]),
            company_id=str(profile_row["company_id"]),
            email=profile_row["email"],
            full_name=profile_row.get("full_name"),
            role=profile_row["role"],
            is_active=bool(profile_row.get("is_active", True)),
        ),
        company=company,
        subscription=subscription,
    )


def _resolve_safe_reset_redirect(requested: Optional[str]) -> str:
    default_url = f"{os.getenv('FRONTEND_URL', 'https://zova-erp.vercel.app').rstrip('/')}/reset-password"
    if not requested:
        return default_url
    candidate = requested.strip()
    allowed_prefixes = [
        origin.rstrip("/")
        for origin in allowed_origins
        if origin and origin != "*"
    ]
    allowed_prefixes.extend([
        "https://zova-erp.vercel.app",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ])
    if any(candidate.startswith(f"{prefix}/reset-password") for prefix in allowed_prefixes):
        return candidate
    return default_url


@app.post("/auth/forgot-password")
def forgot_password(payload: ForgotPasswordRequest):
    try:
        auth_client = create_auth_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    redirect_url = _resolve_safe_reset_redirect(payload.redirect_to)
    try:
        auth_client.auth.reset_password_for_email(
            payload.email,
            {"redirect_to": redirect_url},
        )
    except Exception as exc:
        msg = str(exc).lower()
        if "rate limit" in msg or "too many" in msg or "429" in msg:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many reset requests. Please wait a minute and try again.",
            ) from exc
        logger.warning("Password reset request error for %s: %s", payload.email, exc)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not send password reset email right now. Please try again later.",
        ) from exc

    return {
        "status": "ok",
        "message": "Password reset link sent to your email. Check Inbox / Spam.",
    }


@app.post("/auth/reset-password")
def reset_password(payload: ResetPasswordRequest):
    try:
        auth_client = create_auth_client()
        admin_client = get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    try:
        user_response = auth_client.auth.get_user(payload.access_token)
        auth_user = getattr(user_response, "user", None)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This reset link is invalid or has expired. Please request a new one.",
        ) from exc

    if auth_user is None or not getattr(auth_user, "id", None):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This reset link is invalid or has expired. Please request a new one.",
        )

    try:
        admin_client.auth.admin.update_user_by_id(
            str(auth_user.id),
            {"password": payload.new_password},
        )
    except Exception as exc:
        logger.error("Password update failed for user %s: %s", auth_user.id, exc)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Could not update password: {exc}",
        ) from exc

    return {
        "status": "ok",
        "message": "Your password has been updated. You can now sign in.",
    }


@app.get("/auth/me", response_model=MeResponse)
def me(current_user: UserProfile = Depends(get_current_user)):
    try:
        admin_client = get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    company, subscription = _fetch_company_and_subscription(
        admin_client, current_user.company_id
    )
    return MeResponse(
        user=current_user,
        company=company,
        subscription=subscription,
    )


@app.patch("/auth/company", response_model=CompanyInfo)
def update_company(
    payload: CompanyUpdate,
    current_user: UserProfile = Depends(require_admin),
):
    try:
        admin_client = get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No fields provided for update",
        )

    non_nullable_fields = (
        "name",
        "country_code",
        "currency_code",
        "tax_regime",
        "tax_id_label",
        "date_format",
        "timezone",
    )
    for field in non_nullable_fields:
        if field in updates and updates[field] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"{field} cannot be null",
            )

    try:
        res = (
            admin_client.table("companies")
            .update(updates)
            .eq("id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update company settings: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Company not found",
        )

    log_audit_event(
        admin_client,
        current_user.company_id,
        current_user.id,
        "updated",
        "company",
        current_user.company_id,
        f"Updated company settings ({', '.join(sorted(updates.keys()))})",
        {"fields": sorted(updates.keys())},
    )

    return _build_company_info(rows[0])

