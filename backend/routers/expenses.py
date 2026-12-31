from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from schemas import ExpenseCreate, ExpenseResponse, UserProfile

router = APIRouter(prefix="/expenses", tags=["expenses"])

EXPENSE_SELECT = (
    "id, company_id, category, title, amount, expense_date, payment_mode, "
    "notes, created_at, updated_at"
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


def _serialize_expense(row: dict) -> ExpenseResponse:
    return ExpenseResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        category=row["category"],
        title=row["title"],
        amount=float(row["amount"]),
        expense_date=str(row["expense_date"]),
        payment_mode=row.get("payment_mode") or "cash",
        notes=row.get("notes"),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
        updated_at=str(row["updated_at"]) if row.get("updated_at") else None,
    )


@router.post("", response_model=ExpenseResponse, status_code=status.HTTP_201_CREATED)
def create_expense(
    payload: ExpenseCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    e_date = payload.expense_date or date.today()
    insert_data = {
        "company_id": current_user.company_id,
        "category": payload.category,
        "title": payload.title,
        "amount": float(_q2(payload.amount)),
        "expense_date": e_date.isoformat(),
        "payment_mode": payload.payment_mode,
        "notes": payload.notes,
    }

    try:
        res = admin_client.table("expenses").insert(insert_data).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create expense: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create expense",
        )
    return _serialize_expense(rows[0])


@router.get("", response_model=list[ExpenseResponse])
def list_expenses(
    category: Optional[str] = Query(default=None, max_length=60),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    query = (
        admin_client.table("expenses")
        .select(EXPENSE_SELECT)
        .eq("company_id", current_user.company_id)
    )
    if category and category.strip():
        query = query.ilike("category", category.strip())

    try:
        res = query.order("expense_date", desc=True).order("created_at", desc=True).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list expenses: {exc}",
        ) from exc

    return [_serialize_expense(row) for row in (res.data or [])]


@router.delete("/{expense_id}", response_model=ExpenseResponse)
def delete_expense(
    expense_id: UUID,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()

    try:
        res = (
            admin_client.table("expenses")
            .delete()
            .eq("id", str(expense_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete expense: {exc}",
        ) from exc

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Expense not found",
        )
    return _serialize_expense(rows[0])
