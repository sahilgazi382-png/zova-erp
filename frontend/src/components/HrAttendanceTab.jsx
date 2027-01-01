import { useCallback, useEffect, useState } from "react";
import { Clock, Loader2, LogIn, LogOut, Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatDate, getTaxLabels } from "../utils/format";

export function HrAttendanceTab({ employees = [] }) {
  const { company, canManageHr } = useAuth();
  const tax = getTaxLabels(company);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedEmp, setSelectedEmp] = useState("");
  const [busy, setBusy] = useState(false);

  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState({ employee_id: "", work_date: new Date().toISOString().slice(0, 10), status: "present", worked_hours: "8", overtime_hours: "0", note: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAttendance({ month });
      setData(res);
    } catch (err) {
      showToast(err.message || "Failed to load attendance", "error");
    } finally {
      setLoading(false);
    }
  }, [month, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCheck = async (type) => {
    const eid = selectedEmp || employees[0]?.id;
    if (!eid) {
      showToast("Add an employee first", "error");
      return;
    }
    setBusy(true);
    try {
      if (type === "in") await api.checkInAttendance({ employee_id: eid });
      else await api.checkOutAttendance({ employee_id: eid });
      showToast(type === "in" ? "Checked in" : "Checked out", "success");
      load();
    } catch (err) {
      showToast(err.message || "Attendance action failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleManual = async (e) => {
    e.preventDefault();
    if (!manual.employee_id) return;
    setBusy(true);
    try {
      await api.markManualAttendance({
        ...manual,
        worked_hours: Number(manual.worked_hours || 0),
        overtime_hours: Number(manual.overtime_hours || 0),
      });
      showToast("Attendance saved", "success");
      setManualOpen(false);
      load();
    } catch (err) {
      showToast(err.message || "Failed to mark attendance", "error");
    } finally {
      setBusy(false);
    }
  };

  if (loading || !data) return <ListSkeleton rows={4} />;

  const sum = data.summary || {};
  return (
    <div className="space-y-4">
      <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Clock className="w-4 h-4 text-emerald-400" strokeWidth={1.6} />
          <select value={selectedEmp || employees[0]?.id || ""} onChange={(e) => setSelectedEmp(e.target.value)} className="input-field w-auto text-xs">
            {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.emp_code})</option>)}
          </select>
          {canManageHr && (
            <>
              <button type="button" disabled={busy} onClick={() => handleCheck("in")} className="btn-primary text-xs py-1.5"><LogIn className="w-3.5 h-3.5" /> Check In</button>
              <button type="button" disabled={busy} onClick={() => handleCheck("out")} className="btn-secondary text-xs py-1.5"><LogOut className="w-3.5 h-3.5" /> Check Out</button>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="input-field w-auto text-xs font-mono" />
          {canManageHr && (
            <button type="button" onClick={() => { setManual({ ...manual, employee_id: employees[0]?.id || "" }); setManualOpen(true); }} className="btn-secondary text-xs py-1.5"><Plus className="w-3.5 h-3.5" /> Manual Mark</button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
        <div className="surface-panel p-3"><div className="text-zinc-500">Present</div><div className="font-mono text-lg font-semibold text-emerald-400">{sum.present_days || 0}</div></div>
        <div className="surface-panel p-3"><div className="text-zinc-500">Absent</div><div className="font-mono text-lg font-semibold text-rose-400">{sum.absent_days || 0}</div></div>
        <div className="surface-panel p-3"><div className="text-zinc-500">Half Days</div><div className="font-mono text-lg font-semibold text-amber-400">{sum.half_days || 0}</div></div>
        <div className="surface-panel p-3"><div className="text-zinc-500">Total Hours</div><div className="font-mono tabular-nums text-lg font-semibold text-zinc-100">{sum.total_hours || 0}h</div></div>
        <div className="surface-panel p-3"><div className="text-zinc-500">Overtime</div><div className="font-mono tabular-nums text-lg font-semibold text-sky-400">{sum.overtime_hours || 0}h</div></div>
      </div>

      <div className="table-shell overflow-x-auto">
        <table className="w-full min-w-[520px] text-xs">
          <thead className="table-head"><tr><th className="py-2 px-3 text-left">Date</th><th className="py-2 px-3 text-left">Employee</th><th className="py-2 px-3 text-left">Status</th><th className="py-2 px-3 text-right">Worked</th><th className="py-2 px-3 text-right">OT</th></tr></thead>
          <tbody>
            {(data.records || []).map((r, i) => (
              <tr key={`${r.employee_id}-${r.work_date}-${i}`} className="table-row">
                <td className="py-2 px-3 font-mono tabular-nums text-zinc-400">{fmtDate(r.work_date)}</td>
                <td className="py-2 px-3 font-medium text-zinc-200">{r.employee_name}</td>
                <td className="py-2 px-3 capitalize text-zinc-300">{String(r.status).replace("_", " ")}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">{r.worked_hours}h</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-sky-400">{r.overtime_hours}h</td>
              </tr>
            ))}
            {(!data.records || data.records.length === 0) && <tr><td colSpan={5} className="py-6 text-center text-zinc-500">No attendance logged for {month}.</td></tr>}
          </tbody>
        </table>
      </div>

      <Modal open={manualOpen} onClose={() => setManualOpen(false)} title="Manual Attendance Entry">
        <form onSubmit={handleManual} className="space-y-3">
          <div><label className="label-text">Employee *</label><select required value={manual.employee_id} onChange={(e) => setManual({ ...manual, employee_id: e.target.value })} className="input-field">{employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label-text">Date</label><input type="date" value={manual.work_date} onChange={(e) => setManual({ ...manual, work_date: e.target.value })} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">Status</label><select value={manual.status} onChange={(e) => setManual({ ...manual, status: e.target.value })} className="input-field text-xs"><option value="present">Present</option><option value="absent">Absent</option><option value="half_day">Half Day</option><option value="late">Late</option><option value="holiday">Holiday</option><option value="leave">Leave</option></select></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label-text">Worked Hours</label><input type="number" step="0.5" value={manual.worked_hours} onChange={(e) => setManual({ ...manual, worked_hours: e.target.value })} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">Overtime Hours</label><input type="number" step="0.5" value={manual.overtime_hours} onChange={(e) => setManual({ ...manual, overtime_hours: e.target.value })} className="input-field font-mono text-xs" /></div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setManualOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="btn-primary">{busy && <Loader2 className="w-4 h-4 animate-spin" />} Save</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
