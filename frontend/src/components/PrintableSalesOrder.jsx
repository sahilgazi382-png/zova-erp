import { createPortal } from "react-dom";
import { formatCurrency, formatDate, formatQty, getTaxLabels } from "../utils/format";

/**
 * Pure-white A4 printable sheet for:
 *  - mode="order" (Quotation / Sales Order)
 *  - mode="delivery" (Delivery Note DN-S-...)
 *  - mode="credit_note" (Credit Note CN-...)
 */
export function PrintableSalesOrder({
  order,
  company,
  mode = "order",
  deliveryNote = null,
  creditNote = null,
}) {
  if (!order || typeof document === "undefined") return null;

  const tax = getTaxLabels(company);
  const currency = order.currency_code || tax.currencyCode;
  const money = (v) => formatCurrency(v, currency);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const isQuote = ["draft", "sent", "pending_approval"].includes(order.status);
  let docTitle = isQuote ? "SALES QUOTATION" : "SALES ORDER";
  let docNumber = order.order_number;
  let docDate = order.created_at;

  if (mode === "delivery" && deliveryNote) {
    docTitle = "DELIVERY NOTE";
    docNumber = deliveryNote.dn_number;
    docDate = deliveryNote.date || order.updated_at || order.created_at;
  } else if (mode === "credit_note" && creditNote) {
    docTitle = "CREDIT NOTE";
    docNumber = creditNote.cn_number;
    docDate = creditNote.date || order.updated_at || order.created_at;
  }

  const orderItems = order.items || [];
  const deliveryItems = deliveryNote?.items || [];
  const creditItems = creditNote?.items || [];

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div id="printable-sales-sheet" className="print-invoice-sheet">
        <header className="flex justify-between items-start gap-6 pb-4 border-b-2 border-slate-900">
          <div>
            {company?.logo_url && (
              <img
                src={company.logo_url}
                alt={company?.name || "Company Logo"}
                className="max-h-12 max-w-[180px] object-contain mb-2"
              />
            )}
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              {company?.name || "Company Name"}
            </h1>
            <div className="mt-1 text-xs text-slate-700 space-y-0.5">
              <div>
                <span className="font-semibold text-slate-900">{tax.taxIdLabel}:</span>{" "}
                <span className="font-mono">{company?.gstin || "Not Set"}</span>
              </div>
              {company?.country_code && (
                <div>
                  <span className="font-semibold text-slate-900">Country:</span>{" "}
                  <span className="font-mono">{company.country_code}</span>
                </div>
              )}
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-xl font-extrabold tracking-wider text-slate-900">
              {docTitle}
            </div>
            <div className="font-mono text-sm font-bold text-slate-800 mt-1">
              {docNumber}
            </div>
            <div className="mt-1.5 inline-block border border-slate-400 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-800">
              {mode === "order"
                ? String(order.status || "").replace(/_/g, " ")
                : `Ref: ${order.order_number}`}
            </div>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-6 py-4 border-b border-slate-300 text-xs">
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Customer / Bill To
            </div>
            <div className="text-sm font-bold text-slate-900">{order.customer_name}</div>
            {order.customer_gstin && (
              <div className="text-slate-700 font-mono">
                {tax.taxIdLabel}: {order.customer_gstin}
              </div>
            )}
            {order.customer_email && <div className="text-slate-600">{order.customer_email}</div>}
            {order.customer_phone && (
              <div className="text-slate-600 font-mono">{order.customer_phone}</div>
            )}
            {order.shipping_address && (
              <div className="pt-1 text-slate-700 whitespace-pre-line">
                <span className="font-semibold text-slate-900">Ship To:</span>{" "}
                {order.shipping_address}
              </div>
            )}
          </div>

          <div className="border border-slate-300 rounded-md p-3 bg-slate-50/70 space-y-1">
            <div className="flex justify-between">
              <span className="font-semibold text-slate-600">Date:</span>
              <span className="font-mono">{fmtDate(docDate)}</span>
            </div>
            {order.validity_date && mode === "order" && (
              <div className="flex justify-between">
                <span className="font-semibold text-slate-600">Valid Until:</span>
                <span className="font-mono">{fmtDate(order.validity_date)}</span>
              </div>
            )}
            {order.expected_delivery_date && (
              <div className="flex justify-between">
                <span className="font-semibold text-slate-600">Expected Delivery:</span>
                <span className="font-mono">{fmtDate(order.expected_delivery_date)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="font-semibold text-slate-600">Payment Terms:</span>
              <span className="uppercase font-mono text-[11px]">
                {String(order.payment_terms || "immediate").replace("_", " ")}
              </span>
            </div>
            {order.salesperson_name && (
              <div className="flex justify-between">
                <span className="font-semibold text-slate-600">Salesperson:</span>
                <span>{order.salesperson_name}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="font-semibold text-slate-600">Currency:</span>
              <span className="font-mono">{currency}</span>
            </div>
          </div>
        </section>

        <section className="py-4">
          {mode === "delivery" ? (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-2 px-2 font-bold text-slate-800">#</th>
                  <th className="py-2 px-2 font-bold text-slate-800">Description</th>
                  <th className="py-2 px-2 font-bold text-slate-800">Lot / Dispatch Note</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Delivered Qty</th>
                </tr>
              </thead>
              <tbody>
                {deliveryItems.map((it, idx) => (
                  <tr key={`${it.product_id}-${idx}`} className="border-b border-slate-200">
                    <td className="py-2 px-2 font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2 px-2 font-semibold text-slate-900">{it.description}</td>
                    <td className="py-2 px-2 text-slate-600">{it.lot_note || "—"}</td>
                    <td className="py-2 px-2 font-mono text-right font-bold text-slate-900">
                      {formatQty(it.deliver_qty)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : mode === "credit_note" ? (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-2 px-2 font-bold text-slate-800">#</th>
                  <th className="py-2 px-2 font-bold text-slate-800">Item Returned</th>
                  <th className="py-2 px-2 font-bold text-slate-800">Reason</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Qty</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Rate</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Tax %</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Credit Total</th>
                </tr>
              </thead>
              <tbody>
                {creditItems.map((it, idx) => (
                  <tr key={`${it.product_id}-${idx}`} className="border-b border-slate-200">
                    <td className="py-2 px-2 font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2 px-2 font-semibold text-slate-900">{it.description}</td>
                    <td className="py-2 px-2 text-slate-600">{it.reason || creditNote?.reason || "—"}</td>
                    <td className="py-2 px-2 font-mono text-right">{formatQty(it.return_qty)}</td>
                    <td className="py-2 px-2 font-mono text-right">{money(it.unit_price)}</td>
                    <td className="py-2 px-2 font-mono text-right">{Number(it.tax_rate || 0)}%</td>
                    <td className="py-2 px-2 font-mono text-right font-bold text-slate-900">
                      {money(it.line_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-2 px-2 font-bold text-slate-800">#</th>
                  <th className="py-2 px-2 font-bold text-slate-800">Item / HSN</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Qty</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Rate</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Disc %</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Taxable</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Tax %</th>
                  <th className="py-2 px-2 font-bold text-slate-800 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {orderItems.map((it, idx) => (
                  <tr key={`${it.product_id}-${idx}`} className="border-b border-slate-200">
                    <td className="py-2 px-2 font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2 px-2">
                      <div className="font-semibold text-slate-900">{it.description}</div>
                      {it.hsn_code && (
                        <div className="font-mono text-[10px] text-slate-500">HSN: {it.hsn_code}</div>
                      )}
                    </td>
                    <td className="py-2 px-2 font-mono text-right">{formatQty(it.ordered_qty)}</td>
                    <td className="py-2 px-2 font-mono text-right">{money(it.unit_price)}</td>
                    <td className="py-2 px-2 font-mono text-right">
                      {Number(it.discount_pct || 0) > 0 ? `${it.discount_pct}%` : "—"}
                    </td>
                    <td className="py-2 px-2 font-mono text-right">{money(it.taxable_amount)}</td>
                    <td className="py-2 px-2 font-mono text-right">{Number(it.tax_rate || 0)}%</td>
                    <td className="py-2 px-2 font-mono text-right font-bold text-slate-900">
                      {money(it.line_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {mode === "order" && (
          <section className="flex justify-end pt-2 border-t border-slate-300">
            <div className="w-72 text-xs space-y-1.5">
              {Number(order.discount_total || 0) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Discount Total</span>
                  <span className="font-mono">-{money(order.discount_total)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-700">
                <span>Subtotal (Taxable)</span>
                <span className="font-mono">{money(order.subtotal)}</span>
              </div>
              {Number(order.cgst_total || 0) > 0 && (
                <div className="flex justify-between text-slate-700">
                  <span>CGST</span>
                  <span className="font-mono">{money(order.cgst_total)}</span>
                </div>
              )}
              {Number(order.sgst_total || 0) > 0 && (
                <div className="flex justify-between text-slate-700">
                  <span>SGST</span>
                  <span className="font-mono">{money(order.sgst_total)}</span>
                </div>
              )}
              {Number(order.igst_total || 0) > 0 && (
                <div className="flex justify-between text-slate-700">
                  <span>{tax.taxRegime === "gst" ? "IGST" : tax.taxLabel}</span>
                  <span className="font-mono">{money(order.igst_total)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t-2 border-slate-900 text-sm font-extrabold text-slate-900">
                <span>Grand Total</span>
                <span className="font-mono">{money(order.grand_total)}</span>
              </div>
            </div>
          </section>
        )}

        {mode === "credit_note" && creditNote && (
          <section className="flex justify-end pt-2 border-t border-slate-300">
            <div className="w-72 flex justify-between text-sm font-extrabold text-slate-900">
              <span>Total Credit Issued</span>
              <span className="font-mono">{money(creditNote.total_amount)}</span>
            </div>
          </section>
        )}

        {(order.approved_by || order.notes || deliveryNote?.note || creditNote?.reason) && (
          <section className="mt-4 pt-3 border-t border-slate-200 text-xs text-slate-700 space-y-1">
            {order.approved_by && mode === "order" && (
              <div className="inline-block border border-slate-400 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-800 mr-2">
                Approved by {order.approved_by}
              </div>
            )}
            {mode === "delivery" && deliveryNote?.note && (
              <p>
                <span className="font-semibold text-slate-900">Delivery Note:</span>{" "}
                {deliveryNote.note}
              </p>
            )}
            {mode === "credit_note" && creditNote?.reason && (
              <p>
                <span className="font-semibold text-slate-900">Reason:</span>{" "}
                {creditNote.reason}
              </p>
            )}
            {mode === "order" && order.notes && (
              <p>
                <span className="font-semibold text-slate-900">Terms / Notes:</span>{" "}
                {order.notes}
              </p>
            )}
          </section>
        )}

        <footer className="mt-10 pt-4 border-t border-slate-300 flex justify-between items-end text-[11px] text-slate-600">
          <div className="max-w-md">
            {company?.invoice_footer || "Thank you for your business."}
          </div>
          <div className="text-right">
            <div className="h-8 border-b border-slate-400 w-44 mb-1" />
            <div className="font-semibold text-slate-800">
              {mode === "delivery" ? "Receiver Signature" : "Authorized Signatory"}
            </div>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
