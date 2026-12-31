import re
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import (
    CustomerResponse,
    LeadConvertResponse,
    LeadCreate,
    LeadResponse,
    LeadUpdate,
    UserProfile,
)

router = APIRouter(prefix="/leads", tags=["leads"])

LEAD_SELECT = (
    "id, company_id, name, contact_name, phone, email, company_name, source, "
    "expected_value, stage, notes, converted_customer_id, assigned_to, created_at, updated_at"
)


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _serialize_lead(row: dict) -> LeadResponse:
    return LeadResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        name=row["name"],
        contact_name=row.get("contact_name"),
        phone=row.get("phone"),
        email=row.get("email"),
        company_name=row.get("company_name"),
        source=row.get("source") or "walk_in",
        expected_value=float(row.get("expected_value") or 0),
        stage=row.get("stage") or "new",
        notes=row.get("notes"),
        converted_customer_id=(
            str(row["converted_customer_id"])
            if row.get("converted_customer_id")
            else None
        ),
        assigned_to=str(row["assigned_to"]) if row.get("assigned_to") else None,
        created_at=str(row["created_at"]) if row.get("created_at") else None,
        updated_at=str(row["updated_at"]) if row.get("updated_at") else None,
    )


def _serialize_customer(row: dict) -> CustomerResponse:
    return CustomerResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        name=row["name"],
        phone=row.get("phone"),
        email=row.get("email"),
        gstin=row.get("gstin"),
        state_code=row.get("state_code"),
        billing_address=row.get("billing_address"),
        is_active=bool(row.get("is_active", True)),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
        updated_at=str(row["updated_at"]) if row.get("updated_at") else None,
    )


@router.get("", response_model=list[LeadResponse])
def list_leads(
    stage: Optional[Literal["new", "contacted", "qualified", "won", "lost"]] = Query(default=None),
    search: Optional[str] = Query(default=None, max_length=120),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    query = (
        admin_client.table("leads")
        .select(LEAD_SELECT)
        .eq("company_id", current_user.company_id)
    )
    if stage is not None:
        query = query.eq("stage", stage)

    if search:
        sanitized = re.sub(r"[,()%*\\]", " ", search).strip()
        if sanitized:
            pattern = f"%{sanitized}%"
            query = query.or_(
                f"name.ilike.{pattern},contact_name.ilike.{pattern},company_name.ilike.{pattern},phone.ilike.{pattern},email.ilike.{pattern}"
            )

    try:
        res = query.order("updated_at", desc=True).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list leads: {exc}",
        ) from exc

    return [_serialize_lead(row) for row in (res.data or [])]


@router.post("", response_model=LeadResponse, status_code=status.HTTP_201_CREATED)
def create_lead(
    payload: LeadCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    insert_data = {
        "company_id": current_user.company_id,
        "name": payload.name,
        "contact_name": payload.contact_name,
        "phone": payload.phone,
        "email": payload.email,
        "company_name": payload.company_name,
        "source": payload.source,
        "expected_value": float(payload.expected_value),
        "stage": payload.stage,
        "notes": payload.notes,
        "assigned_to": str(payload.assigned_to) if payload.assigned_to else current_user.id,
    }

    try:
        res = admin_client.table("leads").insert(insert_data).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create lead: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create lead",
        )
    return _serialize_lead(rows[0])


@router.patch("/{lead_id}", response_model=LeadResponse)
def update_lead(
    lead_id: UUID,
    payload: LeadUpdate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No fields provided for update",
        )

    for non_null_field in ("name", "source", "expected_value", "stage"):
        if non_null_field in updates and updates[non_null_field] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"{non_null_field} cannot be null",
            )

    if "expected_value" in updates and updates["expected_value"] is not None:
        updates["expected_value"] = float(updates["expected_value"])
    if "assigned_to" in updates and updates["assigned_to"] is not None:
        updates["assigned_to"] = str(updates["assigned_to"])

    try:
        res = (
            admin_client.table("leads")
            .update(updates)
            .eq("id", str(lead_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update lead: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lead not found",
        )
    return _serialize_lead(rows[0])


@router.delete("/{lead_id}", response_model=LeadResponse)
def delete_lead(
    lead_id: UUID,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("leads")
            .delete()
            .eq("id", str(lead_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete lead: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lead not found",
        )
    return _serialize_lead(rows[0])


@router.post("/{lead_id}/convert", response_model=LeadConvertResponse, status_code=status.HTTP_201_CREATED)
def convert_lead_to_customer(
    lead_id: UUID,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    lead_res = (
        admin_client.table("leads")
        .select(LEAD_SELECT)
        .eq("id", str(lead_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    lead_rows = lead_res.data or []
    if not lead_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

    lead = lead_rows[0]
    if lead.get("converted_customer_id"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Lead has already been converted to a customer",
        )

    customer_name = (
        (lead.get("company_name") or "").strip()
        or (lead.get("contact_name") or "").strip()
        or lead["name"]
    )

    try:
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
        cust_rows = cust_res.data or []
        if not cust_rows:
            raise RuntimeError("Customer insert returned no row")
        customer = cust_rows[0]
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create customer from lead: {exc}",
        ) from exc

    customer_id = str(customer["id"])
    try:
        upd_res = (
            admin_client.table("leads")
            .update({"stage": "won", "converted_customer_id": customer_id})
            .eq("id", str(lead_id))
            .eq("company_id", company_id)
            .execute()
        )
        updated_leads = upd_res.data or []
        if not updated_leads:
            raise RuntimeError("Lead update returned no row")
    except Exception as exc:
        try:
            admin_client.table("customers").delete().eq("id", customer_id).eq(
                "company_id", company_id
            ).execute()
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update lead after customer creation: {exc}",
        ) from exc

    from routers.enterprise import log_audit_event

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "converted",
        "lead",
        str(lead_id),
        f"Converted lead '{lead['name']}' to customer '{customer_name}'",
        {"lead_id": str(lead_id), "customer_id": customer_id},
    )

    return LeadConvertResponse(
        lead=_serialize_lead(updated_leads[0]),
        customer=_serialize_customer(customer),
    )
