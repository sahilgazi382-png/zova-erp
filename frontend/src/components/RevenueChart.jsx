import { useState } from "react";
import { BarChart3 } from "lucide-react";
import { formatINR } from "../utils/format";

function formatShortINR(value) {
  const num = Number(value) || 0;
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(1)}Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(1)}L`;
  if (num >= 1000) return `₹${(num / 1000).toFixed(num >= 10000 ? 0 : 1)}k`;
  return `₹${Math.round(num)}`;
}

function formatMonthLabel(monthKey) {
  if (!monthKey || monthKey.length < 7) return monthKey || "";
  const [year, month] = monthKey.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  if (Number.isNaN(date.getTime())) return monthKey;
  return new Intl.DateTimeFormat("en-IN", { month: "short" }).format(date);
}

export function RevenueChart({ monthly = [] }) {
  const [activeMonth, setActiveMonth] = useState(null);

  const data = Array.isArray(monthly) ? monthly.slice(-6) : [];
  const hasAnyValue = data.some(
    (d) =>
      (Number(d.sales) || 0) > 0 ||
      (Number(d.purchases) || 0) > 0 ||
      (Number(d.expenses) || 0) > 0
  );

  if (!data.length || !hasAnyValue) {
    return (
      <div className="surface-panel p-6 flex flex-col items-center justify-center text-center min-h-[200px]">
        <BarChart3 className="w-6 h-6 text-zinc-600 mb-2" strokeWidth={1.6} />
        <p className="text-sm font-medium text-zinc-200">
          Sales vs Purchases vs Expenses
        </p>
        <p className="text-xs text-zinc-500 mt-1 max-w-xs">
          Create your first invoice, purchase bill, or expense to view monthly trends.
        </p>
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...data.flatMap((d) => [
      Number(d.sales) || 0,
      Number(d.purchases) || 0,
      Number(d.expenses) || 0,
    ])
  );

  const selected = activeMonth !== null ? data[activeMonth] : data[data.length - 1];

  return (
    <div className="surface-panel p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100 tracking-tight">
            Cashflow Overview
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Monthly sales, purchases, and expenses. Select a month to inspect figures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-sm bg-emerald-500" />
            Sales
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-sm bg-zinc-400" />
            Purchases
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-sm bg-rose-400/80" />
            Expenses
          </span>
        </div>
      </div>

      {/* Selected month readout */}
      {selected && (
        <div className="grid grid-cols-3 gap-2 rounded-md bg-[#18181b] border border-[#27272a] p-3 text-xs">
          <div>
            <div className="text-[11px] text-zinc-500">{selected.month} Sales</div>
            <div className="font-mono font-semibold text-zinc-100 tabular-nums mt-0.5">
              {formatINR(selected.sales)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-500">Purchases</div>
            <div className="font-mono font-semibold text-zinc-300 tabular-nums mt-0.5">
              {formatINR(selected.purchases)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-500">Expenses</div>
            <div className="font-mono font-semibold text-rose-400 tabular-nums mt-0.5">
              {formatINR(selected.expenses || 0)}
            </div>
          </div>
        </div>
      )}

      {/* Responsive Bar Chart */}
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[280px] flex items-end gap-2 sm:gap-4 h-44 pt-5 px-1 border-b border-[#27272a] relative">
          <span className="text-[10px] font-mono tabular-nums text-zinc-500 absolute top-0 left-1">
            {formatShortINR(maxVal)}
          </span>
          <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-[#27272a] pointer-events-none" />

          {data.map((point, idx) => {
            const sPct = Math.max((Number(point.sales) / maxVal) * 100, point.sales > 0 ? 4 : 0);
            const pPct = Math.max(
              (Number(point.purchases) / maxVal) * 100,
              point.purchases > 0 ? 4 : 0
            );
            const ePct = Math.max(
              ((Number(point.expenses) || 0) / maxVal) * 100,
              (point.expenses || 0) > 0 ? 4 : 0
            );
            const isActive =
              activeMonth !== null ? activeMonth === idx : idx === data.length - 1;

            return (
              <button
                key={point.month}
                type="button"
                onClick={() => setActiveMonth(idx)}
                onMouseEnter={() => setActiveMonth(idx)}
                className={`flex-1 h-full flex flex-col justify-end items-center rounded-md px-1 pt-2 transition-colors focus:outline-none ${
                  isActive ? "bg-[#18181b]" : "hover:bg-[#141417]"
                }`}
                aria-label={`${point.month}: Sales ${formatINR(point.sales)}, Purchases ${formatINR(point.purchases)}, Expenses ${formatINR(point.expenses || 0)}`}
              >
                <div className="w-full h-full flex items-end justify-center gap-1 sm:gap-1.5">
                  <div
                    className="flex-1 max-w-[16px] rounded-t-sm bg-emerald-500/85 transition-all duration-200"
                    style={{ height: `${sPct}%` }}
                  />
                  <div
                    className="flex-1 max-w-[16px] rounded-t-sm bg-zinc-400/75 transition-all duration-200"
                    style={{ height: `${pPct}%` }}
                  />
                  <div
                    className="flex-1 max-w-[16px] rounded-t-sm bg-rose-400/75 transition-all duration-200"
                    style={{ height: `${ePct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
        <div className="min-w-[280px] flex gap-2 sm:gap-4 px-1 mt-2">
          {data.map((point, idx) => {
            const isActive =
              activeMonth !== null ? activeMonth === idx : idx === data.length - 1;
            return (
              <div
                key={point.month}
                className={`flex-1 text-center text-[11px] font-mono ${
                  isActive ? "text-zinc-100 font-medium" : "text-zinc-500"
                }`}
              >
                {formatMonthLabel(point.month)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
