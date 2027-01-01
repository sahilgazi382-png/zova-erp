import { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, Loader2, Plus, Printer, Trash2 } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { PrintableInventoryDocs } from "./PrintableInventoryDocs";
import { formatCurrency, formatDate, formatQty, getTaxLabels } from "../utils/format";

export function InventoryOpsTab({ products = [], onStockChanged }) {
  const { company, canManageInventory } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [warehouses, setWarehouses] = useState([]);
  const [adjustments, setAdjustments] = useState([]);
  const [scraps, setScraps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [printScrap, setPrintScrap] = useState(null);

  const [adjOpen, setAdjOpen] = useState(false);
  const [adjForm, setAdjForm] = useState({ product_id: "", warehouse_id: "wh_main", counted_qty: "", reason: "cycle_count", note: "" });
  const [savingAdj, setSavingAdj] = useState(false);

  const [scOpen, setScOpen] = useState(false);
  const [scForm, setScForm] = useState({ product_id: "", warehouse_id: "wh_main", qty: "1", lot_number: "", reason: "" });
  const [savingSc, setSavingSc] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [whRes, adjRes, scRes] = await Promise.allSettled([
        api.listWarehouses(),
        api.listInventoryAdjustments(),
        api.listScrapOrders(),
      ]);
      if (whRes.status === "fulfilled") setWarehouses(Array.isArray(whRes.value) ? whRes.value : []);
      if (adjRes.status === "fulfilled") setAdjustments(Array.isArray(adjRes.value) ? adjRes.value : []);
      if (scRes.status === "fulfilled") setScraps(Array.isArray(scRes.value) ? scRes.value : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const selectedAdjProduct = products.find((p) => p.id === adjForm.product_id);
  const theoretical = Number(selectedAdjProduct?.stock_qty ?? 0);
  const counted = adjForm.counted_qty !== "" ? Number(adjForm.counted_qty) : theoretical;
  const diff = counted - theoretical;

  const handleSaveAdj = async (e) => {
    e.preventDefault();
    if (!adjForm.product_id || adjForm.counted_qty === "") return;
    setSavingAdj(true);
    try {
      await api.createInventoryAdjustment({
        product_id: adjForm.product_id,
        warehouse_id: adjForm.warehouse_id,
        counted_qty: Number(adjForm.counted_qty),
        reason: adjForm.reason,
        note: adjForm.note.trim() || null,
      });
      showToast("Physical inventory adjustment applied", "success");
      setAdjOpen(false);
      setAdjForm({ product_id: "", warehouse_id: "wh_main", counted_qty: "", reason: "cycle_count", note: "" });
      loadAll();
      if (onStockChanged) onStockChanged();
    } catch (err) {
      showToast(err.message || "Adjustment failed", "error");
    } finally {
      setSavingAdj(false);
    }
  };

  const handleSaveScrap = async (e) => {
    e.preventDefault();
    if (!scForm.product_id || !scForm.reason.trim()) return;
    setSavingSc(true);
    try {
      const res = await api.createScrapOrder({
        product_id: scForm.product_id,
        warehouse_id: scForm.warehouse_id,
        qty: Number(scForm.qty || 1),
        lot_number: scForm.lot_number.trim() || null,
        reason: scForm.reason.trim(),
      });
      showToast(`Scrap order ${res.scrap_number} recorded`, "success");
      setScOpen(false);
      setScForm({ product_id: "", warehouse_id: "wh_main", qty: "1", lot_number: "", reason: "" });
      loadAll();
      if (onStockChanged) onStockChanged();
    } catch (err) {
      showToast(err.message || "Scrap order failed", "error");
    } finally {
      setSavingSc(false);
    }
  };

  if (loading) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      {/* Physical Inventory Adjustments */}
      <div className="surface-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-emerald-400" strokeWidth={1.6} />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Physical Inventory Adjustments</h3>
              <p className="text-xs text-zinc-400">Cycle counts with automatic variance & stock movement logging.</p>
            </div>
          </div>
          {canManageInventory && (
            <button type="button" onClick={() => setAdjOpen(true)} className="btn-primary text-xs min-h-[38px]">
              <Plus className="w-3.5 h-3.5" />
              <span>Record Count</span>
            </button>
          )}
        </div>

        {adjustments.length === 0 ? (
          <p className="text-xs text-zinc-500 py-5 text-center">No cycle count adjustments logged yet.</p>
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs min-w-[640px]">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Product</th>
                  <th className="py-2 px-3 text-left">Reason</th>
                  <th className="py-2 px-3 text-right">Theoretical</th>
                  <th className="py-2 px-3 text-right">Counted</th>
                  <th className="py-2 px-3 text-right">Diff</th>
                  <th className="py-2 px-3 text-right">Variance Value</th>
                  <th className="py-2 px-3 text-right">Date</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.map((a) => (
                  <tr key={a.id} className="table-row">
                    <td className="py-2 px-3 font-medium text-zinc-100">{a.product_name}</td>
                    <td className="py-2 px-3 capitalize text-zinc-400">{String(a.reason).replace("_", " ")}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-400">{formatQty(a.theoretical_qty)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-100">{formatQty(a.counted_qty)}</td>
                    <td className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${a.diff_qty >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {a.diff_qty >= 0 ? `+${formatQty(a.diff_qty)}` : formatQty(a.diff_qty)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-300">{money(a.variance_value)}</td>
                    <td className="py-2 px-3 text-right font-mono text-zinc-500">{fmtDate(a.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Scrap Orders */}
      <div className="surface-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-rose-400" strokeWidth={1.6} />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Scrap Orders</h3>
              <p className="text-xs text-zinc-400">Write off damaged, expired, or lost inventory with cost impact.</p>
            </div>
          </div>
          {canManageInventory && (
            <button type="button" onClick={() => setScOpen(true)} className="btn-danger text-xs min-h-[38px]">
              <Plus className="w-3.5 h-3.5" />
              <span>Scrap Stock</span>
            </button>
          )}
        </div>

        {scraps.length === 0 ? (
          <p className="text-xs text-zinc-500 py-5 text-center">No scrap write-offs recorded.</p>
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs min-w-[640px]">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Scrap #</th>
                  <th className="py-2 px-3 text-left">Product</th>
                  <th className="py-2 px-3 text-left">Reason</th>
                  <th className="py-2 px-3 text-right">Qty</th>
                  <th className="py-2 px-3 text-right">Loss Value</th>
                  <th className="py-2 px-3 text-right">Slip</th>
                </tr>
              </thead>
              <tbody>
                {scraps.map((s) => (
                  <tr key={s.id} className="table-row">
                    <td className="py-2 px-3 font-mono font-semibold text-rose-400">{s.scrap_number}</td>
                    <td className="py-2 px-3 font-medium text-zinc-100">{s.product_name}</td>
                    <td className="py-2 px-3 text-zinc-400">{s.reason}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{formatQty(s.qty)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-rose-400 font-semibold">{money(s.loss_value)}</td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setPrintScrap(s);
                          window.setTimeout(() => window.print(), 80);
                        }}
                        className="btn-secondary py-1 px-2"
                        title="Print Scrap Slip"
                      >
                        <Printer className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Record Count Modal */}
      <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title="Record Physical Count" subtitle="Variance against theoretical stock is logged automatically.">
        <form onSubmit={handleSaveAdj} className="space-y-3">
          <div>
            <label className="label-text">Product *</label>
            <select
              required
              value={adjForm.product_id}
              onChange={(e) => {
                const prod = products.find((p) => p.id === e.target.value);
                setAdjForm({ ...adjForm, product_id: e.target.value, counted_qty: prod ? String(prod.stock_qty) : "" });
              }}
              className="input-field text-xs"
            >
              <option value="">Select product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} (On hand: {formatQty(p.stock_qty)})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Counted Qty *</label>
              <input type="number" min="0" step="0.01" required value={adjForm.counted_qty} onChange={(e) => setAdjForm({ ...adjForm, counted_qty: e.target.value })} className="input-field font-mono tabular-nums" />
            </div>
            <div>
              <label className="label-text">Reason</label>
              <select value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} className="input-field text-xs">
                <option value="cycle_count">Cycle Count</option>
                <option value="found">Found Stock</option>
                <option value="damaged">Damaged</option>
                <option value="audit">Audit</option>
              </select>
            </div>
          </div>
          {selectedAdjProduct && (
            <div className="rounded-md bg-[#09090b] border border-[#27272a] p-2.5 text-xs flex justify-between font-mono tabular-nums">
              <span className="text-zinc-400">Variance:</span>
              <span className={diff >= 0 ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"}>
                {diff >= 0 ? `+${formatQty(diff)}` : formatQty(diff)} ({money(diff * Number(selectedAdjProduct.purchase_price || 0))})
              </span>
            </div>
          )}
          <div>
            <label className="label-text">Note</label>
            <input type="text" value={adjForm.note} onChange={(e) => setAdjForm({ ...adjForm, note: e.target.value })} className="input-field text-xs" />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setAdjOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingAdj} className="btn-primary">
              {savingAdj && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Apply Adjustment</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Scrap Modal */}
      <Modal open={scOpen} onClose={() => setScOpen(false)} title="Create Scrap Order" subtitle="Write off damaged or expired inventory.">
        <form onSubmit={handleSaveScrap} className="space-y-3">
          <div>
            <label className="label-text">Product *</label>
            <select required value={scForm.product_id} onChange={(e) => setScForm({ ...scForm, product_id: e.target.value })} className="input-field text-xs">
              <option value="">Select product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} (Stock: {formatQty(p.stock_qty)})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Qty to Scrap *</label>
              <input type="number" min="0.01" step="0.01" required value={scForm.qty} onChange={(e) => setScForm({ ...scForm, qty: e.target.value })} className="input-field font-mono tabular-nums" />
            </div>
            <div>
              <label className="label-text">Lot / Serial #</label>
              <input type="text" value={scForm.lot_number} onChange={(e) => setScForm({ ...scForm, lot_number: e.target.value })} className="input-field font-mono text-xs" />
            </div>
          </div>
          <div>
            <label className="label-text">Reason *</label>
            <input type="text" required placeholder="e.g. Water damage, expired batch" value={scForm.reason} onChange={(e) => setScForm({ ...scForm, reason: e.target.value })} className="input-field text-xs" />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setScOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingSc} className="btn-danger">
              {savingSc && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Confirm Scrap</span>
            </button>
          </div>
        </form>
      </Modal>

      <PrintableInventoryDocs mode="scrap" company={company} scrap={printScrap} />
    </div>
  );
}
