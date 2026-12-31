import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Loader2, Play, Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { formatDate, getTaxLabels } from "../utils/format";

export function RecurringPosTab({ suppliers, products, onChanged }) {
  const { company, canManagePurchases } = useAuth();
  const { showToast } = useToast();
  const tax = getTaxLabels(company);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [frequency, setFrequency] = useState("monthly");
  const [nextRunDate, setNextRunDate] = useState(new Date().toISOString().slice(0, 10));
  const [prodId, setProdId] = useState("");
  const [qty, setQty] = useState("10");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.listRecurringPos();
      setTemplates(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load recurring POs", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!name.trim() || !supplierId || !prodId) return;
    setSaving(true);
    try {
      await api.saveRecurringPo({
        name: name.trim(),
        supplier_id: supplierId,
        frequency,
        next_run_date: nextRunDate,
        items: [{ product_id: prodId, ordered_qty: Number(qty) || 1 }],
      });
      setCreateOpen(false);
      setName("");
      showToast("Recurring PO template saved", "success");
      load();
    } catch (err) {
      showToast(err.message || "Failed to save template", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRunDue = async () => {
    setRunning(true);
    try {
      const res = await api.runDueRecurringPos();
      showToast(
        res.generated_count > 0
          ? `Generated ${res.generated_count} RFQ(s) from due templates`
          : "No recurring POs are due today",
        res.generated_count > 0 ? "success" : "info"
      );
      load();
      onChanged?.();
    } catch (err) {
      showToast(err.message || "Failed to run recurring templates", "error");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-zinc-400">
          Automate weekly, monthly, or quarterly draft RFQs with duplicate protection.
        </p>
        {canManagePurchases && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleRunDue} disabled={running} className="btn-secondary text-xs min-h-[36px]">
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>Run Due Now</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSupplierId(suppliers[0]?.id || "");
                setProdId(products[0]?.id || "");
                setCreateOpen(true);
              }}
              className="btn-primary text-xs min-h-[36px]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Template</span>
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="surface-panel p-8 text-center text-xs text-zinc-500">Loading templates...</div>
      ) : templates.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-1.5">
          <CalendarClock className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
          <div className="text-sm font-medium text-zinc-200">No recurring PO templates</div>
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="table-head">
              <tr>
                <th className="py-2.5 px-3 text-left">Template</th>
                <th className="py-2.5 px-3 text-left">Supplier</th>
                <th className="py-2.5 px-3 text-left">Frequency</th>
                <th className="py-2.5 px-3 text-left">Next Run</th>
                <th className="py-2.5 px-3 text-right">Generated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272a]/70">
              {templates.map((t) => (
                <tr key={t.id} className="table-row">
                  <td className="py-2.5 px-3 font-medium text-zinc-100">{t.name}</td>
                  <td className="py-2.5 px-3 text-zinc-300">{t.supplier_name}</td>
                  <td className="py-2.5 px-3 capitalize text-zinc-400">{t.frequency}</td>
                  <td className="py-2.5 px-3 font-mono text-zinc-200">{fmtDate(t.next_run_date)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-400">{t.created_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New Recurring PO Template">
        <form onSubmit={handleSave} className="space-y-3">
          <input type="text" required placeholder="Template name (e.g. Monthly Supplies)" value={name} onChange={(e) => setName(e.target.value)} className="input-field text-xs" />
          <div className="grid grid-cols-2 gap-2">
            <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="input-field text-xs">
              <option value="">Supplier...</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select value={frequency} onChange={(e) => setFrequency(e.target.value)} className="input-field text-xs">
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <select required value={prodId} onChange={(e) => setProdId(e.target.value)} className="input-field text-xs col-span-1">
              <option value="">Product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input type="number" min="1" required placeholder="Qty" value={qty} onChange={(e) => setQty(e.target.value)} className="input-field text-xs font-mono" />
            <input type="date" required value={nextRunDate} onChange={(e) => setNextRunDate(e.target.value)} className="input-field text-xs font-mono" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">Save Template</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
