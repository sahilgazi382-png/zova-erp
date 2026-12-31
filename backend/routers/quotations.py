from datetime import date
from decimal import Decimal
import logging
import secrets
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status

from auth import get_current_user, get_supabase_client, require_admin
from routers.invoices import (
    _adjust_stock,
    _compute_line_tax,
    _generate_invoice_number,
    _is_unique_violation,
    _normalize_state,
    _q2,
    _serialize_invoice,
)
from schemas import (
    InvoiceResponse,
    QuotationConvertRequest,
    QuotationCreate,
    QuotationItemResponse,
    QuotationResponse,
    QuotationStatusUpdate,
    UserProfile,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/quotations", tags=["quotations"])

QUOTE_SELECT = (
    "id, company_id, customer_id, quote_number, quote_date, valid_until, status, "
    "place_of_supply, subtotal, cgst_total, sgst_total, igst_total, grand_total, "
    "notes, converted_invoice_id, created_at, updated_at"
)

QUOTE_ITEM_SELECT = (
    "id, company_id, quotation_id, product_id, description, hsn_code, qty, unit_price, "
    "gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total"
)


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


def _serialize_item(row: dict) -> QuotationItemResponse:
    return QuotationItemResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        quotation_id=str(row["quotation_id"]),
        product_id=str(row["product_id"]),
        description=row["description"],
        hsn_code=row.get("hsn_code"),
        qty=float(row["qty"]),
        unit_price=float(row["unit_price"]),
        gst_rate=float(row["gst_rate"]),
        taxable_amount=float(row["taxable_amount"]),
        cgst_amount=float(row["cgst_amount"]),
        sgst_amount=float(row["sgst_amount"]),
        igst_amount=float(row["igst_amount"]),
        line_total=float(row["line_total"]),
    )


def _serialize_quotation(
    row: dict, items: Optional[list[dict]] = None
) -> QuotationResponse:
    return QuotationResponse(
        id=str(row["id"]),
        company_id=str(row["company_id"]),
        customer_id=str(row["customer_id"]),
        quote_number=row["quote_number"],
        quote_date=str(row["quote_date"]),
        valid_until=str(row["valid_until"]) if row.get("valid_until") else None,
        status=row["status"],
        place_of_supply=row.get("place_of_supply"),
        subtotal=float(row["subtotal"]),
        cgst_total=float(row["cgst_total"]),
        sgst_total=float(row["sgst_total"]),
        igst_total=float(row["igst_total"]),
        grand_total=float(row["grand_total"]),
        notes=row.get("notes"),
        converted_invoice_id=(
            str(row["converted_invoice_id"])
            if row.get("converted_invoice_id")
            else None
        ),
        created_at=str(row["created_at"]) if row.get("created_at") else None,
        updated_at=str(row["updated_at"]) if row.get("updated_at") else None,
        items=[_serialize_item(item) for item in items] if items is not None else None,
    )


def _generate_quote_number(admin_client, company_id: str, quote_date: date) -> str:
    prefix = f"QT-{quote_date.strftime('%Y%m%d')}-"
    res = (
        admin_client.table("quotations")
        .select("quote_number")
        .eq("company_id", company_id)
        .ilike("quote_number", f"{prefix}%")
        .execute()
    )

    max_seq = 0
    for row in res.data or []:
        number = str(row.get("quote_number", ""))
        suffix = number[len(prefix) :]
        if suffix.isdigit():
            max_seq = max(max_seq, int(suffix))
    return f"{prefix}{max_seq + 1:04d}"


@router.post("", response_model=QuotationResponse, status_code=status.HTTP_201_CREATED)
def create_quotation(
    payload: QuotationCreate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    company_res = (
        admin_client.table("companies")
        .select("id, state_code, tax_regime, is_active")
        .eq("id", company_id)
        .limit(1)
        .execute()
    )
    company_rows = company_res.data or []
    if not company_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    if not company_rows[0].get("is_active", False):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Company account is inactive")
    company_state = _normalize_state(company_rows[0].get("state_code"))
    company_tax_regime = (company_rows[0].get("tax_regime") or "gst").lower()

    customer_res = (
        admin_client.table("customers")
        .select("id, state_code, is_active")
        .eq("id", str(payload.customer_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    customer_rows = customer_res.data or []
    if not customer_rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found")
    customer_row = customer_rows[0]
    if not customer_row.get("is_active", False):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot create quotation for an inactive customer",
        )

    effective_supply_state = _normalize_state(
        payload.place_of_supply or customer_row.get("state_code")
    )

    product_ids = list({str(item.product_id) for item in payload.items})
    products_res = (
        admin_client.table("products")
        .select("id, name, hsn_code, sale_price, gst_rate, is_active")
        .eq("company_id", company_id)
        .in_("id", product_ids)
        .execute()
    )
    products_map = {str(p["id"]): p for p in (products_res.data or [])}

    missing_products = [pid for pid in product_ids if pid not in products_map]
    if missing_products:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Products not found in your company: {', '.join(missing_products)}",
        )

    for prod in products_map.values():
        if not prod.get("is_active", False):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product '{prod['name']}' is inactive",
            )

    subtotal = Decimal("0.00")
    cgst_total = Decimal("0.00")
    sgst_total = Decimal("0.00")
    igst_total = Decimal("0.00")
    grand_total = Decimal("0.00")
    prepared_items: list[dict] = []

    for item in payload.items:
        prod = products_map[str(item.product_id)]
        unit_price = (
            _q2(item.unit_price)
            if item.unit_price is not None
            else _q2(Decimal(str(prod["sale_price"])))
        )
        gst_rate = (
            _q2(item.gst_rate)
            if item.gst_rate is not None
            else _q2(Decimal(str(prod["gst_rate"])))
        )
        description = item.description or prod["name"]
        hsn_code = item.hsn_code if item.hsn_code is not None else prod.get("hsn_code")

        taxable, cgst, sgst, igst, line_total = _compute_line_tax(
            qty=item.qty,
            unit_price=unit_price,
            gst_rate=gst_rate,
            company_state=company_state,
            supply_state=effective_supply_state,
            tax_regime=company_tax_regime,
        )

        subtotal += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst
        grand_total += line_total

        prepared_items.append(
            {
                "company_id": company_id,
                "product_id": str(item.product_id),
                "description": description,
                "hsn_code": hsn_code,
                "qty": float(_q2(item.qty)),
                "unit_price": float(unit_price),
                "gst_rate": float(gst_rate),
                "taxable_amount": float(taxable),
                "cgst_amount": float(cgst),
                "sgst_amount": float(sgst),
                "igst_amount": float(igst),
                "line_total": float(line_total),
            }
        )

    q_date = payload.quote_date or date.today()
    manual_number = payload.quote_number
    quote_row: Optional[dict] = None

    for attempt in range(5):
        if manual_number:
            quote_number = manual_number
        elif attempt == 0:
            quote_number = _generate_quote_number(admin_client, company_id, q_date)
        else:
            quote_number = f"QT-{q_date.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"

        try:
            quote_res = (
                admin_client.table("quotations")
                .insert(
                    {
                        "company_id": company_id,
                        "customer_id": str(payload.customer_id),
                        "quote_number": quote_number,
                        "quote_date": q_date.isoformat(),
                        "valid_until": payload.valid_until.isoformat() if payload.valid_until else None,
                        "status": "draft",
                        "place_of_supply": effective_supply_state,
                        "subtotal": float(_q2(subtotal)),
                        "cgst_total": float(_q2(cgst_total)),
                        "sgst_total": float(_q2(sgst_total)),
                        "igst_total": float(_q2(igst_total)),
                        "grand_total": float(_q2(grand_total)),
                        "notes": payload.notes,
                    }
                )
                .execute()
            )
            if quote_res.data:
                quote_row = quote_res.data[0]
                break
        except Exception as exc:
            if _is_unique_violation(exc):
                if manual_number:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"Quote number '{manual_number}' already exists in your company",
                    ) from exc
                if attempt < 4:
                    continue
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to create quotation: {exc}",
            ) from exc

    if quote_row is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create quotation",
        )

    quotation_id = str(quote_row["id"])
    for item_data in prepared_items:
        item_data["quotation_id"] = quotation_id

    try:
        items_res = admin_client.table("quotation_items").insert(prepared_items).execute()
        created_items = items_res.data or []
        if len(created_items) != len(prepared_items):
            raise RuntimeError("Not all quotation items were saved")
    except Exception as exc:
        try:
            admin_client.table("quotations").delete().eq("id", quotation_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("Failed to roll back quotation %s: %s", quotation_id, cleanup_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to save quotation items and was rolled back: {exc}",
        ) from exc

    return _serialize_quotation(quote_row, items=created_items)


@router.get("", response_model=list[QuotationResponse])
def list_quotations(
    quote_status: Optional[Literal["draft", "sent", "accepted", "converted", "rejected"]] = Query(
        default=None, alias="status"
    ),
    customer_id: Optional[UUID] = Query(default=None),
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    query = (
        admin_client.table("quotations")
        .select(QUOTE_SELECT)
        .eq("company_id", current_user.company_id)
    )
    if quote_status is not None:
        query = query.eq("status", quote_status)
    if customer_id is not None:
        query = query.eq("customer_id", str(customer_id))

    try:
        res = query.order("created_at", desc=True).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list quotations: {exc}",
        ) from exc

    return [_serialize_quotation(row) for row in (res.data or [])]


@router.get("/{quotation_id}", response_model=QuotationResponse)
def get_quotation(
    quotation_id: UUID,
    current_user: UserProfile = Depends(get_current_user),
):
    admin_client = _get_client_or_503()

    try:
        quote_res = (
            admin_client.table("quotations")
            .select(QUOTE_SELECT)
            .eq("id", str(quotation_id))
            .eq("company_id", current_user.company_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch quotation: {exc}",
        ) from exc

    rows = quote_res.data or []
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quotation not found")

    try:
        items_res = (
            admin_client.table("quotation_items")
            .select(QUOTE_ITEM_SELECT)
            .eq("quotation_id", str(quotation_id))
            .eq("company_id", current_user.company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch quotation items: {exc}",
        ) from exc

    return _serialize_quotation(rows[0], items=(items_res.data or []))


@router.patch("/{quotation_id}/status", response_model=QuotationResponse)
def update_quotation_status(
    quotation_id: UUID,
    payload: QuotationStatusUpdate,
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    quote_res = (
        admin_client.table("quotations")
        .select(QUOTE_SELECT)
        .eq("id", str(quotation_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    rows = quote_res.data or []
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quotation not found")

    current_status = rows[0]["status"]
    if current_status == "converted":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Converted quotations cannot change status",
        )

    try:
        update_res = (
            admin_client.table("quotations")
            .update({"status": payload.status})
            .eq("id", str(quotation_id))
            .eq("company_id", company_id)
            .execute()
        )
        updated = update_res.data or []
        if not updated:
            raise RuntimeError("Quotation update returned no row")
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update quotation status: {exc}",
        ) from exc

    return _serialize_quotation(updated[0])


@router.post("/{quotation_id}/convert", response_model=InvoiceResponse, status_code=status.HTTP_201_CREATED)
def convert_quotation_to_invoice(
    quotation_id: UUID,
    invoice_status_query: Optional[Literal["draft", "issued"]] = Query(
        default=None, alias="status"
    ),
    payload: Optional[QuotationConvertRequest] = Body(default=None),
    current_user: UserProfile = Depends(require_admin),
):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id
    target_status: Literal["draft", "issued"] = (
        invoice_status_query or (payload.status if payload else "draft")
    )

    quote_res = (
        admin_client.table("quotations")
        .select(QUOTE_SELECT)
        .eq("id", str(quotation_id))
        .eq("company_id", company_id)
        .limit(1)
        .execute()
    )
    rows = quote_res.data or []
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quotation not found")

    quote = rows[0]
    if quote["status"] == "converted":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Quotation has already been converted to an invoice",
        )
    if quote["status"] == "rejected":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Rejected quotations cannot be converted to an invoice",
        )

    items_res = (
        admin_client.table("quotation_items")
        .select(QUOTE_ITEM_SELECT)
        .eq("quotation_id", str(quotation_id))
        .eq("company_id", company_id)
        .execute()
    )
    quote_items = items_res.data or []
    if not quote_items:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Quotation has no line items to convert",
        )

    qty_by_product: dict[str, Decimal] = {}
    for item in quote_items:
        pid = str(item["product_id"])
        qty_by_product[pid] = qty_by_product.get(pid, Decimal("0.00")) + Decimal(str(item["qty"]))

    if target_status == "issued":
        prod_res = (
            admin_client.table("products")
            .select("id, name, stock_qty")
            .eq("company_id", company_id)
            .in_("id", list(qty_by_product.keys()))
            .execute()
        )
        prod_map = {str(p["id"]): p for p in (prod_res.data or [])}
        for pid, req_qty in qty_by_product.items():
            if pid not in prod_map:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Product {pid} not found in your company",
                )
            avail = Decimal(str(prod_map[pid]["stock_qty"]))
            if avail < req_qty:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Insufficient stock for '{prod_map[pid]['name']}': "
                        f"available {avail}, requested {req_qty}"
                    ),
                )

    inv_date = date.today()
    invoice_row: Optional[dict] = None
    for attempt in range(5):
        if attempt == 0:
            inv_number = _generate_invoice_number(admin_client, company_id, inv_date)
        else:
            inv_number = f"INV-{inv_date.strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
        try:
            inv_res = (
                admin_client.table("invoices")
                .insert(
                    {
                        "company_id": company_id,
                        "customer_id": str(quote["customer_id"]),
                        "invoice_number": inv_number,
                        "invoice_date": inv_date.isoformat(),
                        "status": target_status,
                        "place_of_supply": quote.get("place_of_supply"),
                        "subtotal": float(quote["subtotal"]),
                        "cgst_total": float(quote["cgst_total"]),
                        "sgst_total": float(quote["sgst_total"]),
                        "igst_total": float(quote["igst_total"]),
                        "grand_total": float(quote["grand_total"]),
                        "notes": quote.get("notes") or f"Converted from {quote['quote_number']}",
                    }
                )
                .execute()
            )
            if inv_res.data:
                invoice_row = inv_res.data[0]
                break
        except Exception as exc:
            if _is_unique_violation(exc) and attempt < 4:
                continue
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to create invoice from quotation: {exc}",
            ) from exc

    if invoice_row is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create invoice from quotation",
        )

    invoice_id = str(invoice_row["id"])
    inv_items_payload = [
        {
            "company_id": company_id,
            "invoice_id": invoice_id,
            "product_id": str(item["product_id"]),
            "description": item["description"],
            "hsn_code": item.get("hsn_code"),
            "qty": float(item["qty"]),
            "unit_price": float(item["unit_price"]),
            "gst_rate": float(item["gst_rate"]),
            "taxable_amount": float(item["taxable_amount"]),
            "cgst_amount": float(item["cgst_amount"]),
            "sgst_amount": float(item["sgst_amount"]),
            "igst_amount": float(item["igst_amount"]),
            "line_total": float(item["line_total"]),
        }
        for item in quote_items
    ]

    stock_deducted = False
    try:
        items_insert_res = admin_client.table("invoice_items").insert(inv_items_payload).execute()
        created_inv_items = items_insert_res.data or []
        if len(created_inv_items) != len(inv_items_payload):
            raise RuntimeError("Not all invoice items were copied")

        if target_status == "issued":
            _adjust_stock(
                admin_client,
                company_id,
                qty_by_product,
                direction="deduct",
                movement_type="sale",
                reference_type="invoice",
                reference_id=invoice_id,
                reason=f"Quotation {quote['quote_number']} converted to {invoice_row['invoice_number']}",
                created_by=current_user.id,
            )
            stock_deducted = True

        admin_client.table("quotations").update(
            {"status": "converted", "converted_invoice_id": invoice_id}
        ).eq("id", str(quotation_id)).eq("company_id", company_id).execute()
    except HTTPException:
        if stock_deducted:
            _adjust_stock(admin_client, company_id, qty_by_product, direction="restore")
        try:
            admin_client.table("invoices").delete().eq("id", invoice_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("Failed to roll back converted invoice %s: %s", invoice_id, cleanup_exc)
        raise
    except Exception as exc:
        if stock_deducted:
            try:
                _adjust_stock(admin_client, company_id, qty_by_product, direction="restore")
            except Exception as stock_exc:
                logger.error("Failed to restore stock during conversion rollback: %s", stock_exc)
        try:
            admin_client.table("invoices").delete().eq("id", invoice_id).eq(
                "company_id", company_id
            ).execute()
        except Exception as cleanup_exc:
            logger.error("Failed to roll back converted invoice %s: %s", invoice_id, cleanup_exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to convert quotation and was rolled back: {exc}",
        ) from exc

    return _serialize_invoice(invoice_row, items=created_inv_items)
