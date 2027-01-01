import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Loader2, MessageSquare, Plus, Search } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, formatDate, getCurrencySymbol, getTaxLabels } from "../utils/format";

const EMPTY_EMP = {
  full_name: "", email: "", phone: "", department_id: "dept_general", job_title: "",
  employment_type: "full_time", joining_date: new Date().toISOString().slice(0, 10),
  bank_name: "", account_number_last4: "", tax_id_pan: "", uan_pf: "",
  basic: "25000", hra: "10000", allowances: "5000", pf_employee: "1800", professional_tax: "200", tds_tax: "0", overtime_hourly_rate: "0",
};

export function HrEmployeesTab({ employees = [], departments = [], onRefresh }) {
  const { company, canManageHr } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [search, setSearch] = useState("");
  const [empOpen, setEmpOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_EMP);
  const [saving, setSaving] = useState(false);

  const [deptOpen, setDeptOpen] = useState(false);
  const [deptForm, setDeptForm] = useState({ name: "", code: "", monthly_budget: "0" });
  const [savingDept, setSavingDept] = useState(false);

  const [chatterEmp, setChatterEmp] = useState(null);
  const [chatter, setChatter] = useState([]);
  const [msg, setMsg] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) =>
      e.full_name?.toLowerCase().includes(q) ||
      e.emp_code?.toLowerCase().includes(q) ||
      e.department_name?.toLowerCase().includes(q) ||
      e.job_title?.toLowerCase().includes(q)
    );
  }, [employees, search]);

  const handleSaveEmp = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.createEmployee({
        full_name: form.full_name.trim(),
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        department_id: form.department_id,
        job_title: form.job_title.trim() || null,
        employment_type: form.employment_type,
        joining_date: form.joining_date || null,
        bank_name: form.bank_name.trim() || null,
        account_number_last4: form.account_number_last4.trim() || null,
        tax_id_pan: form.tax_id_pan.trim() || null,
        uan_pf: form.uan_pf.trim() || null,
        salary_structure: {
          basic: Number(form.basic || 0),
          hra: Number(form.hra || 0),
          allowances: Number(form.allowances || 0),
          pf_employee: Number(form.pf_employee || 0),
          professional_tax: Number(form.professional_tax || 0),
          tds_tax: Number(form.tds_tax || 0),
          overtime_hourly_rate: Number(form.overtime_hourly_rate || 0),
        },
      });
      showToast("Employee added", "success");
      setEmpOpen(false);
      setForm(EMPTY_EMP);
      onRefresh();
    } catch (err) {
      showToast(err.message || "Failed to add employee", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDept = async (e) => {
    e.preventDefault();
    setSavingDept(true);
    try {
      await api.saveDepartment({
        name: deptForm.name.trim(),
        code: deptForm.code.trim().toUpperCase(),
        monthly_budget: Number(deptForm.monthly_budget || 0),
      });
      showToast("Department saved", "success");
      setDeptOpen(false);
      setDeptForm({ name: "", code: "", monthly_budget: "0" });
      onRefresh();
    } catch (err) {
      showToast(err.message || "Failed to save department", "error");
    } finally {
      setSavingDept(false);
    }
  };

  const openChatter = useCallback(async (emp) => {
    setChatterEmp(emp);
    try {
      const data = await api.getHrChatter(emp.id);
      setChatter(Array.isArray(data) ? data : []);
    } catch {
      setChatter([]);
    }
  }, []);

  const handlePost = async (e) => {
    e.preventDefault();
    if (!chatterEmp || !msg.trim()) return;
    const row = await api.postHrChatter(chatterEmp.id, { entry_type: "note", message: msg.trim() });
    setChatter((prev) => [row, ...prev]);
    setMsg("");
  };

  return (
    <div className="space-y-4">
      <div className="surface-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Departments</h3>
          </div>
          {canManageHr && (
            <button type="button" onClick={() => setDeptOpen(true)} className="btn-secondary text-xs py-1.5">
              <Plus className="w-3.5 h-3.5" /> Add Department
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {departments.map((d) => (
            <div key={d.id} className="rounded-md border border-[#27272a] bg-[#09090b] p-3">
              <div className="flex justify-between items-center text-xs">
                <span className="font-semibold text-zinc-100 truncate">{d.name}</span>
                <span className="font-mono text-[10px] text-zinc-500">{d.code}</span>
              </div>
              <div className="text-[11px] font-mono text-emerald-400 mt-1 tabular-nums">{d.headcount} staff</div>
            </div>
          ))}
        </div>
      </div>

      <div className="surface-panel p-3.5 flex flex-wrap gap-3 items-center justify-between">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.6} />
          <input type="search" placeholder="Search employees by name, code, title..." value={search} onChange={(e) => setSearch(e.target.value)} className="input-field pl-9 text-xs" />
        </div>
        {canManageHr && (
          <button type="button" onClick={() => setEmpOpen(true)} className="btn-primary text-xs min-h-[38px]">
            <Plus className="w-3.5 h-3.5" /> New Employee
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="surface-panel p-10 text-center text-xs text-zinc-500">No employees added yet.</div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[680px]">
            <thead className="table-head">
              <tr>
                <th className="py-2.5 px-3 text-left">Code</th>
                <th className="py-2.5 px-3 text-left">Employee</th>
                <th className="py-2.5 px-3 text-left">Department</th>
                <th className="py-2.5 px-3 text-left">Type</th>
                <th className="py-2.5 px-3 text-right">Monthly Fixed</th>
                <th className="py-2.5 px-3 text-left">Status</th>
                <th className="py-2.5 px-3 text-right">Notes</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((emp) => {
                const s = emp.salary_structure || {};
                const fixed = Number(s.basic || 0) + Number(s.hra || 0) + Number(s.allowances || 0);
                return (
                  <tr key={emp.id} className="table-row">
                    <td className="py-2 px-3 font-mono font-semibold text-zinc-100">{emp.emp_code}</td>
                    <td className="py-2 px-3">
                      <div className="font-semibold text-zinc-100">{emp.full_name}</div>
                      <div className="text-[11px] text-zinc-500">{emp.job_title || emp.email || "—"}</div>
                    </td>
                    <td className="py-2 px-3 text-zinc-300">{emp.department_name}</td>
                    <td className="py-2 px-3 capitalize text-zinc-400">{String(emp.employment_type).replace("_", " ")}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-400 font-semibold">{money(fixed)}</td>
                    <td className="py-2 px-3 capitalize text-zinc-300">{emp.status}</td>
                    <td className="py-2 px-3 text-right">
                      <button type="button" onClick={() => openChatter(emp)} className="btn-secondary py-1 px-2"><MessageSquare className="w-3 h-3" /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={empOpen} onClose={() => setEmpOpen(false)} title="Add Employee" subtitle="Profile, bank/compliance info, and monthly salary structure." size="lg">
        <form onSubmit={handleSaveEmp} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2"><label className="label-text">Full Name *</label><input type="text" required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className="input-field" /></div>
            <div><label className="label-text">Department</label><select value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value })} className="input-field text-xs">{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="label-text">Job Title</label><input type="text" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} className="input-field text-xs" /></div>
            <div><label className="label-text">Email</label><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="input-field text-xs" /></div>
            <div><label className="label-text">Phone</label><input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="input-field font-mono text-xs" /></div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-[#27272a] pt-3">
            <div><label className="label-text">Basic ({sym})</label><input type="number" min="0" value={form.basic} onChange={(e) => setForm({ ...form, basic: e.target.value })} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">HRA ({sym})</label><input type="number" min="0" value={form.hra} onChange={(e) => setForm({ ...form, hra: e.target.value })} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">Allowances ({sym})</label><input type="number" min="0" value={form.allowances} onChange={(e) => setForm({ ...form, allowances: e.target.value })} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">PF Ded. ({sym})</label><input type="number" min="0" value={form.pf_employee} onChange={(e) => setForm({ ...form, pf_employee: e.target.value })} className="input-field font-mono text-xs" /></div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div><label className="label-text">Bank Name</label><input type="text" value={form.bank_name} onChange={(e) => setForm({ ...form, bank_name: e.target.value })} className="input-field text-xs" /></div>
            <div><label className="label-text">Acct Last 4</label><input type="text" maxLength={8} value={form.account_number_last4} onChange={(e) => setForm({ ...form, account_number_last4: e.target.value })} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">PAN / Tax ID</label><input type="text" value={form.tax_id_pan} onChange={(e) => setForm({ ...form, tax_id_pan: e.target.value })} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">Joining Date</label><input type="date" value={form.joining_date} onChange={(e) => setForm({ ...form, joining_date: e.target.value })} className="input-field font-mono text-xs" /></div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setEmpOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">{saving && <Loader2 className="w-4 h-4 animate-spin" />} Save Employee</button>
          </div>
        </form>
      </Modal>

      <Modal open={deptOpen} onClose={() => setDeptOpen(false)} title="Add Department">
        <form onSubmit={handleSaveDept} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="label-text">Code *</label><input type="text" required placeholder="ENG" value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} className="input-field font-mono uppercase" /></div>
            <div className="sm:col-span-2"><label className="label-text">Name *</label><input type="text" required placeholder="Engineering" value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className="input-field" /></div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setDeptOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingDept} className="btn-primary">{savingDept && <Loader2 className="w-4 h-4 animate-spin" />} Save</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(chatterEmp)} onClose={() => setChatterEmp(null)} title={`Chatter — ${chatterEmp?.full_name || ""}`}>
        <div className="space-y-3">
          {canManageHr && (
            <form onSubmit={handlePost} className="flex gap-2">
              <input type="text" placeholder="Add internal HR note..." value={msg} onChange={(e) => setMsg(e.target.value)} className="input-field flex-1 text-xs" />
              <button type="submit" className="btn-primary text-xs px-3">Post</button>
            </form>
          )}
          <div className="space-y-1.5 max-h-52 overflow-y-auto">
            {chatter.map((c) => (
              <div key={c.id} className="rounded border border-[#27272a] bg-[#09090b] p-2.5 text-xs">
                <div className="flex justify-between text-[11px] text-zinc-500"><span className="font-semibold text-zinc-300">{c.author_name}</span><span className="font-mono">{fmtDate(c.created_at)}</span></div>
                <p className="text-zinc-200 mt-1">{c.message}</p>
              </div>
            ))}
            {chatter.length === 0 && <p className="text-xs text-zinc-500">No HR notes yet.</p>}
          </div>
        </div>
      </Modal>
    </div>
  );
}
