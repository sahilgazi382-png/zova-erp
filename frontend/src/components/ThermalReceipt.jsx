import { useEffect } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Plus, Printer, X } from "lucide-react";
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

function ReceiptSheet({ receipt, company }) {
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

  const timeLabel = (() => {
    if (!receipt.created_at) return "";
    const dt = new Date(receipt.created_at);
    if (Number.isNaN(dt.getTime())) return "";
    return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  })();

  return (
    <div className="thermal-receipt-sheet w-full max-w-[304px] mx-auto bg-white text-slate-900 px-4 py-5 border border-slate-300 rounded-md text-[11px] leading-relaxed">
      {/* Header */}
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
          Sales Receipt
        </div>
      </div>

      {/* Meta */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-0.5 text-[10px]">
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Receipt #:</span>
          <span className="font-bold text-black">{receipt.invoice_number}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Date:</span>
          <span>
            {fmtDate(receipt.invoice_date)}
            {timeLabel ? ` ${timeLabel}` : ""}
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
          <span className="truncate font-semibold">{receipt.customer_name || "Walk-in Customer"}</span>
        </div>
      </div>

      {/* Items */}
      <div className="py-2.5 border-b border-dashed border-slate-400">
        <div className="flex justify-between text-[10px] font-bold uppercase text-slate-700 pb-1 border-b border-slate-200 mb-1.5">
          <span>Item</span>
          <span>Total</span>
        </div>
        <div className="space-y-2">
          {items.map((item, idx) => (
            <div key={`${item.product_id}-${idx}`} className="space-y-0.5">
              <div className="flex justify-between gap-2 font-semibold text-black">
                <span className="truncate">{item.description}</span>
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

      {/* Totals */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[10.5px] tabular-nums">
        <div className="flex justify-between">
          <span className="text-slate-700">Subtotal</span>
          <span>{money(receipt.subtotal)}</span>
        </div>
        {Number(receipt.discount_total) > 0 && (
          <div className="flex justify-between text-slate-700">
            <span>Discount</span>
            <span>-{money(receipt.discount_total)}</span>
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

      {/* Payments */}
      <div className="py-2.5 border-b border-dashed border-slate-400 space-y-1 text-[10px] tabular-nums">
        <div className="font-bold uppercase text-slate-700 mb-0.5">Payment</div>
        {payments.map((p, idx) => (
          <div key={`${p.method}-${idx}`} className="flex justify-between">
            <span className="text-slate-700">
              {METHOD_LABELS[p.method] || p.method}
            </span>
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
      </div>

      {/* Footer */}
      <div className="pt-3 text-center text-[10px] text-slate-600 space-y-1">
        {company?.invoice_footer ? (
          <div className="whitespace-pre-line">{company.invoice_footer}</div>
        ) : (
          <div>Thank you for shopping with us!</div>
        )}
        <div className="text-[9px] text-slate-500 pt-1">
          Powered by ZOVA ERP • PAID
        </div>
      </div>
    </div>
  );
}

export function ThermalReceipt({ receipt, company, onClose, onNewSale, isReprint = false }) {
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

  if (!receipt || typeof document === "undefined") return null;

  const handlePrint = () => {
    document.body.classList.add("printing-receipt");
    requestAnimationFrame(() => {
      window.print();
    });
  };

  return (
    <>
      {/* Screen Modal Preview */}
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget && onClose) onClose();
        }}
      >
        <div className="w-full max-w-md max-h-[92vh] overflow-y-auto bg-[#111113] border border-[#27272a] rounded-lg shadow-overlay">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#27272a]">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.8} />
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-zinc-100 truncate">
                  {isReprint ? "Receipt Preview" : "Sale Completed"}
                </h2>
                <p className="text-[11px] font-mono text-zinc-500 truncate">
                  {receipt.invoice_number}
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

          {/* 80mm White Paper Preview */}
          <div className="p-4 sm:p-5 bg-[#09090b] flex justify-center">
            <ReceiptSheet receipt={receipt} company={company} />
          </div>

          {/* Actions */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 border-t border-[#27272a]">
            <button
              type="button"
              id="thermal-receipt-print-btn"
              onClick={handlePrint}
              className="btn-secondary min-h-[40px]"
            >
              <Printer className="w-4 h-4" strokeWidth={1.6} />
              <span>Print Receipt</span>
            </button>
            <button
              type="button"
              id="thermal-receipt-new-sale-btn"
              onClick={onNewSale || onClose}
              className="btn-primary min-h-[40px]"
            >
              <Plus className="w-4 h-4" strokeWidth={1.8} />
              <span>{isReprint ? "Done" : "New Sale"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Dedicated 80mm Print Portal */}
      {createPortal(
        <div className="print-receipt-root" aria-hidden="true">
          <ReceiptSheet receipt={receipt} company={company} />
        </div>,
        document.body
      )}
    </>
  );
}
