import { createPortal } from "react-dom";
import { formatCurrency, formatDate, getTaxLabels } from "../utils/format";

const ENTRY_TYPE_LABELS = {
  opening: "Opening",
  invoice: "Invoice",
  payment: "Payment",
  purchase_bill: "Purchase Bill",
  payment_out: "Paid",
};

export function PrintableStatement({ statement, company }) {
  if (!statement || typeof document === "undefined") return null;

  const taxLabels = getTaxLabels(company);
  const { currencyCode, dateFormat, taxIdLabel } = taxLabels;
  const money = (v) => formatCurrency(v, currencyCode);
  const isCustomer = statement.partner_type === "customer";
  const partner = statement.partner || {};
  const ageing = statement.ageing || {};
  const entries = statement.entries || [];

  const totalNet = isCustomer ? statement.net_balance_due : statement.net_payable;

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div
        id="printable-statement-sheet"
        className="print-invoice-sheet print-statement-sheet"
      >
        {/* Header */}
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
                <span className="font-semibold text-slate-900">{taxIdLabel}:</span>{" "}
                <span className="font-mono">{company?.gstin || "Not Set"}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900">Currency:</span>{" "}
                <span className="font-mono">{currencyCode}</span>
              </div>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-xl font-extrabold tracking-wider text-slate-900 uppercase">
              Statement of Account
            </div>
            <div className="text-[11px] uppercase tracking-wider text-slate-600 mt-0.5">
              {isCustomer ? "Customer Receivable Ledger" : "Supplier Payable Ledger"}
            </div>
            <div className="text-[11px] font-mono text-slate-700 mt-1.5">
              Period:{" "}
              {statement.from_date ? formatDate(statement.from_date, dateFormat) : "All time"}{" "}
              to {statement.to_date ? formatDate(statement.to_date, dateFormat) : "Today"}
            </div>
          </div>
        </header>

        {/* Partner Info & Summary */}
        <section className="grid grid-cols-2 gap-6 py-4 border-b border-slate-300 text-xs">
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              {isCustomer ? "Customer Account" : "Supplier Account"}
            </div>
            <div className="text-sm font-bold text-slate-900">{partner.name || "—"}</div>
            {partner.address && (
              <div className="text-slate-700 whitespace-pre-line">{partner.address}</div>
            )}
            <div className="text-slate-700">
              <span className="font-semibold text-slate-900">{taxIdLabel}:</span>{" "}
              <span className="font-mono">{partner.gstin || "Unregistered"}</span>
            </div>
            {(partner.phone || partner.email) && (
              <div className="text-slate-600 font-mono text-[11px]">
                {[partner.phone, partner.email].filter(Boolean).join(" | ")}
              </div>
            )}
          </div>

          <div className="border border-slate-300 rounded-md p-3 bg-slate-50/70 space-y-1.5 font-mono">
            <div className="flex justify-between">
              <span className="font-sans font-semibold text-slate-600">
                {isCustomer ? "Total Invoiced" : "Total Billed"}
              </span>
              <span className="tabular-nums text-slate-900">
                {money(isCustomer ? statement.total_invoiced : statement.total_billed)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans font-semibold text-slate-600">Total Paid</span>
              <span className="tabular-nums text-slate-900">{money(statement.total_paid)}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans font-semibold text-slate-600">Opening Balance</span>
              <span className="tabular-nums text-slate-900">
                {money(statement.opening_balance)}
              </span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-slate-300 text-sm font-extrabold text-slate-900">
              <span className="font-sans">
                {isCustomer ? "Net Balance Due" : "Net Payable"}
              </span>
              <span className="tabular-nums">{money(totalNet)}</span>
            </div>
          </div>
        </section>

        {/* Ageing Summary */}
        <section className="py-3 border-b border-slate-300">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
            Ageing Summary
          </div>
          <div className="grid grid-cols-4 gap-2 text-center text-xs font-mono">
            {[
              ["0–30 Days", ageing.days_0_30],
              ["31–60 Days", ageing.days_31_60],
              ["61–90 Days", ageing.days_61_90],
              ["90+ Days", ageing.days_90_plus],
            ].map(([label, val]) => (
              <div key={label} className="border border-slate-300 rounded p-2 bg-slate-50/50">
                <div className="font-sans text-[10px] text-slate-600">{label}</div>
                <div className="font-bold text-slate-900 mt-0.5 tabular-nums">
                  {money(val)}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Transactions Table */}
        <section className="py-4">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-y border-slate-400">
                <th className="py-2 px-2 text-left font-bold border-r border-slate-300 w-24">
                  Date
                </th>
                <th className="py-2 px-2 text-left font-bold border-r border-slate-300 w-28">
                  Ref #
                </th>
                <th className="py-2 px-2 text-left font-bold border-r border-slate-300 w-24">
                  Type
                </th>
                <th className="py-2 px-2 text-left font-bold border-r border-slate-300">
                  Description
                </th>
                <th className="py-2 px-2 text-right font-bold border-r border-slate-300 w-24">
                  Debit
                </th>
                <th className="py-2 px-2 text-right font-bold border-r border-slate-300 w-24">
                  Credit
                </th>
                <th className="py-2 px-2 text-right font-bold w-28">Balance</th>
              </tr>
            </thead>
            <tbody>
              {entries.length === 0 ? (
                <tr className="border-b border-slate-300">
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No transactions recorded for this period.
                  </td>
                </tr>
              ) : (
                entries.map((row) => (
                  <tr key={row.id} className="border-b border-slate-300 align-top">
                    <td className="py-2 px-2 font-mono border-r border-slate-200 whitespace-nowrap">
                      {formatDate(row.date, dateFormat)}
                    </td>
                    <td className="py-2 px-2 font-mono border-r border-slate-200 whitespace-nowrap">
                      {row.ref_number}
                    </td>
                    <td className="py-2 px-2 border-r border-slate-200 whitespace-nowrap">
                      {ENTRY_TYPE_LABELS[row.entry_type] || row.entry_type}
                    </td>
                    <td className="py-2 px-2 border-r border-slate-200 text-slate-800">
                      {row.description}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums border-r border-slate-200">
                      {row.debit > 0 ? money(row.debit) : "—"}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums border-r border-slate-200">
                      {row.credit > 0 ? money(row.credit) : "—"}
                    </td>
                    <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {money(row.running_balance)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 border-t-2 border-slate-900 font-mono text-[11px] font-bold">
                <td colSpan={4} className="py-2 px-2 text-right font-sans uppercase tracking-wider">
                  Period Totals / Closing Balance
                </td>
                <td className="py-2 px-2 text-right tabular-nums">
                  {money(statement.period_debit)}
                </td>
                <td className="py-2 px-2 text-right tabular-nums">
                  {money(statement.period_credit)}
                </td>
                <td className="py-2 px-2 text-right tabular-nums text-slate-900">
                  {money(statement.closing_balance)}
                </td>
              </tr>
            </tfoot>
          </table>
        </section>

        {/* Footer */}
        <footer className="flex justify-between items-end pt-8 text-xs gap-6">
          <div className="space-y-1 text-[11px] text-slate-500 max-w-md">
            {company?.invoice_footer && (
              <p className="text-slate-700 whitespace-pre-line font-medium">
                {company.invoice_footer}
              </p>
            )}
            <div>Computer-generated Statement of Account • Powered by ZOVA ERP</div>
          </div>
          <div className="text-right min-w-[200px] shrink-0">
            <div className="font-bold text-slate-900">For {company?.name || "Company"}</div>
            <div className="h-10" />
            <div className="border-t border-slate-400 pt-1 text-[11px] font-semibold text-slate-700">
              Authorized Signatory
            </div>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
