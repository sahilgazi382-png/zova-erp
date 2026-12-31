import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Loader2, Play, Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatDate, getTaxLabels } from "../utils/format";

export function RecurringSalesTab({ customers = [], products = [], onGenerated }) {
  const { company, canManageSales } = useAuth();
  const tax = getTaxLabels(company);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: "",
    customer_id: "",
    frequency: "monthly",
    next_run_date: new Date().toISOString().slice(0, 10),
    payment_terms: "net_15",
    product_id: "",
    qty: "1",
    notes: "",
  });

  const load = useCallback(async () => {
    const cached = api.peekCache("/sales/recurring");
    if (Array.isArray(cached)) setTemplates(cached);
    if (cached === undefined) setLoading(true);
    try {
      const data = await api.listRecurringSales();
      setTemplates(Array.isArray(data) ? data : []);
    } catch (err) {
      if (cached === undefined) showToast(err.message || "Failed to load recurring templates", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.customer_id || !form.product_id) {
      showToast("Fill name, customer, and product", "error");
      return;
    }
    setSaving(true);
    try {
      await api.saveRecurringSales({
        name: form.name.trim(),
        customer_id: form.customer_id,
        frequency: form.frequency,
        next_run_date: form.next_run_date,
        payment_terms: form.payment_terms,
        notes: form.notes.trim() || null,
        active: true,
        items: [
          {
            product_id: form.product_id,
            ordered_qty: Number(form.qty || 1),
          },
        ],
      });
      showToast("Recurring sales template saved", "success");
      setOpen(false);
      setForm({
        name: "",
        customer_id: "",
        frequency: "monthly",
        next_run_date: new Date().toISOString().slice(0, 10),
        payment_terms: "net_15",
        product_id: "",
        qty: "1",
        notes: "",
      });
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
      const res = await api.runDueRecurringSales();
      const count = res?.generated_count || 0;
      showToast(
        count > 0
          ? `Generated ${count} draft sales order(s)!`
          : "No recurring sales orders are due right now.",
        count > 0 ? "success" : "info"
      );
      load();
      if (count > 0 && onGenerated) onGenerated();
    } catch (err) {
      showToast(err.message || "Failed to run due templates", "error");
    } finally {
      setRunning(false);
    }
  };

  if (loading) return <ListSkeleton rows={3} />;

  return (
    <div className="space-y-4">
      <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-md bg-violet-500/10 border border-violet-500/20 flex items-center justify-center text-violet-400">
            <CalendarClock className="w-4 h-4" strokeWidth={1.6} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Recurring Orders & Subscriptions</h3>
            <p className="text-xs text-zinc-400">
              Schedule weekly, monthly, or quarterly quotations generated idempotently per period.
            </p>
          </div>
        </div>
        {canManageSales && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={handleRunDue}
              className="btn-secondary text-xs min-h-[38px]"
            >
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>Run Due Now</span>
            </button>
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="btn-primary text-xs min-h-[38px]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Template</span>
            </button>
          </div>
        )}
      </div>

      {templates.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-2">
          <CalendarClock className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-semibold text-zinc-200">No recurring orders yet</p>
          <p className="text-xs text-zinc-500">
            Create a subscription or retainer template to auto-generate draft sales orders.
          </p>
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[600px]">
            <thead className="table-head">
              <tr>
                <th className="py-2.5 px-3 text-left">Template</th>
                <th className="py-2.5 px-3 text-left">Customer</th>
                <th className="py-2.5 px-3 text-left">Frequency</th>
                <th className="py-2.5 px-3 text-left">Next Run</th>
                <th className="py-2.5 px-3 text-right">Generated</th>
                <th className="py-2.5 px-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.id} className="table-row">
                  <td className="py-2.5 px-3 font-semibold text-zinc-100">{t.name}</td>
                  <td className="py-2.5 px-3 text-zinc-300">{t.customer_name}</td>
                  <td className="py-2.5 px-3 capitalize text-zinc-300">{t.frequency}</td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-zinc-300">
                    {fmtDate(t.next_run_date)}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-right text-zinc-300">
                    {t.created_count || 0}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                        t.active
                          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                          : "bg-zinc-500/10 text-zinc-400 border-zinc-500/20"
                      }`}
                    >
                      {t.active ? "Active" : "Paused"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New Recurring Sales Template"
        subtitle="Automatically generate draft sales orders on schedule."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="label-text">Template Name *</label>
            <input
              type="text"
              required
              placeholder="e.g. Monthly AMC Support Retainer"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input-field"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Customer *</label>
              <select
                required
                value={form.customer_id}
                onChange={(e) => setForm({ ...form, customer_id: e.target.value })}
                className="input-field"
              >
                <option value="">Select customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-text">Frequency</label>
              <select
                value={form.frequency}
                onChange={(e) => setForm({ ...form, frequency: e.target.value })}
                className="input-field"
              >
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Next Run Date *</label>
              <input
                type="date"
                required
                value={form.next_run_date}
                onChange={(e) => setForm({ ...form, next_run_date: e.target.value })}
                className="input-field font-mono"
              />
            </div>
            <div>
              <label className="label-text">Payment Terms</label>
              <select
                value={form.payment_terms}
                onChange={(e) => setForm({ ...form, payment_terms: e.target.value })}
                className="input-field"
              >
                <option value="immediate">Immediate</option>
                <option value="net_15">Net 15</option>
                <option value="net_30">Net 30</option>
                <option value="net_60">Net 60</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="label-text">Product / Service *</label>
              <select
                required
                value={form.product_id}
                onChange={(e) => setForm({ ...form, product_id: e.target.value })}
                className="input-field"
              >
                <option value="">Select product...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-text">Qty *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={form.qty}
                onChange={(e) => setForm({ ...form, qty: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Template</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
