import { createPortal } from "react-dom";
import { formatCurrency, formatDate } from "../utils/format";

export function PrintableSubscriptionInvoice({ invoice, company }) {
  if (!invoice || typeof document === "undefined") return null;

  const currency = invoice.currency || "INR";
  const money = (v) => formatCurrency(v, currency);
  const fmtDate = (v) => formatDate(v, company?.date_format || "DD/MM/YYYY");

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div id="printable-sub-invoice-sheet" className="print-invoice-sheet">
        <header className="flex justify-between items-start pb-4 border-b-2 border-slate-900">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">ZOVA ERP</h1>
            <div className="text-xs text-slate-600 mt-0.5">Global Cloud ERP & Financial Operations</div>
          </div>
          <div className="text-right">
            <div className="text-lg font-extrabold tracking-wider text-slate-900">SUBSCRIPTION INVOICE</div>
            <div className="font-mono text-sm font-bold text-slate-800 mt-0.5">{invoice.invoice_number}</div>
            <div className="mt-1 inline-block border border-emerald-700 bg-emerald-50 text-emerald-800 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider">
              PAID
            </div>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-6 py-4 border-b border-slate-300 text-xs">
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Billed To</div>
            <div className="text-sm font-bold text-slate-900">{company?.name || "Workspace"}</div>
            {company?.gstin && (
              <div className="font-mono text-slate-700">{company?.tax_id_label || "GSTIN"}: {company.gstin}</div>
            )}
            {company?.country_code && <div className="text-slate-600">Country: {company.country_code}</div>}
          </div>
          <div className="border border-slate-300 rounded p-2.5 bg-slate-50 space-y-1">
            <div className="flex justify-between"><span className="text-slate-500">Issued:</span><span className="font-mono">{fmtDate(invoice.issued_at)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Period:</span><span className="font-mono">{fmtDate(invoice.period_start)} → {fmtDate(invoice.period_end)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Gateway:</span><span className="capitalize font-medium">{invoice.provider || "—"} ({invoice.mode === "sandbox_demo" ? "Sandbox" : "Live"})</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Payment ID:</span><span className="font-mono text-[10px]">{invoice.payment_id || "—"}</span></div>
          </div>
        </section>

        <table className="w-full text-xs border-collapse my-4">
          <thead>
            <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
              <th className="py-2 px-2 font-bold">Description</th>
              <th className="py-2 px-2 font-bold">Billing Cycle</th>
              <th className="py-2 px-2 font-bold text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-slate-200">
              <td className="py-3 px-2 font-semibold text-slate-900">
                ZOVA ERP — {invoice.plan_name || String(invoice.plan_id).toUpperCase()} Plan
              </td>
              <td className="py-3 px-2 capitalize text-slate-700">{invoice.billing_cycle}</td>
              <td className="py-3 px-2 text-right font-mono font-semibold text-slate-900">{money(invoice.subtotal)}</td>
            </tr>
          </tbody>
        </table>

        <section className="flex justify-end pt-2">
          <div className="w-72 text-xs space-y-1.5">
            <div className="flex justify-between text-slate-700"><span>Subtotal</span><span className="font-mono">{money(invoice.subtotal)}</span></div>
            <div className="flex justify-between text-slate-700">
              <span>{invoice.tax_note || "Tax"} ({invoice.tax_rate || 0}%)</span>
              <span className="font-mono">{money(invoice.tax_amount)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t-2 border-slate-900 text-sm font-extrabold text-slate-900">
              <span>Total Paid</span>
              <span className="font-mono">{money(invoice.grand_total)}</span>
            </div>
          </div>
        </section>

        <footer className="mt-10 pt-4 border-t border-slate-300 flex justify-between text-[11px] text-slate-500 break-inside-avoid print-avoid-break">
          <span>This is a computer-generated SaaS tax invoice.</span>
          <span>ZOVA ERP Billing</span>
        </footer>
      </div>
    </div>,
    document.body
  );
}
