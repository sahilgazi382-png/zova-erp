import csv
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
import io

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse

from auth import get_current_user, get_supabase_client
from schemas import MonthlySummaryPoint, ReportsSummaryResponse, UserProfile

router = APIRouter(prefix="/reports", tags=["reports"])


def _q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _safe_csv_cell(value: str) -> str:
    if value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


def _get_client_or_503():
    try:
        return get_supabase_client()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


@router.get("/summary", response_model=ReportsSummaryResponse)
def get_reports_summary(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    try:
        inv_res = (
            admin_client.table("invoices")
            .select("id, invoice_date, status, subtotal, cgst_total, sgst_total, igst_total, grand_total")
            .eq("company_id", company_id)
            .execute()
        )
        bill_res = (
            admin_client.table("purchase_bills")
            .select("bill_date, status, subtotal, cgst_total, sgst_total, igst_total, grand_total")
            .eq("company_id", company_id)
            .execute()
        )
        prod_res = (
            admin_client.table("products")
            .select("stock_qty, low_stock_threshold")
            .eq("company_id", company_id)
            .eq("is_active", True)
            .execute()
        )
        exp_res = (
            admin_client.table("expenses")
            .select("expense_date, amount")
            .eq("company_id", company_id)
            .execute()
        )
        pay_res = (
            admin_client.table("payments")
            .select("invoice_id, amount")
            .eq("company_id", company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to compute reports summary: {exc}",
        ) from exc

    invoices = inv_res.data or []
    bills = bill_res.data or []
    products = prod_res.data or []
    expenses = exp_res.data or []
    payments = pay_res.data or []

    sales_by_status = {"draft": 0, "issued": 0, "paid": 0, "cancelled": 0}
    purchases_by_status = {"draft": 0, "received": 0, "paid": 0, "cancelled": 0}
    monthly_map: dict[str, dict[str, Decimal]] = {}

    total_sales = Decimal("0.00")
    sales_taxable = Decimal("0.00")
    output_gst = Decimal("0.00")
    paid_sales = Decimal("0.00")
    non_cancelled_invoice_ids: set[str] = set()

    for inv in invoices:
        st = inv.get("status", "draft")
        sales_by_status[st] = sales_by_status.get(st, 0) + 1
        if st == "cancelled":
            continue

        non_cancelled_invoice_ids.add(str(inv.get("id", "")))
        grand = Decimal(str(inv.get("grand_total", 0)))
        taxable = Decimal(str(inv.get("subtotal", 0)))
        gst = (
            Decimal(str(inv.get("cgst_total", 0)))
            + Decimal(str(inv.get("sgst_total", 0)))
            + Decimal(str(inv.get("igst_total", 0)))
        )
        total_sales += grand
        sales_taxable += taxable
        output_gst += gst
        if st == "paid":
            paid_sales += grand

        month_key = str(inv.get("invoice_date", ""))[:7]
        if month_key:
            bucket = monthly_map.setdefault(
                month_key,
                {
                    "sales": Decimal("0.00"),
                    "purchases": Decimal("0.00"),
                    "expenses": Decimal("0.00"),
                },
            )
            bucket["sales"] += grand

    payments_by_invoice: dict[str, Decimal] = {}
    total_received = Decimal("0.00")
    for pay in payments:
        inv_id = str(pay.get("invoice_id", ""))
        amt = Decimal(str(pay.get("amount", 0)))
        if inv_id in non_cancelled_invoice_ids:
            total_received += amt
            payments_by_invoice[inv_id] = payments_by_invoice.get(inv_id, Decimal("0.00")) + amt

    total_receivables = Decimal("0.00")
    for inv in invoices:
        st = inv.get("status", "draft")
        if st == "issued":
            inv_id = str(inv.get("id", ""))
            grand = Decimal(str(inv.get("grand_total", 0)))
            paid_for_inv = payments_by_invoice.get(inv_id, Decimal("0.00"))
            total_receivables += max(grand - paid_for_inv, Decimal("0.00"))

    total_expenses = Decimal("0.00")
    for exp in expenses:
        amt = Decimal(str(exp.get("amount", 0)))
        total_expenses += amt
        month_key = str(exp.get("expense_date", ""))[:7]
        if month_key:
            bucket = monthly_map.setdefault(
                month_key,
                {
                    "sales": Decimal("0.00"),
                    "purchases": Decimal("0.00"),
                    "expenses": Decimal("0.00"),
                },
            )
            bucket["expenses"] += amt

    total_purchases = Decimal("0.00")
    purchases_taxable = Decimal("0.00")
    input_gst = Decimal("0.00")

    for bill in bills:
        st = bill.get("status", "draft")
        purchases_by_status[st] = purchases_by_status.get(st, 0) + 1
        if st == "cancelled":
            continue

        grand = Decimal(str(bill.get("grand_total", 0)))
        taxable = Decimal(str(bill.get("subtotal", 0)))
        gst = (
            Decimal(str(bill.get("cgst_total", 0)))
            + Decimal(str(bill.get("sgst_total", 0)))
            + Decimal(str(bill.get("igst_total", 0)))
        )
        total_purchases += grand
        purchases_taxable += taxable
        input_gst += gst

        month_key = str(bill.get("bill_date", ""))[:7]
        if month_key:
            bucket = monthly_map.setdefault(
                month_key,
                {
                    "sales": Decimal("0.00"),
                    "purchases": Decimal("0.00"),
                    "expenses": Decimal("0.00"),
                },
            )
            bucket["purchases"] += grand

    low_stock_count = sum(
        1
        for p in products
        if Decimal(str(p["stock_qty"])) <= Decimal(str(p["low_stock_threshold"]))
    )

    gross_profit_estimate = _q2(sales_taxable - purchases_taxable)
    net_profit = _q2(sales_taxable - purchases_taxable - total_expenses)
    net_gst_payable = _q2(output_gst - input_gst)

    monthly_points = [
        MonthlySummaryPoint(
            month=month,
            sales=float(_q2(vals["sales"])),
            purchases=float(_q2(vals["purchases"])),
            expenses=float(_q2(vals["expenses"])),
        )
        for month, vals in sorted(monthly_map.items())
    ]

    return ReportsSummaryResponse(
        total_sales=float(_q2(total_sales)),
        sales_taxable=float(_q2(sales_taxable)),
        output_gst=float(_q2(output_gst)),
        paid_sales=float(_q2(paid_sales)),
        total_purchases=float(_q2(total_purchases)),
        purchases_taxable=float(_q2(purchases_taxable)),
        input_gst=float(_q2(input_gst)),
        total_expenses=float(_q2(total_expenses)),
        total_received=float(_q2(total_received)),
        total_receivables=float(_q2(total_receivables)),
        gross_profit_estimate=float(gross_profit_estimate),
        net_profit=float(net_profit),
        net_gst_payable=float(net_gst_payable),
        total_invoices=len(invoices),
        total_purchase_bills=len(bills),
        total_products=len(products),
        low_stock_count=low_stock_count,
        sales_by_status=sales_by_status,
        purchases_by_status=purchases_by_status,
        monthly=monthly_points,
    )


@router.get("/sales-csv")
def export_sales_csv(current_user: UserProfile = Depends(get_current_user)):
    admin_client = _get_client_or_503()
    company_id = current_user.company_id

    try:
        comp_res = (
            admin_client.table("companies")
            .select("currency_code, tax_regime, tax_id_label")
            .eq("id", company_id)
            .limit(1)
            .execute()
        )
        inv_res = (
            admin_client.table("invoices")
            .select(
                "invoice_number, invoice_date, customer_id, place_of_supply, "
                "subtotal, cgst_total, sgst_total, igst_total, grand_total, status"
            )
            .eq("company_id", company_id)
            .neq("status", "cancelled")
            .order("invoice_date", desc=False)
            .execute()
        )
        cust_res = (
            admin_client.table("customers")
            .select("id, name, gstin")
            .eq("company_id", company_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to export sales CSV: {exc}",
        ) from exc

    comp_row = (comp_res.data or [{}])[0]
    currency_code = str(comp_row.get("currency_code") or "INR")
    tax_regime = str(comp_row.get("tax_regime") or "gst").lower()
    customers_map = {str(c["id"]): c for c in (cust_res.data or [])}

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "invoice_number",
            "date",
            "customer",
            "tax_id",
            "gstin",
            "place_of_supply",
            "currency",
            "tax_regime",
            "taxable",
            "cgst",
            "sgst",
            "igst",
            "tax_total",
            "grand_total",
            "status",
        ]
    )

    for inv in inv_res.data or []:
        cust = customers_map.get(str(inv.get("customer_id")), {})
        cgst = _q2(Decimal(str(inv.get("cgst_total", 0))))
        sgst = _q2(Decimal(str(inv.get("sgst_total", 0))))
        igst = _q2(Decimal(str(inv.get("igst_total", 0))))
        tax_total = _q2(cgst + sgst + igst)
        tax_id_val = _safe_csv_cell(str(cust.get("gstin") or ""))
        writer.writerow(
            [
                _safe_csv_cell(str(inv.get("invoice_number", ""))),
                str(inv.get("invoice_date", "")),
                _safe_csv_cell(str(cust.get("name", ""))),
                tax_id_val,
                tax_id_val,
                _safe_csv_cell(str(inv.get("place_of_supply") or "")),
                currency_code,
                tax_regime,
                f"{_q2(Decimal(str(inv.get('subtotal', 0)))):.2f}",
                f"{cgst:.2f}",
                f"{sgst:.2f}",
                f"{igst:.2f}",
                f"{tax_total:.2f}",
                f"{_q2(Decimal(str(inv.get('grand_total', 0)))):.2f}",
                str(inv.get("status", "")),
            ]
        )

    csv_bytes = output.getvalue().encode("utf-8-sig")
    prefix = "zova-sales-gstr1" if tax_regime == "gst" else "zova-sales-report"
    filename = f"{prefix}-{date.today().isoformat()}.csv"
    return StreamingResponse(
        iter([csv_bytes]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
