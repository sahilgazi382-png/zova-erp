import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, Plus, Receipt, XCircle } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, formatDate, getCurrencySymbol, getTaxLabels } from "../utils/format";

const CLAIM_STYLE = {
  pending: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  approved: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  reimbursed: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  refused: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

export function HrExpensesTab({ employees = [] }) {
  const { company, canManageHr, canManageAccounting } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [claims, setClaims] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ employee_id: "", category: "Travel", expense_date: new Date().toISOString().slice(0, 10), amount: "", description: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listHrExpenses();
      setClaims(Array.isArray(data) ? data : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.employee_id) return;
    setSaving(true);
    try {
      await api.submitHrExpense({ ...form, amount: Number(form.amount) });
      showToast("Expense claim submitted", "success");
      setOpen(false);
      setForm({ ...form, amount: "", description: "" });
      load();
    } catch (err) {
      showToast(err.message || "Failed to submit claim", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (id, action, via = null) => {
    try {
      await api.actionHrExpense(id, { action, reimburse_via: via });
      showToast(`Claim ${action}`, "success");
      load();
    } catch (err) {
      showToast(err.message || "Action failed", "error");
    }
  };

  if (loading) return <ListSkeleton rows={3} />;

  return (
    <div className="space-y-4">
      <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Receipt className="w-4 h-4 text-amber-400" strokeWidth={1.6} />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Employee Expense Claims</h3>
            <p className="text-xs text-zinc-400">Approved claims automatically flow into the next payroll run.</p>
          </div>
        </div>
        {canManageHr && (
          <button type="button" onClick={() => { setForm({ ...form, employee_id: employees[0]?.id || "" }); setOpen(true); }} className="btn-primary text-xs min-h-[38px]">
            <Plus className="w-3.5 h-3.5" /> Submit Claim
          </button>
        )}
      </div>

      {claims.length === 0 ? (
        <div className="surface-panel p-10 text-center text-xs text-zinc-500">No expense claims submitted yet.</div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[640px]">
            <thead className="table-head"><tr><th className="py-2 px-3 text-left">Employee</th><th className="py-2 px-3 text-left">Category</th><th className="py-2 px-3 text-left">Description</th><th className="py-2 px-3 text-left">Date</th><th className="py-2 px-3 text-right">Amount</th><th className="py-2 px-3 text-left">Status</th><th className="py-2 px-3 text-right">Actions</th></tr></thead>
            <tbody>
              {claims.map((c) => (
                <tr key={c.id} className="table-row">
                  <td className="py-2 px-3 font-medium text-zinc-200">{c.employee_name}</td>
                  <td className="py-2 px-3 text-zinc-300">{c.category}</td>
                  <td className="py-2 px-3 text-zinc-400 truncate max-w-[180px]">{c.description}</td>
                  <td className="py-2 px-3 font-mono text-zinc-400">{fmtDate(c.expense_date)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-zinc-100">{money(c.amount)}</td>
                  <td className="py-2 px-3"><span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium capitalize border ${CLAIM_STYLE[c.status] || CLAIM_STYLE.pending}`}>{c.status}</span></td>
                  <td className="py-2 px-3 text-right">
                    {(canManageHr || canManageAccounting) && c.status === "pending" && (
                      <div className="inline-flex gap-1">
                        <button type="button" onClick={() => handleAction(c.id, "approved")} className="btn-primary py-1 px-2 text-[11px]"><CheckCircle2 className="w-3 h-3" /></button>
                        <button type="button" onClick={() => handleAction(c.id, "refused")} className="btn-danger py-1 px-2 text-[11px]"><XCircle className="w-3 h-3" /></button>
                      </div>
                    )}
                    {(canManageHr || canManageAccounting) && c.status === "approved" && (
                      <button type="button" onClick={() => handleAction(c.id, "reimbursed", "direct_bank")} className="btn-secondary py-1 px-2 text-[11px]">Mark Paid</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Submit Expense Claim">
        <form onSubmit={handleSubmit} className="space-y-3">
          <div><label className="label-text">Employee *</label><select required value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: e.target.value })} className="input-field text-xs">{employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="label-text">Category</label><input type="text" required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="input-field" /></div>
            <div><label className="label-text">Date</label><input type="date" required value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} className="input-field font-mono" /></div>
            <div><label className="label-text">Amount ({sym}) *</label><input type="number" min="1" step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="input-field font-mono tabular-nums" /></div>
          </div>
          <div><label className="label-text">Description *</label><input type="text" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="input-field text-xs" /></div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">{saving && <Loader2 className="w-4 h-4 animate-spin" />} Submit</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
