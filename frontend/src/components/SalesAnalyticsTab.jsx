import { useCallback, useEffect, useState } from "react";
import { BarChart3, Target, TrendingUp, Users } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, formatQty, getTaxLabels } from "../utils/format";

export function SalesAnalyticsTab() {
  const { company } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const { showToast } = useToast();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const cached = api.peekCache("/sales/analytics");
    if (cached) setData(cached);
    if (!cached) setLoading(true);
    try {
      const res = await api.getSalesAnalytics();
      setData(res);
    } catch (err) {
      if (!cached) showToast(err.message || "Failed to load sales analytics", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading || !data) return <ListSkeleton rows={4} />;

  const maxMonthly = Math.max(
    1,
    ...(data.monthly_revenue || []).map((m) => Number(m.revenue) || 0)
  );

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Sales Revenue
          </div>
          <div className="font-mono text-xl sm:text-2xl font-semibold text-zinc-100 mt-1 tabular-nums">
            {money(data.total_revenue)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
            {data.confirmed_orders} confirmed / {data.total_quotes} quotes
          </div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Win Rate
          </div>
          <div className="font-mono text-xl sm:text-2xl font-semibold text-emerald-400 mt-1 tabular-nums">
            {data.win_rate_pct}%
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5">
            Quote → Order conversion
          </div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Weighted Pipeline
          </div>
          <div className="font-mono text-xl sm:text-2xl font-semibold text-sky-400 mt-1 tabular-nums">
            {money(data.pipeline_weighted_value)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
            Raw: {money(data.pipeline_raw_value)}
          </div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Avg Order Value
          </div>
          <div className="font-mono text-xl sm:text-2xl font-semibold text-zinc-100 mt-1 tabular-nums">
            {money(data.avg_order_value)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
            Est. margin: {data.estimated_margin_pct}%
          </div>
        </div>
      </div>

      {/* Monthly Revenue Bars */}
      <div className="surface-panel p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-zinc-400" strokeWidth={1.6} />
          <h3 className="text-sm font-semibold text-zinc-100">Monthly Sales Revenue</h3>
        </div>
        {(!data.monthly_revenue || data.monthly_revenue.length === 0) ? (
          <p className="text-xs text-zinc-500 py-6 text-center">No confirmed sales revenue yet.</p>
        ) : (
          <div className="grid grid-cols-6 sm:grid-cols-12 gap-2 items-end h-36 pt-4">
            {data.monthly_revenue.map((m) => {
              const pct = Math.max(6, Math.round((Number(m.revenue || 0) / maxMonthly) * 100));
              return (
                <div key={m.month} className="flex flex-col items-center gap-1 h-full justify-end">
                  <div
                    title={`${m.month}: ${money(m.revenue)}`}
                    className="w-full rounded-t bg-emerald-500/80 hover:bg-emerald-400 transition-colors"
                    style={{ height: `${pct}%` }}
                  />
                  <span className="font-mono text-[10px] text-zinc-500">{m.month.slice(5)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Team & Salesperson Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="surface-panel p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-sky-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Team Target Progress</h3>
          </div>
          {(!data.team_performance || data.team_performance.length === 0) ? (
            <p className="text-xs text-zinc-500 py-4 text-center">
              Configure teams in Pricelists & Teams to track targets.
            </p>
          ) : (
            <div className="space-y-3">
              {data.team_performance.map((t) => (
                <div key={t.team_id} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-zinc-200">{t.name}</span>
                    <span className="font-mono text-zinc-400 tabular-nums">
                      {money(t.revenue)} / {money(t.monthly_target)} ({t.achievement_pct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#18181b] overflow-hidden border border-[#27272a]">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${Math.min(100, t.achievement_pct || 0)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="surface-panel p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-amber-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Salesperson Leaderboard</h3>
          </div>
          {(!data.salesperson_performance || data.salesperson_performance.length === 0) ? (
            <p className="text-xs text-zinc-500 py-4 text-center">No salesperson orders recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#27272a]">
              {data.salesperson_performance.map((s) => (
                <div key={s.name} className="flex items-center justify-between py-2 text-xs">
                  <span className="font-medium text-zinc-200">{s.name}</span>
                  <div className="font-mono tabular-nums text-right">
                    <span className="text-zinc-100 font-semibold">{money(s.revenue)}</span>
                    <span className="text-zinc-500 ml-2">({s.orders} ord.)</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Top Customers & Products */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="surface-panel p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Top Customers</h3>
          </div>
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Customer</th>
                  <th className="py-2 px-3 text-right">Orders</th>
                  <th className="py-2 px-3 text-right">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {(data.top_customers || []).map((c) => (
                  <tr key={c.customer_id} className="table-row">
                    <td className="py-2 px-3 font-medium text-zinc-200">{c.name}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-400">
                      {c.orders}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-emerald-400">
                      {money(c.revenue)}
                    </td>
                  </tr>
                ))}
                {(!data.top_customers || data.top_customers.length === 0) && (
                  <tr>
                    <td colSpan={3} className="py-4 text-center text-zinc-500">
                      No customer revenue yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="surface-panel p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-100">Top Products</h3>
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Product</th>
                  <th className="py-2 px-3 text-right">Qty</th>
                  <th className="py-2 px-3 text-right">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {(data.top_products || []).map((p) => (
                  <tr key={p.product_id} className="table-row">
                    <td className="py-2 px-3 font-medium text-zinc-200">{p.name}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-400">
                      {formatQty(p.qty)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-zinc-100">
                      {money(p.revenue)}
                    </td>
                  </tr>
                ))}
                {(!data.top_products || data.top_products.length === 0) && (
                  <tr>
                    <td colSpan={3} className="py-4 text-center text-zinc-500">
                      No product sales yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
