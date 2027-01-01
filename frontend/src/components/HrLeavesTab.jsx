import { useCallback, useEffect, useState } from "react";
import { CalendarDays, CheckCircle2, Loader2, Plus, XCircle } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatDate, getTaxLabels } from "../utils/format";

const LEAVE_STYLE = {
  pending: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  approved: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  refused: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

export function HrLeavesTab({ employees = [] }) {
  const { company, canManageHr } = useAuth();
  const tax = getTaxLabels(company);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [leaves, setLeaves] = useState([]);
  const [types, setTypes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    employee_id: "", leave_type_id: "lt_casual",
    from_date: new Date().toISOString().slice(0, 10), to_date: new Date().toISOString().slice(0, 10),
    half_day: false, reason: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [lRes, tRes] = await Promise.allSettled([api.listLeaves(), api.listLeaveTypes()]);
      if (lRes.status === "fulfilled") setLeaves(Array.isArray(lRes.value) ? lRes.value : []);
      if (tRes.status === "fulfilled") setTypes(Array.isArray(tRes.value) ? tRes.value : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleApply = async (e) => {
    e.preventDefault();
    if (!form.employee_id) return;
    setSaving(true);
    try {
      await api.applyLeave(form);
      showToast("Leave request submitted", "success");
      setOpen(false);
      load();
    } catch (err) {
      showToast(err.message || "Failed to apply leave", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (id, action) => {
    try {
      await api.actionLeave(id, { action });
      showToast(`Leave ${action}`, "success");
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
          <CalendarDays className="w-4 h-4 text-sky-400" strokeWidth={1.6} />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Time Off & Leave Requests</h3>
            <p className="text-xs text-zinc-400">{types.map((t) => `${t.code} (${t.annual_quota}d)`).join(" • ")}</p>
          </div>
        </div>
        {canManageHr && (
          <button type="button" onClick={() => { setForm({ ...form, employee_id: employees[0]?.id || "" }); setOpen(true); }} className="btn-primary text-xs min-h-[38px]">
            <Plus className="w-3.5 h-3.5" /> Apply Leave
          </button>
        )}
      </div>

      {leaves.length === 0 ? (
        <div className="surface-panel p-10 text-center text-xs text-zinc-500">No leave requests submitted yet.</div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[640px]">
            <thead className="table-head"><tr><th className="py-2 px-3 text-left">Employee</th><th className="py-2 px-3 text-left">Type</th><th className="py-2 px-3 text-left">Dates</th><th className="py-2 px-3 text-right">Days</th><th className="py-2 px-3 text-left">Status</th><th className="py-2 px-3 text-right">Actions</th></tr></thead>
            <tbody>
              {leaves.map((l) => (
                <tr key={l.id} className="table-row">
                  <td className="py-2 px-3 font-medium text-zinc-200">{l.employee_name}</td>
                  <td className="py-2 px-3 text-zinc-300">{l.leave_type_name} {!l.is_paid && <span className="text-amber-400">(LWP)</span>}</td>
                  <td className="py-2 px-3 font-mono text-zinc-400">{fmtDate(l.from_date)} → {fmtDate(l.to_date)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{l.days}</td>
                  <td className="py-2 px-3"><span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium capitalize border ${LEAVE_STYLE[l.status] || LEAVE_STYLE.pending}`}>{l.status}</span></td>
                  <td className="py-2 px-3 text-right">
                    {canManageHr && l.status === "pending" && (
                      <div className="inline-flex gap-1">
                        <button type="button" onClick={() => handleAction(l.id, "approved")} className="btn-primary py-1 px-2 text-[11px]"><CheckCircle2 className="w-3 h-3" /> Approve</button>
                        <button type="button" onClick={() => handleAction(l.id, "refused")} className="btn-danger py-1 px-2 text-[11px]"><XCircle className="w-3 h-3" /></button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Apply for Leave">
        <form onSubmit={handleApply} className="space-y-3">
          <div><label className="label-text">Employee *</label><select required value={form.employee_id} onChange={(e) => setForm({ ...form, employee_id: e.target.value })} className="input-field text-xs">{employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></div>
          <div><label className="label-text">Leave Type *</label><select value={form.leave_type_id} onChange={(e) => setForm({ ...form, leave_type_id: e.target.value })} className="input-field text-xs">{types.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.is_paid ? "Paid" : "Unpaid"})</option>)}</select></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label-text">From Date</label><input type="date" required value={form.from_date} onChange={(e) => setForm({ ...form, from_date: e.target.value })} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">To Date</label><input type="date" required value={form.to_date} onChange={(e) => setForm({ ...form, to_date: e.target.value })} className="input-field font-mono text-xs" /></div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={form.half_day} onChange={(e) => setForm({ ...form, half_day: e.target.checked })} /> Half day</label>
          <div><label className="label-text">Reason</label><input type="text" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="input-field text-xs" /></div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">{saving && <Loader2 className="w-4 h-4 animate-spin" />} Submit</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
