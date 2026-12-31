import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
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
  }, [company?.name, company?.gstin, company?.state_code]);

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
      });
      showToast("Company GST settings saved", "success");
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
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-50">
          Company Settings
        </h1>
        <p className="text-sm text-slate-400 mt-0.5">
          Configure your GST profile, manage staff roles, and review your workspace plan.
        </p>
      </div>

      {/* GST Configuration Card */}
      <section className="glass-panel p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-100">GST Business Profile</h2>
              <p className="text-xs text-slate-400">
                Appears on every printable tax invoice and determines tax split automatically.
              </p>
            </div>
          </div>
          {!isAdmin && (
            <span className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-slate-800 text-slate-300 border border-slate-700/60">
              Read-only
            </span>
          )}
        </div>

        <div className="rounded-xl bg-sky-500/10 border border-sky-500/25 px-3.5 py-3 flex items-start gap-2.5 text-xs text-sky-200 leading-relaxed">
          <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
          <span>
            When your company state code <strong>matches</strong> a customer&apos;s state code
            (or Place of Supply), ZOVA splits tax into <strong>CGST + SGST</strong>. When they
            <strong> differ</strong>, ZOVA automatically applies <strong>IGST</strong>.
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="settings-gstin" className="label-text">
                GSTIN
              </label>
              <input
                id="settings-gstin"
                type="text"
                maxLength={20}
                disabled={!isAdmin}
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                placeholder="e.g. 09ABCDE1234F1Z5"
                className="input-field font-mono uppercase disabled:opacity-60"
              />
            </div>

            <div>
              <label htmlFor="settings-state-code" className="label-text">
                Home State Code
              </label>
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
            </div>
          </div>

          {stateCode && (
            <div className="inline-flex items-center gap-1.5 text-xs text-emerald-300 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Selected: {getStateLabel(stateCode)}</span>
            </div>
          )}

          {isAdmin && (
            <div className="flex items-center justify-end pt-3 border-t border-slate-800/80">
              <button
                type="submit"
                id="save-company-settings-btn"
                disabled={saving}
                className="btn-primary min-h-[42px]"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{saving ? "Saving..." : "Save Settings"}</span>
              </button>
            </div>
          )}
        </form>
      </section>

      {/* Team & Access (Admin only) */}
      {isAdmin && (
        <section className="glass-panel p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-800/80">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-300">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-100">Team &amp; Access</h2>
                <p className="text-xs text-slate-400">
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
          <div className="rounded-xl bg-obsidian-950/65 border border-slate-800/80 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-300">Active Seats Used</span>
              <span className="font-mono font-bold text-slate-100">
                {activeSeats} / {maxUsers}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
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
            <div className="py-8 text-center text-sm text-slate-400">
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
                    className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-100 truncate">
                          {member.full_name || member.email}
                        </span>
                        {isSelf && (
                          <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700/60">
                            You
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize border ${
                            member.role === "admin"
                              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                              : "bg-sky-500/15 text-sky-300 border-sky-500/30"
                          }`}
                        >
                          {member.role}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                            member.is_active
                              ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/20"
                              : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                          }`}
                        >
                          {member.is_active ? "Active" : "Inactive"}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-slate-400 mt-1 truncate">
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
                              : "inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors disabled:opacity-50"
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
      <section className="glass-panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
            Workspace &amp; Subscription
          </h2>
          <PlanBadge plan={subscription?.plan} status={subscription?.status} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-obsidian-950/65 border border-slate-800/80 p-3.5">
            <div className="text-slate-500 uppercase tracking-wider text-[10px]">
              Workspace Slug
            </div>
            <div className="font-mono text-slate-200 font-semibold mt-1 truncate">
              {company?.slug || "—"}
            </div>
          </div>
          <div className="rounded-xl bg-obsidian-950/65 border border-slate-800/80 p-3.5">
            <div className="text-slate-500 uppercase tracking-wider text-[10px]">
              User Limit
            </div>
            <div className="font-mono text-slate-200 font-semibold mt-1">
              {maxUsers} users
            </div>
          </div>
          <div className="rounded-xl bg-obsidian-950/65 border border-slate-800/80 p-3.5">
            <div className="text-slate-500 uppercase tracking-wider text-[10px]">
              Your Role
            </div>
            <div className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold capitalize mt-1">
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

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setMemberModalOpen(false)}
              className="btn-secondary min-h-[42px]"
            >
              Cancel
            </button>
            <button type="submit" disabled={creatingMember} className="btn-primary min-h-[42px]">
              {creatingMember && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{creatingMember ? "Adding..." : "Create Account"}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
