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
    (d) => (Number(d.sales) || 0) > 0 || (Number(d.purchases) || 0) > 0 || (Number(d.expenses) || 0) > 0
  );

  if (!data.length || !hasAnyValue) {
    return (
      <div className="glass-panel p-5 sm:p-6 flex flex-col items-center justify-center text-center min-h-[220px]">
        <BarChart3 className="w-8 h-8 text-slate-600 mb-2" />
        <p className="text-sm font-semibold text-slate-200">
          Sales vs Purchases vs Expenses
        </p>
        <p className="text-xs text-slate-500 mt-1 max-w-xs">
          Create your first invoice, purchase bill, or expense to see live monthly trends here.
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
    <div className="glass-panel p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-400" />
            <span>Sales vs Purchases vs Expenses</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Tap or hover any month to inspect exact figures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
            Sales
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" />
            Purchases
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-rose-400" />
            Expenses
          </span>
        </div>
      </div>

      {/* Selected month readout */}
      {selected && (
        <div className="grid grid-cols-3 gap-2 rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-3 text-xs">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              {selected.month} Sales
            </div>
            <div className="font-mono font-bold text-emerald-300 tabular-nums mt-0.5">
              {formatINR(selected.sales)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Purchases
            </div>
            <div className="font-mono font-bold text-amber-300 tabular-nums mt-0.5">
              {formatINR(selected.purchases)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Expenses
            </div>
            <div className="font-mono font-bold text-rose-300 tabular-nums mt-0.5">
              {formatINR(selected.expenses || 0)}
            </div>
          </div>
        </div>
      )}

      {/* Responsive Bar Chart */}
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[280px] flex items-end gap-2 sm:gap-4 h-44 pt-5 px-1 border-b border-slate-800/90 relative">
          {/* Y-axis max reference */}
          <span className="text-[10px] font-mono text-slate-500 absolute top-0 left-1">
            {formatShortINR(maxVal)}
          </span>
          <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-slate-800/70 pointer-events-none" />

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
                className={`flex-1 h-full flex flex-col justify-end items-center gap-1 rounded-lg px-1 pt-2 transition-colors focus:outline-none ${
                  isActive ? "bg-slate-800/35" : "hover:bg-slate-800/20"
                }`}
                aria-label={`${point.month}: Sales ${formatINR(point.sales)}, Purchases ${formatINR(point.purchases)}, Expenses ${formatINR(point.expenses || 0)}`}
              >
                <div className="w-full h-full flex items-end justify-center gap-1 sm:gap-1.5">
                  <div
                    className="flex-1 max-w-[18px] rounded-t-md bg-emerald-400/90 transition-all duration-300"
                    style={{ height: `${sPct}%` }}
                  />
                  <div
                    className="flex-1 max-w-[18px] rounded-t-md bg-amber-400/85 transition-all duration-300"
                    style={{ height: `${pPct}%` }}
                  />
                  <div
                    className="flex-1 max-w-[18px] rounded-t-md bg-rose-400/85 transition-all duration-300"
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
                  isActive ? "text-emerald-300 font-semibold" : "text-slate-500"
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
