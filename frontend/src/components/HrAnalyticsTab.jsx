import { useCallback, useEffect, useState } from "react";
import { Building2, Clock, Users, Wallet } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, getTaxLabels } from "../utils/format";

export function HrAnalyticsTab() {
  const { company } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const { showToast } = useToast();

  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getHrAnalytics({ month });
      setData(res);
    } catch (err) {
      showToast(err.message || "Failed to load HR analytics", "error");
    } finally {
      setLoading(false);
    }
  }, [month, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading || !data) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="input-field w-auto text-xs font-mono" />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="surface-panel p-4">
          <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Active Employees</span>
            <Users className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.6} />
          </div>
          <div className="font-mono text-2xl font-semibold text-zinc-100 mt-1 tabular-nums">{data.active_employees}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">{data.total_headcount} total records</div>
        </div>
        <div className="surface-panel p-4">
          <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Present Today</span>
            <Clock className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.6} />
          </div>
          <div className="font-mono text-2xl font-semibold text-emerald-400 mt-1 tabular-nums">{data.present_today}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">{data.on_leave_today} on leave today</div>
        </div>
        <div className="surface-panel p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Pending Approvals</div>
          <div className="font-mono text-2xl font-semibold text-amber-400 mt-1 tabular-nums">{data.pending_leaves + data.pending_expenses}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">{data.pending_leaves} leaves • {data.pending_expenses} claims</div>
        </div>
        <div className="surface-panel p-4">
          <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Payroll ({data.month})</span>
            <Wallet className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.6} />
          </div>
          <div className="font-mono text-2xl font-semibold text-zinc-100 mt-1 tabular-nums">{money(data.monthly_payroll_net)}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">Gross: {money(data.monthly_payroll_gross)}</div>
        </div>
      </div>

      <div className="surface-panel p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-zinc-400" strokeWidth={1.6} />
          <h3 className="text-sm font-semibold text-zinc-100">Department Headcount & Payroll Estimate</h3>
        </div>
        {(!data.departments || data.departments.length === 0) ? (
          <p className="text-xs text-zinc-500 py-6 text-center">Add employees to see department cost breakdown.</p>
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full min-w-[480px] text-xs">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Department</th>
                  <th className="py-2 px-3 text-right">Headcount</th>
                  <th className="py-2 px-3 text-right">Est. Monthly Payroll</th>
                </tr>
              </thead>
              <tbody>
                {data.departments.map((d) => (
                  <tr key={d.department_id} className="table-row">
                    <td className="py-2 px-3 font-medium text-zinc-200">{d.name}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{d.headcount}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-emerald-400">{money(d.est_monthly_payroll)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
