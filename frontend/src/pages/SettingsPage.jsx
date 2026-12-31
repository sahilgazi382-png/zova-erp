import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Globe,
  Info,
  Loader2,
  Save,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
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

const EMPTY_MEMBER = {
  full_name: "",
  email: "",
  password: "",
  role: "staff",
};

export function SettingsPage() {
  const { user, company, subscription, isAdmin, updateCompany } = useAuth();
  const { showToast } = useToast();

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

  // Team management (admin only)
  const [team, setTeam] = useState([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [memberForm, setMemberForm] = useState(EMPTY_MEMBER);
  const [creatingMember, setCreatingMember] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState(null);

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
  }, [
    company?.name,
    company?.gstin,
    company?.state_code,
    company?.country_code,
    company?.currency_code,
    company?.tax_regime,
    company?.tax_id_label,
    company?.date_format,
    company?.timezone,
  ]);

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

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  const handleSubmit = async (e) => {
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
      showToast(`Added ${created.full_name || created.email} as ${created.role}`, "success");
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

  const maxUsers = subscription?.max_users ?? 5;
  const activeSeats = team.filter((m) => m.is_active).length;
  const seatPercent = Math.min(100, Math.round((activeSeats / Math.max(maxUsers, 1)) * 100));

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
          Company Settings
        </h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Configure business profile, global currency, tax regime, staff roles, and workspace plan.
        </p>
      </div>

      {/* Business, Localization & Tax Profile Card */}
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

        <form onSubmit={handleSubmit} className="space-y-5">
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
                  placeholder={taxRegime === "gst" ? "e.g. 09ABCDE1234F1Z5" : "Enter Tax Registration ID"}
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

      {/* Team & Access (Admin only) */}
      {isAdmin && (
        <section className="surface-panel p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#27272a]">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-md bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-zinc-100">Team &amp; Access</h2>
                <p className="text-xs text-zinc-400">
                  Manage admin and staff accounts inside your isolated company workspace.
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
              className="btn-primary py-2 text-xs self-start sm:self-auto"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add Staff Member</span>
            </button>
          </div>

          {/* Seat usage bar */}
          <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-zinc-300">Active Seats Used</span>
              <span className="font-mono font-bold text-zinc-100 tabular-nums">
                {activeSeats} / {maxUsers}
              </span>
            </div>
            <div className="w-full h-2 rounded-md bg-[#18181b] overflow-hidden">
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
            <ListSkeleton count={2} />
          ) : team.length === 0 ? (
            <div className="py-8 text-center text-sm text-zinc-400">
              No team members found.
            </div>
          ) : (
            <div className="space-y-2.5">
              {team.map((member) => {
                const isSelf = member.id === user?.id;
                const busy = updatingUserId === member.id;
                return (
                  <div
                    key={member.id}
                    className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-zinc-100 truncate">
                          {member.full_name || member.email}
                        </span>
                        {isSelf && (
                          <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#18181b] text-zinc-300 border border-[#27272a]">
                            You
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize border ${
                            member.role === "admin"
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                              : "bg-sky-500/10 text-sky-400 border-sky-500/20"
                          }`}
                        >
                          {member.role}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                            member.is_active
                              ? "bg-[#18181b] text-zinc-100 border-zinc-600"
                              : "bg-rose-500/10 text-rose-400 border-rose-500/20"
                          }`}
                        >
                          {member.is_active ? "Active" : "Inactive"}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-zinc-400 mt-1 truncate tabular-nums">
                        {member.email}
                      </div>
                    </div>

                    {!isSelf && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleUpdateMember(
                              member,
                              { role: member.role === "admin" ? "staff" : "admin" },
                              `Updated ${member.full_name || member.email} to ${
                                member.role === "admin" ? "staff" : "admin"
                              }`
                            )
                          }
                          className="btn-secondary py-1.5 px-3 text-xs"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>
                            {member.role === "admin" ? "Make Staff" : "Make Admin"}
                          </span>
                        </button>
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
                              ? "btn-danger py-1.5 px-3 text-xs"
                              : "inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-400 transition-colors disabled:opacity-50"
                          }
                        >
                          {member.is_active ? (
                            <>
                              <UserX className="w-3.5 h-3.5" />
                              <span>Deactivate</span>
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3.5 h-3.5" />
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
        </section>
      )}

      {/* Account & Plan Info */}
      <section className="surface-panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300">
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
            <div className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold capitalize mt-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{user?.role || "staff"}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Add Staff Member Modal */}
      <Modal
        open={memberModalOpen}
        onClose={() => setMemberModalOpen(false)}
        title="Add Staff Member"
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
                <option value="staff">Staff (View &amp; lookup)</option>
                <option value="admin">Admin (Full access)</option>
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
    </div>
  );
}
