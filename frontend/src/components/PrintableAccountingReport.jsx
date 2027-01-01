import { createPortal } from "react-dom";
import { formatCurrency, formatDate, getTaxLabels } from "../utils/format";

export function PrintableAccountingReport({ reportType, data, company }) {
  if (!data || typeof document === "undefined") return null;

  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const titles = {
    pnl: "PROFIT & LOSS STATEMENT",
    bs: "BALANCE SHEET",
    tb: "TRIAL BALANCE",
    tax: `${tax.taxName} / TAX RETURN SUMMARY`,
    aged: `AGED ${String(data.partner_type || "customer").toUpperCase()}S`,
  };

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div id="printable-accounting-sheet" className="print-invoice-sheet">
        <header className="flex justify-between items-start pb-4 border-b-2 border-slate-900">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">{company?.name || "ZOVA ERP"}</h1>
            <div className="text-xs text-slate-600 mt-0.5">
              {tax.taxIdLabel}: <span className="font-mono">{company?.gstin || "Not Set"}</span>
            </div>
          </div>
          <div className="text-right">
            <div className="text-lg font-extrabold tracking-wider text-slate-900">
              {titles[reportType] || "FINANCIAL REPORT"}
            </div>
            <div className="text-xs font-mono text-slate-600 mt-0.5">
              {data.as_of_date
                ? `As of ${fmtDate(data.as_of_date)}`
                : `${data.from_date ? fmtDate(data.from_date) : "Start"} to ${data.to_date ? fmtDate(data.to_date) : "Today"}`}
            </div>
          </div>
        </header>

        <section className="py-4 text-xs">
          {reportType === "pnl" && (
            <table className="w-full border-collapse">
              <tbody>
                <tr className="border-b border-slate-200"><td className="py-2">Sales Revenue</td><td className="py-2 text-right font-mono">{money(data.sales_revenue)}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-2">Other Income</td><td className="py-2 text-right font-mono">{money(data.other_income)}</td></tr>
                <tr className="border-b border-slate-400 font-bold bg-slate-50"><td className="py-2 px-1">Total Income</td><td className="py-2 px-1 text-right font-mono">{money(data.total_income)}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-2">Cost of Goods Sold (COGS)</td><td className="py-2 text-right font-mono">-{money(data.cogs)}</td></tr>
                <tr className="border-b border-slate-400 font-bold bg-slate-50"><td className="py-2 px-1">Gross Profit</td><td className="py-2 px-1 text-right font-mono">{money(data.gross_profit)}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-2">Operating Expenses</td><td className="py-2 text-right font-mono">-{money(data.operating_expenses)}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-2">Depreciation Expense</td><td className="py-2 text-right font-mono">-{money(data.depreciation)}</td></tr>
                <tr className="border-t-2 border-slate-900 font-extrabold text-sm"><td className="py-3">Net Profit / (Loss)</td><td className="py-3 text-right font-mono">{money(data.net_profit)}</td></tr>
              </tbody>
            </table>
          )}

          {reportType === "tb" && (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-2 px-2">Code</th>
                  <th className="py-2 px-2">Account</th>
                  <th className="py-2 px-2 text-right">Debit</th>
                  <th className="py-2 px-2 text-right">Credit</th>
                  <th className="py-2 px-2 text-right">Closing</th>
                </tr>
              </thead>
              <tbody>
                {(data.rows || []).map((r) => (
                  <tr key={r.code} className="border-b border-slate-200">
                    <td className="py-1.5 px-2 font-mono">{r.code}</td>
                    <td className="py-1.5 px-2">{r.name}</td>
                    <td className="py-1.5 px-2 text-right font-mono">{money(r.debit)}</td>
                    <td className="py-1.5 px-2 text-right font-mono">{money(r.credit)}</td>
                    <td className="py-1.5 px-2 text-right font-mono">{money(r.closing)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-900 font-extrabold bg-slate-50">
                  <td colSpan={2} className="py-2 px-2">Totals</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.total_debit)}</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.total_credit)}</td>
                  <td className="py-2 px-2 text-right font-mono">{data.is_balanced ? "BALANCED" : "DIFF"}</td>
                </tr>
              </tbody>
            </table>
          )}

          {reportType === "bs" && (
            <div className="space-y-4">
              <div>
                <h3 className="font-bold border-b border-slate-900 pb-1 mb-1">Assets</h3>
                <table className="w-full">
                  <tbody>
                    {(data.assets || []).map((a) => (
                      <tr key={a.code} className="border-b border-slate-200"><td className="py-1">{a.code} — {a.name}</td><td className="py-1 text-right font-mono">{money(a.balance)}</td></tr>
                    ))}
                    <tr className="font-extrabold border-t border-slate-900"><td className="py-2">Total Assets</td><td className="py-2 text-right font-mono">{money(data.total_assets)}</td></tr>
                  </tbody>
                </table>
              </div>
              <div>
                <h3 className="font-bold border-b border-slate-900 pb-1 mb-1">Liabilities & Equity</h3>
                <table className="w-full">
                  <tbody>
                    {[...(data.liabilities || []), ...(data.equity || [])].map((l) => (
                      <tr key={l.code} className="border-b border-slate-200"><td className="py-1">{l.code} — {l.name}</td><td className="py-1 text-right font-mono">{money(l.balance)}</td></tr>
                    ))}
                    <tr className="font-extrabold border-t border-slate-900"><td className="py-2">Total Liabilities & Equity</td><td className="py-2 text-right font-mono">{money(data.liabilities_and_equity)}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {reportType === "tax" && (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-2 px-2">Section</th>
                  <th className="py-2 px-2 text-right">Taxable</th>
                  <th className="py-2 px-2 text-right">CGST</th>
                  <th className="py-2 px-2 text-right">SGST</th>
                  <th className="py-2 px-2 text-right">IGST / Tax</th>
                  <th className="py-2 px-2 text-right">Total Tax</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-slate-200">
                  <td className="py-2 px-2 font-semibold">Output Tax (Sales / GSTR-1)</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.output_tax?.taxable)}</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.output_tax?.cgst)}</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.output_tax?.sgst)}</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.output_tax?.igst)}</td>
                  <td className="py-2 px-2 text-right font-mono font-bold">{money(data.output_tax?.total)}</td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-2 px-2 font-semibold">Input Tax Credit (GSTR-2)</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.input_tax_credit?.taxable)}</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.input_tax_credit?.cgst)}</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.input_tax_credit?.sgst)}</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.input_tax_credit?.igst)}</td>
                  <td className="py-2 px-2 text-right font-mono font-bold">{money(data.input_tax_credit?.total)}</td>
                </tr>
                <tr className="border-t-2 border-slate-900 font-extrabold text-sm">
                  <td colSpan={5} className="py-3 px-2">Net Tax Payable</td>
                  <td className="py-3 px-2 text-right font-mono">{money(data.net_tax_payable)}</td>
                </tr>
              </tbody>
            </table>
          )}

          {reportType === "aged" && (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-2 px-2">Partner</th>
                  <th className="py-2 px-2 text-right">Current</th>
                  <th className="py-2 px-2 text-right">1–30d</th>
                  <th className="py-2 px-2 text-right">31–60d</th>
                  <th className="py-2 px-2 text-right">61–90d</th>
                  <th className="py-2 px-2 text-right">90+d</th>
                  <th className="py-2 px-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {(data.rows || []).map((r) => (
                  <tr key={r.partner_id} className="border-b border-slate-200">
                    <td className="py-1.5 px-2 font-medium">{r.name}</td>
                    <td className="py-1.5 px-2 text-right font-mono">{money(r.current)}</td>
                    <td className="py-1.5 px-2 text-right font-mono">{money(r.days_1_30)}</td>
                    <td className="py-1.5 px-2 text-right font-mono">{money(r.days_31_60)}</td>
                    <td className="py-1.5 px-2 text-right font-mono">{money(r.days_61_90)}</td>
                    <td className="py-1.5 px-2 text-right font-mono">{money(r.days_90_plus)}</td>
                    <td className="py-1.5 px-2 text-right font-mono font-bold">{money(r.total)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-900 font-extrabold">
                  <td colSpan={6} className="py-2 px-2">Grand Total</td>
                  <td className="py-2 px-2 text-right font-mono">{money(data.grand_total)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </section>

        <footer className="mt-8 pt-3 border-t border-slate-300 text-[10px] text-slate-500 flex justify-between">
          <span>Generated by ZOVA ERP Accounting</span>
          <span>Confidential Financial Statement</span>
        </footer>
      </div>
    </div>,
    document.body
  );
}
