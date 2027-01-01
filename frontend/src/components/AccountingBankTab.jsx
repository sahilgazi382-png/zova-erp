import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Landmark, Loader2, Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, formatDate, getCurrencySymbol, getTaxLabels } from "../utils/format";

export function AccountingBankTab() {
  const { company, canManageAccounting } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [banks, setBanks] = useState([]);
  const [stmts, setStmts] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);

  const [bankOpen, setBankOpen] = useState(false);
  const [bankForm, setBankForm] = useState({ name: "", bank_name: "", account_number_last4: "", opening_balance: "0", account_code: "1010" });
  const [savingBank, setSavingBank] = useState(false);

  const [stmtOpen, setStmtOpen] = useState(false);
  const [stmtForm, setStmtForm] = useState({ bank_account_id: "", tx_date: new Date().toISOString().slice(0, 10), description: "", reference: "", amount: "", csvBatch: "" });
  const [savingStmt, setSavingStmt] = useState(false);

  const [reconLine, setReconLine] = useState(null);
  const [reconForm, setReconForm] = useState({ match_type: "manual_account", match_ref: "", account_code: "4000", note: "" });
  const [reconciling, setReconciling] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, sRes, aRes] = await Promise.allSettled([
        api.listBankAccounts(),
        api.listBankStatements(),
        api.listAccounts(),
      ]);
      if (bRes.status === "fulfilled") setBanks(Array.isArray(bRes.value) ? bRes.value : []);
      if (sRes.status === "fulfilled") setStmts(Array.isArray(sRes.value) ? sRes.value : []);
      if (aRes.status === "fulfilled") setAccounts(Array.isArray(aRes.value) ? aRes.value : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveBank = async (e) => {
    e.preventDefault();
    setSavingBank(true);
    try {
      await api.saveBankAccount({
        name: bankForm.name.trim(),
        bank_name: bankForm.bank_name.trim() || null,
        account_number_last4: bankForm.account_number_last4.trim() || null,
        currency: tax.currencyCode,
        opening_balance: Number(bankForm.opening_balance || 0),
        account_code: bankForm.account_code,
      });
      showToast("Bank account saved", "success");
      setBankOpen(false);
      setBankForm({ name: "", bank_name: "", account_number_last4: "", opening_balance: "0", account_code: "1010" });
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save bank account", "error");
    } finally {
      setSavingBank(false);
    }
  };

  const handleSaveStmt = async (e) => {
    e.preventDefault();
    if (!stmtForm.bank_account_id) {
      showToast("Select a bank account", "error");
      return;
    }
    const lines = [];
    if (stmtForm.csvBatch.trim()) {
      stmtForm.csvBatch
        .trim()
        .split("\n")
        .forEach((raw) => {
          const [tx_date, description, amount, reference] = raw.split(",").map((p) => (p || "").trim());
          if (tx_date && description && !Number.isNaN(Number(amount))) {
            lines.push({
              bank_account_id: stmtForm.bank_account_id,
              tx_date: tx_date.slice(0, 10),
              description,
              reference: reference || null,
              amount: Number(amount),
            });
          }
        });
    } else if (stmtForm.description.trim() && stmtForm.amount !== "") {
      lines.push({
        bank_account_id: stmtForm.bank_account_id,
        tx_date: stmtForm.tx_date,
        description: stmtForm.description.trim(),
        reference: stmtForm.reference.trim() || null,
        amount: Number(stmtForm.amount),
      });
    }
    if (lines.length === 0) {
      showToast("Enter a statement line or valid CSV rows (date,description,amount,ref)", "error");
      return;
    }
    setSavingStmt(true);
    try {
      await api.addBankStatements({ lines });
      showToast(`Imported ${lines.length} statement line(s)`, "success");
      setStmtOpen(false);
      setStmtForm({ ...stmtForm, description: "", reference: "", amount: "", csvBatch: "" });
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to import statement lines", "error");
    } finally {
      setSavingStmt(false);
    }
  };

  const handleReconcile = async (e) => {
    e.preventDefault();
    if (!reconLine) return;
    setReconciling(true);
    try {
      await api.reconcileBankStatement(reconLine.id, {
        match_type: reconForm.match_type,
        match_ref: reconForm.match_ref.trim() || null,
        account_code: reconForm.match_type === "manual_account" ? reconForm.account_code : null,
        note: reconForm.note.trim() || null,
      });
      showToast("Statement line reconciled", "success");
      setReconLine(null);
      loadAll();
    } catch (err) {
      showToast(err.message || "Reconciliation failed", "error");
    } finally {
      setReconciling(false);
    }
  };

  if (loading) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      <div className="surface-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-sky-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Bank & Cash Accounts</h3>
          </div>
          {canManageAccounting && (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={banks.length === 0}
                onClick={() => {
                  setStmtForm((prev) => ({ ...prev, bank_account_id: prev.bank_account_id || banks[0]?.id || "" }));
                  setStmtOpen(true);
                }}
                className="btn-secondary text-xs py-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Import Statement
              </button>
              <button type="button" onClick={() => setBankOpen(true)} className="btn-primary text-xs py-1.5">
                <Plus className="w-3.5 h-3.5" /> Add Bank / Cash
              </button>
            </div>
          )}
        </div>
        {banks.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4 text-center">Add a bank or cash account to start statement reconciliation.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {banks.map((b) => (
              <div key={b.id} className="rounded-md border border-[#27272a] bg-[#09090b] p-3.5 space-y-1">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-sm text-zinc-100">{b.name}</span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-zinc-400">
                    {b.account_number_last4 ? `•••• ${b.account_number_last4}` : b.account_code}
                  </span>
                </div>
                <div className="font-mono text-lg font-semibold text-emerald-400 tabular-nums">
                  {money(b.current_balance)}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {b.unmatched_count} unmatched line(s)
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="surface-panel p-4 space-y-3">
        <h3 className="text-sm font-semibold text-zinc-100">Bank Statement Lines</h3>
        {stmts.length === 0 ? (
          <p className="text-xs text-zinc-500 py-6 text-center">No statement lines imported yet.</p>
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs min-w-[660px]">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Date</th>
                  <th className="py-2 px-3 text-left">Account</th>
                  <th className="py-2 px-3 text-left">Description</th>
                  <th className="py-2 px-3 text-right">Amount</th>
                  <th className="py-2 px-3 text-left">Status</th>
                  <th className="py-2 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {stmts.map((s) => (
                  <tr key={s.id} className="table-row">
                    <td className="py-2 px-3 font-mono text-zinc-400">{fmtDate(s.tx_date)}</td>
                    <td className="py-2 px-3 text-zinc-300">{s.bank_account_name}</td>
                    <td className="py-2 px-3 text-zinc-200">{s.description}</td>
                    <td className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${s.amount >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {s.amount >= 0 ? `+${money(s.amount)}` : money(s.amount)}
                    </td>
                    <td className="py-2 px-3">
                      <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium capitalize border ${s.status === "matched" ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-amber-500/10 text-amber-400 border-amber-500/20"}`}>
                        {s.status}{s.matched_ref ? ` • ${s.matched_ref}` : ""}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right">
                      {s.status === "unmatched" && canManageAccounting && (
                        <button
                          type="button"
                          onClick={() => {
                            setReconLine(s);
                            setReconForm({ match_type: "manual_account", match_ref: s.reference || "", account_code: s.amount >= 0 ? "4000" : "5100", note: "" });
                          }}
                          className="btn-primary py-1 px-2.5 text-[11px]"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Reconcile
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Bank Modal */}
      <Modal open={bankOpen} onClose={() => setBankOpen(false)} title="Add Bank / Cash Account">
        <form onSubmit={handleSaveBank} className="space-y-3">
          <div><label className="label-text">Account Label *</label><input type="text" required placeholder="HDFC Current Account" value={bankForm.name} onChange={(e) => setBankForm({ ...bankForm, name: e.target.value })} className="input-field" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label-text">Bank Name</label><input type="text" value={bankForm.bank_name} onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })} className="input-field" /></div>
            <div><label className="label-text">Last 4 Digits</label><input type="text" maxLength={8} value={bankForm.account_number_last4} onChange={(e) => setBankForm({ ...bankForm, account_number_last4: e.target.value })} className="input-field font-mono" /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label-text">Opening Balance ({sym})</label><input type="number" step="0.01" value={bankForm.opening_balance} onChange={(e) => setBankForm({ ...bankForm, opening_balance: e.target.value })} className="input-field font-mono tabular-nums" /></div>
            <div><label className="label-text">CoA Code</label><input type="text" value={bankForm.account_code} onChange={(e) => setBankForm({ ...bankForm, account_code: e.target.value })} className="input-field font-mono" /></div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setBankOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingBank} className="btn-primary">{savingBank && <Loader2 className="w-4 h-4 animate-spin" />} Save</button>
          </div>
        </form>
      </Modal>

      {/* Import Statements Modal */}
      <Modal open={stmtOpen} onClose={() => setStmtOpen(false)} title="Add / Import Statement Lines" subtitle="Add a single entry or paste CSV rows: YYYY-MM-DD,Description,Amount,Ref">
        <form onSubmit={handleSaveStmt} className="space-y-3">
          <div>
            <label className="label-text">Bank Account *</label>
            <select required value={stmtForm.bank_account_id} onChange={(e) => setStmtForm({ ...stmtForm, bank_account_id: e.target.value })} className="input-field text-xs">
              {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input type="date" value={stmtForm.tx_date} onChange={(e) => setStmtForm({ ...stmtForm, tx_date: e.target.value })} className="input-field font-mono" />
            <input type="text" placeholder="Description" value={stmtForm.description} onChange={(e) => setStmtForm({ ...stmtForm, description: e.target.value })} className="input-field" />
            <input type="number" step="0.01" placeholder="+/- Amount" value={stmtForm.amount} onChange={(e) => setStmtForm({ ...stmtForm, amount: e.target.value })} className="input-field font-mono tabular-nums" />
          </div>
          <div>
            <label className="label-text">Or Paste CSV Batch</label>
            <textarea rows={3} placeholder="2027-01-01,Client Payment,15000,UTR123&#10;2027-01-02,Office Rent,-5000,CHQ01" value={stmtForm.csvBatch} onChange={(e) => setStmtForm({ ...stmtForm, csvBatch: e.target.value })} className="input-field font-mono text-xs resize-none" />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setStmtOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingStmt} className="btn-primary">{savingStmt && <Loader2 className="w-4 h-4 animate-spin" />} Import</button>
          </div>
        </form>
      </Modal>

      {/* Reconcile Modal */}
      <Modal open={Boolean(reconLine)} onClose={() => setReconLine(null)} title="Reconcile Bank Line" subtitle={reconLine ? `${reconLine.description} (${money(reconLine.amount)})` : ""}>
        <form onSubmit={handleReconcile} className="space-y-3">
          <div>
            <label className="label-text">Match Against</label>
            <select value={reconForm.match_type} onChange={(e) => setReconForm({ ...reconForm, match_type: e.target.value })} className="input-field text-xs">
              <option value="manual_account">Counter Account (Auto Journal Entry)</option>
              <option value="invoice">Sales Invoice</option>
              <option value="purchase_bill">Purchase Bill</option>
              <option value="payment">Payment</option>
              <option value="expense">Expense</option>
            </select>
          </div>
          {reconForm.match_type === "manual_account" && (
            <div>
              <label className="label-text">Account</label>
              <select value={reconForm.account_code} onChange={(e) => setReconForm({ ...reconForm, account_code: e.target.value })} className="input-field text-xs">
                {accounts.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
              </select>
            </div>
          )}
          <div><label className="label-text">Reference #</label><input type="text" placeholder="INV-..., UTR..., etc." value={reconForm.match_ref} onChange={(e) => setReconForm({ ...reconForm, match_ref: e.target.value })} className="input-field text-xs font-mono" /></div>
          <div><label className="label-text">Note</label><input type="text" value={reconForm.note} onChange={(e) => setReconForm({ ...reconForm, note: e.target.value })} className="input-field text-xs" /></div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setReconLine(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={reconciling} className="btn-primary">{reconciling && <Loader2 className="w-4 h-4 animate-spin" />} Match & Reconcile</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
