import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRightCircle,
  CheckCircle2,
  Edit3,
  FileText,
  LayoutGrid,
  List,
  Loader2,
  Mail,
  MessageSquare,
  Paperclip,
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
import { formatCurrency, formatDate, getCurrencySymbol, getTaxLabels } from "../utils/format";

const KANBAN_STAGES = [
  { key: "new", label: "New", prob: 15, badge: "bg-sky-500/10 text-sky-400 border-sky-500/20" },
  { key: "qualified", label: "Qualified", prob: 40, badge: "bg-teal-500/10 text-teal-400 border-teal-500/20" },
  { key: "proposal", label: "Proposal", prob: 65, badge: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20" },
  { key: "negotiation", label: "Negotiation", prob: 80, badge: "bg-amber-500/10 text-amber-400 border-amber-500/20" },
  { key: "won", label: "Won", prob: 100, badge: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" },
  { key: "lost", label: "Lost", prob: 0, badge: "bg-rose-500/10 text-rose-400 border-rose-500/20" },
];

const STAGE_STYLES = {
  new: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  contacted: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  qualified: "bg-teal-500/10 text-teal-400 border-teal-500/20",
  proposal: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  negotiation: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  won: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  lost: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

const SOURCES = [
  { value: "walk_in", label: "Walk-in" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "referral", label: "Referral" },
  { value: "website", label: "Website" },
  { value: "cold_call", label: "Phone / Cold Call" },
  { value: "indiamart", label: "Marketplace" },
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

function normalizeKanbanStage(st) {
  if (st === "contacted") return "qualified";
  return KANBAN_STAGES.some((k) => k.key === st) ? st : "new";
}

export function LeadsPage() {
  const { company, canManageSales: isAdmin } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [leads, setLeads] = useState([]);
  const [viewMode, setViewMode] = useState("kanban");
  const [stageFilter, setStageFilter] = useState("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [dragLeadId, setDragLeadId] = useState(null);

  // Lost reason modal
  const [lostModalLead, setLostModalLead] = useState(null);
  const [lostReason, setLostReason] = useState("");

  // Chatter modal
  const [chatterLead, setChatterLead] = useState(null);
  const [chatter, setChatter] = useState([]);
  const [chatterText, setChatterText] = useState("");
  const [chatterType, setChatterType] = useState("note");
  const [activityKind, setActivityKind] = useState("call");
  const [dueDate, setDueDate] = useState("");
  const [attachName, setAttachName] = useState("");
  const [attachUrl, setAttachUrl] = useState("");
  const [postingChatter, setPostingChatter] = useState(false);

  const loadLeads = useCallback(async () => {
    const cached = api.peekCache("/sales/leads");
    if (Array.isArray(cached)) setLeads(cached);
    if (cached === undefined) setLoading(true);
    try {
      const data = await api.listEnrichedLeads();
      setLeads(Array.isArray(data) ? data : []);
    } catch {
      try {
        const fallback = await api.listLeads();
        setLeads(Array.isArray(fallback) ? fallback : []);
      } catch (err) {
        if (cached === undefined) showToast(err.message || "Failed to load leads", "error");
      }
    } finally {
      setLoading(false);
    }
  }, [showToast]);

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

  const filteredLeads = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return leads.filter((l) => {
      if (viewMode === "list" && stageFilter !== "all" && normalizeKanbanStage(l.stage) !== stageFilter) {
        return false;
      }
      if (!q) return true;
      return (
        l.name?.toLowerCase().includes(q) ||
        l.company_name?.toLowerCase().includes(q) ||
        l.contact_name?.toLowerCase().includes(q) ||
        l.phone?.toLowerCase().includes(q) ||
        l.email?.toLowerCase().includes(q)
      );
    });
  }, [leads, debouncedSearch, stageFilter, viewMode]);

  const openPipelineValue = leads
    .filter((l) => !["won", "lost"].includes(l.stage))
    .reduce((sum, l) => sum + Number(l.expected_revenue ?? l.expected_value ?? 0), 0);

  const weightedPipelineValue = leads
    .filter((l) => !["won", "lost"].includes(l.stage))
    .reduce((sum, l) => {
      const val = Number(l.expected_revenue ?? l.expected_value ?? 0);
      const prob = Number(l.probability_pct ?? 20);
      return sum + (val * prob) / 100;
    }, 0);

  const openEditModal = (lead) => {
    setEditing(lead);
    setForm({
      name: lead.name || "",
      contact_name: lead.contact_name || "",
      phone: lead.phone || "",
      email: lead.email || "",
      company_name: lead.company_name || "",
      source: lead.source || "walk_in",
      expected_value: String(lead.expected_revenue ?? lead.expected_value ?? ""),
      stage: ["new", "contacted", "qualified", "won", "lost"].includes(lead.db_stage || lead.stage)
        ? lead.db_stage || lead.stage
        : "qualified",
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

  const handleStageMove = async (lead, nextStage, reason = null) => {
    if (nextStage === "lost" && reason === null) {
      setLostModalLead(lead);
      setLostReason("");
      return;
    }
    setBusyId(lead.id);
    try {
      await api.updateLeadStage(lead.id, {
        stage: nextStage,
        expected_revenue: Number(lead.expected_revenue ?? lead.expected_value ?? 0),
        lost_reason: nextStage === "lost" ? reason || "No reason specified" : null,
      });
      showToast(`Moved "${lead.name}" to ${nextStage}`, "success");
      loadLeads();
    } catch (err) {
      showToast(err.message || "Failed to move lead stage", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleConvertCustomer = async (lead) => {
    setBusyId(lead.id);
    try {
      const res = await api.convertLead(lead.id);
      showToast(`Customer "${res.customer?.name || lead.name}" created & marked Won!`, "success");
      loadLeads();
    } catch (err) {
      showToast(err.message || "Failed to convert lead", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleConvertQuote = async (lead) => {
    setBusyId(lead.id);
    try {
      const res = await api.convertLeadToQuote(lead.id, {});
      showToast(`Created quotation ${res.order?.order_number || ""}!`, "success");
      loadLeads();
      navigate("/invoices?tab=orders");
    } catch (err) {
      showToast(err.message || "Failed to convert lead to quotation", "error");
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

  const openChatter = async (lead) => {
    setChatterLead(lead);
    setChatter([]);
    try {
      const data = await api.getSalesChatter("lead", lead.id);
      setChatter(Array.isArray(data) ? data : []);
    } catch {
      setChatter([]);
    }
  };

  const handlePostChatter = async (e) => {
    e.preventDefault();
    if (!chatterLead || !chatterText.trim()) return;
    setPostingChatter(true);
    try {
      const entry = await api.postSalesChatter("lead", chatterLead.id, {
        entry_type: chatterType,
        activity_kind: chatterType === "activity" ? activityKind : null,
        due_date: chatterType === "activity" && dueDate ? dueDate : null,
        message: chatterText.trim(),
        attachment:
          chatterType === "attachment" && attachName.trim()
            ? { filename: attachName.trim(), url: attachUrl.trim() || null }
            : null,
      });
      setChatter((prev) => [entry, ...prev]);
      setChatterText("");
      setDueDate("");
      setAttachName("");
      setAttachUrl("");
      showToast("Activity logged", "success");
    } catch (err) {
      showToast(err.message || "Failed to post chatter", "error");
    } finally {
      setPostingChatter(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        module="CRM"
        title="CRM Leads Pipeline"
        subtitle="Kanban pipeline, weighted forecasts, activities, and 1-click quotation conversion."
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex p-0.5 rounded-md bg-[#18181b] border border-[#27272a]">
              <button
                type="button"
                onClick={() => setViewMode("kanban")}
                className={`p-1.5 rounded text-xs ${viewMode === "kanban" ? "bg-[#27272a] text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}
                aria-label="Kanban view"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`p-1.5 rounded text-xs ${viewMode === "list" ? "bg-[#27272a] text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}
                aria-label="List view"
              >
                <List className="w-4 h-4" />
              </button>
            </div>
            {isAdmin && (
              <button type="button" id="add-lead-btn" onClick={openCreateModal} className="btn-primary">
                <Plus className="w-4 h-4" strokeWidth={1.6} />
                <span>Add Lead</span>
              </button>
            )}
          </div>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="surface-panel p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <Target className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Open Pipeline
            </div>
            <div className="font-mono text-xl font-semibold text-zinc-100 tabular-nums">
              {money(openPipelineValue)}
            </div>
          </div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Weighted Forecast
          </div>
          <div className="font-mono text-xl font-semibold text-sky-400 tabular-nums mt-0.5">
            {money(weightedPipelineValue)}
          </div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Active Leads
          </div>
          <div className="font-mono text-xl font-semibold text-zinc-100 tabular-nums mt-0.5">
            {leads.length}
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="surface-panel p-3.5">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
          <input
            type="search"
            placeholder="Search leads by deal, company, contact, phone, or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field pl-9"
          />
        </div>
      </div>

      {viewMode === "list" && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setStageFilter("all")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium border ${stageFilter === "all" ? "bg-[#18181b] text-zinc-100 border-zinc-600" : "bg-[#111113] text-zinc-400 border-[#27272a]"}`}
          >
            All
          </button>
          {KANBAN_STAGES.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setStageFilter(s.key)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium border whitespace-nowrap ${stageFilter === s.key ? "bg-[#18181b] text-zinc-100 border-zinc-600" : "bg-[#111113] text-zinc-400 border-[#27272a]"}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <CardGridSkeleton count={4} />
      ) : viewMode === "kanban" ? (
        <div className="flex gap-3 overflow-x-auto pb-3 items-start">
          {KANBAN_STAGES.map((col) => {
            const colLeads = filteredLeads.filter((l) => normalizeKanbanStage(l.stage) === col.key);
            const colTotal = colLeads.reduce((sum, l) => sum + Number(l.expected_revenue ?? l.expected_value ?? 0), 0);
            return (
              <div
                key={col.key}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (!dragLeadId || !isAdmin) return;
                  const dropped = leads.find((l) => l.id === dragLeadId);
                  setDragLeadId(null);
                  if (dropped && normalizeKanbanStage(dropped.stage) !== col.key) {
                    handleStageMove(dropped, col.key);
                  }
                }}
                className="min-w-[260px] w-[272px] shrink-0 rounded-lg border border-[#27272a] bg-[#111113] p-2.5 space-y-2.5"
              >
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-zinc-100">{col.label}</span>
                    <span className="text-[10px] font-mono text-zinc-500">({colLeads.length})</span>
                  </div>
                  <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                    {money(colTotal)}
                  </span>
                </div>

                <div className="space-y-2 min-h-[80px]">
                  {colLeads.map((lead) => (
                    <div
                      key={lead.id}
                      draggable={isAdmin}
                      onDragStart={() => setDragLeadId(lead.id)}
                      className="rounded-md border border-[#27272a] bg-[#09090b] p-3 space-y-2 hover:border-zinc-700 transition-colors cursor-grab active:cursor-grabbing"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold text-zinc-100 leading-snug">
                          {lead.name}
                        </div>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#18181b] text-zinc-400 border border-[#27272a] shrink-0 tabular-nums">
                          {lead.probability_pct ?? col.prob}%
                        </span>
                      </div>
                      {(lead.company_name || lead.contact_name) && (
                        <div className="text-[11px] text-zinc-400 truncate">
                          {[lead.company_name, lead.contact_name].filter(Boolean).join(" • ")}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                          {money(lead.expected_revenue ?? lead.expected_value)}
                        </span>
                        <span className="text-zinc-500 uppercase text-[10px]">
                          {String(lead.source || "walk_in").replace("_", " ")}
                        </span>
                      </div>
                      {lead.lost_reason && col.key === "lost" && (
                        <div className="text-[10px] text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded px-2 py-1">
                          Lost: {lead.lost_reason}
                        </div>
                      )}
                      {isAdmin && (
                        <div className="flex flex-wrap items-center justify-between gap-1 pt-2 border-t border-[#27272a]/70">
                          <div className="flex items-center gap-1">
                            {col.key !== "lost" && (
                              <button
                                type="button"
                                disabled={busyId === lead.id}
                                onClick={() => handleConvertQuote(lead)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 hover:bg-indigo-500/20"
                                title="Convert to Quotation"
                              >
                                <FileText className="w-3 h-3" />
                                <span>Quote</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openChatter(lead)}
                              className="p-1 rounded border border-[#27272a] text-zinc-400 hover:text-zinc-200"
                              title="Chatter & Activities"
                            >
                              <MessageSquare className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(lead)}
                              className="p-1 rounded border border-[#27272a] text-zinc-400 hover:text-zinc-200"
                              title="Edit"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                            {col.key !== "lost" && col.key !== "won" && (
                              <button
                                type="button"
                                onClick={() => handleStageMove(lead, "lost")}
                                className="p-1 rounded border border-rose-500/20 text-rose-400 hover:bg-rose-500/10 text-[10px]"
                                title="Mark Lost"
                              >
                                Lost
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  {colLeads.length === 0 && (
                    <div className="text-[11px] text-zinc-600 text-center py-6 border border-dashed border-[#27272a] rounded-md">
                      Drop leads here
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : filteredLeads.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-2">
          <Target className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-semibold text-zinc-200">No leads found</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredLeads.map((lead) => {
            const busy = busyId === lead.id;
            const stageClass = STAGE_STYLES[lead.stage] || STAGE_STYLES.new;
            const converted = Boolean(lead.converted_customer_id);
            return (
              <div key={lead.id} className="surface-panel p-4 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-zinc-100 truncate">{lead.name}</h3>
                      <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${stageClass}`}>
                        {lead.stage} • {lead.probability_pct ?? 20}%
                      </span>
                    </div>
                    {(lead.company_name || lead.contact_name) && (
                      <div className="text-xs text-zinc-400 mt-1 truncate">
                        {[lead.company_name, lead.contact_name].filter(Boolean).join(" • ")}
                      </div>
                    )}
                  </div>
                  <div className="font-mono text-sm font-semibold text-emerald-400 tabular-nums shrink-0">
                    {money(lead.expected_revenue ?? lead.expected_value)}
                  </div>
                </div>
                {(lead.phone || lead.email) && (
                  <div className="space-y-1 text-xs text-zinc-300 pt-2 border-t border-[#27272a]/70">
                    {lead.phone && (
                      <div className="flex items-center gap-2 font-mono">
                        <Phone className="w-3.5 h-3.5 text-zinc-500" />
                        <span>{lead.phone}</span>
                      </div>
                    )}
                    {lead.email && (
                      <div className="flex items-center gap-2 truncate">
                        <Mail className="w-3.5 h-3.5 text-zinc-500" />
                        <span className="truncate">{lead.email}</span>
                      </div>
                    )}
                  </div>
                )}
                {isAdmin && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#27272a]/70">
                    <div className="flex flex-wrap gap-1.5">
                      {lead.stage !== "won" && lead.stage !== "lost" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleConvertQuote(lead)}
                          className="btn-secondary py-1 px-2 text-[11px]"
                        >
                          <FileText className="w-3 h-3 text-indigo-400" />
                          <span>Create Quote</span>
                        </button>
                      )}
                      {!converted && lead.stage !== "lost" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleConvertCustomer(lead)}
                          className="btn-secondary py-1 px-2 text-[11px]"
                        >
                          <UserCheck className="w-3 h-3 text-emerald-400" />
                          <span>Customer</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openChatter(lead)}
                        className="btn-secondary py-1 px-2 text-[11px]"
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span>Chatter</span>
                      </button>
                      {lead.stage !== "won" && lead.stage !== "lost" && (
                        <button
                          type="button"
                          onClick={() => handleStageMove(lead, "proposal")}
                          className="btn-secondary py-1 px-2 text-[11px]"
                        >
                          <ArrowRightCircle className="w-3 h-3" />
                          <span>Proposal</span>
                        </button>
                      )}
                    </div>
                    <div className="flex gap-1">
                      <button type="button" onClick={() => openEditModal(lead)} className="btn-secondary py-1 px-2 text-xs">
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" disabled={busy} onClick={() => handleDelete(lead)} className="btn-danger py-1 px-2 text-xs">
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
            <label className="label-text">Deal / Lead Name *</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input-field"
              placeholder="e.g. Annual Enterprise License"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Company Name</label>
              <input type="text" value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} className="input-field" />
            </div>
            <div>
              <label className="label-text">Contact Person</label>
              <input type="text" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} className="input-field" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Phone</label>
              <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="input-field font-mono" />
            </div>
            <div>
              <label className="label-text">Email</label>
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="input-field" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="label-text">Expected Value ({sym})</label>
              <input type="number" min="0" step="0.01" value={form.expected_value} onChange={(e) => setForm({ ...form, expected_value: e.target.value })} className="input-field font-mono tabular-nums" />
            </div>
            <div>
              <label className="label-text">Source</label>
              <select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} className="input-field">
                {SOURCES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-text">Stage</label>
              <select value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value })} className="input-field">
                <option value="new">New</option>
                <option value="contacted">Contacted</option>
                <option value="qualified">Qualified</option>
                <option value="won">Won</option>
                <option value="lost">Lost</option>
              </select>
            </div>
          </div>
          <div>
            <label className="label-text">Notes</label>
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="input-field resize-none text-xs" />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{editing ? "Save Lead" : "Add Lead"}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Lost Reason Modal */}
      <Modal
        open={Boolean(lostModalLead)}
        onClose={() => setLostModalLead(null)}
        title="Mark Lead as Lost"
        subtitle={lostModalLead?.name || ""}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const target = lostModalLead;
            setLostModalLead(null);
            if (target) handleStageMove(target, "lost", lostReason.trim() || "No reason specified");
          }}
          className="space-y-4"
        >
          <div>
            <label className="label-text">Lost Reason *</label>
            <input
              type="text"
              required
              placeholder="e.g. Price too high, went with competitor, no budget"
              value={lostReason}
              onChange={(e) => setLostReason(e.target.value)}
              className="input-field"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setLostModalLead(null)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-danger">Mark Lost</button>
          </div>
        </form>
      </Modal>

      {/* Chatter Modal */}
      <Modal
        open={Boolean(chatterLead)}
        onClose={() => setChatterLead(null)}
        title={`Chatter — ${chatterLead?.name || ""}`}
        subtitle="Log calls, emails, meetings, follow-ups, and attachment references."
      >
        <div className="space-y-3">
          {isAdmin && (
            <form onSubmit={handlePostChatter} className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <select value={chatterType} onChange={(e) => setChatterType(e.target.value)} className="input-field w-auto text-xs">
                  <option value="note">Internal Note</option>
                  <option value="activity">Schedule Activity</option>
                  <option value="attachment">Attachment Ref</option>
                </select>
                {chatterType === "activity" && (
                  <>
                    <select value={activityKind} onChange={(e) => setActivityKind(e.target.value)} className="input-field w-auto text-xs">
                      <option value="call">Call</option>
                      <option value="email">Email</option>
                      <option value="meeting">Meeting</option>
                      <option value="followup">Follow-up</option>
                    </select>
                    <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="input-field w-auto text-xs font-mono" />
                  </>
                )}
                {chatterType === "attachment" && (
                  <>
                    <input type="text" placeholder="Filename" value={attachName} onChange={(e) => setAttachName(e.target.value)} className="input-field w-32 text-xs" />
                    <input type="url" placeholder="URL" value={attachUrl} onChange={(e) => setAttachUrl(e.target.value)} className="input-field flex-1 text-xs" />
                  </>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Write note or activity details..."
                  value={chatterText}
                  onChange={(e) => setChatterText(e.target.value)}
                  className="input-field flex-1 text-xs"
                />
                <button type="submit" disabled={postingChatter} className="btn-primary text-xs px-3">
                  {postingChatter ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Post"}
                </button>
              </div>
            </form>
          )}
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {chatter.map((c) => (
              <div key={c.id} className="rounded-md border border-[#27272a] bg-[#09090b] p-2.5 text-xs">
                <div className="flex justify-between text-[11px] text-zinc-500">
                  <span className="font-semibold text-zinc-300">
                    {c.author_name || "Team"} • <span className="uppercase">{c.activity_kind || c.entry_type}</span>
                    {c.due_date ? ` (Due ${c.due_date})` : ""}
                  </span>
                  <span className="font-mono">{fmtDate(c.created_at)}</span>
                </div>
                <p className="text-zinc-200 mt-1">{c.message}</p>
                {c.attachment?.filename && (
                  <div className="flex items-center gap-1 mt-1 text-[11px] text-sky-400">
                    <Paperclip className="w-3 h-3" />
                    {c.attachment.url ? (
                      <a href={c.attachment.url} target="_blank" rel="noreferrer" className="underline">{c.attachment.filename}</a>
                    ) : (
                      <span>{c.attachment.filename}</span>
                    )}
                  </div>
                )}
              </div>
            ))}
            {chatter.length === 0 && (
              <p className="text-xs text-zinc-500 text-center py-4">No activities logged yet.</p>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
