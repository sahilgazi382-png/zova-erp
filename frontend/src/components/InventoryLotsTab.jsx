import { useCallback, useEffect, useState } from "react";
import { Boxes, Loader2, Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatDate, formatQty, getTaxLabels } from "../utils/format";

const EXPIRY_BADGE = {
  ok: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  expiring_soon: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  expired: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  none: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
};

export function InventoryLotsTab({ products = [] }) {
  const { company, canManageInventory } = useAuth();
  const tax = getTaxLabels(company);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [lots, setLots] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    product_id: "",
    lot_number: "",
    type: "lot",
    qty: "1",
    warehouse_id: "wh_main",
    mfg_date: "",
    expiry_date: "",
    warranty_until: "",
    note: "",
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [lotRes, whRes] = await Promise.allSettled([
        api.listInventoryLots(filter ? { expiry_filter: filter } : undefined),
        api.listWarehouses(),
      ]);
      if (lotRes.status === "fulfilled") setLots(Array.isArray(lotRes.value) ? lotRes.value : []);
      if (whRes.status === "fulfilled") setWarehouses(Array.isArray(whRes.value) ? whRes.value : []);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.product_id || !form.lot_number.trim()) return;
    setSaving(true);
    try {
      await api.saveInventoryLot({
        product_id: form.product_id,
        lot_number: form.lot_number.trim(),
        type: form.type,
        qty: Number(form.qty || 1),
        warehouse_id: form.warehouse_id,
        mfg_date: form.mfg_date || null,
        expiry_date: form.expiry_date || null,
        warranty_until: form.warranty_until || null,
        note: form.note.trim() || null,
      });
      showToast("Lot / Serial saved", "success");
      setOpen(false);
      setForm({ product_id: "", lot_number: "", type: "lot", qty: "1", warehouse_id: "wh_main", mfg_date: "", expiry_date: "", warranty_until: "", note: "" });
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save lot", "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-4">
      <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Boxes className="w-4 h-4 text-teal-400" strokeWidth={1.6} />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Lots & Serial Numbers</h3>
            <p className="text-xs text-zinc-400">Track batch expiry dates, manufacturing dates, and warranties.</p>
          </div>
        </div>
        {canManageInventory && (
          <button type="button" onClick={() => setOpen(true)} className="btn-primary text-xs min-h-[38px]">
            <Plus className="w-3.5 h-3.5" />
            <span>Add Lot / Serial</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {[
          { key: "", label: "All" },
          { key: "ok", label: "Valid" },
          { key: "expiring_soon", label: "Expiring Soon (≤30d)" },
          { key: "expired", label: "Expired" },
        ].map((f) => (
          <button
            key={f.key || "all"}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium border whitespace-nowrap ${
              filter === f.key ? "bg-[#18181b] text-zinc-100 border-zinc-600" : "bg-[#111113] text-zinc-400 border-[#27272a]"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {lots.length === 0 ? (
        <div className="surface-panel p-10 text-center text-xs text-zinc-500">
          No lots or serial numbers tracked yet.
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[680px]">
            <thead className="table-head">
              <tr>
                <th className="py-2 px-3 text-left">Lot / Serial #</th>
                <th className="py-2 px-3 text-left">Product</th>
                <th className="py-2 px-3 text-left">Type</th>
                <th className="py-2 px-3 text-right">Qty</th>
                <th className="py-2 px-3 text-left">Expiry</th>
                <th className="py-2 px-3 text-left">Warranty</th>
                <th className="py-2 px-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((l) => (
                <tr key={l.id} className="table-row">
                  <td className="py-2 px-3 font-mono font-semibold text-zinc-100">{l.lot_number}</td>
                  <td className="py-2 px-3 text-zinc-200">{l.product_name}</td>
                  <td className="py-2 px-3 capitalize text-zinc-400">{l.type}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{formatQty(l.qty)}</td>
                  <td className="py-2 px-3 font-mono text-zinc-300">{l.expiry_date ? fmtDate(l.expiry_date) : "—"}</td>
                  <td className="py-2 px-3 font-mono text-zinc-400">{l.warranty_until ? fmtDate(l.warranty_until) : "—"}</td>
                  <td className="py-2 px-3 text-right">
                    <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium capitalize border ${EXPIRY_BADGE[l.expiry_status] || EXPIRY_BADGE.none}`}>
                      {String(l.expiry_status || "none").replace("_", " ")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add Lot / Serial Number" subtitle="Record batch traceability, expiry, and warranty dates.">
        <form onSubmit={handleSave} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Product *</label>
              <select required value={form.product_id} onChange={(e) => setForm({ ...form, product_id: e.target.value })} className="input-field text-xs">
                <option value="">Select product...</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label-text">Lot / Serial # *</label>
              <input type="text" required placeholder="LOT-2027-01" value={form.lot_number} onChange={(e) => setForm({ ...form, lot_number: e.target.value })} className="input-field font-mono text-xs" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label-text">Type</label>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="input-field text-xs">
                <option value="lot">Lot / Batch</option>
                <option value="serial">Serial</option>
              </select>
            </div>
            <div>
              <label className="label-text">Qty</label>
              <input type="number" min="0" step="0.01" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} className="input-field font-mono text-xs" />
            </div>
            <div>
              <label className="label-text">Warehouse</label>
              <select value={form.warehouse_id} onChange={(e) => setForm({ ...form, warehouse_id: e.target.value })} className="input-field text-xs">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label-text">Mfg Date</label>
              <input type="date" value={form.mfg_date} onChange={(e) => setForm({ ...form, mfg_date: e.target.value })} className="input-field font-mono text-xs" />
            </div>
            <div>
              <label className="label-text">Expiry Date</label>
              <input type="date" value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} className="input-field font-mono text-xs" />
            </div>
            <div>
              <label className="label-text">Warranty Until</label>
              <input type="date" value={form.warranty_until} onChange={(e) => setForm({ ...form, warranty_until: e.target.value })} className="input-field font-mono text-xs" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Lot</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
