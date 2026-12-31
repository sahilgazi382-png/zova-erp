import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowRightCircle,
  CheckCircle2,
  Edit3,
  Loader2,
  Mail,
  Phone,
  Plus,
  Search,
  Target,
  Trash2,
  UserCheck,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmModal";
import { Modal } from "../components/Modal";
import { CardGridSkeleton } from "../components/Skeleton";
import { PageHeader } from "../components/PageHeader";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import {
  formatCurrency,
  getCurrencySymbol,
  getTaxLabels,
} from "../utils/format";

const STAGES = [
  { key: "all", label: "All" },
  { key: "new", label: "New" },
  { key: "contacted", label: "Contacted" },
  { key: "qualified", label: "Qualified" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
];

const STAGE_STYLES = {
  new: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  contacted: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  qualified: "bg-teal-500/10 text-teal-400 border-teal-500/20",
  won: "bg-[#18181b] text-zinc-100 border-zinc-600",
  lost: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

const SOURCES = [
  { value: "walk_in", label: "Walk-in" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "referral", label: "Referral" },
  { value: "website", label: "Website" },
  { value: "cold_call", label: "Phone / Cold Call" },
  { value: "indiamart", label: "IndiaMART / Marketplace" },
  { value: "other", label: "Other" },
];

const EMPTY_FORM = {
  name: "",
  contact_name: "",
  phone: "",
  email: "",
  company_name: "",
  source: "walk_in",
  expected_value: "",
  stage: "new",
  notes: "",
};

export function LeadsPage() {
  const { company, canManageSales: isAdmin } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();

  const [leads, setLeads] = useState([]);
  const [stageFilter, setStageFilter] = useState("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 280);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const loadLeads = useCallback(async () => {
    const params = {
      stage: stageFilter !== "all" ? stageFilter : undefined,
      search: debouncedSearch.trim() || undefined,
    };
    const cached = api.peekCache("/leads", params);
    if (Array.isArray(cached)) {
      setLeads(cached);
    }
    if (cached === undefined) setLoading(true);
    try {
      const data = await api.listLeads(params);
      setLeads(Array.isArray(data) ? data : []);
    } catch (err) {
      if (cached === undefined) {
        showToast(err.message || "Failed to load leads", "error");
      }
    } finally {
      setLoading(false);
    }
  }, [stageFilter, debouncedSearch, showToast]);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  useEffect(() => {
    const onRetry = () => loadLeads();
    window.addEventListener("zova:retry", onRetry);
    return () => window.removeEventListener("zova:retry", onRetry);
  }, [loadLeads]);

  const openCreateModal = useCallback(() => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    if (searchParams.get("new") === "1" && isAdmin) {
      openCreateModal();
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, isAdmin, openCreateModal, setSearchParams]);

  const openEditModal = (lead) => {
    setEditing(lead);
    setForm({
      name: lead.name || "",
      contact_name: lead.contact_name || "",
      phone: lead.phone || "",
      email: lead.email || "",
      company_name: lead.company_name || "",
      source: lead.source || "walk_in",
      expected_value: lead.expected_value ? String(lead.expected_value) : "",
      stage: lead.stage || "new",
      notes: lead.notes || "",
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      showToast("Lead name is required", "error");
      return;
    }
    if (form.expected_value !== "" && Number(form.expected_value) < 0) {
      showToast("Expected value cannot be negative", "error");
      return;
    }
    setSaving(true);
    const payload = {
      name: form.name.trim(),
      contact_name: form.contact_name.trim() || null,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      company_name: form.company_name.trim() || null,
      source: form.source || "walk_in",
      expected_value: Number(form.expected_value || 0),
      stage: form.stage,
      notes: form.notes.trim() || null,
    };

    try {
      if (editing) {
        await api.updateLead(editing.id, payload);
        showToast("Lead updated", "success");
      } else {
        await api.createLead(payload);
        showToast("Lead added to pipeline", "success");
      }
      setModalOpen(false);
      loadLeads();
    } catch (err) {
      showToast(err.message || "Failed to save lead", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleStageMove = async (lead, nextStage) => {
    setBusyId(lead.id);
    try {
      await api.updateLead(lead.id, { stage: nextStage });
      showToast(`Moved "${lead.name}" to ${nextStage}`, "success");
      loadLeads();
    } catch (err) {
      showToast(err.message || "Failed to move lead stage", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleConvert = async (lead) => {
    setBusyId(lead.id);
    try {
      const res = await api.convertLead(lead.id);
      showToast(
        `Converted to customer "${res.customer?.name || lead.name}" & marked Won!`,
"success"
      );
      loadLeads();
    } catch (err) {
      showToast(err.message || "Failed to convert lead", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (lead) => {
    const ok = await confirm({
      title: `Delete "${lead.name}"?`,
      message: "This lead will be permanently removed from your CRM pipeline.",
      confirmLabel: "Delete Lead",
      variant: "danger",
    });
    if (!ok) return;
    setBusyId(lead.id);
    try {
      await api.deleteLead(lead.id);
      showToast("Lead deleted", "success");
      loadLeads();
    } catch (err) {
      showToast(err.message || "Failed to delete lead", "error");
    } finally {
      setBusyId(null);
    }
  };

  const openPipelineValue = leads
    .filter((l) => l.stage === "new" || l.stage === "contacted" || l.stage === "qualified")
    .reduce((sum, l) => sum + (Number(l.expected_value) || 0), 0);

  return (
    <div className="space-y-5">
      <PageHeader
        module="CRM"
        title="CRM Leads Pipeline"
        subtitle="Track inquiries from first contact to won customer in one tap."
        actions={
          isAdmin && (
            <button
              type="button"
              id="add-lead-btn"
              onClick={openCreateModal}
              className="btn-primary"
            >
              <Plus className="w-4 h-4" strokeWidth={1.6} />
              <span>Add Lead</span>
            </button>
          )
        }
      />

      {/* Pipeline Summary */}
      <div className="surface-panel p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <Target className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Open Pipeline Value
            </div>
            <div className="font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
              {money(openPipelineValue)}
            </div>
          </div>
        </div>
        <div className="text-xs font-mono text-zinc-400 tabular-nums">
          {leads.length} {leads.length === 1 ? "lead" : "leads"} shown
        </div>
      </div>

      {/* Search & Stage Filters */}
      <div className="space-y-3">
        <div className="surface-panel p-3.5">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
            <input
              type="search"
              id="lead-search-input"
              placeholder="Search leads by name, company, phone, or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input-field pl-9"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {STAGES.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setStageFilter(key)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold border whitespace-nowrap transition-colors ${
                stageFilter === key
                  ? "bg-[#18181b] text-zinc-100 border-zinc-600"
                  : "bg-[#111113] text-zinc-400 border-[#27272a] hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Leads List */}
      {loading ? (
        <CardGridSkeleton count={4} />
      ) : leads.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <Target className="w-9 h-9 text-zinc-600 mx-auto" />
          <div>
            <p className="text-sm font-semibold text-zinc-200">No leads found</p>
            <p className="text-xs text-zinc-500 mt-1">
              {search || stageFilter !== "all"
                ? "Try clearing your search or stage filter."
                : "Add your first sales inquiry to track follow-ups and convert leads to customers."}
            </p>
          </div>
          {search || stageFilter !== "all" ? (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setStageFilter("all");
              }}
              className="btn-secondary min-h-[40px] text-xs mx-auto"
            >
              Clear filters
            </button>
          ) : (
            isAdmin && (
              <button
                type="button"
                onClick={openCreateModal}
                className="btn-primary min-h-[40px] text-xs mx-auto"
              >
                <Plus className="w-4 h-4" />
                <span>Add First Lead</span>
              </button>
            )
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {leads.map((lead) => {
            const busy = busyId === lead.id;
            const stageClass = STAGE_STYLES[lead.stage] || STAGE_STYLES.new;
            const converted = Boolean(lead.converted_customer_id);
            return (
              <div
                key={lead.id}
                className="surface-panel p-4 flex flex-col justify-between gap-3.5 hover:border-zinc-700 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-zinc-100 truncate">
                        {lead.name}
                      </h3>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize border ${stageClass}`}
                      >
                        {lead.stage}
                      </span>
                    </div>
                    {(lead.company_name || lead.contact_name) && (
                      <div className="text-xs text-zinc-400 mt-1 truncate">
                        {[lead.company_name, lead.contact_name].filter(Boolean).join(" • ")}
                      </div>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                      {money(lead.expected_value)}
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500 mt-0.5">
                      {String(lead.source || "walk_in").replace("_", " ")}
                    </div>
                  </div>
                </div>

                {(lead.phone || lead.email || lead.notes) && (
                  <div className="space-y-1 text-xs text-zinc-300 pt-2 border-t border-[#27272a]/80">
                    {lead.phone && (
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        <Phone className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span>{lead.phone}</span>
                      </div>
                    )}
                    {lead.email && (
                      <div className="flex items-center gap-2 truncate">
                        <Mail className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="truncate">{lead.email}</span>
                      </div>
                    )}
                    {lead.notes && (
                      <p className="text-zinc-400 text-[11px] pt-0.5">{lead.notes}</p>
                    )}
                  </div>
                )}

                {isAdmin && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#27272a]/80">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {lead.stage === "new" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStageMove(lead, "contacted")}
                          className="btn-secondary py-1 px-2.5 text-[11px]"
                        >
                          <ArrowRightCircle className="w-3 h-3" />
                          <span>Contacted</span>
                        </button>
                      )}
                      {lead.stage === "contacted" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStageMove(lead, "qualified")}
                          className="btn-secondary py-1 px-2.5 text-[11px]"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Qualify</span>
                        </button>
                      )}
                      {!converted && lead.stage !== "lost" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleConvert(lead)}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-400 transition-colors disabled:opacity-50"
                        >
                          <UserCheck className="w-3 h-3" />
                          <span>Convert to Customer</span>
                        </button>
                      )}
                      {converted && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Customer Created</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(lead)}
                        className="btn-secondary py-1 px-2 text-xs"
                        aria-label={`Edit ${lead.name}`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDelete(lead)}
                        className="btn-danger py-1 px-2 text-xs"
                        aria-label={`Delete ${lead.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Lead Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit Lead" : "Add CRM Lead"}
        subtitle="Capture opportunity details and expected deal value."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="lead-name" className="label-text">
              Deal / Lead Name *
            </label>
            <input
              id="lead-name"
              type="text"
              required
              placeholder="e.g. Bulk Uniform Order — Delhi School"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input-field"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="lead-company" className="label-text">
                Company Name
              </label>
              <input
                id="lead-company"
                type="text"
                placeholder="e.g. Metro Traders"
                value={form.company_name}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                className="input-field"
              />
            </div>
            <div>
              <label htmlFor="lead-contact" className="label-text">
                Contact Person
              </label>
              <input
                id="lead-contact"
                type="text"
                placeholder="e.g. Rajesh Verma"
                value={form.contact_name}
                onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="lead-phone" className="label-text">
                Phone
              </label>
              <input
                id="lead-phone"
                type="tel"
                placeholder="+91 98765 43210"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="lead-email" className="label-text">
                Email
              </label>
              <input
                id="lead-email"
                type="email"
                placeholder="contact@prospect.com"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="lead-value" className="label-text">
                Expected Value ({sym})
              </label>
              <input
                id="lead-value"
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                value={form.expected_value}
                onChange={(e) => setForm({ ...form, expected_value: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="lead-source" className="label-text">
                Source
              </label>
              <select
                id="lead-source"
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                className="input-field"
              >
                {SOURCES.map((src) => (
                  <option key={src.value} value={src.value}>
                    {src.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="lead-stage" className="label-text">
                Stage
              </label>
              <select
                id="lead-stage"
                value={form.stage}
                onChange={(e) => setForm({ ...form, stage: e.target.value })}
                className="input-field capitalize"
              >
                {STAGES.filter((s) => s.key !== "all").map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="lead-notes" className="label-text">
              Notes
            </label>
            <textarea
              id="lead-notes"
              rows={2}
              placeholder="Follow-up date, requirement details..."
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="input-field resize-none text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="btn-secondary min-h-[40px]"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary min-h-[40px]">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? "Saving..." : editing ? "Save Lead" : "Add Lead"}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
