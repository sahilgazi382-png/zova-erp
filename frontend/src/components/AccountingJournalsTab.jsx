import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, MessageSquare, Plus, RotateCcw, Trash2 } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, formatDate, getTaxLabels } from "../utils/format";

const JE_STYLE = {
  draft: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  posted: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  reversed: "bg-amber-500/10 text-amber-400 border-amber-500/20",
};

function emptyLine() {
  return { key: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, account_code: "5100", label: "", debit: "", credit: "" };
}

export function AccountingJournalsTab() {
  const { company, canManageAccounting } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [entries, setEntries] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [journals, setJournals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [busyId, setBusyId] = useState(null);

  const [open, setOpen] = useState(false);
  const [journalCode, setJournalCode] = useState("MISC");
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState("");
  const [narration, setNarration] = useState("");
  const [postNow, setPostNow] = useState(true);
  const [lines, setLines] = useState([emptyLine(), emptyLine()]);
  const [saving, setSaving] = useState(false);

  const [chatterEntry, setChatterEntry] = useState(null);
  const [chatter, setChatter] = useState([]);
  const [chatterText, setChatterText] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [eRes, aRes, jRes] = await Promise.allSettled([
        api.listJournalEntries(statusFilter !== "all" ? { status: statusFilter } : undefined),
        api.listAccounts(),
        api.listJournals(),
      ]);
      if (eRes.status === "fulfilled") setEntries(Array.isArray(eRes.value) ? eRes.value : []);
      if (aRes.status === "fulfilled") setAccounts(Array.isArray(aRes.value) ? aRes.value : []);
      if (jRes.status === "fulfilled") setJournals(Array.isArray(jRes.value) ? jRes.value : []);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const totalDebit = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const balanced = totalDebit > 0 && Math.abs(totalDebit - totalCredit) < 0.005;

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!balanced) {
      showToast("Journal entry must be balanced (Debit == Credit > 0)", "error");
      return;
    }
    setSaving(true);
    try {
      await api.createJournalEntry({
        journal_code: journalCode,
        entry_date: entryDate,
        reference: reference.trim() || null,
        narration: narration.trim() || null,
        post_immediately: postNow,
        lines: lines.map((l) => ({
          account_code: l.account_code,
          label: l.label.trim() || null,
          debit: Number(l.debit || 0),
          credit: Number(l.credit || 0),
        })),
      });
      showToast("Journal entry saved", "success");
      setOpen(false);
      setReference("");
      setNarration("");
      setLines([emptyLine(), emptyLine()]);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save journal entry", "error");
    } finally {
      setSaving(false);
    }
  };

  const handlePost = async (id) => {
    setBusyId(id);
    try {
      await api.postJournalEntry(id);
      showToast("Entry posted", "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to post entry", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleReverse = async (id) => {
    setBusyId(id);
    try {
      await api.reverseJournalEntry(id);
      showToast("Reversing entry created & posted", "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to reverse entry", "error");
    } finally {
      setBusyId(null);
    }
  };

  const openChatter = async (entry) => {
    setChatterEntry(entry);
    try {
      const data = await api.getAccountingChatter(entry.id);
      setChatter(Array.isArray(data) ? data : []);
    } catch {
      setChatter([]);
    }
  };

  const postChatter = async (e) => {
    e.preventDefault();
    if (!chatterEntry || !chatterText.trim()) return;
    try {
      const row = await api.postAccountingChatter(chatterEntry.id, { entry_type: "note", message: chatterText.trim() });
      setChatter((prev) => [row, ...prev]);
      setChatterText("");
    } catch (err) {
      showToast(err.message || "Failed to post note", "error");
    }
  };

  if (loading) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-4">
      <div className="surface-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">Journal Entries (Double-Entry)</h3>
          <p className="text-xs text-zinc-400">Strict Debit = Credit validation with draft, posted, and reversed audit trails.</p>
        </div>
        {canManageAccounting && (
          <button type="button" onClick={() => setOpen(true)} className="btn-primary text-xs min-h-[38px]">
            <Plus className="w-3.5 h-3.5" />
            <span>New Journal Entry</span>
          </button>
        )}
      </div>

      <div className="flex gap-1.5">
        {["all", "draft", "posted", "reversed"].map((st) => (
          <button key={st} type="button" onClick={() => setStatusFilter(st)} className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize border ${statusFilter === st ? "bg-[#18181b] text-zinc-100 border-zinc-600" : "bg-[#111113] text-zinc-400 border-[#27272a]"}`}>
            {st}
          </button>
        ))}
      </div>

      {entries.length === 0 ? (
        <div className="surface-panel p-10 text-center text-xs text-zinc-500">No journal entries recorded yet.</div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[680px]">
            <thead className="table-head">
              <tr>
                <th className="py-2.5 px-3 text-left">Entry #</th>
                <th className="py-2.5 px-3 text-left">Journal</th>
                <th className="py-2.5 px-3 text-left">Date</th>
                <th className="py-2.5 px-3 text-left">Narration</th>
                <th className="py-2.5 px-3 text-right">Amount</th>
                <th className="py-2.5 px-3 text-left">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="table-row">
                  <td className="py-2 px-3 font-mono font-semibold text-zinc-100">{e.entry_number}</td>
                  <td className="py-2 px-3 font-mono text-zinc-400">{e.journal_code}</td>
                  <td className="py-2 px-3 font-mono text-zinc-400">{fmtDate(e.entry_date)}</td>
                  <td className="py-2 px-3 text-zinc-200 truncate max-w-[220px]">{e.narration || e.reference || "—"}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-zinc-100">{money(e.total_debit)}</td>
                  <td className="py-2 px-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium capitalize border ${JE_STYLE[e.status] || JE_STYLE.draft}`}>{e.status}</span>
                  </td>
                  <td className="py-2 px-3 text-right">
                    <div className="inline-flex gap-1">
                      {canManageAccounting && e.status === "draft" && (
                        <button type="button" disabled={busyId === e.id} onClick={() => handlePost(e.id)} className="btn-primary py-1 px-2 text-[11px]">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Post</span>
                        </button>
                      )}
                      {canManageAccounting && e.status === "posted" && (
                        <button type="button" disabled={busyId === e.id} onClick={() => handleReverse(e.id)} className="btn-secondary py-1 px-2 text-[11px]">
                          <RotateCcw className="w-3 h-3" />
                          <span>Reverse</span>
                        </button>
                      )}
                      <button type="button" onClick={() => openChatter(e)} className="btn-secondary py-1 px-1.5" title="Chatter">
                        <MessageSquare className="w-3 h-3" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="New Journal Entry" subtitle="Debit total must equal Credit total before saving." size="lg">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="label-text">Journal</label>
              <select value={journalCode} onChange={(e) => setJournalCode(e.target.value)} className="input-field text-xs">
                {journals.map((j) => <option key={j.code} value={j.code}>{j.code} — {j.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label-text">Entry Date *</label>
              <input type="date" required value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className="input-field font-mono text-xs" />
            </div>
            <div>
              <label className="label-text">Reference</label>
              <input type="text" placeholder="Optional ref" value={reference} onChange={(e) => setReference(e.target.value)} className="input-field text-xs" />
            </div>
          </div>
          <div>
            <label className="label-text">Narration</label>
            <input type="text" placeholder="Description of accounting adjustment..." value={narration} onChange={(e) => setNarration(e.target.value)} className="input-field text-xs" />
          </div>

          <div className="space-y-2 border-t border-[#27272a] pt-3">
            <div className="flex justify-between items-center">
              <span className="text-xs font-semibold text-zinc-200">Journal Lines</span>
              <button type="button" onClick={() => setLines((prev) => [...prev, emptyLine()])} className="btn-secondary py-1 px-2 text-xs">
                <Plus className="w-3 h-3" /> Add Line
              </button>
            </div>
            {lines.map((l) => (
              <div
                key={l.key}
                className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center p-2.5 sm:p-0 rounded-md sm:rounded-none bg-[#18181b]/60 sm:bg-transparent border sm:border-0 border-[#27272a]"
              >
                <select
                  value={l.account_code}
                  onChange={(e) => setLines((prev) => prev.map((r) => (r.key === l.key ? { ...r, account_code: e.target.value } : r)))}
                  className="input-field col-span-2 sm:col-span-4 text-xs"
                >
                  {accounts.map((a) => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
                </select>
                <input
                  type="text"
                  placeholder="Label"
                  value={l.label}
                  onChange={(e) => setLines((prev) => prev.map((r) => (r.key === l.key ? { ...r, label: e.target.value } : r)))}
                  className="input-field col-span-2 sm:col-span-3 text-xs"
                />
                <input
                  type="number" min="0" step="0.01" placeholder="Debit"
                  value={l.debit}
                  onChange={(e) => setLines((prev) => prev.map((r) => (r.key === l.key ? { ...r, debit: e.target.value, credit: e.target.value ? "" : r.credit } : r)))}
                  className="input-field col-span-1 sm:col-span-2 font-mono text-xs tabular-nums"
                />
                <input
                  type="number" min="0" step="0.01" placeholder="Credit"
                  value={l.credit}
                  onChange={(e) => setLines((prev) => prev.map((r) => (r.key === l.key ? { ...r, credit: e.target.value, debit: e.target.value ? "" : r.debit } : r)))}
                  className="input-field col-span-1 sm:col-span-2 font-mono text-xs tabular-nums"
                />
                <button type="button" disabled={lines.length <= 2} onClick={() => setLines((prev) => prev.filter((r) => r.key !== l.key))} className="btn-danger col-span-2 sm:col-span-1 py-2 px-2 disabled:opacity-30" aria-label="Remove journal line">
                  <Trash2 className="w-3.5 h-3.5 mx-auto" />
                </button>
              </div>
            ))}
          </div>

          <div className={`rounded-md border p-2.5 text-xs flex justify-between font-mono tabular-nums ${balanced ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" : "bg-rose-500/10 border-rose-500/20 text-rose-400"}`}>
            <span>Debit: {money(totalDebit)} | Credit: {money(totalCredit)}</span>
            <span>{balanced ? "Balanced" : `Diff: ${money(totalDebit - totalCredit)}`}</span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#27272a]">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input type="checkbox" checked={postNow} onChange={(e) => setPostNow(e.target.checked)} />
              <span>Post immediately</span>
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={!balanced || saving} className="btn-primary disabled:opacity-40">
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save Entry</span>
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(chatterEntry)} onClose={() => setChatterEntry(null)} title={`Chatter — ${chatterEntry?.entry_number || ""}`}>
        <div className="space-y-3">
          {canManageAccounting && (
            <form onSubmit={postChatter} className="flex gap-2">
              <input type="text" placeholder="Add internal note..." value={chatterText} onChange={(e) => setChatterText(e.target.value)} className="input-field flex-1 text-xs" />
              <button type="submit" className="btn-primary text-xs px-3">Post</button>
            </form>
          )}
          <div className="space-y-1.5 max-h-52 overflow-y-auto">
            {chatter.map((c) => (
              <div key={c.id} className="rounded border border-[#27272a] bg-[#09090b] p-2.5 text-xs">
                <div className="flex justify-between text-[11px] text-zinc-500">
                  <span className="font-semibold text-zinc-300">{c.author_name || "Team"}</span>
                  <span className="font-mono">{fmtDate(c.created_at)}</span>
                </div>
                <p className="text-zinc-200 mt-1">{c.message}</p>
              </div>
            ))}
            {chatter.length === 0 && <p className="text-xs text-zinc-500">No notes yet.</p>}
          </div>
        </div>
      </Modal>
    </div>
  );
}
