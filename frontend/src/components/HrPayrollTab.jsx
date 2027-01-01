import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, Loader2, Play, Printer, Wallet } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { PrintablePayslip } from "./PrintablePayslip";
import { formatCurrency, getTaxLabels } from "../utils/format";
import { downloadElementAsPdf, sanitizeFilename } from "../utils/pdfExport";

const RUN_STYLE = {
  draft: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  confirmed: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  paid: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
};

export function HrPayrollTab() {
  const { company, canManageHr, canManageAccounting } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const { showToast } = useToast();

  const [runs, setRuns] = useState([]);
  const [slips, setSlips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [runOpen, setRunOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [printSlip, setPrintSlip] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rRes, sRes] = await Promise.allSettled([api.listPayrollRuns(), api.listPayslips()]);
      if (rRes.status === "fulfilled") setRuns(Array.isArray(rRes.value) ? rRes.value : []);
      if (sRes.status === "fulfilled") setSlips(Array.isArray(sRes.value) ? sRes.value : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleRun = async (e) => {
    e.preventDefault();
    setRunning(true);
    try {
      await api.createPayrollRun({ month });
      showToast(`Payroll run generated for ${month}`, "success");
      setRunOpen(false);
      load();
    } catch (err) {
      showToast(err.message || "Payroll run failed", "error");
    } finally {
      setRunning(false);
    }
  };

  const handleState = async (runId, status) => {
    try {
      const res = await api.updatePayrollRunState(runId, status);
      showToast(
        status === "paid" && res.je_number
          ? `Payroll paid & posted JE ${res.je_number}`
          : `Payroll marked ${status}`,
        "success"
      );
      load();
    } catch (err) {
      showToast(err.message || "Failed to update payroll status", "error");
    }
  };

  const handlePdf = (slip) => {
    setPrintSlip(slip);
    window.setTimeout(async () => {
      try {
        const el = document.getElementById("printable-payslip-sheet");
        await downloadElementAsPdf(el, `${sanitizeFilename(slip.payslip_number)}.pdf`);
        showToast(`Downloaded ${slip.payslip_number}.pdf`, "success");
      } catch (err) {
        showToast(err.message || "PDF export failed", "error");
      }
    }, 120);
  };

  if (loading) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wallet className="w-4 h-4 text-emerald-400" strokeWidth={1.6} />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Monthly Payroll Runs & Payslips</h3>
            <p className="text-xs text-zinc-400">Auto-computes LWP, OT, approved claims, and posts Dr 5300 / Cr 1010 on payout.</p>
          </div>
        </div>
        {(canManageHr || canManageAccounting) && (
          <button type="button" onClick={() => setRunOpen(true)} className="btn-primary text-xs min-h-[38px]">
            <Play className="w-3.5 h-3.5" /> Run Monthly Payroll
          </button>
        )}
      </div>

      {runs.length > 0 && (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[640px]">
            <thead className="table-head"><tr><th className="py-2 px-3 text-left">Month</th><th className="py-2 px-3 text-right">Staff</th><th className="py-2 px-3 text-right">Gross</th><th className="py-2 px-3 text-right">Deductions</th><th className="py-2 px-3 text-right">Net Pay</th><th className="py-2 px-3 text-left">Status</th><th className="py-2 px-3 text-right">Action</th></tr></thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="table-row">
                  <td className="py-2 px-3 font-mono font-semibold text-zinc-100">{r.month}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{r.employee_count}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{money(r.total_gross)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-rose-400">{money(r.total_deductions)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-emerald-400">{money(r.total_net)}</td>
                  <td className="py-2 px-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium capitalize border ${RUN_STYLE[r.status] || RUN_STYLE.draft}`}>
                      {r.status}{r.je_number ? ` • ${r.je_number}` : ""}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right">
                    {(canManageHr || canManageAccounting) && r.status === "draft" && (
                      <button type="button" onClick={() => handleState(r.id, "confirmed")} className="btn-secondary py-1 px-2 text-[11px]">Confirm</button>
                    )}
                    {(canManageHr || canManageAccounting) && r.status === "confirmed" && (
                      <button type="button" onClick={() => handleState(r.id, "paid")} className="btn-primary py-1 px-2 text-[11px]">
                        <CheckCircle2 className="w-3 h-3" /> Mark Paid
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="surface-panel p-4 space-y-3">
        <h3 className="text-sm font-semibold text-zinc-100">Generated Payslips</h3>
        {slips.length === 0 ? (
          <p className="text-xs text-zinc-500 py-5 text-center">No payslips generated yet.</p>
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs min-w-[640px]">
              <thead className="table-head"><tr><th className="py-2 px-3 text-left">Payslip #</th><th className="py-2 px-3 text-left">Employee</th><th className="py-2 px-3 text-left">Month</th><th className="py-2 px-3 text-right">Paid Days</th><th className="py-2 px-3 text-right">Net Pay</th><th className="py-2 px-3 text-right">PDF</th></tr></thead>
              <tbody>
                {slips.map((s) => (
                  <tr key={s.id} className="table-row">
                    <td className="py-2 px-3 font-mono text-zinc-100">{s.payslip_number}</td>
                    <td className="py-2 px-3 font-medium text-zinc-200">{s.employee_name}</td>
                    <td className="py-2 px-3 font-mono text-zinc-400">{s.month}</td>
                    <td className="py-2 px-3 text-right font-mono">{s.paid_days}/{s.days_in_month}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-emerald-400">{money(s.net_pay)}</td>
                    <td className="py-2 px-3 text-right">
                      <div className="inline-flex gap-1">
                        <button type="button" onClick={() => { setPrintSlip(s); window.setTimeout(() => window.print(), 80); }} className="btn-secondary py-1 px-2" title="Print Payslip"><Printer className="w-3 h-3" /></button>
                        <button type="button" onClick={() => handlePdf(s)} className="btn-secondary py-1 px-2" title="Download PDF"><Download className="w-3 h-3" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={runOpen} onClose={() => setRunOpen(false)} title="Run Monthly Payroll">
        <form onSubmit={handleRun} className="space-y-4">
          <div>
            <label className="label-text">Payroll Month *</label>
            <input type="month" required value={month} onChange={(e) => setMonth(e.target.value)} className="input-field font-mono" />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setRunOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={running} className="btn-primary">{running && <Loader2 className="w-4 h-4 animate-spin" />} Generate Payslips</button>
          </div>
        </form>
      </Modal>

      <PrintablePayslip payslip={printSlip} company={company} />
    </div>
  );
}
