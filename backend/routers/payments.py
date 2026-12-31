from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import (
    PaymentCreate,
    PaymentRecordResponse,
    PaymentResponse,
    PaymentsListResponse,
    UserProfile,
)

router = APIRouter(prefix="/payments", tags=["payments"])

PAYMENT_SELECT = (
    "id, company_id, invoice_id, amount, payment_date, mode, reference, notes, created_at"
)


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _serialize_payment(row: dict) -> PaymentResponse:
    return PaymentResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        invoice_id=str(row["invoice_id"]),
        amount=float(row["amount"]),
        payment_date=str(row["payment_date"]),
        mode=row["mode"],
        reference=row.get("reference"),
        notes=row.get("notes"),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
    )


@router.post("", response_model=PaymentRecordResponse, status_code=status.HTTP_201_CREATED)
def record_payment(
    payload: PaymentCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    invoice_id = str(payload.invoice_id)

    inv_res = (
        admin_client.table("invoices")
        .select("id, status, grand_total")
        .eq("id", invoice_id)
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    inv_rows = inv_res.data or []
    if not inv_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found")

    invoice = inv_rows[0]
    inv_status = invoice["status"]
    if inv_status == "cancelled":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot record payment against a cancelled invoice",
        )
    if inv_status == "draft":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Issue the invoice before recording payments",
        )

    existing_res = (
        admin_client.table("payments")
        .select("amount")
        .eq("company_id", company_id)
        .eq("invoice_id", invoice_id)
        .execute()
    )
    already_paid = sum(
        (Decimal(str(r["amount"])) for r in (existing_res.data or [])),
        Decimal("0.00"),
    )
    grand_total = _q2(Decimal(str(invoice["grand_total"])))
    remaining_before = _q2(grand_total - already_paid)

    if remaining_before <= Decimal("0.00"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This invoice is already fully paid",
        )

    payment_amount = _q2(payload.amount)
    if payment_amount > remaining_before:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Payment amount ({payment_amount}) exceeds remaining balance "
                f"({remaining_before})"
            ),
        )

    p_date = payload.payment_date or date.today()
    try:
        insert_res = (
            admin_client.table("payments")
            .insert(
                {
                    "company_id": company_id,
                    "invoice_id": invoice_id,
                    "amount": float(payment_amount),
                    "payment_date": p_date.isoformat(),
                    "mode": payload.mode,
                    "reference": payload.reference,
                    "notes": payload.notes,
                }
            )
            .execute()
        )
        created_rows = insert_res.data or []
        if not created_rows:
            raise RuntimeError("Payment insert returned no row")
        payment_row = created_rows[0]
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to record payment: {exc}",
        ) from exc

    new_total_paid = _q2(already_paid + payment_amount)
    new_remaining = max(_q2(grand_total - new_total_paid), Decimal("0.00"))
    final_status = inv_status

    if new_total_paid >= grand_total and inv_status != "paid":
        try:
            admin_client.table("invoices").update({"status": "paid"}).eq(
                "id", invoice_id
            ).eq("company_id", company_id).execute()
            final_status = "paid"
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Payment saved but failed to mark invoice as paid: {exc}",
            ) from exc

    from routers.enterprise import log_audit_event

    log_audit_event(
        admin_client,
        company_id,
        current_user.id,
        "recorded",
        "payment",
        str(payment_row["id"]),
        f"Recorded payment of {float(payment_amount):.2f} via {payload.mode} (invoice status: {final_status})",
        {
            "invoice_id": invoice_id,
            "amount": float(payment_amount),
            "mode": payload.mode,
            "invoice_status": final_status,
        },
    )

    return PaymentRecordResponse(
        payment=_serialize_payment(payment_row),
        invoice_id=invoice_id,
        invoice_status=final_status,
        invoice_grand_total=float(grand_total),
        total_paid=float(new_total_paid),
        remaining_balance=float(new_remaining),
    )


@router.get("", response_model=PaymentsListResponse)
def list_payments(
    invoice_id: Optional[UUID] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    query = (
        admin_client.table("payments")
        .select(PAYMENT_SELECT)
        .eq("company_id", company_id)
    )
    invoice_grand_total: Optional[Decimal] = None

    if invoice_id is not None:
        inv_res = (
            admin_client.table("invoices")
            .select("id, grand_total")
            .eq("id", str(invoice_id))
            .eq("company_id", company_id)
            .limit(1)
            .execute()
        )
        inv_rows = inv_res.data or []
        if not inv_rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found")
        invoice_grand_total = _q2(Decimal(str(inv_rows[0]["grand_total"])))
        query = query.eq("invoice_id", str(invoice_id))

    try:
        res = query.order("payment_date", desc=True).order("created_at", desc=True).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list payments: {exc}",
        ) from exc

    rows = res.data or []
    total_paid = _q2(
        sum((Decimal(str(r["amount"])) for r in rows), Decimal("0.00"))
    )
    remaining_balance = (
        float(max(_q2(invoice_grand_total - total_paid), Decimal("0.00")))
        if invoice_grand_total is not None
        else None
    )

    return PaymentsListResponse(
        payments=[_serialize_payment(row) for row in rows],
        total_paid=float(total_paid),
        invoice_grand_total=float(invoice_grand_total) if invoice_grand_total is not None else None,
        remaining_balance=remaining_balance,
    )
