import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, Play, Plus, RefreshCw } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatQty } from "../utils/format";

export function InventoryReorderTab({ products = [] }) {
  const { canManageInventory } = useAuth();
  const { showToast } = useToast();

  const [rules, setRules] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    product_id: "",
    warehouse_id: "wh_main",
    min_qty: "5",
    max_qty: "50",
    multiple_qty: "1",
    preferred_supplier_id: "",
    auto_trigger: false,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rRes, sRes] = await Promise.allSettled([
        api.listReorderRules(),
        api.listSuppliers(),
      ]);
      if (rRes.status === "fulfilled") setRules(Array.isArray(rRes.value) ? rRes.value : []);
      if (sRes.status === "fulfilled") setSuppliers(Array.isArray(sRes.value) ? sRes.value : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.product_id) return;
    setSaving(true);
    try {
      await api.saveReorderRule({
        product_id: form.product_id,
        warehouse_id: form.warehouse_id,
        min_qty: Number(form.min_qty || 0),
        max_qty: Number(form.max_qty || 10),
        multiple_qty: Number(form.multiple_qty || 1),
        preferred_supplier_id: form.preferred_supplier_id || null,
        auto_trigger: form.auto_trigger,
        active: true,
      });
      showToast("Reordering rule saved", "success");
      setOpen(false);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save rule", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleCheck = async (createRfqs = false) => {
    setChecking(true);
    try {
      const res = await api.runReorderCheck({ create_rfqs: createRfqs });
      if (createRfqs && res.created_rfqs?.length > 0) {
        showToast(`Created ${res.created_rfqs.length} draft RFQ(s) in Purchases!`, "success");
      } else {
        showToast(`${res.breached_count || 0} rule(s) breached below minimum stock`, res.breached_count > 0 ? "info" : "success");
      }
      loadAll();
    } catch (err) {
      showToast(err.message || "Reorder check failed", "error");
    } finally {
      setChecking(false);
    }
  };

  if (loading) return <ListSkeleton rows={3} />;

  return (
    <div className="space-y-4">
      <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <RefreshCw className="w-4 h-4 text-amber-400" strokeWidth={1.6} />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Reordering Rules (Min / Max)</h3>
            <p className="text-xs text-zinc-400">Auto-calculate replenishment quantities and generate draft RFQs.</p>
          </div>
        </div>
        {canManageInventory && (
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={checking} onClick={() => handleCheck(false)} className="btn-secondary text-xs min-h-[38px]">
              {checking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>Run Check</span>
            </button>
            <button type="button" disabled={checking} onClick={() => handleCheck(true)} className="btn-secondary text-xs min-h-[38px]">
              <span>Auto-Create RFQs</span>
            </button>
            <button type="button" onClick={() => setOpen(true)} className="btn-primary text-xs min-h-[38px]">
              <Plus className="w-3.5 h-3.5" />
              <span>New Rule</span>
            </button>
          </div>
        )}
      </div>

      {rules.length === 0 ? (
        <div className="surface-panel p-10 text-center text-xs text-zinc-500">
          No reordering rules configured yet.
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[680px]">
            <thead className="table-head">
              <tr>
                <th className="py-2 px-3 text-left">Product</th>
                <th className="py-2 px-3 text-right">On Hand</th>
                <th className="py-2 px-3 text-right">Min</th>
                <th className="py-2 px-3 text-right">Max</th>
                <th className="py-2 px-3 text-right">Order Qty</th>
                <th className="py-2 px-3 text-left">Preferred Vendor</th>
                <th className="py-2 px-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id} className="table-row">
                  <td className="py-2 px-3 font-semibold text-zinc-100">{r.product_name}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{formatQty(r.current_stock)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-400">{formatQty(r.min_qty)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-400">{formatQty(r.max_qty)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-amber-400">
                    {r.is_breached ? formatQty(r.suggested_order_qty) : "—"}
                  </td>
                  <td className="py-2 px-3 text-zinc-300">{r.preferred_supplier_name || "—"}</td>
                  <td className="py-2 px-3 text-right">
                    {r.is_breached ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20">
                        <AlertTriangle className="w-3 h-3" />
                        Reorder
                      </span>
                    ) : (
                      <span className="inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        Healthy
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="New Reordering Rule" subtitle="Set min/max thresholds and preferred vendor for automatic replenishment.">
        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <label className="label-text">Product *</label>
            <select required value={form.product_id} onChange={(e) => setForm({ ...form, product_id: e.target.value })} className="input-field text-xs">
              <option value="">Select product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} (Stock: {formatQty(p.stock_qty)})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label-text">Min Qty *</label>
              <input type="number" min="0" step="0.01" required value={form.min_qty} onChange={(e) => setForm({ ...form, min_qty: e.target.value })} className="input-field font-mono text-xs" />
            </div>
            <div>
              <label className="label-text">Max Qty *</label>
              <input type="number" min="1" step="0.01" required value={form.max_qty} onChange={(e) => setForm({ ...form, max_qty: e.target.value })} className="input-field font-mono text-xs" />
            </div>
            <div>
              <label className="label-text">Multiple</label>
              <input type="number" min="1" step="1" value={form.multiple_qty} onChange={(e) => setForm({ ...form, multiple_qty: e.target.value })} className="input-field font-mono text-xs" />
            </div>
          </div>
          <div>
            <label className="label-text">Preferred Supplier (for Auto-RFQ)</label>
            <select value={form.preferred_supplier_id} onChange={(e) => setForm({ ...form, preferred_supplier_id: e.target.value })} className="input-field text-xs">
              <option value="">None</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Rule</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
