from datetime import date, datetime, timezone
import hashlib
import logging
import secrets
from typing import Any, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse

from auth import get_supabase_client, require_admin
from schemas import (
    ApiKeyCreate,
    ApiKeyCreatedResponse,
    ApiKeyResponse,
    AuditLogResponse,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/enterprise", tags=["enterprise"])

AUDIT_LOG_SELECT = (
    "id, company_id, user_id, action, entity_type, entity_id, summary, metadata, created_at"
)

API_KEY_SELECT = (
    "id, company_id, name, key_prefix, is_active, last_used_at, created_by, created_at"
)

COMPANY_EXPORT_SELECT = (
    "id, name, slug, gstin, state_code, country_code, currency_code, "
    "tax_regime, tax_id_label, date_format, timezone, logo_url, invoice_footer, "
    "bank_name, bank_account_no, bank_ifsc_swift, bank_iban, is_active, created_at, updated_at"
)


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def log_audit_event(
    db,
    company_id: str,
    user_id: Optional[str],
    action: str,
    entity_type: str,
    entity_id: Optional[str],
    summary: str,
    metadata: Optional[dict[str, Any]] = None,
) -> None:
    """Safely record an audit log entry without breaking the caller's primary mutation."""
    try:
        payload = {
            "company_id": company_id,
            "user_id": user_id,
            "action": action,
            "entity_type": entity_type,
            "entity_id": str(entity_id) if entity_id else None,
            "summary": summary,
            "metadata": metadata or {},
        }
        db.table("audit_logs").insert(payload).execute()
    except Exception as exc:
        logger.warning(
            "Failed to write audit log (%s %s %s): %s",
            action,
            entity_type,
            entity_id,
            exc,
        )


def _fetch_user_map(db, company_id: str, user_ids: list[str]) -> dict[str, dict]:
    if not user_ids:
        return {}
    res = (
        db.table("users")
        .select("id, full_name, email")
        .eq("company_id", company_id)
        .in_("id", user_ids)
        .execute()
    )
    return {str(u["id"]): u for u in (res.data or [])}


def _serialize_audit_log(row: dict, user_map: dict[str, dict]) -> AuditLogResponse:
    uid = str(row["user_id"]) if row.get("user_id") else None
    user_row = user_map.get(uid or "", {})
    return AuditLogResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        user_id=uid,
        user_name=user_row.get("full_name") or user_row.get("email"),
        user_email=user_row.get("email"),
        action=row["action"],
        entity_type=row["entity_type"],
        entity_id=str(row["entity_id"]) if row.get("entity_id") else None,
        summary=row["summary"],
        metadata=row.get("metadata") if isinstance(row.get("metadata"), dict) else {},
        created_at=str(row["created_at"]) if row.get("created_at") else None,
    )


def _serialize_api_key(row: dict, user_map: dict[str, dict]) -> ApiKeyResponse:
    creator_id = str(row["created_by"]) if row.get("created_by") else None
    creator = user_map.get(creator_id or "", {})
    return ApiKeyResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        name=row["name"],
        key_prefix=row["key_prefix"],
        is_active=bool(row.get("is_active", True)),
        last_used_at=str(row["last_used_at"]) if row.get("last_used_at") else None,
        created_by=creator_id,
        created_by_name=creator.get("full_name") or creator.get("email"),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
    )


@router.get("/audit-logs", response_model=list[AuditLogResponse])
def list_audit_logs(
    entity_type: Optional[str] = Query(default=None, max_length=60),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    query = (
        admin_client.table("audit_logs")
        .select(AUDIT_LOG_SELECT)
        .eq("company_id", company_id)
    )
    if entity_type:
        cleaned = entity_type.strip().lower()
        if cleaned:
            query = query.eq("entity_type", cleaned)

    try:
        res = query.order("created_at", desc=True).limit(limit).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load audit logs: {exc}",
        ) from exc

    rows = res.data or []
    user_ids = list({str(r["user_id"]) for r in rows if r.get("user_id")})
    user_map = _fetch_user_map(admin_client, company_id, user_ids)
    return [_serialize_audit_log(row, user_map) for row in rows]


@router.get("/api-keys", response_model=list[ApiKeyResponse])
def list_api_keys(current_user: UserProfile = Depends(require_admin)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    try:
        res = (
            admin_client.table("api_keys")
            .select(API_KEY_SELECT)
            .eq("company_id", company_id)
            .order("created_at", desc=True)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load API keys: {exc}",
        ) from exc

    rows = res.data or []
    creator_ids = list({str(r["created_by"]) for r in rows if r.get("created_by")})
    user_map = _fetch_user_map(admin_client, company_id, creator_ids)
    return [_serialize_api_key(row, user_map) for row in rows]


@router.post("/api-keys", response_model=ApiKeyCreatedResponse, status_code=status.HTTP_201_CREATED)
def create_api_key(
    payload: ApiKeyCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    raw_key = f"zv_live_{secrets.token_urlsafe(32)}"
    key_prefix = f"{raw_key[:14]}...{raw_key[-4:]}"
    key_hash = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()

    try:
        res = (
            admin_client.table("api_keys")
            .insert(
                {
                    "company_id": company_id,
                    "name": payload.name,
                    "key_prefix": key_prefix,
                    "key_hash": key_hash,
                    "is_active": True,
                    "created_by": current_user.id,
                }
            )
            .execute()
        )
        rows = res.data or []
        if not rows:
            raise RuntimeError("API key insert returned no row")
        row = rows[0]
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create API key: {exc}",
        ) from exc

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "created",
        "api_key",
        str(row["id"]),
        f"Created API key '{payload.name}' ({key_prefix})",
        {"key_prefix": key_prefix},
    )

    user_map = {
        current_user.id: {
            "full_name": current_user.full_name,
            "email": current_user.email,
        }
    }
    return ApiKeyCreatedResponse(
        api_key=_serialize_api_key(row, user_map),
        secret_key=raw_key,
    )


@router.delete("/api-keys/{key_id}", response_model=ApiKeyResponse)
def revoke_api_key(
    key_id: UUID,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    target_id = str(key_id)

    try:
        existing_res = (
            admin_client.table("api_keys")
            .select(API_KEY_SELECT)
            .eq("id", target_id)
            .eq("company_id", company_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch API key: {exc}",
        ) from exc

    existing_rows = existing_res.data or []
    if not existing_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="API key not found")

    try:
        upd_res = (
            admin_client.table("api_keys")
            .update({"is_active": False})
            .eq("id", target_id)
            .eq("company_id", company_id)
            .execute()
        )
        rows = upd_res.data or []
        if not rows:
            raise RuntimeError("API key revoke returned no row")
        row = rows[0]
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to revoke API key: {exc}",
        ) from exc

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "revoked",
        "api_key",
        target_id,
        f"Revoked API key '{row['name']}' ({row['key_prefix']})",
        {"key_prefix": row["key_prefix"]},
    )

    creator_ids = [str(row["created_by"])] if row.get("created_by") else []
    user_map = _fetch_user_map(admin_client, company_id, creator_ids)
    return _serialize_api_key(row, user_map)


@router.get("/export")
def export_company_data(current_user: UserProfile = Depends(require_admin)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    try:
        company_res = (
            admin_client.table("companies")
            .select(COMPANY_EXPORT_SELECT)
            .eq("id", company_id)
            .limit(1)
            .execute()
        )
        company_data = (company_res.data or [None])[0]

        def fetch_all(table_name: str, order_col: str = "created_at") -> list[dict]:
            q = admin_client.table(table_name).select("*").eq("company_id", company_id)
            if order_col:
                q = q.order(order_col, desc=False)
            return q.execute().data or []

        export_payload = {
            "schema_version": "1.1.0",
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "exported_by": current_user.email,
            "company": company_data,
            "products": fetch_all("products"),
            "customers": fetch_all("customers"),
            "suppliers": fetch_all("suppliers"),
            "invoices": fetch_all("invoices"),
            "invoice_items": fetch_all("invoice_items", order_col=""),
            "quotations": fetch_all("quotations"),
            "quotation_items": fetch_all("quotation_items", order_col=""),
            "purchases": fetch_all("purchase_bills"),
            "purchase_bill_items": fetch_all("purchase_bill_items", order_col=""),
            "payments": fetch_all("payments"),
            "expenses": fetch_all("expenses"),
            "leads": fetch_all("leads"),
            "stock_movements": fetch_all("stock_movements"),
        }
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to export company data: {exc}",
        ) from exc

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "exported",
        "company",
        company_id,
        "Exported full company data backup (JSON)",
        {
            "products": len(export_payload["products"]),
            "customers": len(export_payload["customers"]),
            "invoices": len(export_payload["invoices"]),
            "purchases": len(export_payload["purchases"]),
        },
    )

    filename = f"zova-erp-backup-{date.today().isoformat()}.json"
    return JSONResponse(
        content=export_payload,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )
