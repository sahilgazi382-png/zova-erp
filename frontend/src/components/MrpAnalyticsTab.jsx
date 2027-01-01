import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  Factory,
  Layers,
  PlayCircle,
  RefreshCw,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { KpiGridSkeleton, ListSkeleton } from "./Skeleton";
import { formatCurrency } from "../utils/format";

export function MrpAnalyticsTab() {
  const { company } = useAuth();
  const { showToast } = useToast();
  const money = (v) => formatCurrency(v, company?.currency_code || "INR");

  const [data, setData] = useState(() => api.peekCache("/mrp/analytics") || null);
  const [loading, setLoading] = useState(() => api.peekCache("/mrp/analytics") === undefined);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else if (!data) setLoading(true);
    try {
      const res = await api.getMrpAnalytics();
      setData(res || null);
    } catch (err) {
      if (!data) showToast(err.message || "Could not load MRP analytics", "error");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [data, showToast]);

  useEffect(() => {
    load(Boolean(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) {
    return (
      <div className="space-y-4">
        <KpiGridSkeleton count={5} />
        <ListSkeleton count={4} />
      </div>
    );
  }

  const kpis = [
    { label: "Active BOMs", value: data?.active_boms ?? 0, icon: Layers, warn: false },
    { label: "Open MOs", value: data?.open_mos ?? 0, icon: Factory, warn: false },
    { label: "In Progress", value: data?.in_progress_mos ?? 0, icon: PlayCircle, warn: false },
    { label: "Units Produced", value: data?.total_units_produced ?? 0, icon: Boxes, warn: false },
    {
      label: "Shortages",
      value: data?.component_shortages_count ?? 0,
      icon: AlertTriangle,
      warn: Number(data?.component_shortages_count || 0) > 0,
    },
  ];

  const wcLoad = Array.isArray(data?.work_center_load) ? data.work_center_load : [];
  const topProducts = Array.isArray(data?.top_produced_products) ? data.top_produced_products : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-zinc-400">
          Production Cost:{" "}
          <span className="font-mono tabular-nums text-zinc-100 font-medium">
            {money(data?.total_production_cost || 0)}
          </span>
          <span className="mx-2 text-zinc-600">•</span>
          Avg Variance:{" "}
          <span
            className={`font-mono tabular-nums font-medium ${
              Number(data?.avg_cost_variance_pct || 0) > 0 ? "text-amber-400" : "text-emerald-400"
            }`}
          >
            {Number(data?.avg_cost_variance_pct || 0).toFixed(2)}%
          </span>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          disabled={refreshing}
          className="btn-secondary text-xs min-h-[36px] px-3 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} strokeWidth={1.6} />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        {kpis.map(({ label, value, icon: Icon, warn }) => (
          <div key={label} className="surface-panel p-3.5 sm:p-4 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] sm:text-xs font-medium text-zinc-400 truncate">{label}</span>
              <Icon className={`w-4 h-4 shrink-0 ${warn ? "text-amber-400" : "text-zinc-500"}`} strokeWidth={1.6} />
            </div>
            <div
              className={`text-xl sm:text-2xl font-semibold font-mono tabular-nums ${
                warn ? "text-amber-400" : "text-zinc-100"
              }`}
            >
              {value}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Work Center Load */}
        <section className="surface-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100 tracking-tight">
              Work Center Load
            </h2>
            <span className="text-xs text-zinc-500 font-mono tabular-nums">{wcLoad.length} stations</span>
          </div>
          {wcLoad.length === 0 ? (
            <p className="text-xs text-zinc-500 py-4 text-center">No work centers configured.</p>
          ) : (
            <div className="divide-y divide-[#27272a]">
              {wcLoad.map((wc) => (
                <div key={wc.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-zinc-100 truncate">
                      <span className="font-mono text-zinc-400 mr-1.5">{wc.code}</span>
                      {wc.name}
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                      Est: {wc.estimated_mins}m · Actual: {wc.actual_mins}m
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-[10px]">
                    <span className="px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-zinc-300">
                      {wc.pending_ops} pend
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/20 text-sky-400">
                      {wc.in_progress_ops} run
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                      {wc.completed_ops} done
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Top Produced Products */}
        <section className="surface-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100 tracking-tight">
              Top Produced Products
            </h2>
            <span className="text-xs text-zinc-500 font-mono tabular-nums">
              {data?.completed_mos ?? 0} completed MOs
            </span>
          </div>
          {topProducts.length === 0 ? (
            <p className="text-xs text-zinc-500 py-6 text-center">
              Complete a Manufacturing Order to see output rankings.
            </p>
          ) : (
            <div className="divide-y divide-[#27272a]">
              {topProducts.map((item) => (
                <div key={item.product_id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-zinc-100 truncate">{item.product_name}</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                      {item.orders} run{item.orders === 1 ? "" : "s"}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono tabular-nums font-semibold text-zinc-100">
                      {item.units} units
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-zinc-500">
                      {money(item.cost)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
