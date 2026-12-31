import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2, Plus, Search, Trash2, Wallet } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmModal";
import { Modal } from "../components/Modal";
import { ListSkeleton } from "../components/Skeleton";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { formatDate, formatINR } from "../utils/format";

const CATEGORIES = ["Rent", "Electricity", "Salary", "Transport", "Marketing", "Other"];

const CATEGORY_STYLES = {
  Rent: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  Electricity: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  Salary: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  Transport: "bg-teal-500/15 text-teal-300 border-teal-500/30",
  Marketing: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  Other: "bg-slate-500/15 text-slate-300 border-slate-500/30",
};

const PAYMENT_MODES = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "card", label: "Card" },
  { value: "cheque", label: "Cheque" },
];

const EMPTY_FORM = {
  category: "Rent",
  title: "",
  amount: "",
  expense_date: new Date().toISOString().slice(0, 10),
  payment_mode: "cash",
  notes: "",
};

export function ExpensesPage() {
  const { isAdmin } = useAuth();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();

  const [expenses, setExpenses] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [monthFilter, setMonthFilter] = useState("");
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listExpenses(
        categoryFilter !== "All" ? { category: categoryFilter } : undefined
      );
      setExpenses(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load expenses", "error");
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, showToast]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  useEffect(() => {
    if (searchParams.get("new") === "1" && isAdmin) {
      setForm({ ...EMPTY_FORM, expense_date: new Date().toISOString().slice(0, 10) });
      setModalOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, isAdmin, setSearchParams]);

  const filteredExpenses = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return expenses.filter((e) => {
      if (monthFilter && !String(e.expense_date || "").startsWith(monthFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        (e.title || "").toLowerCase().includes(q) ||
        (e.notes || "").toLowerCase().includes(q) ||
        (e.category || "").toLowerCase().includes(q)
      );
    });
  }, [expenses, debouncedSearch, monthFilter]);

  const totalAmount = filteredExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) {
      showToast("Please enter an expense title", "error");
      return;
    }
    if (!(Number(form.amount) > 0)) {
      showToast("Amount must be greater than 0", "error");
      return;
    }
    setSaving(true);
    try {
      await api.createExpense({
        category: form.category,
        title: form.title.trim(),
        amount: Number(form.amount),
        expense_date: form.expense_date || undefined,
        payment_mode: form.payment_mode,
        notes: form.notes.trim() || null,
      });
      showToast("Expense recorded", "success");
      setModalOpen(false);
      setForm({ ...EMPTY_FORM, expense_date: new Date().toISOString().slice(0, 10) });
      loadExpenses();
    } catch (err) {
      showToast(err.message || "Failed to save expense", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (expense) => {
    const ok = await confirm({
      title: "Delete expense?",
      message: `Remove "${expense.title}" (${formatINR(expense.amount)})? This will update your Net Profit report.`,
      confirmLabel: "Delete",
      variant: "danger",
    });
    if (!ok) return;

    setDeletingId(expense.id);
    try {
      await api.deleteExpense(expense.id);
      showToast("Expense deleted", "success");
      loadExpenses();
    } catch (err) {
      showToast(err.message || "Failed to delete expense", "error");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-50">Expenses</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Track rent, salaries, electricity, transport, and daily overheads for accurate Net Profit.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            id="add-expense-btn"
            onClick={() => {
              setForm({ ...EMPTY_FORM, expense_date: new Date().toISOString().slice(0, 10) });
              setModalOpen(true);
            }}
            className="btn-primary self-start sm:self-auto min-h-[42px]"
          >
            <Plus className="w-4 h-4" />
            <span>Add Expense</span>
          </button>
        )}
      </div>

      {/* Summary Banner */}
      <div className="glass-panel p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {categoryFilter === "All" ? "Total Expenses" : `${categoryFilter} Spend`}
              {monthFilter ? ` • ${monthFilter}` : ""}
            </div>
            <div className="font-mono text-2xl font-extrabold text-rose-300 tabular-nums">
              {formatINR(totalAmount)}
            </div>
          </div>
        </div>
        <div className="text-xs text-slate-400 font-mono">
          {filteredExpenses.length} {filteredExpenses.length === 1 ? "entry" : "entries"}
        </div>
      </div>

      {/* Search & Month Filter */}
      <div className="glass-panel p-3.5 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            placeholder="Search by title, notes, or category..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field pl-10"
          />
        </div>
        <div className="flex items-center gap-2">
          <input
            type="month"
            aria-label="Filter by month"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="input-field font-mono sm:w-44"
          />
          {monthFilter && (
            <button
              type="button"
              onClick={() => setMonthFilter("")}
              className="btn-secondary py-2 px-3 text-xs min-h-[42px]"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Category Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {["All", ...CATEGORIES].map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat)}
            className={`px-3.5 py-2 rounded-full text-xs font-semibold border whitespace-nowrap transition-colors ${
              categoryFilter === cat
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                : "bg-obsidian-900/70 text-slate-400 border-slate-700/50 hover:text-slate-200"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* List */}
      {loading ? (
        <ListSkeleton count={4} />
      ) : filteredExpenses.length === 0 ? (
        <div className="glass-panel p-10 text-center space-y-3">
          <Wallet className="w-9 h-9 text-slate-600 mx-auto" />
          <div>
            <p className="text-sm font-semibold text-slate-200">No expenses found</p>
            <p className="text-xs text-slate-500 mt-1">
              {search || monthFilter || categoryFilter !== "All"
                ? "Try clearing your search or filter selections."
                : "Log operating expenses to see real net profit on your dashboard."}
            </p>
          </div>
          {isAdmin && !search && !monthFilter && categoryFilter === "All" && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="btn-primary py-2 text-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Record First Expense</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredExpenses.map((exp) => {
            const catClass = CATEGORY_STYLES[exp.category] || CATEGORY_STYLES.Other;
            return (
              <div
                key={exp.id}
                className="glass-panel p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:border-slate-600/60 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-100 truncate">
                      {exp.title}
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${catClass}`}
                    >
                      {exp.category}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1 font-mono">
                    {formatDate(exp.expense_date)} •{" "}
                    {String(exp.payment_mode || "cash").replace("_", " ").toUpperCase()}
                    {exp.notes && <span className="font-sans text-slate-500"> • {exp.notes}</span>}
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span className="font-mono text-lg font-extrabold text-rose-300 tabular-nums">
                    {formatINR(exp.amount)}
                  </span>
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={deletingId === exp.id}
                      onClick={() => handleDelete(exp)}
                      className="btn-danger py-2 px-3 text-xs min-h-[38px]"
                      aria-label={`Delete ${exp.title}`}
                    >
                      {deletingId === exp.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Expense Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Record Business Expense"
        subtitle="Deducted automatically from your Net Profit calculation."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="exp-category" className="label-text">
                Category
              </label>
              <select
                id="exp-category"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="input-field"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="exp-date" className="label-text">
                Date
              </label>
              <input
                id="exp-date"
                type="date"
                value={form.expense_date}
                onChange={(e) => setForm({ ...form, expense_date: e.target.value })}
                className="input-field font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="exp-title" className="label-text">
              Description / Title *
            </label>
            <input
              id="exp-title"
              type="text"
              required
              placeholder="e.g. December Shop Rent"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="input-field"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="exp-amount" className="label-text">
                Amount (₹) *
              </label>
              <input
                id="exp-amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className="input-field font-mono"
              />
            </div>
            <div>
              <label htmlFor="exp-mode" className="label-text">
                Payment Mode
              </label>
              <select
                id="exp-mode"
                value={form.payment_mode}
                onChange={(e) => setForm({ ...form, payment_mode: e.target.value })}
                className="input-field"
              >
                {PAYMENT_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="exp-notes" className="label-text">
              Notes (Optional)
            </label>
            <textarea
              id="exp-notes"
              rows={2}
              placeholder="Receipt number, vendor, or remarks..."
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="input-field resize-none text-xs"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-3 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="btn-secondary min-h-[42px]"
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary min-h-[42px]">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? "Saving..." : "Save Expense"}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
