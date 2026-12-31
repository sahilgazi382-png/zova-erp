import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Plus } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { formatCurrency, formatQty, getTaxLabels } from "../utils/format";

export function ReorderSuggestionsTab({ onCreateRfq }) {
  const { company, canManagePurchases } = useAuth();
  const { showToast } = useToast();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const data = await api.getReorderSuggestions();
      setItems(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load reorder suggestions", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return <div className="surface-panel p-8 text-center text-xs text-zinc-500">Checking low-stock products...</div>;
  }

  if (items.length === 0) {
    return (
      <div className="surface-panel p-10 text-center space-y-1.5">
        <div className="text-sm font-medium text-zinc-200">All stock levels look healthy</div>
        <p className="text-xs text-zinc-500">Low-stock products will appear here automatically with 1-click RFQ creation.</p>
      </div>
    );
  }

  return (
    <div className="table-shell overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="table-head">
          <tr>
            <th className="py-2.5 px-3 text-left">Product</th>
            <th className="py-2.5 px-3 text-right">Stock / Threshold</th>
            <th className="py-2.5 px-3 text-left">Preferred Vendor</th>
            <th className="py-2.5 px-3 text-right">Suggested Qty</th>
            <th className="py-2.5 px-3 text-right">Est. Rate</th>
            <th className="py-2.5 px-3 text-right">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#27272a]/70">
          {items.map((item) => (
            <tr key={item.product_id} className="table-row">
              <td className="py-2.5 px-3">
                <div className="font-medium text-zinc-100 inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>{item.product_name}</span>
                </div>
                {item.sku && <div className="text-[10px] font-mono text-zinc-500">{item.sku}</div>}
              </td>
              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                <span className="text-rose-400 font-semibold">{formatQty(item.stock_qty)}</span>
                <span className="text-zinc-500"> / {formatQty(item.low_stock_threshold)}</span>
              </td>
              <td className="py-2.5 px-3 text-zinc-300">
                {item.preferred_supplier_name || <span className="text-zinc-500">Unassigned</span>}
                {item.lead_time_days !== null && item.lead_time_days !== undefined && (
                  <span className="text-[10px] text-zinc-500"> • {item.lead_time_days}d</span>
                )}
              </td>
              <td className="py-2.5 px-3 text-right font-mono font-semibold text-zinc-100">
                {formatQty(item.suggested_qty)}
              </td>
              <td className="py-2.5 px-3 text-right font-mono text-zinc-300">
                {money(item.estimated_unit_price)}
              </td>
              <td className="py-2.5 px-3 text-right">
                {canManagePurchases && (
                  <button
                    type="button"
                    onClick={() => onCreateRfq?.(item)}
                    className="btn-primary py-1 px-2.5 text-[11px] min-h-[30px]"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Create RFQ</span>
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
