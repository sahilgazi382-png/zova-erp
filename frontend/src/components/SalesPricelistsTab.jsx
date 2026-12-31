import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, ShieldCheck, Tag, Users } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, getCurrencySymbol, getTaxLabels } from "../utils/format";

export function SalesPricelistsTab({ products = [] }) {
  const { company, canManageSettings } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const { showToast } = useToast();

  const [pricelists, setPricelists] = useState([]);
  const [teams, setTeams] = useState([]);
  const [members, setMembers] = useState([]);
  const [rules, setRules] = useState({
    max_auto_discount_pct: "10",
    max_auto_order_value: "",
    owner_discount_threshold_pct: "25",
    owner_value_threshold: "",
  });
  const [loading, setLoading] = useState(true);
  const [savingRules, setSavingRules] = useState(false);

  const [plOpen, setPlOpen] = useState(false);
  const [plForm, setPlForm] = useState({
    id: null,
    name: "",
    customer_tier: "",
    discount_pct: "0",
    active: true,
    override_product_id: "",
    override_price: "",
    overrides: {},
  });
  const [savingPl, setSavingPl] = useState(false);

  const [teamOpen, setTeamOpen] = useState(false);
  const [teamForm, setTeamForm] = useState({
    id: null,
    name: "",
    monthly_target: "0",
    commission_pct: "0",
    member_ids: [],
    active: true,
  });
  const [savingTeam, setSavingTeam] = useState(false);

  const loadAll = useCallback(async () => {
    const cachedPl = api.peekCache("/sales/pricelists");
    if (Array.isArray(cachedPl)) setPricelists(cachedPl);
    if (cachedPl === undefined) setLoading(true);
    try {
      const [plRes, teamRes, ruleRes, memRes] = await Promise.allSettled([
        api.listSalesPricelists(),
        api.listSalesTeams(),
        api.getSalesApprovalRules(),
        canManageSettings ? api.listTeam() : Promise.resolve([]),
      ]);
      if (plRes.status === "fulfilled") setPricelists(Array.isArray(plRes.value) ? plRes.value : []);
      if (teamRes.status === "fulfilled") setTeams(Array.isArray(teamRes.value) ? teamRes.value : []);
      if (memRes.status === "fulfilled") setMembers(Array.isArray(memRes.value) ? memRes.value : []);
      if (ruleRes.status === "fulfilled" && ruleRes.value) {
        const r = ruleRes.value;
        setRules({
          max_auto_discount_pct: String(r.max_auto_discount_pct ?? 10),
          max_auto_order_value: r.max_auto_order_value != null ? String(r.max_auto_order_value) : "",
          owner_discount_threshold_pct: String(r.owner_discount_threshold_pct ?? 25),
          owner_value_threshold: r.owner_value_threshold != null ? String(r.owner_value_threshold) : "",
        });
      }
    } finally {
      setLoading(false);
    }
  }, [canManageSettings]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveRules = async (e) => {
    e.preventDefault();
    setSavingRules(true);
    try {
      await api.saveSalesApprovalRules({
        max_auto_discount_pct: Number(rules.max_auto_discount_pct || 0),
        max_auto_order_value:
          rules.max_auto_order_value === "" ? null : Number(rules.max_auto_order_value),
        owner_discount_threshold_pct: Number(rules.owner_discount_threshold_pct || 25),
        owner_value_threshold:
          rules.owner_value_threshold === "" ? null : Number(rules.owner_value_threshold),
      });
      showToast("Discount approval rules saved", "success");
    } catch (err) {
      showToast(err.message || "Failed to save approval rules", "error");
    } finally {
      setSavingRules(false);
    }
  };

  const handleAddOverride = () => {
    if (!plForm.override_product_id || plForm.override_price === "") return;
    setPlForm((prev) => ({
      ...prev,
      overrides: {
        ...prev.overrides,
        [prev.override_product_id]: Number(prev.override_price),
      },
      override_product_id: "",
      override_price: "",
    }));
  };

  const handleSavePl = async (e) => {
    e.preventDefault();
    if (!plForm.name.trim()) return;
    setSavingPl(true);
    try {
      await api.saveSalesPricelist({
        id: plForm.id || undefined,
        name: plForm.name.trim(),
        customer_tier: plForm.customer_tier.trim() || null,
        discount_pct: Number(plForm.discount_pct || 0),
        active: plForm.active,
        overrides: plForm.overrides,
      });
      showToast("Sales pricelist saved", "success");
      setPlOpen(false);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save pricelist", "error");
    } finally {
      setSavingPl(false);
    }
  };

  const handleSaveTeam = async (e) => {
    e.preventDefault();
    if (!teamForm.name.trim()) return;
    setSavingTeam(true);
    try {
      await api.saveSalesTeam({
        id: teamForm.id || undefined,
        name: teamForm.name.trim(),
        member_ids: teamForm.member_ids,
        monthly_target: Number(teamForm.monthly_target || 0),
        commission_pct: Number(teamForm.commission_pct || 0),
        active: teamForm.active,
      });
      showToast("Sales team saved", "success");
      setTeamOpen(false);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save team", "error");
    } finally {
      setSavingTeam(false);
    }
  };

  if (loading) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      {/* Discount Approval Rules */}
      <div className="surface-panel p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-md bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
            <ShieldCheck className="w-4 h-4" strokeWidth={1.6} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Discount & Order Approval Rules</h3>
            <p className="text-xs text-zinc-400">
              Require admin or owner approval before confirming high-discount or large sales orders.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveRules} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label className="label-text">Admin Max Auto Disc %</label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              disabled={!canManageSettings}
              value={rules.max_auto_discount_pct}
              onChange={(e) => setRules({ ...rules, max_auto_discount_pct: e.target.value })}
              className="input-field font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="label-text">Admin Value Cap ({sym})</label>
            <input
              type="number"
              min="0"
              step="100"
              placeholder="Optional"
              disabled={!canManageSettings}
              value={rules.max_auto_order_value}
              onChange={(e) => setRules({ ...rules, max_auto_order_value: e.target.value })}
              className="input-field font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="label-text">Owner Disc Threshold %</label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              disabled={!canManageSettings}
              value={rules.owner_discount_threshold_pct}
              onChange={(e) => setRules({ ...rules, owner_discount_threshold_pct: e.target.value })}
              className="input-field font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="label-text">Owner Value Cap ({sym})</label>
            <input
              type="number"
              min="0"
              step="100"
              placeholder="Optional"
              disabled={!canManageSettings}
              value={rules.owner_value_threshold}
              onChange={(e) => setRules({ ...rules, owner_value_threshold: e.target.value })}
              className="input-field font-mono tabular-nums"
            />
          </div>
          {canManageSettings && (
            <button type="submit" disabled={savingRules} className="btn-primary min-h-[40px] justify-center">
              {savingRules && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Rules</span>
            </button>
          )}
        </form>
      </div>

      {/* Pricelists */}
      <div className="surface-panel p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <Tag className="w-4 h-4" strokeWidth={1.6} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Sales Pricelists</h3>
              <p className="text-xs text-zinc-400">
                Customer-tier discounts and fixed per-product price overrides.
              </p>
            </div>
          </div>
          {canManageSettings && (
            <button
              type="button"
              onClick={() => {
                setPlForm({
                  id: null,
                  name: "",
                  customer_tier: "",
                  discount_pct: "0",
                  active: true,
                  override_product_id: "",
                  override_price: "",
                  overrides: {},
                });
                setPlOpen(true);
              }}
              className="btn-primary text-xs min-h-[38px]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Pricelist</span>
            </button>
          )}
        </div>

        {pricelists.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4 text-center">
            No custom pricelists configured yet. Default product sale prices are used.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {pricelists.map((pl) => (
              <div
                key={pl.id}
                className="rounded-lg border border-[#27272a] bg-[#09090b] p-3.5 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-sm text-zinc-100 truncate">{pl.name}</div>
                    <span className="font-mono text-xs px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 tabular-nums">
                      -{pl.discount_pct}%
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-1">
                    {pl.customer_tier || "All Customers"} • {Object.keys(pl.overrides || {}).length} fixed override(s)
                  </div>
                </div>
                {canManageSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlForm({
                        id: pl.id,
                        name: pl.name,
                        customer_tier: pl.customer_tier || "",
                        discount_pct: String(pl.discount_pct || 0),
                        active: pl.active !== false,
                        override_product_id: "",
                        override_price: "",
                        overrides: { ...(pl.overrides || {}) },
                      });
                      setPlOpen(true);
                    }}
                    className="btn-secondary py-1.5 text-xs w-full"
                  >
                    Edit Pricelist
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sales Teams */}
      <div className="surface-panel p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400">
              <Users className="w-4 h-4" strokeWidth={1.6} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Sales Teams & Targets</h3>
              <p className="text-xs text-zinc-400">
                Assign reps, monthly revenue quotas, and commission percentages.
              </p>
            </div>
          </div>
          {canManageSettings && (
            <button
              type="button"
              onClick={() => {
                setTeamForm({
                  id: null,
                  name: "",
                  monthly_target: "0",
                  commission_pct: "0",
                  member_ids: [],
                  active: true,
                });
                setTeamOpen(true);
              }}
              className="btn-primary text-xs min-h-[38px]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Team</span>
            </button>
          )}
        </div>

        {teams.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4 text-center">
            No sales teams configured yet. Create a team to track revenue targets and commissions.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {teams.map((t) => (
              <div
                key={t.id}
                className="rounded-lg border border-[#27272a] bg-[#09090b] p-3.5 flex flex-col justify-between gap-2.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-sm text-zinc-100 truncate">{t.name}</div>
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-400 border border-sky-500/20 tabular-nums">
                      {t.commission_pct}% comm.
                    </span>
                  </div>
                  <div className="text-xs font-mono text-zinc-300 mt-1 tabular-nums">
                    Target: {money(t.monthly_target)}/mo
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-1 truncate">
                    {t.member_names?.length ? t.member_names.join(", ") : "No members assigned"}
                  </div>
                </div>
                {canManageSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setTeamForm({
                        id: t.id,
                        name: t.name,
                        monthly_target: String(t.monthly_target || 0),
                        commission_pct: String(t.commission_pct || 0),
                        member_ids: [...(t.member_ids || [])],
                        active: t.active !== false,
                      });
                      setTeamOpen(true);
                    }}
                    className="btn-secondary py-1.5 text-xs w-full"
                  >
                    Edit Team
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Pricelist Modal */}
      <Modal
        open={plOpen}
        onClose={() => setPlOpen(false)}
        title={plForm.id ? "Edit Pricelist" : "New Sales Pricelist"}
        subtitle="Set default discount % and optional fixed product price overrides."
      >
        <form onSubmit={handleSavePl} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Wholesale Tier"
                value={plForm.name}
                onChange={(e) => setPlForm({ ...plForm, name: e.target.value })}
                className="input-field"
              />
            </div>
            <div>
              <label className="label-text">Customer Tier</label>
              <input
                type="text"
                placeholder="e.g. VIP / Distributor"
                value={plForm.customer_tier}
                onChange={(e) => setPlForm({ ...plForm, customer_tier: e.target.value })}
                className="input-field"
              />
            </div>
          </div>
          <div>
            <label className="label-text">Default Discount %</label>
            <input
              type="number"
              min="0"
              max="90"
              step="0.5"
              value={plForm.discount_pct}
              onChange={(e) => setPlForm({ ...plForm, discount_pct: e.target.value })}
              className="input-field font-mono tabular-nums"
            />
          </div>
          <div className="space-y-2 border-t border-[#27272a] pt-3">
            <div className="text-xs font-semibold text-zinc-300">Product Fixed Overrides</div>
            <div className="flex gap-2">
              <select
                value={plForm.override_product_id}
                onChange={(e) => setPlForm({ ...plForm, override_product_id: e.target.value })}
                className="input-field flex-1 text-xs"
              >
                <option value="">Select product...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({money(p.sale_price)})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder={sym}
                value={plForm.override_price}
                onChange={(e) => setPlForm({ ...plForm, override_price: e.target.value })}
                className="input-field w-28 font-mono tabular-nums text-xs"
              />
              <button type="button" onClick={handleAddOverride} className="btn-secondary text-xs px-3">
                Add
              </button>
            </div>
            {Object.entries(plForm.overrides).length > 0 && (
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {Object.entries(plForm.overrides).map(([pid, price]) => {
                  const prod = products.find((p) => p.id === pid);
                  return (
                    <div key={pid} className="flex items-center justify-between text-xs bg-[#18181b] rounded px-2.5 py-1.5">
                      <span className="truncate">{prod?.name || pid}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums text-emerald-400">{money(price)}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const next = { ...plForm.overrides };
                            delete next[pid];
                            setPlForm({ ...plForm, overrides: next });
                          }}
                          className="text-zinc-500 hover:text-rose-400"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setPlOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={savingPl} className="btn-primary">
              {savingPl && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Pricelist</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Team Modal */}
      <Modal
        open={teamOpen}
        onClose={() => setTeamOpen(false)}
        title={teamForm.id ? "Edit Sales Team" : "New Sales Team"}
        subtitle="Configure revenue quota, commission %, and team members."
      >
        <form onSubmit={handleSaveTeam} className="space-y-4">
          <div>
            <label className="label-text">Team Name *</label>
            <input
              type="text"
              required
              placeholder="e.g. Enterprise West"
              value={teamForm.name}
              onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })}
              className="input-field"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Monthly Target ({sym})</label>
              <input
                type="number"
                min="0"
                step="100"
                value={teamForm.monthly_target}
                onChange={(e) => setTeamForm({ ...teamForm, monthly_target: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="label-text">Commission %</label>
              <input
                type="number"
                min="0"
                max="50"
                step="0.5"
                value={teamForm.commission_pct}
                onChange={(e) => setTeamForm({ ...teamForm, commission_pct: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
          </div>
          {members.length > 0 && (
            <div className="space-y-2">
              <div className="label-text">Members</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                {members.map((m) => {
                  const checked = teamForm.member_ids.includes(m.id);
                  return (
                    <label
                      key={m.id}
                      className="flex items-center gap-2 text-xs text-zinc-200 px-2.5 py-1.5 rounded-md border border-[#27272a] bg-[#09090b] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setTeamForm((prev) => ({
                            ...prev,
                            member_ids: e.target.checked
                              ? [...prev.member_ids, m.id]
                              : prev.member_ids.filter((id) => id !== m.id),
                          }));
                        }}
                      />
                      <span className="truncate">{m.full_name || m.email}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setTeamOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={savingTeam} className="btn-primary">
              {savingTeam && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Team</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
