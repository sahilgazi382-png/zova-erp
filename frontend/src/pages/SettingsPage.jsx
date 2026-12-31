import { useEffect, useState } from "react";
import { Building2, CheckCircle2, Info, Save, ShieldCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { PlanBadge } from "../components/StatusBadge";
import { INDIAN_STATES, getStateLabel } from "../constants/indianStates";

export function SettingsPage() {
  const { user, company, subscription, isAdmin, updateCompany } = useAuth();
  const { showToast } = useToast();

  const [name, setName] = useState(company?.name || "");
  const [gstin, setGstin] = useState(company?.gstin || "");
  const [stateCode, setStateCode] = useState(company?.state_code || "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(company?.name || "");
    setGstin(company?.gstin || "");
    setStateCode(company?.state_code || "");
  }, [company?.name, company?.gstin, company?.state_code]);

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

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-50">
          Company Settings
        </h1>
        <p className="text-sm text-slate-400 mt-0.5">
          Configure your legal business name, GSTIN, and home state code for Indian GST billing.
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
                className="btn-primary"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? "Saving..." : "Save Settings"}</span>
              </button>
            </div>
          )}
        </form>
      </section>

      {/* Account & Plan Info */}
      <section className="glass-panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
            Workspace & Subscription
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
              {subscription?.max_users ?? 5} users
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
    </div>
  );
}
