import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BarChart3, CalendarDays, Clock, Receipt, Users, Wallet } from "lucide-react";
import { api } from "../api";
import { PageHeader } from "../components/PageHeader";
import { HrAnalyticsTab } from "../components/HrAnalyticsTab";
import { HrEmployeesTab } from "../components/HrEmployeesTab";
import { HrAttendanceTab } from "../components/HrAttendanceTab";
import { HrLeavesTab } from "../components/HrLeavesTab";
import { HrPayrollTab } from "../components/HrPayrollTab";
import { HrExpensesTab } from "../components/HrExpensesTab";

const TABS = [
  { id: "analytics", label: "Overview", icon: BarChart3 },
  { id: "employees", label: "Employees & Depts", icon: Users },
  { id: "attendance", label: "Attendance", icon: Clock },
  { id: "leaves", label: "Time Off", icon: CalendarDays },
  { id: "payroll", label: "Payroll & Slips", icon: Wallet },
  { id: "expenses", label: "Claims", icon: Receipt },
];

export function HrPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get("tab");
    return TABS.some((x) => x.id === t) ? t : "analytics";
  });

  useEffect(() => {
    const t = searchParams.get("tab");
    if (t && TABS.some((x) => x.id === t)) {
      setActiveTab(t);
    }
  }, [searchParams]);
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);

  const loadRefs = useCallback(async () => {
    const [eRes, dRes] = await Promise.allSettled([
      api.listEmployees(),
      api.listDepartments(),
    ]);
    if (eRes.status === "fulfilled") setEmployees(Array.isArray(eRes.value) ? eRes.value : []);
    if (dRes.status === "fulfilled") setDepartments(Array.isArray(dRes.value) ? dRes.value : []);
  }, []);

  useEffect(() => {
    loadRefs();
  }, [loadRefs]);

  return (
    <div className="space-y-5">
      <PageHeader
        module="HR & Payroll"
        title="HR, Payroll & Attendance"
        subtitle="Employees, departments, shifts, leave approvals, batch payroll runs, payslips, and expense claims."
      />

      <div className="flex items-center gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] overflow-x-auto no-scrollbar -mx-1 px-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setSearchParams(t.id === "analytics" ? {} : { tab: t.id }, { replace: true });
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md whitespace-nowrap min-h-[36px] transition-colors ${
                active
                  ? "bg-[#27272a] text-zinc-100 border border-zinc-700"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === "employees" ? (
        <HrEmployeesTab employees={employees} departments={departments} onRefresh={loadRefs} />
      ) : activeTab === "attendance" ? (
        <HrAttendanceTab employees={employees} />
      ) : activeTab === "leaves" ? (
        <HrLeavesTab employees={employees} />
      ) : activeTab === "payroll" ? (
        <HrPayrollTab />
      ) : activeTab === "expenses" ? (
        <HrExpensesTab employees={employees} />
      ) : (
        <HrAnalyticsTab />
      )}
    </div>
  );
}
