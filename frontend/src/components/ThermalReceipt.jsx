import { useEffect } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  ChefHat,
  FileText,
  Plus,
  Printer,
  RotateCcw,
  X,
} from "lucide-react";
import { formatCurrency, formatDate, formatQty, getTaxLabels } from "../utils/format";

const METHOD_LABELS = {
  cash: "Cash",
  card: "Card",
  bank: "Bank Transfer",
  bank_transfer: "Bank Transfer",
  digital: "Digital / UPI",
  upi: "Digital / UPI",
  cheque: "Cheque",
};

function formatTime(iso) {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function SaleReceiptSheet({ receipt, company }) {
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const items = receipt.items || [];
  const payments = receipt.payments || [];

  const isInterState = tax.isGst && Number(receipt.igst_total) > 0;
  const isSingleTax = !tax.isGst && !tax.isNone;
  const totalTax =
    Number(receipt.tax_total) ||
    Number(receipt.cgst_total || 0) +
      Number(receipt.sgst_total || 0) +
      Number(receipt.igst_total || 0);
  const combinedDiscount =
    Number(receipt.discount_total || 0) + Number(receipt.order_discount_total || 0);

  return (
    <div className="thermal-receipt-sheet w-full max-w-[304px] mx-auto bg-white text-slate-900 px-4 py-5 border border-slate-300 rounded-md text-[11px] leading-relaxed">
      <div className="text-center border-b border-dashed border-slate-400 pb-3 space-y-0.5">
        {company?.logo_url && (
          <img
            src={company.logo_url}
            alt={company?.name || "Logo"}
            className="max-h-10 max-w-[140px] object-contain mx-auto mb-1.5"
          />
        )}
        <div className="text-sm font-bold tracking-tight uppercase text-black">
          {company?.name || "ZOVA ERP"}
        </div>
        {company?.gstin && (
          <div className="text-[10px] text-slate-700">
            {tax.taxIdLabel}: {company.gstin}
          </div>
        )}
        <div className="text-[10px] uppercase tracking-widest font-semibold text-slate-700 pt-1">
          {receipt.offline_pending ? "Sales Receipt (Pending Sync)" : "Sales Receipt"}
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-0.5 text-[10px]">
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Receipt #:</span>
          <span className="font-bold text-black">{receipt.invoice_number}</span>
        </div>
        {receipt.register_name && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Register:</span>
            <span className="truncate">{receipt.register_name}</span>
          </div>
        )}
        {receipt.table_name && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Table:</span>
            <span className="font-semibold">
              {receipt.table_name}
              {receipt.guest_count ? ` (${receipt.guest_count} guests)` : ""}
            </span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Date:</span>
          <span>
            {fmtDate(receipt.invoice_date)}
            {receipt.created_at ? ` ${formatTime(receipt.created_at)}` : ""}
          </span>
        </div>
        {receipt.cashier_name && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Cashier:</span>
            <span className="truncate">{receipt.cashier_name}</span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Customer:</span>
          <span className="truncate font-semibold">
            {receipt.customer_name || "Walk-in Customer"}
          </span>
        </div>
        {receipt.pricelist_name && receipt.pricelist_id !== "retail" && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Pricelist:</span>
            <span className="truncate">{receipt.pricelist_name}</span>
          </div>
        )}
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400">
        <div className="flex justify-between text-[10px] font-bold uppercase text-slate-700 pb-1 border-b border-slate-200 mb-1.5">
          <span>Item</span>
          <span>Total</span>
        </div>
        <div className="space-y-2">
          {items.map((item, idx) => (
            <div key={`${item.product_id}-${idx}`} className="space-y-0.5">
              <div className="flex justify-between gap-2 font-semibold text-black">
                <span className="truncate">
                  {item.description}
                  {item.variant_label ? ` (${item.variant_label})` : ""}
                </span>
                <span className="tabular-nums shrink-0">{money(item.line_total)}</span>
              </div>
              <div className="flex justify-between text-[10px] text-slate-600 tabular-nums">
                <span>
                  {formatQty(item.qty)} x {money(item.original_unit_price ?? item.unit_price)}
                  {Number(item.discount_pct) > 0 ? ` (-${item.discount_pct}%)` : ""}
                </span>
                {!tax.isNone && Number(item.gst_rate) > 0 && (
                  <span>
                    {tax.taxName} {Number(item.gst_rate)}%
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[10.5px] tabular-nums">
        <div className="flex justify-between">
          <span className="text-slate-700">Subtotal</span>
          <span>{money(receipt.subtotal)}</span>
        </div>
        {combinedDiscount > 0 && (
          <div className="flex justify-between text-slate-700">
            <span>Discount{Number(receipt.order_discount_total) > 0 ? " (incl. order)" : ""}</span>
            <span>-{money(combinedDiscount)}</span>
          </div>
        )}
        {Number(receipt.coupon_discount) > 0 && (
          <div className="flex justify-between text-slate-700">
            <span>Coupon ({receipt.coupon_code})</span>
            <span>-{money(receipt.coupon_discount)}</span>
          </div>
        )}
        {!tax.isNone && (
          <>
            {tax.isGst && !isInterState && (
              <>
                <div className="flex justify-between text-slate-700">
                  <span>CGST</span>
                  <span>{money(receipt.cgst_total)}</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>SGST</span>
                  <span>{money(receipt.sgst_total)}</span>
                </div>
              </>
            )}
            {tax.isGst && isInterState && (
              <div className="flex justify-between text-slate-700">
                <span>IGST</span>
                <span>{money(receipt.igst_total)}</span>
              </div>
            )}
            {isSingleTax && (
              <div className="flex justify-between text-slate-700">
                <span>{tax.singleTaxLabel}</span>
                <span>{money(totalTax)}</span>
              </div>
            )}
          </>
        )}
        <div className="flex justify-between text-sm font-bold text-black pt-1.5 border-t border-slate-300">
          <span>TOTAL</span>
          <span>{money(receipt.grand_total)}</span>
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[10px] tabular-nums">
        <div className="font-bold uppercase text-slate-700 mb-0.5">Payment</div>
        {Number(receipt.loyalty_discount) > 0 && (
          <div className="flex justify-between">
            <span className="text-slate-700">
              Loyalty ({receipt.loyalty_points_redeemed} pts)
            </span>
            <span>-{money(receipt.loyalty_discount)}</span>
          </div>
        )}
        {Number(receipt.gift_card_amount) > 0 && (
          <div className="flex justify-between">
            <span className="text-slate-700">
              Gift Card ({receipt.gift_card_code})
            </span>
            <span>-{money(receipt.gift_card_amount)}</span>
          </div>
        )}
        {payments.map((p, idx) => (
          <div key={`${p.method}-${idx}`} className="flex justify-between">
            <span className="text-slate-700">{METHOD_LABELS[p.method] || p.method}</span>
            <span>{money(p.amount)}</span>
          </div>
        ))}
        <div className="flex justify-between font-semibold text-black pt-1 border-t border-slate-200">
          <span>Tendered</span>
          <span>{money(receipt.amount_tendered ?? receipt.grand_total)}</span>
        </div>
        {Number(receipt.change_due) > 0 && (
          <div className="flex justify-between font-bold text-black">
            <span>Change Due</span>
            <span>{money(receipt.change_due)}</span>
          </div>
        )}
        {Number(receipt.loyalty_points_earned) > 0 && (
          <div className="flex justify-between text-slate-700 pt-1">
            <span>Points Earned</span>
            <span className="font-bold">+{receipt.loyalty_points_earned} pts</span>
          </div>
        )}
      </div>

      {receipt.order_note && (
        <div className="py-2 border-b border-dashed border-slate-400 text-[10px] text-slate-700">
          <span className="font-bold">Note:</span> {receipt.order_note}
        </div>
      )}

      <div className="pt-3 text-center text-[10px] text-slate-600 space-y-1">
        {company?.invoice_footer ? (
          <div className="whitespace-pre-line">{company.invoice_footer}</div>
        ) : (
          <div>Thank you for shopping with us!</div>
        )}
        <div className="text-[9px] text-slate-500 pt-1">
          Powered by ZOVA ERP • {receipt.offline_pending ? "OFFLINE QUEUED" : "PAID"}
        </div>
      </div>
    </div>
  );
}

function KotTicketSheet({ kot, company }) {
  const items = kot.items || [];
  return (
    <div className="thermal-receipt-sheet w-full max-w-[304px] mx-auto bg-white text-slate-900 px-4 py-5 border border-slate-300 rounded-md text-[11px] leading-relaxed">
      <div className="text-center border-b-2 border-dashed border-slate-900 pb-3 space-y-0.5">
        <div className="text-[11px] font-bold uppercase tracking-widest text-slate-700">
          *** KITCHEN ORDER TICKET ***
        </div>
        <div className="text-lg font-extrabold text-black tracking-tight">
          {kot.table_name ? `TABLE ${kot.table_name}` : kot.order_label || "TAKEAWAY"}
        </div>
        <div className="text-[10px] text-slate-700">
          {company?.name || "ZOVA ERP"} • {formatTime(kot.created_at || new Date().toISOString())}
          {kot.guest_count ? ` • ${kot.guest_count} Guests` : ""}
        </div>
      </div>

      <div className="py-3 border-b border-dashed border-slate-400 space-y-2.5">
        {items.map((item, idx) => (
          <div key={`${item.product_id}-${idx}`} className="flex items-start gap-2.5">
            <span className="font-extrabold text-sm text-black min-w-[28px] tabular-nums">
              {formatQty(item.qty)}x
            </span>
            <div className="min-w-0">
              <div className="font-bold text-xs text-black">{item.name || item.description}</div>
              {item.variant_label && (
                <div className="text-[10px] uppercase tracking-wider text-slate-700">
                  → {item.variant_label}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {kot.order_note && (
        <div className="py-2.5 border-b border-dashed border-slate-400 text-xs font-semibold text-black">
          NOTE: {kot.order_note}
        </div>
      )}

      <div className="pt-2.5 text-center text-[9.5px] text-slate-500">
        Prepare & Serve • KOT #{kot.kot_number || String(Date.now()).slice(-4)}
      </div>
    </div>
  );
}

function RefundReceiptSheet({ receipt, company }) {
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const items = receipt.items || [];

  return (
    <div className="thermal-receipt-sheet w-full max-w-[304px] mx-auto bg-white text-slate-900 px-4 py-5 border border-slate-300 rounded-md text-[11px] leading-relaxed">
      <div className="text-center border-b border-dashed border-slate-400 pb-3 space-y-0.5">
        {company?.logo_url && (
          <img
            src={company.logo_url}
            alt={company?.name || "Logo"}
            className="max-h-10 max-w-[140px] object-contain mx-auto mb-1.5"
          />
        )}
        <div className="text-sm font-bold tracking-tight uppercase text-black">
          {company?.name || "ZOVA ERP"}
        </div>
        {company?.gstin && (
          <div className="text-[10px] text-slate-700">
            {tax.taxIdLabel}: {company.gstin}
          </div>
        )}
        <div className="text-[10px] uppercase tracking-widest font-bold text-black pt-1">
          *** REFUND RECEIPT ***
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-0.5 text-[10px]">
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Refund #:</span>
          <span className="font-bold text-black">{receipt.refund_number}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Orig. Receipt:</span>
          <span className="font-semibold">{receipt.invoice_number}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Date:</span>
          <span>
            {fmtDate(receipt.created_at)} {formatTime(receipt.created_at)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Customer:</span>
          <span className="truncate font-semibold">{receipt.customer_name}</span>
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400">
        <div className="flex justify-between text-[10px] font-bold uppercase text-slate-700 pb-1 border-b border-slate-200 mb-1.5">
          <span>Returned Item</span>
          <span>Refund</span>
        </div>
        <div className="space-y-1.5">
          {items.map((item, idx) => (
            <div key={`${item.product_id}-${idx}`} className="flex justify-between gap-2 text-[10.5px]">
              <span className="truncate">
                {formatQty(item.qty)}x {item.description}
              </span>
              <span className="tabular-nums font-semibold shrink-0">
                -{money(item.refund_line_total)}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[10.5px] tabular-nums">
        <div className="flex justify-between">
          <span className="text-slate-700">Subtotal</span>
          <span>-{money(receipt.subtotal)}</span>
        </div>
        {!tax.isNone && Number(receipt.tax_total) > 0 && (
          <div className="flex justify-between">
            <span className="text-slate-700">{tax.taxName}</span>
            <span>-{money(receipt.tax_total)}</span>
          </div>
        )}
        <div className="flex justify-between text-sm font-bold text-black pt-1.5 border-t border-slate-300">
          <span>REFUNDED</span>
          <span>-{money(receipt.refund_total)}</span>
        </div>
        <div className="flex justify-between text-[10px] pt-1">
          <span className="text-slate-600">Method</span>
          <span className="font-semibold uppercase">
            {METHOD_LABELS[receipt.refund_method] || receipt.refund_method}
          </span>
        </div>
      </div>

      {receipt.reason && (
        <div className="py-2 border-b border-dashed border-slate-400 text-[10px] text-slate-700">
          <span className="font-bold">Reason:</span> {receipt.reason}
        </div>
      )}

      <div className="pt-3 text-center text-[9.5px] text-slate-600">
        Stock restored to inventory • ZOVA ERP
      </div>
    </div>
  );
}

function ZReportSheet({ session, company }) {
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const diff = Number(session.cash_difference || 0);

  return (
    <div className="thermal-receipt-sheet w-full max-w-[304px] mx-auto bg-white text-slate-900 px-4 py-5 border border-slate-300 rounded-md text-[11px] leading-relaxed">
      <div className="text-center border-b border-dashed border-slate-400 pb-3 space-y-0.5">
        <div className="text-sm font-bold tracking-tight uppercase text-black">
          {company?.name || "ZOVA ERP"}
        </div>
        <div className="text-[11px] uppercase tracking-widest font-bold text-black pt-1">
          Z-REPORT (SESSION SUMMARY)
        </div>
        <div className="text-[9.5px] text-slate-600 uppercase">
          {session.register_name || session.register_id || "Main Counter"} • {session.status}
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-0.5 text-[10px]">
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Session ID:</span>
          <span className="font-mono font-semibold">
            {String(session.session_id || "").slice(0, 8).toUpperCase()}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Opened:</span>
          <span>
            {fmtDate(session.opened_at)} {formatTime(session.opened_at)}
          </span>
        </div>
        {session.closed_at && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-600">Closed:</span>
            <span>
              {fmtDate(session.closed_at)} {formatTime(session.closed_at)}
            </span>
          </div>
        )}
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[10.5px] tabular-nums">
        <div className="font-bold uppercase text-slate-700 text-[10px] mb-1">Sales Summary</div>
        <div className="flex justify-between">
          <span>Orders ({session.order_count})</span>
          <span>{money(session.total_sales)}</span>
        </div>
        <div className="flex justify-between text-slate-700">
          <span>Refunds ({session.refund_count})</span>
          <span>-{money(session.total_refunds)}</span>
        </div>
        <div className="flex justify-between text-slate-700">
          <span>Discounts</span>
          <span>{money(session.total_discount)}</span>
        </div>
        {!tax.isNone && (
          <div className="flex justify-between text-slate-700">
            <span>{tax.taxName} Collected</span>
            <span>{money(session.total_tax)}</span>
          </div>
        )}
        <div className="flex justify-between font-bold text-black pt-1 border-t border-slate-300">
          <span>NET SALES</span>
          <span>{money(session.net_sales)}</span>
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[10px] tabular-nums">
        <div className="font-bold uppercase text-slate-700 mb-0.5">Payment Breakdown</div>
        <div className="flex justify-between">
          <span>Cash (net)</span>
          <span>{money(Number(session.cash_sales || 0) - Number(session.cash_refunds || 0))}</span>
        </div>
        <div className="flex justify-between">
          <span>Card (net)</span>
          <span>{money(Number(session.card_sales || 0) - Number(session.card_refunds || 0))}</span>
        </div>
        <div className="flex justify-between">
          <span>Digital / UPI (net)</span>
          <span>{money(Number(session.digital_sales || 0) - Number(session.digital_refunds || 0))}</span>
        </div>
        <div className="flex justify-between">
          <span>Bank (net)</span>
          <span>{money(Number(session.bank_sales || 0) - Number(session.bank_refunds || 0))}</span>
        </div>
      </div>

      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[10.5px] tabular-nums">
        <div className="font-bold uppercase text-slate-700 text-[10px] mb-1">Cash Drawer</div>
        <div className="flex justify-between">
          <span>Opening Cash</span>
          <span>{money(session.opening_cash)}</span>
        </div>
        <div className="flex justify-between">
          <span>+ Cash Sales</span>
          <span>{money(session.cash_sales)}</span>
        </div>
        {Number(session.cash_refunds) > 0 && (
          <div className="flex justify-between">
            <span>- Cash Refunds</span>
            <span>-{money(session.cash_refunds)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>+ Cash In</span>
          <span>{money(session.cash_in)}</span>
        </div>
        <div className="flex justify-between">
          <span>- Cash Out</span>
          <span>-{money(session.cash_out)}</span>
        </div>
        <div className="flex justify-between font-bold text-black pt-1 border-t border-slate-300">
          <span>Expected Cash</span>
          <span>{money(session.expected_cash)}</span>
        </div>
        {session.counted_cash !== null && session.counted_cash !== undefined && (
          <>
            <div className="flex justify-between font-semibold">
              <span>Counted Cash</span>
              <span>{money(session.counted_cash)}</span>
            </div>
            <div className="flex justify-between font-bold text-black">
              <span>Over / Short</span>
              <span>
                {diff > 0 ? "+" : ""}
                {money(diff)}
              </span>
            </div>
          </>
        )}
      </div>

      {session.closing_note && (
        <div className="py-2 border-b border-dashed border-slate-400 text-[10px] text-slate-700">
          <span className="font-bold">Note:</span> {session.closing_note}
        </div>
      )}

      <div className="pt-3 text-center text-[9.5px] text-slate-500">
        End of Register Report • ZOVA ERP
      </div>
    </div>
  );
}

export function ThermalReceipt({
  mode = "sale",
  receipt,
  zReport,
  kot,
  company,
  onClose,
  onNewSale,
  isReprint = false,
}) {
  useEffect(() => {
    const clearPrintMode = () => {
      document.body.classList.remove("printing-receipt");
    };
    window.addEventListener("afterprint", clearPrintMode);
    return () => {
      window.removeEventListener("afterprint", clearPrintMode);
      clearPrintMode();
    };
  }, []);

  const payload = mode === "zreport" ? zReport : mode === "kot" ? kot : receipt;
  if (!payload || typeof document === "undefined") return null;

  const handlePrint = () => {
    document.body.classList.add("printing-receipt");
    requestAnimationFrame(() => {
      window.print();
    });
  };

  const sheetNode =
    mode === "zreport" ? (
      <ZReportSheet session={zReport} company={company} />
    ) : mode === "kot" ? (
      <KotTicketSheet kot={kot} company={company} />
    ) : mode === "refund" ? (
      <RefundReceiptSheet receipt={receipt} company={company} />
    ) : (
      <SaleReceiptSheet receipt={receipt} company={company} />
    );

  const headerTitle =
    mode === "zreport"
      ? "Z-Report Summary"
      : mode === "kot"
        ? "Kitchen Order Ticket (KOT)"
        : mode === "refund"
          ? "Refund Processed"
          : isReprint
            ? "Receipt Preview"
            : "Sale Completed";

  const headerRef =
    mode === "zreport"
      ? `Session ${String(zReport?.session_id || "").slice(0, 8).toUpperCase()}`
      : mode === "kot"
        ? kot?.table_name
          ? `Table ${kot.table_name}`
          : "Counter Order"
        : mode === "refund"
          ? receipt?.refund_number
          : receipt?.invoice_number;

  const HeaderIcon =
    mode === "zreport"
      ? FileText
      : mode === "kot"
        ? ChefHat
        : mode === "refund"
          ? RotateCcw
          : CheckCircle2;

  const iconTone =
    mode === "zreport"
      ? "text-sky-400"
      : mode === "kot"
        ? "text-amber-400"
        : mode === "refund"
          ? "text-amber-400"
          : "text-emerald-400";

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget && onClose) onClose();
        }}
      >
        <div className="w-full max-w-md max-h-[92vh] overflow-y-auto bg-[#111113] border border-[#27272a] rounded-lg shadow-overlay">
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#27272a]">
            <div className="flex items-center gap-2 min-w-0">
              <HeaderIcon className={`w-4 h-4 shrink-0 ${iconTone}`} strokeWidth={1.8} />
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-zinc-100 truncate">
                  {headerTitle}
                </h2>
                <p className="text-[11px] font-mono text-zinc-500 truncate">
                  {headerRef}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt"
              className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-[#18181b] transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={1.6} />
            </button>
          </div>

          <div className="p-4 sm:p-5 bg-[#09090b] flex justify-center">
            {sheetNode}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 border-t border-[#27272a]">
            <button
              type="button"
              id="thermal-receipt-print-btn"
              onClick={handlePrint}
              className="btn-secondary min-h-[40px]"
            >
              <Printer className="w-4 h-4" strokeWidth={1.6} />
              <span>
                {mode === "zreport"
                  ? "Print Z-Report"
                  : mode === "kot"
                    ? "Print KOT"
                    : "Print Receipt"}
              </span>
            </button>
            <button
              type="button"
              id="thermal-receipt-new-sale-btn"
              onClick={mode === "sale" && !isReprint ? onNewSale || onClose : onClose}
              className="btn-primary min-h-[40px]"
            >
              {mode === "sale" && !isReprint && <Plus className="w-4 h-4" strokeWidth={1.8} />}
              <span>{mode === "sale" && !isReprint ? "New Sale" : "Done"}</span>
            </button>
          </div>
        </div>
      </div>

      {createPortal(
        <div className="print-receipt-root" aria-hidden="true">
          {sheetNode}
        </div>,
        document.body
      )}
    </>
  );
}
