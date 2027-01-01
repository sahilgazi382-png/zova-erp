import { useCallback, useEffect, useState } from "react";
import { BarChart3, Warehouse } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, formatQty, getTaxLabels } from "../utils/format";

export function InventoryAnalyticsTab() {
  const { company } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const { showToast } = useToast();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const cached = api.peekCache("/inventory/analytics");
    if (cached) setData(cached);
    if (!cached) setLoading(true);
    try {
      const res = await api.getInventoryAnalytics();
      setData(res);
    } catch (err) {
      if (!cached) showToast(err.message || "Failed to load inventory analytics", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading || !data) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Stock Valuation</div>
          <div className="font-mono text-xl font-semibold text-zinc-100 mt-1 tabular-nums">{money(data.total_valuation)}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">Retail: {money(data.total_retail_value)}</div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Low Stock</div>
          <div className="font-mono text-xl font-semibold text-amber-400 mt-1 tabular-nums">{data.low_stock_count}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5">{data.total_skus} total SKUs</div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Out of Stock</div>
          <div className="font-mono text-xl font-semibold text-rose-400 mt-1 tabular-nums">{data.out_of_stock_count}</div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Expiring Lots</div>
          <div className="font-mono text-xl font-semibold text-amber-400 mt-1 tabular-nums">{data.expiring_lots_count}</div>
          <div className="text-[11px] text-rose-400 mt-0.5">{data.expired_lots_count} expired</div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Scrap Loss</div>
          <div className="font-mono text-xl font-semibold text-rose-400 mt-1 tabular-nums">{money(data.total_scrap_loss)}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="surface-panel p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Warehouse className="w-4 h-4 text-sky-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Warehouse Summary</h3>
          </div>
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Warehouse</th>
                  <th className="py-2 px-3 text-right">Locations</th>
                  <th className="py-2 px-3 text-right">Tracked Lots</th>
                </tr>
              </thead>
              <tbody>
                {(data.warehouse_summary || []).map((w) => (
                  <tr key={w.warehouse_id} className="table-row">
                    <td className="py-2 px-3 font-medium text-zinc-200">{w.name} ({w.code})</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{w.locations_count}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{w.tracked_lots}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="surface-panel p-4 space-y-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-amber-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Slow-Moving / Dead Stock</h3>
          </div>
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Product</th>
                  <th className="py-2 px-3 text-right">On Hand</th>
                  <th className="py-2 px-3 text-right">Locked Value</th>
                </tr>
              </thead>
              <tbody>
                {(data.slow_moving_items || []).map((s) => (
                  <tr key={s.product_id} className="table-row">
                    <td className="py-2 px-3 font-medium text-zinc-200">{s.name}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{formatQty(s.stock_qty)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-400">{money(s.valuation)}</td>
                  </tr>
                ))}
                {(!data.slow_moving_items || data.slow_moving_items.length === 0) && (
                  <tr><td colSpan={3} className="py-4 text-center text-zinc-500">All stocked items have recent movement.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
