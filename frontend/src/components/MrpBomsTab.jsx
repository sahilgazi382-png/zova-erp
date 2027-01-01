import { useMemo, useState } from "react";
import { Edit2, Layers, Loader2, Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { formatCurrency } from "../utils/format";

const emptyComp = () => ({ product_id: "", qty: "1", unit_cost: "", scrap_pct: "0" });
const emptyOp = (seq = 10) => ({ seq: String(seq), name: "", work_center_id: "", duration_mins: "30" });

export function MrpBomsTab({ boms, products, workCenters, onRefresh }) {
  const { company, canManageMrp } = useAuth();
  const { showToast } = useToast();
  const money = (v) => formatCurrency(v, company?.currency_code || "INR");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);

  const [bomCode, setBomCode] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [bomType, setBomType] = useState("manufacture");
  const [notes, setNotes] = useState("");
  const [active, setActive] = useState(true);
  const [components, setComponents] = useState([emptyComp()]);
  const [operations, setOperations] = useState([]);

  const openCreate = () => {
    setEditing(null);
    setBomCode("");
    setProductId("");
    setQuantity("1");
    setBomType("manufacture");
    setNotes("");
    setActive(true);
    setComponents([emptyComp()]);
    setOperations([emptyOp(10)]);
    setModalOpen(true);
  };

  const openEdit = (bom) => {
    setEditing(bom);
    setBomCode(bom.bom_code || "");
    setProductId(bom.product_id || "");
    setQuantity(String(bom.quantity || 1));
    setBomType(bom.bom_type || "manufacture");
    setNotes(bom.notes || "");
    setActive(bom.active !== false);
    setComponents(
      (bom.components || []).length
        ? bom.components.map((c) => ({
            product_id: c.product_id,
            qty: String(c.qty),
            unit_cost: c.unit_cost != null ? String(c.unit_cost) : "",
            scrap_pct: String(c.scrap_pct || 0),
          }))
        : [emptyComp()]
    );
    setOperations(
      (bom.operations || []).map((o) => ({
        seq: String(o.seq || 10),
        name: o.name || "",
        work_center_id: o.work_center_id || "",
        duration_mins: String(o.duration_mins || 30),
      }))
    );
    setModalOpen(true);
  };

  const estimatedPreview = useMemo(() => {
    const mat = components.reduce((acc, c) => {
      const prod = products.find((p) => p.id === c.product_id);
      const q = Number(c.qty || 0);
      const scrap = Number(c.scrap_pct || 0);
      const cost = c.unit_cost !== "" ? Number(c.unit_cost) : Number(prod?.purchase_price || 0);
      return acc + q * (1 + scrap / 100) * cost;
    }, 0);
    const labor = operations.reduce((acc, o) => {
      const wc = workCenters.find((w) => w.id === o.work_center_id);
      return acc + (Number(o.duration_mins || 0) / 60) * Number(wc?.cost_per_hour || 0);
    }, 0);
    const qty = Math.max(0.01, Number(quantity || 1));
    return { mat, labor, total: mat + labor, unit: (mat + labor) / qty };
  }, [components, operations, products, workCenters, quantity]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!productId) {
      showToast("Select a finished product", "error");
      return;
    }
    const cleanComps = components
      .filter((c) => c.product_id && Number(c.qty) > 0)
      .map((c) => ({
        product_id: c.product_id,
        qty: Number(c.qty),
        unit_cost: c.unit_cost !== "" ? Number(c.unit_cost) : undefined,
        scrap_pct: Number(c.scrap_pct || 0),
      }));
    if (cleanComps.length === 0) {
      showToast("Add at least one component material", "error");
      return;
    }
    const cleanOps = operations
      .filter((o) => o.name.trim())
      .map((o, idx) => ({
        seq: Number(o.seq || (idx + 1) * 10),
        name: o.name.trim(),
        work_center_id: o.work_center_id || undefined,
        duration_mins: Number(o.duration_mins || 30),
      }));

    setSaving(true);
    try {
      const payload = {
        bom_code: bomCode.trim() || undefined,
        product_id: productId,
        quantity: Number(quantity || 1),
        bom_type: bomType,
        components: cleanComps,
        operations: cleanOps,
        active,
        notes: notes.trim() || undefined,
      };
      if (editing) {
        await api.updateMrpBom(editing.id, payload);
        showToast(`Updated BOM ${editing.bom_code}`, "success");
      } else {
        const res = await api.createMrpBom(payload);
        showToast(`Created BOM ${res.bom_code}`, "success");
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      showToast(err.message || "Could not save BOM", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-zinc-400">
          Define raw materials, scrap %, and routing operations to calculate unit manufacturing cost.
        </p>
        {canManageMrp && (
          <button
            type="button"
            onClick={openCreate}
            className="btn-primary text-xs min-h-[40px] px-3 inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>New BOM</span>
          </button>
        )}
      </div>

      {boms.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <Layers className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.6} />
          <div>
            <p className="text-sm font-medium text-zinc-200">No Bills of Materials yet</p>
            <p className="text-xs text-zinc-500 mt-1">
              Create your first BOM to link raw materials and start production runs.
            </p>
          </div>
          {canManageMrp && (
            <button type="button" onClick={openCreate} className="btn-secondary text-xs min-h-[40px] mx-auto">
              Create First BOM
            </button>
          )}
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="table-head">
              <tr>
                <th className="py-2.5 px-4 font-medium">BOM Code</th>
                <th className="py-2.5 px-4 font-medium">Finished Product</th>
                <th className="py-2.5 px-4 font-medium">Type</th>
                <th className="py-2.5 px-4 font-medium text-right">Qty</th>
                <th className="py-2.5 px-4 font-medium text-right">Components</th>
                <th className="py-2.5 px-4 font-medium text-right">Unit Cost</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                {canManageMrp && <th className="py-2.5 px-4 font-medium text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272a]">
              {boms.map((b) => (
                <tr key={b.id} className="table-row">
                  <td className="py-3 px-4 font-mono tabular-nums font-medium text-zinc-100">
                    {b.bom_code}
                  </td>
                  <td className="py-3 px-4 text-zinc-200 font-medium">
                    {b.product_name}
                    {b.product_sku && (
                      <span className="ml-1.5 text-[10px] font-mono text-zinc-500">{b.product_sku}</span>
                    )}
                  </td>
                  <td className="py-3 px-4 capitalize text-zinc-400">{b.bom_type}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-300">
                    {b.quantity} {b.product_unit || "pcs"}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-400">
                    {(b.components || []).length} mat · {(b.operations || []).length} op
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-zinc-100">
                    {money(b.unit_cost)}
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] uppercase tracking-wider font-medium border ${
                        b.active !== false
                          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                          : "bg-[#18181b] text-zinc-400 border-[#27272a]"
                      }`}
                    >
                      {b.active !== false ? "Active" : "Inactive"}
                    </span>
                  </td>
                  {canManageMrp && (
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(b)}
                        className="btn-secondary text-[11px] px-2.5 py-1.5 inline-flex items-center gap-1"
                      >
                        <Edit2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                        <span>Edit</span>
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={editing ? `Edit BOM ${editing.bom_code}` : "Create Bill of Materials"}
        subtitle="Combine raw material components with optional shop-floor routing operations."
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Finished Product *</label>
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                required
                className="input-field"
              >
                <option value="">Select product...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.sku ? `(${p.sku})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label-text">Batch Qty *</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="input-field font-mono"
                  required
                />
              </div>
              <div>
                <label className="label-text">Type</label>
                <select value={bomType} onChange={(e) => setBomType(e.target.value)} className="input-field">
                  <option value="manufacture">Manufacture</option>
                  <option value="kit">Kit</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">BOM Code (optional)</label>
              <input
                type="text"
                placeholder="Auto-generated (BOM-0001)"
                value={bomCode}
                onChange={(e) => setBomCode(e.target.value.toUpperCase())}
                className="input-field font-mono"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="rounded border-zinc-600"
                />
                Active BOM (available for new MOs)
              </label>
            </div>
          </div>

          {/* Components */}
          <div className="space-y-2 pt-2 border-t border-[#27272a]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200">Raw Material Components *</span>
              <button
                type="button"
                onClick={() => setComponents((prev) => [...prev, emptyComp()])}
                className="text-xs text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Component
              </button>
            </div>
            {components.map((c, idx) => (
              <div
                key={idx}
                className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center p-2.5 sm:p-0 rounded-md sm:rounded-none bg-[#18181b]/60 sm:bg-transparent border sm:border-0 border-[#27272a]"
              >
                <select
                  value={c.product_id}
                  onChange={(e) =>
                    setComponents((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, product_id: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-2 sm:col-span-5 text-xs"
                  required
                >
                  <option value="">Component...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (stk: {p.stock_qty})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder="Qty"
                  value={c.qty}
                  onChange={(e) =>
                    setComponents((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, qty: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-1 sm:col-span-2 text-xs font-mono tabular-nums"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Cost"
                  value={c.unit_cost}
                  onChange={(e) =>
                    setComponents((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, unit_cost: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-1 sm:col-span-2 text-xs font-mono tabular-nums"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  placeholder="Scrap%"
                  value={c.scrap_pct}
                  onChange={(e) =>
                    setComponents((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, scrap_pct: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-1 sm:col-span-2 text-xs font-mono tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => setComponents((prev) => prev.filter((_, i) => i !== idx))}
                  disabled={components.length === 1}
                  className="col-span-1 btn-danger py-2 px-2 disabled:opacity-30"
                  aria-label="Remove component"
                >
                  <Trash2 className="w-3.5 h-3.5 mx-auto" />
                </button>
              </div>
            ))}
          </div>

          {/* Routing Operations */}
          <div className="space-y-2 pt-2 border-t border-[#27272a]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200">Routing Operations (optional)</span>
              <button
                type="button"
                onClick={() =>
                  setOperations((prev) => [...prev, emptyOp((prev.length + 1) * 10)])
                }
                className="text-xs text-zinc-300 hover:text-zinc-100 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Operation
              </button>
            </div>
            {operations.map((o, idx) => (
              <div
                key={idx}
                className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center p-2.5 sm:p-0 rounded-md sm:rounded-none bg-[#18181b]/60 sm:bg-transparent border sm:border-0 border-[#27272a]"
              >
                <input
                  type="number"
                  min="1"
                  value={o.seq}
                  onChange={(e) =>
                    setOperations((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, seq: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-1 sm:col-span-2 text-xs font-mono tabular-nums"
                  placeholder="Seq"
                />
                <input
                  type="text"
                  value={o.name}
                  onChange={(e) =>
                    setOperations((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-2 sm:col-span-4 text-xs"
                  placeholder="Operation name"
                />
                <select
                  value={o.work_center_id}
                  onChange={(e) =>
                    setOperations((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, work_center_id: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-1 sm:col-span-3 text-xs"
                >
                  <option value="">Work Center</option>
                  {workCenters.map((wc) => (
                    <option key={wc.id} value={wc.id}>
                      {wc.code}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  value={o.duration_mins}
                  onChange={(e) =>
                    setOperations((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, duration_mins: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-1 sm:col-span-2 text-xs font-mono tabular-nums"
                  placeholder="Mins"
                />
                <button
                  type="button"
                  onClick={() => setOperations((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 btn-danger py-2 px-2"
                  aria-label="Remove operation"
                >
                  <Trash2 className="w-3.5 h-3.5 mx-auto" />
                </button>
              </div>
            ))}
          </div>

          <div>
            <label className="label-text">Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="input-field"
              placeholder="Assembly instructions or QC notes..."
            />
          </div>

          {/* Live Cost Rollup */}
          <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3 grid grid-cols-3 gap-2 text-xs">
            <div>
              <div className="text-zinc-500 text-[11px]">Material</div>
              <div className="font-mono tabular-nums font-semibold text-zinc-100">{money(estimatedPreview.mat)}</div>
            </div>
            <div>
              <div className="text-zinc-500 text-[11px]">Labor</div>
              <div className="font-mono tabular-nums font-semibold text-zinc-100">{money(estimatedPreview.labor)}</div>
            </div>
            <div>
              <div className="text-zinc-500 text-[11px]">Est. Unit Cost</div>
              <div className="font-mono tabular-nums font-semibold text-emerald-400">{money(estimatedPreview.unit)}</div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary min-h-[40px] text-xs px-4">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary min-h-[40px] text-xs px-4 inline-flex items-center gap-1.5">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editing ? "Save Changes" : "Create BOM"}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
