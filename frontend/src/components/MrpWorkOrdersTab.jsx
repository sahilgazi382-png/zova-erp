import { useState } from "react";
import { Check, Edit2, Loader2, Pause, Play, Plus, Wrench } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { formatCurrency } from "../utils/format";

const WO_BADGES = {
  pending: "bg-[#18181b] text-zinc-400 border-[#27272a]",
  in_progress: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  paused: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  done: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
};

export function MrpWorkOrdersTab({ workOrders, workCenters, onRefresh }) {
  const { company, canManageMrp } = useAuth();
  const { showToast } = useToast();
  const money = (v) => formatCurrency(v, company?.currency_code || "INR");

  const [busyId, setBusyId] = useState("");
  const [wcModalOpen, setWcModalOpen] = useState(false);
  const [editingWc, setEditingWc] = useState(null);
  const [wcSaving, setWcSaving] = useState(false);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState("10");
  const [costHr, setCostHr] = useState("200");
  const [efficiency, setEfficiency] = useState("100");
  const [active, setActive] = useState(true);

  const handleAction = async (wo, action) => {
    setBusyId(wo.id);
    try {
      await api.actionMrpWorkOrder(wo.id, { action });
      showToast(`Work order '${wo.name}' → ${action}`, "success");
      await onRefresh();
    } catch (err) {
      showToast(err.message || "Action failed", "error");
    } finally {
      setBusyId("");
    }
  };

  const openWcCreate = () => {
    setEditingWc(null);
    setCode("");
    setName("");
    setCapacity("10");
    setCostHr("200");
    setEfficiency("100");
    setActive(true);
    setWcModalOpen(true);
  };

  const openWcEdit = (wc) => {
    setEditingWc(wc);
    setCode(wc.code || "");
    setName(wc.name || "");
    setCapacity(String(wc.capacity_per_hour || 10));
    setCostHr(String(wc.cost_per_hour || 0));
    setEfficiency(String(wc.efficiency_pct || 100));
    setActive(wc.active !== false);
    setWcModalOpen(true);
  };

  const saveWorkCenter = async (e) => {
    e.preventDefault();
    setWcSaving(true);
    try {
      await api.upsertMrpWorkCenter({
        id: editingWc?.id || undefined,
        code: code.trim().toUpperCase(),
        name: name.trim(),
        capacity_per_hour: Number(capacity || 10),
        cost_per_hour: Number(costHr || 0),
        efficiency_pct: Number(efficiency || 100),
        active,
      });
      showToast("Work center saved", "success");
      setWcModalOpen(false);
      await onRefresh();
    } catch (err) {
      showToast(err.message || "Could not save work center", "error");
    } finally {
      setWcSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Shop-Floor Work Orders Queue */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-100 tracking-tight">
            Shop-Floor Work Orders Queue
          </h2>
          <span className="text-xs font-mono tabular-nums text-zinc-500">
            {workOrders.length} operation{workOrders.length === 1 ? "" : "s"}
          </span>
        </div>

        {workOrders.length === 0 ? (
          <div className="surface-panel p-8 text-center text-xs text-zinc-500">
            No work orders yet. Create a Manufacturing Order from a BOM with routing operations.
          </div>
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="table-head">
                <tr>
                  <th className="py-2.5 px-4 font-medium">MO #</th>
                  <th className="py-2.5 px-4 font-medium">Operation</th>
                  <th className="py-2.5 px-4 font-medium">Work Center</th>
                  <th className="py-2.5 px-4 font-medium text-right">Est / Actual</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  {canManageMrp && <th className="py-2.5 px-4 font-medium text-right">Controls</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272a]">
                {workOrders.map((wo) => {
                  const busy = busyId === wo.id;
                  return (
                    <tr key={wo.id} className="table-row">
                      <td className="py-3 px-4 font-mono tabular-nums text-zinc-200 font-medium">
                        {wo.mo_number}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-zinc-100">{wo.name}</div>
                        <div className="text-[11px] text-zinc-500">{wo.product_name}</div>
                      </td>
                      <td className="py-3 px-4 text-zinc-400">
                        <span className="font-mono text-[10px] mr-1">{wo.work_center_code}</span>
                        {wo.work_center_name}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-300">
                        {wo.estimated_duration_mins}m / {wo.actual_duration_mins || 0}m
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] uppercase tracking-wider font-medium border ${
                            WO_BADGES[wo.state] || WO_BADGES.pending
                          }`}
                        >
                          {String(wo.state || "pending").replace("_", " ")}
                        </span>
                      </td>
                      {canManageMrp && (
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {wo.state !== "done" && wo.state !== "in_progress" && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleAction(wo, "start")}
                                className="btn-secondary text-[11px] px-2 py-1 inline-flex items-center gap-1"
                              >
                                <Play className="w-3 h-3" /> Start
                              </button>
                            )}
                            {wo.state === "in_progress" && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleAction(wo, "pause")}
                                className="btn-secondary text-[11px] px-2 py-1 inline-flex items-center gap-1"
                              >
                                <Pause className="w-3 h-3" /> Pause
                              </button>
                            )}
                            {wo.state !== "done" && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleAction(wo, "done")}
                                className="btn-primary text-[11px] px-2 py-1 inline-flex items-center gap-1"
                              >
                                {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                                Done
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Work Centers Manager */}
      <section className="space-y-3 pt-2 border-t border-[#27272a]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 tracking-tight inline-flex items-center gap-1.5">
              <Wrench className="w-4 h-4 text-zinc-400" strokeWidth={1.6} />
              <span>Work Centers</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Hourly cost rates automatically roll up into BOM labor estimates.
            </p>
          </div>
          {canManageMrp && (
            <button
              type="button"
              onClick={openWcCreate}
              className="btn-secondary text-xs min-h-[38px] px-3 inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add Work Center
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {workCenters.map((wc) => (
            <div key={wc.id} className="surface-panel p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-[11px] text-zinc-400">{wc.code}</div>
                  <div className="text-sm font-semibold text-zinc-100">{wc.name}</div>
                </div>
                {canManageMrp && (
                  <button
                    type="button"
                    onClick={() => openWcEdit(wc)}
                    className="p-1.5 rounded text-zinc-500 hover:text-zinc-200 hover:bg-[#18181b]"
                    aria-label="Edit work center"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#27272a] text-[11px]">
                <div>
                  <div className="text-zinc-500">Cap/hr</div>
                  <div className="font-mono tabular-nums text-zinc-200">{wc.capacity_per_hour}</div>
                </div>
                <div>
                  <div className="text-zinc-500">Cost/hr</div>
                  <div className="font-mono tabular-nums text-zinc-200">{money(wc.cost_per_hour)}</div>
                </div>
                <div>
                  <div className="text-zinc-500">Eff.</div>
                  <div className="font-mono tabular-nums text-emerald-400">{wc.efficiency_pct}%</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <Modal
        open={wcModalOpen}
        onClose={() => !wcSaving && setWcModalOpen(false)}
        title={editingWc ? `Edit ${editingWc.code}` : "Add Work Center"}
        size="sm"
      >
        <form onSubmit={saveWorkCenter} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="label-text">Code *</label>
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="input-field font-mono" required placeholder="WC-CNC" />
            </div>
            <div className="sm:col-span-2">
              <label className="label-text">Name *</label>
              <input value={name} onChange={(e) => setName(e.target.value)} className="input-field" required placeholder="CNC Milling" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="label-text">Cap / hr</label>
              <input type="number" min="0.1" step="0.1" value={capacity} onChange={(e) => setCapacity(e.target.value)} className="input-field font-mono tabular-nums" />
            </div>
            <div>
              <label className="label-text">Cost / hr</label>
              <input type="number" min="0" step="0.01" value={costHr} onChange={(e) => setCostHr(e.target.value)} className="input-field font-mono tabular-nums" />
            </div>
            <div>
              <label className="label-text">Eff. %</label>
              <input type="number" min="1" max="500" value={efficiency} onChange={(e) => setEfficiency(e.target.value)} className="input-field font-mono tabular-nums" />
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Active station
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setWcModalOpen(false)} className="btn-secondary text-xs min-h-[40px] px-4">Cancel</button>
            <button type="submit" disabled={wcSaving} className="btn-primary text-xs min-h-[40px] px-4">
              {wcSaving ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
