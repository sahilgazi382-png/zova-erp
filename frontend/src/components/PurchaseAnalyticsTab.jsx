import { useCallback, useEffect, useState } from "react";
import { BarChart3 } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { formatCurrency, getTaxLabels } from "../utils/format";

export function PurchaseAnalyticsTab() {
  const { company } = useAuth();
  const { showToast } = useToast();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await api.getPurchaseAnalytics();
      setData(res);
    } catch (err) {
      showToast(err.message || "Failed to load purchase analytics", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return <div className="surface-panel p-8 text-center text-xs text-zinc-500">Loading purchase analytics...</div>;
  }
  if (!data) return null;

  const maxMonthSpend = Math.max(1, ...(data.monthly_spend || []).map((m) => m.spend));

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="surface-panel p-4">
          <div className="text-[11px] text-zinc-500">Total Spend</div>
          <div className="font-mono text-lg font-bold text-zinc-100 mt-1 tabular-nums">{money(data.total_spend)}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">{data.total_orders} active orders</div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] text-zinc-500">On-Time Delivery</div>
          <div className="font-mono text-lg font-bold text-emerald-400 mt-1 tabular-nums">
            {data.on_time_delivery_pct !== null && data.on_time_delivery_pct !== undefined
              ? `${data.on_time_delivery_pct}%`
              : "—"}
          </div>
          <div className="text-[10px] text-zinc-500 mt-0.5">GRN vs expected date</div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] text-zinc-500">Avg Lead Time</div>
          <div className="font-mono text-lg font-bold text-sky-400 mt-1 tabular-nums">
            {data.avg_lead_time_days !== null && data.avg_lead_time_days !== undefined
              ? `${data.avg_lead_time_days}d`
              : "—"}
          </div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Order to receipt</div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] text-zinc-500">Monthly Budget Used</div>
          <div className="font-mono text-lg font-bold text-zinc-100 mt-1 tabular-nums">
            {data.budget_used_pct !== null && data.budget_used_pct !== undefined
              ? `${data.budget_used_pct}%`
              : money(data.this_month_spend)}
          </div>
          <div className="text-[10px] text-zinc-500 mt-0.5">
            {data.monthly_budget_cap ? `Cap: ${money(data.monthly_budget_cap)}` : "No monthly cap set"}
          </div>
        </div>
      </div>

      {/* Monthly Spend Bars */}
      <div className="surface-panel p-4 space-y-3">
        <div className="text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5">
          <BarChart3 className="w-3.5 h-3.5 text-zinc-400" />
          <span>Monthly Procurement Spend</span>
        </div>
        {(data.monthly_spend || []).length === 0 ? (
          <div className="text-xs text-zinc-500 py-4 text-center">No spend data yet.</div>
        ) : (
          <div className="space-y-2">
            {data.monthly_spend.map((m) => (
              <div key={m.month} className="grid grid-cols-12 items-center gap-2 text-xs">
                <span className="col-span-3 sm:col-span-2 font-mono text-zinc-400">{m.month}</span>
                <div className="col-span-6 sm:col-span-7 h-2 rounded bg-[#18181b] overflow-hidden">
                  <div className="h-full bg-zinc-200 rounded" style={{ width: `${Math.max(4, (m.spend / maxMonthSpend) * 100)}%` }} />
                </div>
                <span className="col-span-3 text-right font-mono text-zinc-100 tabular-nums">{money(m.spend)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Vendor Performance Table */}
      <div className="table-shell overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="table-head">
            <tr>
              <th className="py-2.5 px-3 text-left">Top Vendor</th>
              <th className="py-2.5 px-3 text-right">Orders</th>
              <th className="py-2.5 px-3 text-right">Spend</th>
              <th className="py-2.5 px-3 text-right">On-Time %</th>
              <th className="py-2.5 px-3 text-right">Avg Lead</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#27272a]/70">
            {(data.top_suppliers || []).length === 0 ? (
              <tr><td colSpan={5} className="py-6 text-center text-zinc-500">No supplier data yet.</td></tr>
            ) : (
              data.top_suppliers.map((s) => (
                <tr key={s.supplier_id} className="table-row">
                  <td className="py-2.5 px-3 text-zinc-100 font-medium">{s.supplier_name}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-zinc-400">{s.order_count}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-zinc-100 font-semibold">{money(s.spend)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-400">{s.on_time_pct !== null && s.on_time_pct !== undefined ? `${s.on_time_pct}%` : "—"}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-zinc-400">{s.avg_lead_time_days !== null && s.avg_lead_time_days !== undefined ? `${s.avg_lead_time_days}d` : "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
