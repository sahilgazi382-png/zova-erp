import { createPortal } from "react-dom";
import { formatCurrency, formatDate, getTaxLabels } from "../utils/format";

export function PrintablePayslip({ payslip, company }) {
  if (!payslip || typeof document === "undefined") return null;

  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const earnings = [
    ["Basic Salary", payslip.basic],
    ["House Rent Allowance (HRA)", payslip.hra],
    ["Other Allowances", payslip.allowances],
    ["Overtime Pay", payslip.overtime_pay],
    ["Bonus", payslip.bonus],
    ["Expense Reimbursements", payslip.reimbursements],
  ].filter(([label, val]) => label === "Basic Salary" || Number(val) > 0);

  const deductions = [
    ["Loss of Pay (LWP)", payslip.lwp_deduction],
    ["PF (Employee)", payslip.pf_employee],
    ["ESI (Employee)", payslip.esi_employee],
    ["Professional Tax", payslip.professional_tax],
    ["TDS / Income Tax", payslip.tds_tax],
    ["Other Deductions", payslip.other_deductions],
  ].filter(([, val]) => Number(val) > 0);

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div id="printable-payslip-sheet" className="print-invoice-sheet">
        <header className="flex justify-between items-start pb-4 border-b-2 border-slate-900">
          <div>
            {company?.logo_url && (
              <img src={company.logo_url} alt={company?.name} className="max-h-11 mb-2 object-contain" />
            )}
            <h1 className="text-xl font-extrabold text-slate-900">{company?.name || "ZOVA ERP"}</h1>
            <div className="text-xs text-slate-600 mt-0.5">Pay Period: <span className="font-mono font-bold text-slate-900">{payslip.month}</span></div>
          </div>
          <div className="text-right">
            <div className="text-lg font-extrabold tracking-wider text-slate-900">SALARY PAYSLIP</div>
            <div className="font-mono text-sm font-bold text-slate-700 mt-0.5">{payslip.payslip_number}</div>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-4 py-4 border-b border-slate-300 text-xs">
          <div className="space-y-1">
            <div><span className="text-slate-500">Employee:</span> <span className="font-bold text-slate-900">{payslip.employee_name}</span></div>
            <div><span className="text-slate-500">Emp Code:</span> <span className="font-mono">{payslip.emp_code}</span></div>
            <div><span className="text-slate-500">Department:</span> {payslip.department_name || "General"}</div>
            <div><span className="text-slate-500">Designation:</span> {payslip.job_title || "—"}</div>
            {payslip.joining_date && <div><span className="text-slate-500">Joining Date:</span> <span className="font-mono">{fmtDate(payslip.joining_date)}</span></div>}
          </div>
          <div className="space-y-1 border border-slate-300 rounded p-2.5 bg-slate-50">
            <div className="flex justify-between"><span className="text-slate-500">Days in Month:</span><span className="font-mono">{payslip.days_in_month}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Paid Days:</span><span className="font-mono font-bold">{payslip.paid_days}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">LWP Days:</span><span className="font-mono">{payslip.lwp_days}</span></div>
            {payslip.bank_name && <div className="flex justify-between"><span className="text-slate-500">Bank:</span><span className="font-mono">{payslip.bank_name} {payslip.account_number_last4 ? `••••${payslip.account_number_last4}` : ""}</span></div>}
            {payslip.tax_id_pan && <div className="flex justify-between"><span className="text-slate-500">PAN / Tax ID:</span><span className="font-mono">{payslip.tax_id_pan}</span></div>}
            {payslip.uan_pf && <div className="flex justify-between"><span className="text-slate-500">UAN / PF:</span><span className="font-mono">{payslip.uan_pf}</span></div>}
          </div>
        </section>

        <section className="grid grid-cols-2 gap-6 py-4 text-xs">
          <div>
            <h3 className="font-bold border-b-2 border-slate-900 pb-1 mb-2 uppercase tracking-wider text-[11px]">Earnings</h3>
            <table className="w-full">
              <tbody>
                {earnings.map(([label, val]) => (
                  <tr key={label} className="border-b border-slate-200">
                    <td className="py-1.5">{label}</td>
                    <td className="py-1.5 text-right font-mono">{money(val)}</td>
                  </tr>
                ))}
                <tr className="font-bold border-t border-slate-900">
                  <td className="py-2">Gross Earnings</td>
                  <td className="py-2 text-right font-mono">{money(payslip.gross_earnings)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div>
            <h3 className="font-bold border-b-2 border-slate-900 pb-1 mb-2 uppercase tracking-wider text-[11px]">Deductions</h3>
            <table className="w-full">
              <tbody>
                {deductions.length === 0 ? (
                  <tr><td className="py-2 text-slate-400">No deductions</td><td className="py-2 text-right font-mono">{money(0)}</td></tr>
                ) : (
                  deductions.map(([label, val]) => (
                    <tr key={label} className="border-b border-slate-200">
                      <td className="py-1.5">{label}</td>
                      <td className="py-1.5 text-right font-mono">{money(val)}</td>
                    </tr>
                  ))
                )}
                <tr className="font-bold border-t border-slate-900">
                  <td className="py-2">Total Deductions</td>
                  <td className="py-2 text-right font-mono">{money(payslip.total_deductions)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-2 p-4 rounded-md border-2 border-slate-900 bg-slate-50 flex justify-between items-center">
          <span className="text-sm font-extrabold uppercase tracking-wider text-slate-900">Net Pay</span>
          <span className="font-mono text-2xl font-extrabold text-slate-900">{money(payslip.net_pay)}</span>
        </section>

        <footer className="mt-10 pt-4 border-t border-slate-300 flex justify-between text-[11px] text-slate-600 break-inside-avoid print-avoid-break">
          <span>System-generated payslip • {company?.name || "ZOVA ERP"}</span>
          <span className="font-semibold text-slate-800">Authorized Signatory</span>
        </footer>
      </div>
    </div>,
    document.body
  );
}
