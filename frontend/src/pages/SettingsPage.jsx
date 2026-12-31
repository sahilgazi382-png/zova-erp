import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Globe,
  Info,
  KeyRound,
  Landmark,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmModal";
import { Modal } from "../components/Modal";
import { ListSkeleton } from "../components/Skeleton";
import { PlanBadge } from "../components/StatusBadge";
import { INDIAN_STATES, getStateLabel } from "../constants/indianStates";
import {
  COUNTRIES,
  CURRENCIES,
  DATE_FORMATS,
  TAX_REGIMES,
  TIMEZONES,
  getCountryPreset,
} from "../constants/localization";
import { formatDate } from "../utils/format";

const RBAC_ROLES = [
  { value: "owner", label: "Owner", desc: "Full workspace ownership & billing" },
  { value: "admin", label: "Admin", desc: "Full access to settings & modules" },
  { value: "accountant", label: "Accountant", desc: "Invoices, payments, taxes & expenses" },
  { value: "sales", label: "Sales", desc: "Leads, customers, quotes & invoices" },
  { value: "inventory_manager", label: "Inventory Manager", desc: "Products, stock & purchases" },
  { value: "viewer", label: "Viewer", desc: "Read-only reporting access" },
  { value: "staff", label: "Staff", desc: "Standard member lookup access" },
];

const ROLE_LABEL_MAP = Object.fromEntries(RBAC_ROLES.map((r) => [r.value, r.label]));

const ROLE_BADGE_STYLES = {
  owner: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  admin: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  accountant: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  sales: "bg-violet-500/10 text-violet-400 border-violet-500/20",
  inventory_manager: "bg-teal-500/10 text-teal-400 border-teal-500/20",
  viewer: "bg-[#18181b] text-zinc-400 border-[#27272a]",
  staff: "bg-[#18181b] text-zinc-300 border-[#27272a]",
};

const AUDIT_ENTITY_TYPES = [
  { value: "", label: "All Entities" },
  { value: "invoice", label: "Invoices" },
  { value: "payment", label: "Payments" },
  { value: "purchase", label: "Purchases" },
  { value: "stock", label: "Stock" },
  { value: "lead", label: "CRM Leads" },
  { value: "team", label: "Team" },
  { value: "company", label: "Company" },
  { value: "api_key", label: "API Keys" },
];

const EMPTY_MEMBER = {
  full_name: "",
  email: "",
  password: "",
  role: "staff",
};

function formatAuditTime(isoStr, dateFormat) {
  if (!isoStr) return "—";
  try {
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return String(isoStr);
    const datePart = formatDate(isoStr.slice(0, 10), dateFormat);
    const timePart = dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `${datePart} ${timePart}`;
  } catch {
    return String(isoStr);
  }
}

export function SettingsPage() {
  const { user, company, subscription, isAdmin, updateCompany } = useAuth();
  const { showToast } = useToast();
  const confirm = useConfirm();

  const [activeTab, setActiveTab] = useState("localization");

  // Business & Localization form state
  const [name, setName] = useState(company?.name || "");
  const [gstin, setGstin] = useState(company?.gstin || "");
  const [stateCode, setStateCode] = useState(company?.state_code || "");
  const [countryCode, setCountryCode] = useState(company?.country_code || "IN");
  const [currencyCode, setCurrencyCode] = useState(company?.currency_code || "INR");
  const [taxRegime, setTaxRegime] = useState(company?.tax_regime || "gst");
  const [taxIdLabel, setTaxIdLabel] = useState(company?.tax_id_label || "GSTIN");
  const [dateFormat, setDateFormat] = useState(company?.date_format || "DD/MM/YYYY");
  const [timezone, setTimezone] = useState(company?.timezone || "Asia/Kolkata");
  const [saving, setSaving] = useState(false);

  // Document Layout & Bank form state
  const [logoUrl, setLogoUrl] = useState(company?.logo_url || "");
  const [invoiceFooter, setInvoiceFooter] = useState(company?.invoice_footer || "");
  const [bankName, setBankName] = useState(company?.bank_name || "");
  const [bankAccountNo, setBankAccountNo] = useState(company?.bank_account_no || "");
  const [bankIfscSwift, setBankIfscSwift] = useState(company?.bank_ifsc_swift || "");
  const [bankIban, setBankIban] = useState(company?.bank_iban || "");
  const [savingBranding, setSavingBranding] = useState(false);

  // Team management (admin/owner only)
  const [team, setTeam] = useState([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [memberForm, setMemberForm] = useState(EMPTY_MEMBER);
  const [creatingMember, setCreatingMember] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState(null);

  // Audit Log (admin/owner only)
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditEntityFilter, setAuditEntityFilter] = useState("");

  // API Keys & Backup (admin/owner only)
  const [apiKeys, setApiKeys] = useState([]);
  const [keysLoading, setKeysLoading] = useState(false);
  const [newKeyModalOpen, setNewKeyModalOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [creatingKey, setCreatingKey] = useState(false);
  const [createdSecretKey, setCreatedSecretKey] = useState(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [revokingKeyId, setRevokingKeyId] = useState(null);
  const [exportingBackup, setExportingBackup] = useState(false);

  useEffect(() => {
    setName(company?.name || "");
    setGstin(company?.gstin || "");
    setStateCode(company?.state_code || "");
    setCountryCode(company?.country_code || "IN");
    setCurrencyCode(company?.currency_code || "INR");
    setTaxRegime(company?.tax_regime || "gst");
    setTaxIdLabel(company?.tax_id_label || "GSTIN");
    setDateFormat(company?.date_format || "DD/MM/YYYY");
    setTimezone(company?.timezone || "Asia/Kolkata");
    setLogoUrl(company?.logo_url || "");
    setInvoiceFooter(company?.invoice_footer || "");
    setBankName(company?.bank_name || "");
    setBankAccountNo(company?.bank_account_no || "");
    setBankIfscSwift(company?.bank_ifsc_swift || "");
    setBankIban(company?.bank_iban || "");
  }, [company]);

  const handleCountryChange = (nextCountry) => {
    setCountryCode(nextCountry);
    const preset = getCountryPreset(nextCountry);
    if (preset) {
      setCurrencyCode(preset.currency_code);
      setTaxRegime(preset.tax_regime);
      setTaxIdLabel(preset.tax_id_label);
      setDateFormat(preset.date_format);
      setTimezone(preset.timezone);
    }
  };

  const loadTeam = useCallback(async () => {
    if (!isAdmin) return;
    setTeamLoading(true);
    try {
      const data = await api.listTeam();
      setTeam(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load team members", "error");
    } finally {
      setTeamLoading(false);
    }
  }, [isAdmin, showToast]);

  const loadAuditLogs = useCallback(async () => {
    if (!isAdmin) return;
    setAuditLoading(true);
    try {
      const data = await api.listAuditLogs({
        entity_type: auditEntityFilter || undefined,
        limit: 100,
      });
      setAuditLogs(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load audit logs", "error");
    } finally {
      setAuditLoading(false);
    }
  }, [isAdmin, auditEntityFilter, showToast]);

  const loadApiKeys = useCallback(async () => {
    if (!isAdmin) return;
    setKeysLoading(true);
    try {
      const data = await api.listApiKeys();
      setApiKeys(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load API keys", "error");
    } finally {
      setKeysLoading(false);
    }
  }, [isAdmin, showToast]);

  useEffect(() => {
    if (activeTab === "team") loadTeam();
    if (activeTab === "audit") loadAuditLogs();
    if (activeTab === "api") loadApiKeys();
  }, [activeTab, loadTeam, loadAuditLogs, loadApiKeys]);

  const handleSaveLocalization = async (e) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    try {
      await updateCompany({
        name: name.trim(),
        gstin: gstin.trim().toUpperCase() || null,
        state_code: stateCode.trim().toUpperCase() || null,
        country_code: countryCode,
        currency_code: currencyCode,
        tax_regime: taxRegime,
        tax_id_label: taxIdLabel.trim() || "Tax ID",
        date_format: dateFormat,
        timezone,
      });
      showToast("Company & localization settings saved", "success");
    } catch (err) {
      showToast(err.message || "Failed to update company settings", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBranding = async (e) => {
    e.preventDefault();
    if (!isAdmin) return;
    const trimmedLogo = logoUrl.trim();
    if (trimmedLogo && !/^https?:\/\//i.test(trimmedLogo)) {
      showToast("Logo URL must start with https:// or http://", "error");
      return;
    }
    setSavingBranding(true);
    try {
      await updateCompany({
        logo_url: trimmedLogo || null,
        invoice_footer: invoiceFooter.trim() || null,
        bank_name: bankName.trim() || null,
        bank_account_no: bankAccountNo.trim() || null,
        bank_ifsc_swift: bankIfscSwift.trim().toUpperCase() || null,
        bank_iban: bankIban.trim().toUpperCase() || null,
      });
      showToast("Document layout & bank details saved", "success");
    } catch (err) {
      showToast(err.message || "Failed to save branding & bank details", "error");
    } finally {
      setSavingBranding(false);
    }
  };

  const handleAddMember = async (e) => {
    e.preventDefault();
    setCreatingMember(true);
    try {
      const created = await api.createTeamMember({
        full_name: memberForm.full_name.trim(),
        email: memberForm.email.trim().toLowerCase(),
        password: memberForm.password,
        role: memberForm.role,
      });
      showToast(
        `Added ${created.full_name || created.email} as ${ROLE_LABEL_MAP[created.role] || created.role}`,
        "success"
      );
      setMemberModalOpen(false);
      setMemberForm(EMPTY_MEMBER);
      loadTeam();
    } catch (err) {
      showToast(err.message || "Failed to add team member", "error");
    } finally {
      setCreatingMember(false);
    }
  };

  const handleUpdateMember = async (member, updates, successMsg) => {
    setUpdatingUserId(member.id);
    try {
      await api.updateTeamMember(member.id, updates);
      showToast(successMsg, "success");
      loadTeam();
    } catch (err) {
      showToast(err.message || "Failed to update team member", "error");
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleCreateApiKey = async (e) => {
    e.preventDefault();
    if (newKeyName.trim().length < 2) {
      showToast("Please enter a descriptive key name (min 2 characters)", "error");
      return;
    }
    setCreatingKey(true);
    try {
      const res = await api.createApiKey({ name: newKeyName.trim() });
      setCreatedSecretKey(res?.secret_key || null);
      setCopiedSecret(false);
      setNewKeyName("");
      showToast("API key generated — copy it now", "success");
      loadApiKeys();
    } catch (err) {
      showToast(err.message || "Failed to generate API key", "error");
    } finally {
      setCreatingKey(false);
    }
  };

  const handleCopySecret = async () => {
    if (!createdSecretKey) return;
    try {
      await navigator.clipboard.writeText(createdSecretKey);
      setCopiedSecret(true);
      showToast("Secret key copied to clipboard", "success");
    } catch {
      showToast("Could not copy automatically — please select and copy the key", "error");
    }
  };

  const handleRevokeApiKey = async (keyRow) => {
    const ok = await confirm({
      title: "Revoke API key?",
      message: `Key "${keyRow.name}" (${keyRow.key_prefix}) will be permanently deactivated and can no longer authenticate requests.`,
      confirmLabel: "Revoke Key",
      variant: "danger",
    });
    if (!ok) return;
    setRevokingKeyId(keyRow.id);
    try {
      await api.revokeApiKey(keyRow.id);
      showToast(`Revoked "${keyRow.name}"`, "success");
      loadApiKeys();
    } catch (err) {
      showToast(err.message || "Failed to revoke API key", "error");
    } finally {
      setRevokingKeyId(null);
    }
  };

  const handleExportBackup = async () => {
    setExportingBackup(true);
    try {
      const filename = await api.downloadCompanyBackup();
      showToast(`Downloaded backup: ${filename}`, "success");
    } catch (err) {
      showToast(err.message || "Failed to export company backup", "error");
    } finally {
      setExportingBackup(false);
    }
  };

  const tabs = [
    { id: "localization", label: "Localization & Tax", icon: Globe, visible: true },
    { id: "branding", label: "Document Layout & Bank", icon: FileText, visible: true },
    { id: "team", label: "Team & Access", icon: Users, visible: isAdmin },
    { id: "audit", label: "Audit Log", icon: Activity, visible: isAdmin },
    { id: "api", label: "API Keys & Backup", icon: KeyRound, visible: isAdmin },
  ].filter((t) => t.visible);

  const maxUsers = subscription?.max_users ?? 5;
  const activeSeats = team.filter((m) => m.is_active).length;
  const seatPercent = Math.min(100, Math.round((activeSeats / Math.max(maxUsers, 1)) * 100));
  const assignableRoles =
    user?.role === "owner" ? RBAC_ROLES : RBAC_ROLES.filter((r) => r.value !== "owner");

  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
          Settings
        </h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Localization, tax regime, invoice branding, bank details, RBAC roles, audit logs, and backups.
        </p>
      </div>

      {/* Horizontal Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-[#27272a]">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              id={`settings-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 whitespace-nowrap px-3 py-2 text-xs sm:text-sm font-medium rounded-t-md border-b-2 transition-colors min-h-[40px] ${
                active
                  ? "border-zinc-100 text-zinc-100 bg-[#111113]"
                  : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-[#18181b]/60"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: LOCALIZATION & TAX */}
      {activeTab === "localization" && (
        <div className="space-y-5">
          <section className="surface-panel p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#27272a]">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-zinc-300">
                  <Building2 className="w-4 h-4" strokeWidth={1.6} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Business Profile &amp; Localization
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Controls currency formatting, date display, invoice headings, and tax engine behavior.
                  </p>
                </div>
              </div>
              {!isAdmin && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#18181b] text-zinc-300 border border-[#27272a]">
                  Read-only
                </span>
              )}
            </div>

            <form onSubmit={handleSaveLocalization} className="space-y-5">
              <div>
                <label htmlFor="settings-company-name" className="label-text">
                  Company / Legal Name *
                </label>
                <input
                  id="settings-company-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  disabled={!isAdmin}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Bharat Traders Pvt Ltd"
                  className="input-field disabled:opacity-60"
                />
              </div>

              <div className="pt-4 border-t border-[#27272a] space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                  <Globe className="w-4 h-4 text-zinc-400" strokeWidth={1.6} />
                  <span>Localization &amp; Tax Regime</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  <div>
                    <label htmlFor="settings-country" className="label-text">
                      Country
                    </label>
                    <select
                      id="settings-country"
                      disabled={!isAdmin}
                      value={countryCode}
                      onChange={(e) => handleCountryChange(e.target.value)}
                      className="input-field disabled:opacity-60"
                    >
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.name} ({c.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="settings-currency" className="label-text">
                      Base Currency
                    </label>
                    <select
                      id="settings-currency"
                      disabled={!isAdmin}
                      value={currencyCode}
                      onChange={(e) => setCurrencyCode(e.target.value)}
                      className="input-field disabled:opacity-60"
                    >
                      {CURRENCIES.map((cur) => (
                        <option key={cur.code} value={cur.code}>
                          {cur.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="settings-tax-regime" className="label-text">
                      Tax Regime
                    </label>
                    <select
                      id="settings-tax-regime"
                      disabled={!isAdmin}
                      value={taxRegime}
                      onChange={(e) => setTaxRegime(e.target.value)}
                      className="input-field disabled:opacity-60"
                    >
                      {TAX_REGIMES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="settings-tax-id-label" className="label-text">
                      Tax ID Label
                    </label>
                    <input
                      id="settings-tax-id-label"
                      type="text"
                      maxLength={40}
                      disabled={!isAdmin}
                      value={taxIdLabel}
                      onChange={(e) => setTaxIdLabel(e.target.value)}
                      placeholder="e.g. GSTIN, VAT TRN, EIN"
                      className="input-field disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label htmlFor="settings-date-format" className="label-text">
                      Date Format
                    </label>
                    <select
                      id="settings-date-format"
                      disabled={!isAdmin}
                      value={dateFormat}
                      onChange={(e) => setDateFormat(e.target.value)}
                      className="input-field font-mono tabular-nums disabled:opacity-60"
                    >
                      {DATE_FORMATS.map((df) => (
                        <option key={df.value} value={df.value}>
                          {df.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="settings-timezone" className="label-text">
                      Timezone
                    </label>
                    <select
                      id="settings-timezone"
                      disabled={!isAdmin}
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="input-field font-mono disabled:opacity-60"
                    >
                      {TIMEZONES.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-[#27272a] space-y-4">
                <div className="rounded-md bg-[#18181b] border border-[#27272a] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-zinc-400 leading-relaxed">
                  <Info className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" strokeWidth={1.6} />
                  <span>
                    {taxRegime === "gst"
                      ? "GST mode splits tax into CGST + SGST for matching state codes and applies IGST for inter-state invoices."
                      : taxRegime === "vat"
                      ? "VAT mode applies a single combined tax line on invoices, quotations, and purchase bills."
                      : taxRegime === "sales_tax"
                      ? "Sales Tax mode applies a single sales tax line on invoices, quotations, and purchase bills."
                      : "No Tax mode creates clean zero-tax invoices without tax lines."}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="settings-gstin" className="label-text">
                      {taxIdLabel || "Tax ID"}
                    </label>
                    <input
                      id="settings-gstin"
                      type="text"
                      maxLength={40}
                      disabled={!isAdmin}
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value.toUpperCase())}
                      placeholder={
                        taxRegime === "gst" ? "e.g. 09ABCDE1234F1Z5" : "Enter Tax Registration ID"
                      }
                      className="input-field font-mono uppercase tabular-nums disabled:opacity-60"
                    />
                  </div>

                  <div>
                    <label htmlFor="settings-state-code" className="label-text">
                      {taxRegime === "gst" ? "Home State Code" : "State / Region Code (Optional)"}
                    </label>
                    {taxRegime === "gst" ? (
                      <select
                        id="settings-state-code"
                        disabled={!isAdmin}
                        value={stateCode}
                        onChange={(e) => setStateCode(e.target.value)}
                        className="input-field disabled:opacity-60"
                      >
                        <option value="">Select state...</option>
                        {INDIAN_STATES.map((state) => (
                          <option key={state.code} value={state.code}>
                            {state.code} — {state.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="settings-state-code"
                        type="text"
                        maxLength={10}
                        disabled={!isAdmin}
                        value={stateCode}
                        onChange={(e) => setStateCode(e.target.value.toUpperCase())}
                        placeholder="e.g. NY, CA, DXB"
                        className="input-field font-mono uppercase disabled:opacity-60"
                      />
                    )}
                  </div>
                </div>

                {taxRegime === "gst" && stateCode && (
                  <div className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                    <span>Selected: {getStateLabel(stateCode)}</span>
                  </div>
                )}
              </div>

              {isAdmin && (
                <div className="flex items-center justify-end pt-3 border-t border-[#27272a]">
                  <button
                    type="submit"
                    id="save-company-settings-btn"
                    disabled={saving}
                    className="btn-primary min-h-[40px]"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" strokeWidth={1.6} />
                    )}
                    <span>{saving ? "Saving..." : "Save Settings"}</span>
                  </button>
                </div>
              )}
            </form>
          </section>

          <section className="surface-panel p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Workspace &amp; Subscription
              </h2>
              <PlanBadge plan={subscription?.plan} status={subscription?.status} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5">
                <div className="text-zinc-500 uppercase tracking-wider text-[10px]">
                  Workspace Slug
                </div>
                <div className="font-mono text-zinc-200 font-semibold mt-1 truncate tabular-nums">
                  {company?.slug || "—"}
                </div>
              </div>
              <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5">
                <div className="text-zinc-500 uppercase tracking-wider text-[10px]">
                  User Limit
                </div>
                <div className="font-mono text-zinc-200 font-semibold mt-1 tabular-nums">
                  {maxUsers} users
                </div>
              </div>
              <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5">
                <div className="text-zinc-500 uppercase tracking-wider text-[10px]">
                  Your Role
                </div>
                <div className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold mt-1">
                  <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>{ROLE_LABEL_MAP[user?.role] || user?.role || "Staff"}</span>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: DOCUMENT LAYOUT & BANK */}
      {activeTab === "branding" && (
        <section className="surface-panel p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#27272a]">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-zinc-300">
                <Landmark className="w-4 h-4" strokeWidth={1.6} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Document Layout &amp; Bank Details
                </h2>
                <p className="text-xs text-zinc-400">
                  Displayed automatically on printed A4 PDF invoices and international wire headers.
                </p>
              </div>
            </div>
            {!isAdmin && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#18181b] text-zinc-300 border border-[#27272a]">
                Read-only
              </span>
            )}
          </div>

          <form onSubmit={handleSaveBranding} className="space-y-5">
            <div className="space-y-3">
              <div>
                <label htmlFor="settings-logo-url" className="label-text">
                  Company Logo URL
                </label>
                <input
                  id="settings-logo-url"
                  type="url"
                  maxLength={500}
                  disabled={!isAdmin}
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://cdn.yourcompany.com/logo.png"
                  className="input-field font-mono text-xs disabled:opacity-60"
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  Public HTTPS image URL (PNG, SVG, or JPG). Rendered neatly on A4 invoices.
                </p>
              </div>

              {logoUrl.trim() && /^https?:\/\//i.test(logoUrl.trim()) && (
                <div className="rounded-md bg-white border border-[#27272a] p-3 inline-flex items-center gap-3">
                  <img
                    src={logoUrl.trim()}
                    alt="Logo preview"
                    className="max-h-10 max-w-[160px] object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                  <span className="text-[11px] text-zinc-500">Print preview</span>
                </div>
              )}

              <div>
                <label htmlFor="settings-invoice-footer" className="label-text">
                  Custom Invoice Footer / Terms
                </label>
                <textarea
                  id="settings-invoice-footer"
                  rows={3}
                  maxLength={1000}
                  disabled={!isAdmin}
                  value={invoiceFooter}
                  onChange={(e) => setInvoiceFooter(e.target.value)}
                  placeholder="e.g. Payment due within 15 days. Thank you for your business!"
                  className="input-field resize-y disabled:opacity-60"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-[#27272a] space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <Landmark className="w-4 h-4 text-zinc-400" strokeWidth={1.6} />
                <span>Banking &amp; Wire Transfer Details</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="settings-bank-name" className="label-text">
                    Bank Name
                  </label>
                  <input
                    id="settings-bank-name"
                    type="text"
                    maxLength={120}
                    disabled={!isAdmin}
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g. HDFC Bank / Chase / Emirates NBD"
                    className="input-field disabled:opacity-60"
                  />
                </div>

                <div>
                  <label htmlFor="settings-bank-account" className="label-text">
                    Account Number
                  </label>
                  <input
                    id="settings-bank-account"
                    type="text"
                    maxLength={80}
                    disabled={!isAdmin}
                    value={bankAccountNo}
                    onChange={(e) => setBankAccountNo(e.target.value)}
                    placeholder="e.g. 50200012345678"
                    className="input-field font-mono tabular-nums disabled:opacity-60"
                  />
                </div>

                <div>
                  <label htmlFor="settings-bank-ifsc" className="label-text">
                    IFSC / SWIFT / Routing Code
                  </label>
                  <input
                    id="settings-bank-ifsc"
                    type="text"
                    maxLength={40}
                    disabled={!isAdmin}
                    value={bankIfscSwift}
                    onChange={(e) => setBankIfscSwift(e.target.value.toUpperCase())}
                    placeholder="e.g. HDFC0001234 or CHASUS33"
                    className="input-field font-mono uppercase tabular-nums disabled:opacity-60"
                  />
                </div>

                <div>
                  <label htmlFor="settings-bank-iban" className="label-text">
                    IBAN (Optional)
                  </label>
                  <input
                    id="settings-bank-iban"
                    type="text"
                    maxLength={64}
                    disabled={!isAdmin}
                    value={bankIban}
                    onChange={(e) => setBankIban(e.target.value.toUpperCase())}
                    placeholder="e.g. GB82 WEST 1234 5698 7654 32"
                    className="input-field font-mono uppercase tabular-nums disabled:opacity-60"
                  />
                </div>
              </div>
            </div>

            {isAdmin && (
              <div className="flex items-center justify-end pt-3 border-t border-[#27272a]">
                <button
                  type="submit"
                  id="save-branding-settings-btn"
                  disabled={savingBranding}
                  className="btn-primary min-h-[40px]"
                >
                  {savingBranding ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" strokeWidth={1.6} />
                  )}
                  <span>{savingBranding ? "Saving..." : "Save Layout & Bank"}</span>
                </button>
              </div>
            )}
          </form>
        </section>
      )}

      {/* TAB 3: TEAM & ACCESS RIGHTS */}
      {activeTab === "team" && isAdmin && (
        <section className="surface-panel p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#27272a]">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-zinc-300">
                <Users className="w-4 h-4" strokeWidth={1.6} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">Team &amp; Access Rights</h2>
                <p className="text-xs text-zinc-400">
                  Assign granular RBAC roles inside your isolated company workspace.
                </p>
              </div>
            </div>

            <button
              type="button"
              id="add-team-member-btn"
              onClick={() => {
                setMemberForm(EMPTY_MEMBER);
                setMemberModalOpen(true);
              }}
              disabled={activeSeats >= maxUsers}
              className="btn-primary min-h-[40px] text-xs self-start sm:self-auto"
            >
              <UserPlus className="w-4 h-4" strokeWidth={1.6} />
              <span>Add Team Member</span>
            </button>
          </div>

          {/* Seat usage bar */}
          <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-300">Active Seats Used</span>
              <span className="font-mono font-semibold text-zinc-100 tabular-nums">
                {activeSeats} / {maxUsers}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-md bg-[#27272a] overflow-hidden">
              <div
                className={`h-full rounded-md transition-all duration-300 ${
                  seatPercent >= 100
                    ? "bg-rose-400"
                    : seatPercent >= 80
                    ? "bg-amber-400"
                    : "bg-emerald-400"
                }`}
                style={{ width: `${seatPercent}%` }}
              />
            </div>
          </div>

          {/* Members List */}
          {teamLoading ? (
            <ListSkeleton count={3} />
          ) : team.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-400">
              No team members found.
            </div>
          ) : (
            <div className="border border-[#27272a] rounded-lg divide-y divide-[#27272a] overflow-hidden">
              {team.map((member) => {
                const isSelf = member.id === user?.id;
                const isTargetOwner = member.role === "owner";
                const canModify = !isSelf && (!isTargetOwner || user?.role === "owner");
                const busy = updatingUserId === member.id;
                const roleBadge = ROLE_BADGE_STYLES[member.role] || ROLE_BADGE_STYLES.staff;

                return (
                  <div
                    key={member.id}
                    className="p-3.5 sm:p-4 bg-[#111113] hover:bg-[#18181b]/60 transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-zinc-100 truncate">
                          {member.full_name || member.email}
                        </span>
                        {isSelf && (
                          <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#18181b] text-zinc-300 border border-[#27272a]">
                            You
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${roleBadge}`}
                        >
                          {ROLE_LABEL_MAP[member.role] || member.role}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                            member.is_active
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                              : "bg-rose-500/10 text-rose-400 border-rose-500/20"
                          }`}
                        >
                          {member.is_active ? "Active" : "Inactive"}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-zinc-400 mt-1 truncate">
                        {member.email}
                      </div>
                    </div>

                    {canModify && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <select
                          aria-label={`Change role for ${member.email}`}
                          disabled={busy}
                          value={member.role}
                          onChange={(e) => {
                            const nextRole = e.target.value;
                            if (nextRole === member.role) return;
                            handleUpdateMember(
                              member,
                              { role: nextRole },
                              `Updated ${member.full_name || member.email} to ${ROLE_LABEL_MAP[nextRole] || nextRole}`
                            );
                          }}
                          className="input-field py-1.5 px-2.5 text-xs min-h-[38px] w-auto"
                        >
                          {assignableRoles.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleUpdateMember(
                              member,
                              { is_active: !member.is_active },
                              member.is_active
                                ? `Deactivated ${member.full_name || member.email}`
                                : `Reactivated ${member.full_name || member.email}`
                            )
                          }
                          className={
                            member.is_active
                              ? "btn-danger py-1.5 px-3 text-xs min-h-[38px]"
                              : "inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-3 py-1.5 min-h-[38px] text-xs font-medium text-emerald-400 transition-colors disabled:opacity-50"
                          }
                        >
                          {member.is_active ? (
                            <>
                              <UserX className="w-3.5 h-3.5" strokeWidth={1.6} />
                              <span>Deactivate</span>
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3.5 h-3.5" strokeWidth={1.6} />
                              <span>Reactivate</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Role legend */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 text-[11px]">
            {RBAC_ROLES.map((r) => (
              <div
                key={r.value}
                className="rounded-md bg-[#18181b]/70 border border-[#27272a] px-3 py-2"
              >
                <div className="font-medium text-zinc-200">{r.label}</div>
                <div className="text-zinc-500 mt-0.5">{r.desc}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 4: AUDIT LOG */}
      {activeTab === "audit" && isAdmin && (
        <section className="surface-panel p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#27272a]">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-zinc-300">
                <Activity className="w-4 h-4" strokeWidth={1.6} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">Audit Log</h2>
                <p className="text-xs text-zinc-400">
                  Immutable history of invoices, payments, stock adjustments, purchases, and access changes.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <select
                aria-label="Filter audit logs by entity"
                value={auditEntityFilter}
                onChange={(e) => setAuditEntityFilter(e.target.value)}
                className="input-field py-1.5 px-2.5 text-xs min-h-[38px] w-auto"
              >
                {AUDIT_ENTITY_TYPES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={loadAuditLogs}
                disabled={auditLoading}
                className="btn-secondary py-1.5 px-2.5 text-xs min-h-[38px]"
                title="Refresh audit log"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${auditLoading ? "animate-spin" : ""}`}
                  strokeWidth={1.6}
                />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          </div>

          {auditLoading ? (
            <ListSkeleton count={4} />
          ) : auditLogs.length === 0 ? (
            <div className="py-12 text-center space-y-1">
              <Activity className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
              <div className="text-sm font-medium text-zinc-300">No audit events recorded yet</div>
              <p className="text-xs text-zinc-500">
                Changes to invoices, payments, stock, team roles, and settings will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="border border-[#27272a] rounded-lg overflow-hidden">
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#18181b] border-b border-[#27272a] text-zinc-400">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Timestamp</th>
                      <th className="py-2.5 px-3 font-medium">User</th>
                      <th className="py-2.5 px-3 font-medium">Entity</th>
                      <th className="py-2.5 px-3 font-medium">Action</th>
                      <th className="py-2.5 px-3 font-medium">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#27272a]">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#18181b]/60 transition-colors">
                        <td className="py-2.5 px-3 font-mono text-zinc-400 whitespace-nowrap tabular-nums">
                          {formatAuditTime(log.created_at, dateFormat)}
                        </td>
                        <td className="py-2.5 px-3 text-zinc-200 whitespace-nowrap">
                          {log.user_name || log.user_email || "System"}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-[#18181b] text-zinc-300 border border-[#27272a] capitalize">
                            {log.entity_type.replace("_", " ")}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px] text-emerald-400">
                          {log.action}
                        </td>
                        <td className="py-2.5 px-3 text-zinc-300">{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile stacked rows */}
              <div className="md:hidden divide-y divide-[#27272a]">
                {auditLogs.map((log) => (
                  <div key={log.id} className="p-3.5 space-y-1.5 bg-[#111113]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#18181b] text-zinc-300 border border-[#27272a] capitalize">
                        {log.entity_type.replace("_", " ")} • {log.action}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                        {formatAuditTime(log.created_at, dateFormat)}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-200">{log.summary}</div>
                    <div className="text-[11px] text-zinc-500">
                      by {log.user_name || log.user_email || "System"}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 5: API KEYS & BACKUP */}
      {activeTab === "api" && isAdmin && (
        <div className="space-y-5">
          {/* API Keys */}
          <section className="surface-panel p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#27272a]">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-zinc-300">
                  <KeyRound className="w-4 h-4" strokeWidth={1.6} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">API Keys</h2>
                  <p className="text-xs text-zinc-400">
                    Generate secret integration keys (<span className="font-mono">zv_live_...</span>). Full keys are shown once and stored as SHA-256 hashes.
                  </p>
                </div>
              </div>

              <button
                type="button"
                id="create-api-key-btn"
                onClick={() => {
                  setNewKeyName("");
                  setCreatedSecretKey(null);
                  setCopiedSecret(false);
                  setNewKeyModalOpen(true);
                }}
                className="btn-primary min-h-[40px] text-xs self-start sm:self-auto"
              >
                <Plus className="w-4 h-4" strokeWidth={1.6} />
                <span>Generate API Key</span>
              </button>
            </div>

            {keysLoading ? (
              <ListSkeleton count={2} />
            ) : apiKeys.length === 0 ? (
              <div className="py-10 text-center space-y-1">
                <KeyRound className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
                <div className="text-sm font-medium text-zinc-300">No API keys created yet</div>
                <p className="text-xs text-zinc-500">
                  Create a key to connect external accounting scripts, BI dashboards, or webhooks.
                </p>
              </div>
            ) : (
              <div className="border border-[#27272a] rounded-lg divide-y divide-[#27272a] overflow-hidden">
                {apiKeys.map((keyRow) => (
                  <div
                    key={keyRow.id}
                    className="p-3.5 sm:p-4 bg-[#111113] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-zinc-100">{keyRow.name}</span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                            keyRow.is_active
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                              : "bg-rose-500/10 text-rose-400 border-rose-500/20"
                          }`}
                        >
                          {keyRow.is_active ? "Active" : "Revoked"}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-zinc-400 tabular-nums">
                        {keyRow.key_prefix}
                      </div>
                      <div className="text-[11px] text-zinc-500 tabular-nums">
                        Created {formatAuditTime(keyRow.created_at, dateFormat)}
                        {keyRow.created_by_name ? ` by ${keyRow.created_by_name}` : ""}
                      </div>
                    </div>

                    {keyRow.is_active && (
                      <button
                        type="button"
                        disabled={revokingKeyId === keyRow.id}
                        onClick={() => handleRevokeApiKey(keyRow)}
                        className="btn-danger py-1.5 px-3 text-xs min-h-[38px] self-start sm:self-auto"
                      >
                        {revokingKeyId === keyRow.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                        )}
                        <span>Revoke</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Full Data Backup */}
          <section className="surface-panel p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-zinc-300 shrink-0">
                <Download className="w-4 h-4" strokeWidth={1.6} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">Full Company Data Export</h2>
                <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                  Download a complete JSON backup of your company profile, products, customers,
                  suppliers, invoices, quotations, purchases, payments, expenses, leads, and stock moves.
                </p>
              </div>
            </div>

            <button
              type="button"
              id="export-company-backup-btn"
              disabled={exportingBackup}
              onClick={handleExportBackup}
              className="btn-primary min-h-[40px] shrink-0 self-start sm:self-auto"
            >
              {exportingBackup ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" strokeWidth={1.6} />
              )}
              <span>{exportingBackup ? "Exporting..." : "Export Company Backup (JSON)"}</span>
            </button>
          </section>
        </div>
      )}

      {/* Add Team Member Modal */}
      <Modal
        open={memberModalOpen}
        onClose={() => setMemberModalOpen(false)}
        title="Add Team Member"
        subtitle={`Seat usage: ${activeSeats} of ${maxUsers} active seats used.`}
      >
        <form onSubmit={handleAddMember} className="space-y-4">
          <div>
            <label htmlFor="team-full-name" className="label-text">
              Full Name *
            </label>
            <input
              id="team-full-name"
              type="text"
              required
              placeholder="e.g. Priya Sharma"
              value={memberForm.full_name}
              onChange={(e) => setMemberForm({ ...memberForm, full_name: e.target.value })}
              className="input-field"
            />
          </div>

          <div>
            <label htmlFor="team-email" className="label-text">
              Email *
            </label>
            <input
              id="team-email"
              type="email"
              required
              placeholder="priya@company.com"
              value={memberForm.email}
              onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })}
              className="input-field"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="team-password" className="label-text">
                Temporary Password *
              </label>
              <input
                id="team-password"
                type="password"
                required
                minLength={8}
                placeholder="Min 8 characters"
                value={memberForm.password}
                onChange={(e) => setMemberForm({ ...memberForm, password: e.target.value })}
                className="input-field"
              />
            </div>

            <div>
              <label htmlFor="team-role" className="label-text">
                Role
              </label>
              <select
                id="team-role"
                value={memberForm.role}
                onChange={(e) => setMemberForm({ ...memberForm, role: e.target.value })}
                className="input-field"
              >
                {assignableRoles.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setMemberModalOpen(false)}
              className="btn-secondary min-h-[40px]"
            >
              Cancel
            </button>
            <button type="submit" disabled={creatingMember} className="btn-primary min-h-[40px]">
              {creatingMember && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{creatingMember ? "Adding..." : "Create Account"}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Generate API Key Modal */}
      <Modal
        open={newKeyModalOpen}
        onClose={() => {
          setNewKeyModalOpen(false);
          setCreatedSecretKey(null);
        }}
        title={createdSecretKey ? "Copy Your Secret API Key" : "Generate API Key"}
        subtitle={
          createdSecretKey
            ? "This is the only time this full key will be displayed."
            : "Give this integration key a clear name so you can manage or revoke it later."
        }
      >
        {createdSecretKey ? (
          <div className="space-y-4">
            <div className="rounded-md bg-amber-500/10 border border-amber-500/20 p-3 text-xs text-amber-300 leading-relaxed">
              Store this key securely now. ZOVA ERP only saves a SHA-256 hash and cannot show the
              secret again after you close this modal.
            </div>
            <div className="rounded-md bg-[#09090b] border border-[#27272a] p-3 flex items-center gap-2">
              <code className="text-xs font-mono text-zinc-100 break-all flex-1 select-all">
                {createdSecretKey}
              </code>
              <button
                type="button"
                onClick={handleCopySecret}
                className="btn-secondary py-1.5 px-2.5 text-xs shrink-0 min-h-[36px]"
              >
                {copiedSecret ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.8} />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <div className="flex justify-end pt-3 border-t border-[#27272a]">
              <button
                type="button"
                onClick={() => {
                  setNewKeyModalOpen(false);
                  setCreatedSecretKey(null);
                }}
                className="btn-primary min-h-[40px]"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreateApiKey} className="space-y-4">
            <div>
              <label htmlFor="api-key-name" className="label-text">
                Key Name *
              </label>
              <input
                id="api-key-name"
                type="text"
                required
                minLength={2}
                maxLength={120}
                placeholder="e.g. Tally Sync / Power BI Export"
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                className="input-field"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#27272a]">
              <button
                type="button"
                onClick={() => setNewKeyModalOpen(false)}
                className="btn-secondary min-h-[40px]"
              >
                Cancel
              </button>
              <button type="submit" disabled={creatingKey} className="btn-primary min-h-[40px]">
                {creatingKey && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{creatingKey ? "Generating..." : "Generate Key"}</span>
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
