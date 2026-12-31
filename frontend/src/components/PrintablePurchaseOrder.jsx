import { createPortal } from "react-dom";
import { formatCurrency, formatDate, formatQty, getTaxLabels } from "../utils/format";

export function PrintablePurchaseOrder({ order, company }) {
  if (!order || typeof document === "undefined") return null;

  const tax = getTaxLabels(company);
  const currency = order.currency_code || tax.currencyCode;
  const money = (v) => formatCurrency(v, currency);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const isRfq = ["rfq", "sent", "pending_approval"].includes(order.status);
  const docTitle = isRfq ? "REQUEST FOR QUOTATION" : "PURCHASE ORDER";
  const items = order.items || [];

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div id="printable-po-sheet" className="print-invoice-sheet">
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
              {order.po_number}
            </div>
            <div className="mt-1.5 inline-block border border-slate-400 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-800">
              {String(order.status || "").replace(/_/g, " ")}
            </div>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-6 py-4 border-b border-slate-300 text-xs">
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Vendor / Supplier
            </div>
            <div className="text-sm font-bold text-slate-900">{order.supplier_name}</div>
            {order.supplier_gstin && (
              <div className="text-slate-700 font-mono">
                {tax.taxIdLabel}: {order.supplier_gstin}
              </div>
            )}
            {order.supplier_email && <div className="text-slate-600">{order.supplier_email}</div>}
            {order.supplier_phone && <div className="text-slate-600 font-mono">{order.supplier_phone}</div>}
          </div>

          <div className="border border-slate-300 rounded-md p-3 bg-slate-50/70 space-y-1">
            <div className="flex justify-between">
              <span className="font-semibold text-slate-600">Date:</span>
              <span className="font-mono">{fmtDate(order.created_at)}</span>
            </div>
            {order.agreement_number && (
              <div className="flex justify-between">
                <span className="font-semibold text-slate-600">Agreement Ref:</span>
                <span className="font-mono">{order.agreement_number}</span>
              </div>
            )}
            {order.expected_delivery_date && (
              <div className="flex justify-between">
                <span className="font-semibold text-slate-600">Expected Delivery:</span>
                <span className="font-mono">{fmtDate(order.expected_delivery_date)}</span>
              </div>
            )}
            {order.payment_terms && (
              <div className="flex justify-between">
                <span className="font-semibold text-slate-600">Payment Terms:</span>
                <span>{order.payment_terms}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="font-semibold text-slate-600">Currency:</span>
              <span className="font-mono">{currency}</span>
            </div>
          </div>
        </section>

        {order.is_dropship && (
          <section className="my-3 border border-slate-400 rounded-md p-3 bg-slate-50 text-xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
              Dropship — Deliver Directly To Customer
            </div>
            {order.customer_name && (
              <div className="font-bold text-slate-900 mt-0.5">{order.customer_name}</div>
            )}
            {order.dropship_address && (
              <div className="text-slate-700 whitespace-pre-line mt-0.5">
                {order.dropship_address}
              </div>
            )}
          </section>
        )}

        <section className="py-4">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 border-y border-slate-400 text-left text-[10px] uppercase tracking-wider text-slate-700">
                <th className="py-2 px-2">Item / Description</th>
                <th className="py-2 px-2 text-right">Qty</th>
                <th className="py-2 px-2 text-right">Unit Price</th>
                <th className="py-2 px-2 text-right">Tax %</th>
                <th className="py-2 px-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map((item, idx) => (
                <tr key={`${item.product_id}-${idx}`}>
                  <td className="py-2 px-2">
                    <div className="font-semibold text-slate-900">{item.description}</div>
                    {item.sku && <div className="text-[10px] font-mono text-slate-500">SKU: {item.sku}</div>}
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">
                    {formatQty(item.ordered_qty)}
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">
                    {money(item.unit_price)}
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">
                    {Number(item.tax_rate)}%
                  </td>
                  <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums">
                    {money(item.line_total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="grid grid-cols-2 gap-6 pt-3 border-t border-slate-300 text-xs">
          <div className="space-y-2">
            {order.notes && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Terms & Notes
                </div>
                <p className="text-slate-700 whitespace-pre-line mt-1">{order.notes}</p>
              </div>
            )}
            {(order.approved_by_name || (order.approval_steps || []).some((s) => s.status === "approved")) && (
              <div className="inline-block border-2 border-emerald-700 text-emerald-800 rounded px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider space-y-0.5">
                <div>Approved</div>
                {(order.approval_steps || []).filter((s) => s.status === "approved").map((s, idx) => (
                  <div key={idx} className="font-mono font-semibold">
                    {s.required_role}: {s.approved_by}
                  </div>
                ))}
                {!((order.approval_steps || []).some((s) => s.status === "approved")) && order.approved_by_name && (
                  <div className="font-mono">{order.approved_by_name}</div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5 font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="font-sans text-slate-600">Subtotal</span>
              <span>{money(order.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-600">Tax Total</span>
              <span>{money(order.tax_total)}</span>
            </div>
            {Number(order.landed_cost_total) > 0 && (
              <div className="flex justify-between text-slate-700">
                <span className="font-sans">Landed Costs (Est./Alloc.)</span>
                <span>{money(order.landed_cost_total)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-bold text-slate-900 pt-2 border-t-2 border-slate-900">
              <span className="font-sans">Grand Total</span>
              <span>{money(order.grand_total)}</span>
            </div>
          </div>
        </section>

        <footer className="mt-10 pt-4 border-t border-slate-300 flex justify-between items-end text-[10px] text-slate-500">
          <div>Generated by ZOVA ERP • Procurement Document</div>
          <div className="text-right">
            <div className="border-t border-slate-400 w-40 pt-1 text-slate-700 font-semibold">
              Authorized Signatory
            </div>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
