import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Search } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";

const TYPE_BADGE = {
  asset: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  liability: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  equity: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  income: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  expense: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

export function AccountingCoaTab() {
  const { canManageAccounting } = useAuth();
  const { showToast } = useToast();
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ code: "", name: "", account_type: "expense", parent_code: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listAccounts();
      setAccounts(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load Chart of Accounts", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      if (typeFilter !== "all" && a.account_type !== typeFilter) return false;
      if (!q) return true;
      return a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q);
    });
  }, [accounts, typeFilter, search]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.saveAccount({
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        account_type: form.account_type,
        parent_code: form.parent_code.trim().toUpperCase() || null,
        is_active: true,
      });
      showToast("Account saved", "success");
      setOpen(false);
      setForm({ code: "", name: "", account_type: "expense", parent_code: "" });
      load();
    } catch (err) {
      showToast(err.message || "Failed to save account", "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <ListSkeleton rows={5} />;

  return (
    <div className="space-y-4">
      <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">Chart of Accounts</h3>
          <p className="text-xs text-zinc-400">Standard double-entry accounts auto-seeded with custom account support.</p>
        </div>
        {canManageAccounting && (
          <button type="button" onClick={() => setOpen(true)} className="btn-primary text-xs min-h-[38px]">
            <Plus className="w-3.5 h-3.5" />
            <span>New Account</span>
          </button>
        )}
      </div>

      <div className="surface-panel p-3.5 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.6} />
          <input type="search" placeholder="Search by code or account name..." value={search} onChange={(e) => setSearch(e.target.value)} className="input-field pl-9 text-xs" />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {["all", "asset", "liability", "equity", "income", "expense"].map((t) => (
            <button key={t} type="button" onClick={() => setTypeFilter(t)} className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize border whitespace-nowrap ${typeFilter === t ? "bg-[#18181b] text-zinc-100 border-zinc-600" : "bg-[#111113] text-zinc-400 border-[#27272a]"}`}>
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="table-shell overflow-x-auto">
        <table className="w-full min-w-[520px] text-xs">
          <thead className="table-head">
            <tr>
              <th className="py-2.5 px-3 text-left">Code</th>
              <th className="py-2.5 px-3 text-left">Account Name</th>
              <th className="py-2.5 px-3 text-left">Type</th>
              <th className="py-2.5 px-3 text-left">Parent</th>
              <th className="py-2.5 px-3 text-right">Origin</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((a) => (
              <tr key={a.code} className="table-row">
                <td className="py-2 px-3 font-mono font-semibold text-zinc-100">{a.code}</td>
                <td className="py-2 px-3 text-zinc-200">{a.name}</td>
                <td className="py-2 px-3">
                  <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium capitalize border ${TYPE_BADGE[a.account_type] || TYPE_BADGE.expense}`}>
                    {a.account_type}
                  </span>
                </td>
                <td className="py-2 px-3 font-mono text-zinc-500">{a.parent_code || "—"}</td>
                <td className="py-2 px-3 text-right text-zinc-500">{a.is_system ? "System" : "Custom"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Add Account" subtitle="Create or update a Chart of Accounts code.">
        <form onSubmit={handleSave} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="label-text">Code *</label>
              <input type="text" required placeholder="5400" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="input-field font-mono uppercase" />
            </div>
            <div className="sm:col-span-2">
              <label className="label-text">Account Name *</label>
              <input type="text" required placeholder="Software Subscriptions" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input-field" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Account Type *</label>
              <select value={form.account_type} onChange={(e) => setForm({ ...form, account_type: e.target.value })} className="input-field">
                <option value="asset">Asset</option>
                <option value="liability">Liability</option>
                <option value="equity">Equity</option>
                <option value="income">Income</option>
                <option value="expense">Expense</option>
              </select>
            </div>
            <div>
              <label className="label-text">Parent Code</label>
              <input type="text" placeholder="Optional" value={form.parent_code} onChange={(e) => setForm({ ...form, parent_code: e.target.value })} className="input-field font-mono uppercase" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Account</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
