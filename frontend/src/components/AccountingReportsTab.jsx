import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, Printer } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { ListSkeleton } from "./Skeleton";
import { PrintableAccountingReport } from "./PrintableAccountingReport";
import { formatCurrency, getTaxLabels } from "../utils/format";
import { downloadElementAsPdf } from "../utils/pdfExport";

const SUB_TABS = [
  { key: "pnl", label: "Profit & Loss" },
  { key: "bs", label: "Balance Sheet" },
  { key: "tb", label: "Trial Balance" },
  { key: "cf", label: "Cash Flow" },
  { key: "aged", label: "Aged AR / AP" },
  { key: "tax", label: "GST / Tax Return" },
];

export function AccountingReportsTab() {
  const { company } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const { showToast } = useToast();

  const [subTab, setSubTab] = useState("pnl");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [partnerType, setPartnerType] = useState("customer");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const range = {};
      if (fromDate) range.from_date = fromDate;
      if (toDate) range.to_date = toDate;
      let res = null;
      if (subTab === "pnl") res = await api.getProfitLoss(range);
      else if (subTab === "bs") res = await api.getBalanceSheet(toDate ? { as_of_date: toDate } : undefined);
      else if (subTab === "tb") res = await api.getTrialBalance(range);
      else if (subTab === "cf") res = await api.getCashFlow(range);
      else if (subTab === "aged") res = await api.getAgedPartners({ partner_type: partnerType, as_of_date: toDate || undefined });
      else if (subTab === "tax") res = await api.getTaxSummary(range);
      setData(res);
    } catch (err) {
      showToast(err.message || "Failed to load report", "error");
    } finally {
      setLoading(false);
    }
  }, [subTab, fromDate, toDate, partnerType, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const handlePdf = async () => {
    setExporting(true);
    try {
      const el = document.getElementById("printable-accounting-sheet");
      await downloadElementAsPdf(el, `ZOVA-${subTab.toUpperCase()}-Report.pdf`);
      showToast("PDF downloaded", "success");
    } catch (err) {
      showToast(err.message || "PDF export failed", "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] overflow-x-auto">
          {SUB_TABS.map((t) => (
            <button key={t.key} type="button" onClick={() => setSubTab(t.key)} className={`px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap ${subTab === t.key ? "bg-[#27272a] text-zinc-100 border border-zinc-700" : "text-zinc-400 hover:text-zinc-200 border border-transparent"}`}>
              {t.label}
            </button>
          ))}
        </div>
        {subTab !== "cf" && (
          <div className="flex gap-1.5">
            <button type="button" onClick={() => window.print()} className="btn-secondary text-xs py-1.5"><Printer className="w-3.5 h-3.5" /> Print</button>
            <button type="button" disabled={exporting} onClick={handlePdf} className="btn-secondary text-xs py-1.5">
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} PDF
            </button>
          </div>
        )}
      </div>

      <div className="surface-panel p-3.5 flex flex-wrap items-center gap-3 text-xs">
        {subTab !== "bs" && subTab !== "aged" && (
          <label className="flex items-center gap-1.5 text-zinc-400">From <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="input-field py-1.5 text-xs font-mono w-auto" /></label>
        )}
        <label className="flex items-center gap-1.5 text-zinc-400">{subTab === "bs" || subTab === "aged" ? "As of" : "To"} <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="input-field py-1.5 text-xs font-mono w-auto" /></label>
        {subTab === "aged" && (
          <select value={partnerType} onChange={(e) => setPartnerType(e.target.value)} className="input-field py-1.5 text-xs w-auto">
            <option value="customer">Aged Receivables (Customers)</option>
            <option value="supplier">Aged Payables (Suppliers)</option>
          </select>
        )}
      </div>

      {loading || !data ? (
        <ListSkeleton rows={4} />
      ) : subTab === "pnl" ? (
        <div className="surface-panel p-5 space-y-2 text-xs">
          <div className="flex justify-between py-2 border-b border-[#27272a]"><span>Sales Revenue</span><span className="font-mono tabular-nums">{money(data.sales_revenue)}</span></div>
          <div className="flex justify-between py-2 border-b border-[#27272a]"><span>Other Income</span><span className="font-mono tabular-nums">{money(data.other_income)}</span></div>
          <div className="flex justify-between py-2 font-semibold text-zinc-100 bg-[#18181b] px-2 rounded"><span>Total Income</span><span className="font-mono tabular-nums">{money(data.total_income)}</span></div>
          <div className="flex justify-between py-2 border-b border-[#27272a] text-rose-400"><span>Cost of Goods Sold (COGS)</span><span className="font-mono tabular-nums">-{money(data.cogs)}</span></div>
          <div className="flex justify-between py-2 font-semibold text-sky-400 bg-[#18181b] px-2 rounded"><span>Gross Profit</span><span className="font-mono tabular-nums">{money(data.gross_profit)}</span></div>
          <div className="flex justify-between py-2 border-b border-[#27272a] text-rose-400"><span>Operating Expenses</span><span className="font-mono tabular-nums">-{money(data.operating_expenses)}</span></div>
          <div className="flex justify-between py-2 border-b border-[#27272a] text-rose-400"><span>Depreciation</span><span className="font-mono tabular-nums">-{money(data.depreciation)}</span></div>
          <div className={`flex justify-between py-3 text-sm font-bold border-t border-zinc-600 ${data.net_profit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            <span>Net Profit / (Loss)</span><span className="font-mono tabular-nums">{money(data.net_profit)}</span>
          </div>
        </div>
      ) : subTab === "bs" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="surface-panel p-4 space-y-2">
            <h4 className="font-semibold text-sm text-zinc-100 border-b border-[#27272a] pb-2">Assets</h4>
            {(data.assets || []).map((a) => (
              <div key={a.code} className="flex justify-between py-1 border-b border-[#27272a]/60"><span>{a.code} — {a.name}</span><span className="font-mono tabular-nums">{money(a.balance)}</span></div>
            ))}
            <div className="flex justify-between pt-2 font-bold text-zinc-100"><span>Total Assets</span><span className="font-mono tabular-nums">{money(data.total_assets)}</span></div>
          </div>
          <div className="surface-panel p-4 space-y-2">
            <h4 className="font-semibold text-sm text-zinc-100 border-b border-[#27272a] pb-2">Liabilities & Equity</h4>
            {[...(data.liabilities || []), ...(data.equity || [])].map((l) => (
              <div key={l.code} className="flex justify-between py-1 border-b border-[#27272a]/60"><span>{l.code} — {l.name}</span><span className="font-mono tabular-nums">{money(l.balance)}</span></div>
            ))}
            <div className="flex justify-between pt-2 font-bold text-zinc-100">
              <span>Total L + E {data.is_balanced ? "(Balanced)" : ""}</span>
              <span className="font-mono tabular-nums">{money(data.liabilities_and_equity)}</span>
            </div>
          </div>
        </div>
      ) : subTab === "tb" ? (
        <div className="table-shell overflow-x-auto">
          <table className="w-full min-w-[480px] text-xs">
            <thead className="table-head"><tr><th className="py-2 px-3 text-left">Code</th><th className="py-2 px-3 text-left">Account</th><th className="py-2 px-3 text-right">Debit</th><th className="py-2 px-3 text-right">Credit</th><th className="py-2 px-3 text-right">Closing</th></tr></thead>
            <tbody>
              {(data.rows || []).map((r) => (
                <tr key={r.code} className="table-row"><td className="py-2 px-3 font-mono">{r.code}</td><td className="py-2 px-3">{r.name}</td><td className="py-2 px-3 text-right font-mono tabular-nums">{money(r.debit)}</td><td className="py-2 px-3 text-right font-mono tabular-nums">{money(r.credit)}</td><td className="py-2 px-3 text-right font-mono tabular-nums">{money(r.closing)}</td></tr>
              ))}
              <tr className="font-bold bg-[#18181b]"><td colSpan={2} className="py-2 px-3">Totals ({data.is_balanced ? "Balanced" : "Diff"})</td><td className="py-2 px-3 text-right font-mono tabular-nums">{money(data.total_debit)}</td><td className="py-2 px-3 text-right font-mono tabular-nums">{money(data.total_credit)}</td><td /></tr>
            </tbody>
          </table>
        </div>
      ) : subTab === "cf" ? (
        <div className="surface-panel p-5 space-y-2 text-xs">
          <div className="flex justify-between py-2 border-b border-[#27272a]"><span>Operating Inflows</span><span className="font-mono text-emerald-400 tabular-nums">+{money(data.operating_inflows)}</span></div>
          <div className="flex justify-between py-2 border-b border-[#27272a]"><span>Operating Outflows</span><span className="font-mono text-rose-400 tabular-nums">-{money(data.operating_outflows)}</span></div>
          <div className="flex justify-between py-2 font-semibold bg-[#18181b] px-2 rounded"><span>Net Operating Cash</span><span className="font-mono tabular-nums">{money(data.operating_net)}</span></div>
          <div className="flex justify-between py-2 border-b border-[#27272a]"><span>Investing Activities</span><span className="font-mono tabular-nums">{money(data.investing_net)}</span></div>
          <div className="flex justify-between py-2 border-b border-[#27272a]"><span>Financing Activities</span><span className="font-mono tabular-nums">{money(data.financing_net)}</span></div>
          <div className="flex justify-between py-3 text-sm font-bold border-t border-zinc-600"><span>Net Cash Change</span><span className="font-mono tabular-nums">{money(data.net_cash_change)}</span></div>
        </div>
      ) : subTab === "tax" ? (
        <div className="table-shell overflow-x-auto">
          <table className="w-full min-w-[480px] text-xs">
            <thead className="table-head"><tr><th className="py-2 px-3 text-left">Section</th><th className="py-2 px-3 text-right">Taxable</th><th className="py-2 px-3 text-right">CGST</th><th className="py-2 px-3 text-right">SGST</th><th className="py-2 px-3 text-right">IGST / Tax</th><th className="py-2 px-3 text-right">Total</th></tr></thead>
            <tbody>
              <tr className="table-row"><td className="py-2.5 px-3 font-semibold">Output Tax (GSTR-1)</td><td className="py-2.5 px-3 text-right font-mono tabular-nums">{money(data.output_tax?.taxable)}</td><td className="py-2.5 px-3 text-right font-mono tabular-nums">{money(data.output_tax?.cgst)}</td><td className="py-2.5 px-3 text-right font-mono tabular-nums">{money(data.output_tax?.sgst)}</td><td className="py-2.5 px-3 text-right font-mono tabular-nums">{money(data.output_tax?.igst)}</td><td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">{money(data.output_tax?.total)}</td></tr>
              <tr className="table-row"><td className="py-2.5 px-3 font-semibold">Input Tax Credit (GSTR-2)</td><td className="py-2.5 px-3 text-right font-mono tabular-nums">{money(data.input_tax_credit?.taxable)}</td><td className="py-2.5 px-3 text-right font-mono tabular-nums">{money(data.input_tax_credit?.cgst)}</td><td className="py-2.5 px-3 text-right font-mono tabular-nums">{money(data.input_tax_credit?.sgst)}</td><td className="py-2.5 px-3 text-right font-mono tabular-nums">{money(data.input_tax_credit?.igst)}</td><td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">{money(data.input_tax_credit?.total)}</td></tr>
              <tr className="font-bold bg-[#18181b] text-sm"><td colSpan={5} className="py-3 px-3">Net Tax Payable</td><td className="py-3 px-3 text-right font-mono text-emerald-400 tabular-nums">{money(data.net_tax_payable)}</td></tr>
            </tbody>
          </table>
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[640px]">
            <thead className="table-head"><tr><th className="py-2 px-3 text-left">Partner</th><th className="py-2 px-3 text-right">Current</th><th className="py-2 px-3 text-right">1–30d</th><th className="py-2 px-3 text-right">31–60d</th><th className="py-2 px-3 text-right">61–90d</th><th className="py-2 px-3 text-right">90+d</th><th className="py-2 px-3 text-right">Total</th></tr></thead>
            <tbody>
              {(data.rows || []).map((r) => (
                <tr key={r.partner_id} className="table-row"><td className="py-2 px-3 font-medium text-zinc-200">{r.name}</td><td className="py-2 px-3 text-right font-mono tabular-nums">{money(r.current)}</td><td className="py-2 px-3 text-right font-mono tabular-nums">{money(r.days_1_30)}</td><td className="py-2 px-3 text-right font-mono tabular-nums text-amber-400">{money(r.days_31_60)}</td><td className="py-2 px-3 text-right font-mono tabular-nums text-orange-400">{money(r.days_61_90)}</td><td className="py-2 px-3 text-right font-mono tabular-nums text-rose-400">{money(r.days_90_plus)}</td><td className="py-2 px-3 text-right font-mono font-bold tabular-nums">{money(r.total)}</td></tr>
              ))}
              {(!data.rows || data.rows.length === 0) && <tr><td colSpan={7} className="py-5 text-center text-zinc-500">No open balances.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {subTab !== "cf" && <PrintableAccountingReport reportType={subTab} data={data} company={company} />}
    </div>
  );
}
