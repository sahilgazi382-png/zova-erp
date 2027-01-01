import { useCallback, useEffect, useState } from "react";
import { Building2, CalendarClock, Loader2, Lock, Play, Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, formatDate, getCurrencySymbol, getTaxLabels } from "../utils/format";

export function AccountingAssetsTab() {
  const { company, canManageAccounting, canManageSettings } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [assets, setAssets] = useState([]);
  const [recurring, setRecurring] = useState([]);
  const [lock, setLock] = useState({ lock_date: "", note: "" });
  const [loading, setLoading] = useState(true);
  const [savingLock, setSavingLock] = useState(false);
  const [runningDue, setRunningDue] = useState(false);

  const [assetOpen, setAssetOpen] = useState(false);
  const [assetForm, setAssetForm] = useState({ name: "", category: "Equipment", purchase_date: new Date().toISOString().slice(0, 10), cost: "", salvage_value: "0", useful_life_months: "36" });
  const [savingAsset, setSavingAsset] = useState(false);

  const [recOpen, setRecOpen] = useState(false);
  const [recForm, setRecForm] = useState({ name: "", frequency: "monthly", next_run_date: new Date().toISOString().slice(0, 10), debit_account: "5100", credit_account: "1010", amount: "" });
  const [savingRec, setSavingRec] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [aRes, rRes, lRes] = await Promise.allSettled([
        api.listFixedAssets(),
        api.listRecurringJournals(),
        api.getFiscalLock(),
      ]);
      if (aRes.status === "fulfilled") setAssets(Array.isArray(aRes.value) ? aRes.value : []);
      if (rRes.status === "fulfilled") setRecurring(Array.isArray(rRes.value) ? rRes.value : []);
      if (lRes.status === "fulfilled" && lRes.value) setLock({ lock_date: lRes.value.lock_date || "", note: lRes.value.note || "" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveAsset = async (e) => {
    e.preventDefault();
    setSavingAsset(true);
    try {
      await api.createFixedAsset({
        name: assetForm.name.trim(),
        category: assetForm.category,
        purchase_date: assetForm.purchase_date,
        cost: Number(assetForm.cost),
        salvage_value: Number(assetForm.salvage_value || 0),
        useful_life_months: Number(assetForm.useful_life_months || 36),
      });
      showToast("Fixed asset registered", "success");
      setAssetOpen(false);
      setAssetForm({ name: "", category: "Equipment", purchase_date: new Date().toISOString().slice(0, 10), cost: "", salvage_value: "0", useful_life_months: "36" });
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save asset", "error");
    } finally {
      setSavingAsset(false);
    }
  };

  const handleDepreciate = async (assetId) => {
    try {
      await api.postAssetDepreciation(assetId);
      showToast("Monthly depreciation journal posted", "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Depreciation failed", "error");
    }
  };

  const handleSaveRec = async (e) => {
    e.preventDefault();
    if (!recForm.name.trim() || !recForm.amount) return;
    setSavingRec(true);
    try {
      await api.saveRecurringJournal({
        name: recForm.name.trim(),
        journal_code: "MISC",
        frequency: recForm.frequency,
        next_run_date: recForm.next_run_date,
        active: true,
        lines: [
          { account_code: recForm.debit_account, label: recForm.name, debit: Number(recForm.amount), credit: 0 },
          { account_code: recForm.credit_account, label: recForm.name, debit: 0, credit: Number(recForm.amount) },
        ],
      });
      showToast("Recurring journal saved", "success");
      setRecOpen(false);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save template", "error");
    } finally {
      setSavingRec(false);
    }
  };

  const handleRunDue = async () => {
    setRunningDue(true);
    try {
      const res = await api.runDueRecurringJournals();
      showToast(res.generated_count > 0 ? `Generated ${res.generated_count} journal entry(s)` : "No recurring journals due", "info");
      loadAll();
    } catch (err) {
      showToast(err.message || "Run due failed", "error");
    } finally {
      setRunningDue(false);
    }
  };

  const handleSaveLock = async (e) => {
    e.preventDefault();
    setSavingLock(true);
    try {
      await api.setFiscalLock({ lock_date: lock.lock_date || null, note: lock.note.trim() || null });
      showToast(lock.lock_date ? `Fiscal period locked through ${lock.lock_date}` : "Fiscal period unlocked", "success");
    } catch (err) {
      showToast(err.message || "Failed to update lock date", "error");
    } finally {
      setSavingLock(false);
    }
  };

  if (loading) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      {/* Fiscal Lock */}
      <div className="surface-panel p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-amber-400" strokeWidth={1.6} />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Fiscal Period Lock Date</h3>
            <p className="text-xs text-zinc-400">Blocks creating, posting, or reversing entries on or before this date.</p>
          </div>
        </div>
        <form onSubmit={handleSaveLock} className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label-text">Lock Through</label>
            <input type="date" disabled={!canManageSettings} value={lock.lock_date} onChange={(e) => setLock({ ...lock, lock_date: e.target.value })} className="input-field font-mono text-xs" />
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="label-text">Audit Note</label>
            <input type="text" disabled={!canManageSettings} placeholder="e.g. FY2025-26 closed by CA" value={lock.note} onChange={(e) => setLock({ ...lock, note: e.target.value })} className="input-field text-xs" />
          </div>
          {canManageSettings && (
            <button type="submit" disabled={savingLock} className="btn-primary text-xs min-h-[38px]">
              {savingLock && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save Lock
            </button>
          )}
        </form>
      </div>

      {/* Fixed Assets */}
      <div className="surface-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Fixed Assets & Depreciation</h3>
          </div>
          {canManageAccounting && (
            <button type="button" onClick={() => setAssetOpen(true)} className="btn-primary text-xs py-1.5">
              <Plus className="w-3.5 h-3.5" /> Register Asset
            </button>
          )}
        </div>
        {assets.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4 text-center">No fixed assets registered yet.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {assets.map((a) => {
              const pct = a.cost > 0 ? Math.min(100, Math.round((a.accumulated_depreciation / a.cost) * 100)) : 0;
              return (
                <div key={a.id} className="rounded-md border border-[#27272a] bg-[#09090b] p-3.5 space-y-2">
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="font-semibold text-sm text-zinc-100">{a.name}</div>
                      <div className="text-[11px] text-zinc-500">{a.category} • {fmtDate(a.purchase_date)}</div>
                    </div>
                    <span className="font-mono text-xs font-semibold text-emerald-400 tabular-nums">BV: {money(a.book_value)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#18181b] overflow-hidden border border-[#27272a]">
                    <div className="h-full bg-amber-500" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="flex justify-between items-center text-[11px] text-zinc-400 font-mono tabular-nums">
                    <span>Cost: {money(a.cost)} • Monthly: {money(a.monthly_depreciation)}</span>
                    {canManageAccounting && a.book_value > a.salvage_value && (
                      <button type="button" onClick={() => handleDepreciate(a.id)} className="btn-secondary py-1 px-2 text-[10px]">
                        Post Depr.
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recurring Journals */}
      <div className="surface-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-violet-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Recurring Journals</h3>
          </div>
          {canManageAccounting && (
            <div className="flex gap-2">
              <button type="button" disabled={runningDue} onClick={handleRunDue} className="btn-secondary text-xs py-1.5">
                {runningDue ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Run Due Now
              </button>
              <button type="button" onClick={() => setRecOpen(true)} className="btn-primary text-xs py-1.5">
                <Plus className="w-3.5 h-3.5" /> New Template
              </button>
            </div>
          )}
        </div>
        {recurring.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4 text-center">No recurring journal templates yet.</p>
        ) : (
          <div className="divide-y divide-[#27272a]">
            {recurring.map((r) => (
              <div key={r.id} className="flex justify-between items-center py-2 text-xs">
                <div>
                  <span className="font-semibold text-zinc-200">{r.name}</span>
                  <span className="text-zinc-500 ml-2 capitalize">{r.frequency}</span>
                </div>
                <span className="font-mono text-zinc-400">Next: {fmtDate(r.next_run_date)} ({r.created_count} posted)</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Asset Modal */}
      <Modal open={assetOpen} onClose={() => setAssetOpen(false)} title="Register Fixed Asset">
        <form onSubmit={handleSaveAsset} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label-text">Asset Name *</label><input type="text" required placeholder="MacBook Pro M4" value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} className="input-field" /></div>
            <div><label className="label-text">Category</label><input type="text" value={assetForm.category} onChange={(e) => setAssetForm({ ...assetForm, category: e.target.value })} className="input-field" /></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="label-text">Cost ({sym}) *</label><input type="number" min="1" step="0.01" required value={assetForm.cost} onChange={(e) => setAssetForm({ ...assetForm, cost: e.target.value })} className="input-field font-mono tabular-nums" /></div>
            <div><label className="label-text">Salvage ({sym})</label><input type="number" min="0" step="0.01" value={assetForm.salvage_value} onChange={(e) => setAssetForm({ ...assetForm, salvage_value: e.target.value })} className="input-field font-mono tabular-nums" /></div>
            <div><label className="label-text">Life (Months)</label><input type="number" min="1" required value={assetForm.useful_life_months} onChange={(e) => setAssetForm({ ...assetForm, useful_life_months: e.target.value })} className="input-field font-mono tabular-nums" /></div>
          </div>
          <div><label className="label-text">Purchase Date</label><input type="date" value={assetForm.purchase_date} onChange={(e) => setAssetForm({ ...assetForm, purchase_date: e.target.value })} className="input-field font-mono" /></div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setAssetOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingAsset} className="btn-primary">{savingAsset && <Loader2 className="w-4 h-4 animate-spin" />} Register</button>
          </div>
        </form>
      </Modal>

      {/* Recurring Journal Modal */}
      <Modal open={recOpen} onClose={() => setRecOpen(false)} title="New Recurring Journal">
        <form onSubmit={handleSaveRec} className="space-y-3">
          <div><label className="label-text">Template Name *</label><input type="text" required placeholder="Monthly Office Rent" value={recForm.name} onChange={(e) => setRecForm({ ...recForm, name: e.target.value })} className="input-field" /></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="label-text">Frequency</label><select value={recForm.frequency} onChange={(e) => setRecForm({ ...recForm, frequency: e.target.value })} className="input-field"><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></div>
            <div><label className="label-text">Next Run</label><input type="date" value={recForm.next_run_date} onChange={(e) => setRecForm({ ...recForm, next_run_date: e.target.value })} className="input-field font-mono" /></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="label-text">Debit Acc</label><input type="text" value={recForm.debit_account} onChange={(e) => setRecForm({ ...recForm, debit_account: e.target.value })} className="input-field font-mono" /></div>
            <div><label className="label-text">Credit Acc</label><input type="text" value={recForm.credit_account} onChange={(e) => setRecForm({ ...recForm, credit_account: e.target.value })} className="input-field font-mono" /></div>
            <div><label className="label-text">Amount ({sym}) *</label><input type="number" min="0.01" step="0.01" required value={recForm.amount} onChange={(e) => setRecForm({ ...recForm, amount: e.target.value })} className="input-field font-mono tabular-nums" /></div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setRecOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingRec} className="btn-primary">{savingRec && <Loader2 className="w-4 h-4 animate-spin" />} Save</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
