import { createPortal } from "react-dom";
import { getStateLabel } from "../constants/indianStates";
import {
  formatCurrency,
  formatDate,
  formatQty,
  getCurrencySymbol,
  getTaxLabels,
} from "../utils/format";

export function PrintableInvoice({ invoice, company, customer }) {
  if (!invoice || typeof document === "undefined") return null;

  const taxLabels = getTaxLabels(company);
  const { currencyCode, dateFormat, isGst, isNone, taxName, taxIdLabel, invoiceTitleUpper } =
    taxLabels;
  const sym = getCurrencySymbol(currencyCode);
  const money = (v) => formatCurrency(v, currencyCode);
  const numOnly = (v) => (Number(v) || 0).toFixed(2);

  const isInterState = isGst && Number(invoice.igst_total) > 0;
  const isSingleTax = !isGst && !isNone;
  const items = invoice.items || [];
  const totalTax =
    Number(invoice.igst_total || 0) +
    Number(invoice.cgst_total || 0) +
    Number(invoice.sgst_total || 0);

  const hasBankDetails = Boolean(
    company?.bank_name ||
      company?.bank_account_no ||
      company?.bank_ifsc_swift ||
      company?.bank_iban
  );

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div id="printable-invoice-sheet" className="print-invoice-sheet">
        {/* Top Header */}
        <header className="flex justify-between items-start gap-6 pb-4 border-b-2 border-slate-900">
          <div>
            {company?.logo_url && (
              <img
                src={company.logo_url}
                alt={company?.name || "Company Logo"}
                className="max-h-12 max-w-[180px] object-contain mb-2"
              />
            )}
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              {company?.name || "Company Name"}
            </h1>
            <div className="mt-1.5 text-xs text-slate-700 space-y-0.5">
              <div>
                <span className="font-semibold text-slate-900">{taxIdLabel}:</span>{" "}
                <span className="font-mono">{company?.gstin || "Unregistered / Not Set"}</span>
              </div>
              {company?.state_code && (
                <div>
                  <span className="font-semibold text-slate-900">
                    {isGst ? "State:" : "Region / State:"}
                  </span>{" "}
                  {isGst ? getStateLabel(company.state_code) : company.state_code}
                </div>
              )}
              {company?.country_code && !isGst && (
                <div>
                  <span className="font-semibold text-slate-900">Country:</span>{" "}
                  <span className="font-mono">{company.country_code}</span>
                </div>
              )}
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-xl font-extrabold tracking-wider text-slate-900">
              {invoiceTitleUpper}
            </div>
            <div className="text-[11px] uppercase tracking-wider text-slate-600 mt-0.5">
              Original for Recipient
            </div>
            <div className="mt-2 inline-block border border-slate-400 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-800">
              {invoice.status}
            </div>
          </div>
        </header>

        {/* Bill To & Invoice Metadata */}
        <section className="grid grid-cols-2 gap-6 py-4 border-b border-slate-300 text-xs">
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Bill To
            </div>
            <div className="text-sm font-bold text-slate-900">
              {customer?.name || "Customer"}
            </div>
            {customer?.billing_address && (
              <div className="text-slate-700 whitespace-pre-line">
                {customer.billing_address}
              </div>
            )}
            <div className="text-slate-700">
              <span className="font-semibold text-slate-900">{taxIdLabel}:</span>{" "}
              <span className="font-mono">{customer?.gstin || "Unregistered"}</span>
            </div>
            {customer?.state_code && (
              <div className="text-slate-700">
                <span className="font-semibold text-slate-900">
                  {isGst ? "State:" : "Region:"}
                </span>{" "}
                {isGst ? getStateLabel(customer.state_code) : customer.state_code}
              </div>
            )}
            {(customer?.phone || customer?.email) && (
              <div className="text-slate-600 font-mono text-[11px]">
                {[customer?.phone, customer?.email].filter(Boolean).join(" | ")}
              </div>
            )}
          </div>

          <div className="border border-slate-300 rounded-md p-3 bg-slate-50/70 space-y-1.5">
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-slate-600">Invoice No.</span>
              <span className="font-mono font-bold text-slate-900">
                {invoice.invoice_number}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-slate-600">Invoice Date</span>
              <span className="font-mono text-slate-900">
                {formatDate(invoice.invoice_date, dateFormat)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-slate-600">Currency</span>
              <span className="font-mono text-slate-900">{currencyCode}</span>
            </div>
            {isGst && (
              <>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-slate-600">Place of Supply</span>
                  <span className="text-slate-900 text-right">
                    {invoice.place_of_supply
                      ? getStateLabel(invoice.place_of_supply)
                      : company?.state_code
                      ? getStateLabel(company.state_code)
                      : "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-slate-600">Supply Type</span>
                  <span className="font-semibold text-slate-900">
                    {isInterState ? "Inter-State (IGST)" : "Intra-State (CGST/SGST)"}
                  </span>
                </div>
              </>
            )}
          </div>
        </section>

        {/* Itemized Table */}
        <section className="py-4">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-slate-100 text-slate-900 border-y border-slate-400">
                <th className="py-2 px-1.5 text-left font-bold border-r border-slate-300 w-7">
                  #
                </th>
                <th className="py-2 px-2 text-left font-bold border-r border-slate-300">
                  Item / Description
                </th>
                <th className="py-2 px-1.5 text-center font-bold border-r border-slate-300 w-16">
                  {isGst ? "HSN" : "Code"}
                </th>
                <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-12">
                  Qty
                </th>
                <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                  Rate ({sym})
                </th>
                <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                  Taxable ({sym})
                </th>
                {!isNone && (
                  <th className="py-2 px-1.5 text-center font-bold border-r border-slate-300 w-12">
                    {taxName}
                  </th>
                )}
                {isGst && !isInterState && (
                  <>
                    <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                      CGST ({sym})
                    </th>
                    <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                      SGST ({sym})
                    </th>
                  </>
                )}
                {isInterState && (
                  <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                    IGST ({sym})
                  </th>
                )}
                {isSingleTax && (
                  <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                    {taxName} ({sym})
                  </th>
                )}
                <th className="py-2 px-2 text-right font-bold w-24">Total ({sym})</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, idx) => (
                <tr key={item.id || idx} className="border-b border-slate-300 align-top">
                  <td className="py-2 px-1.5 font-mono border-r border-slate-200 text-slate-700">
                    {idx + 1}
                  </td>
                  <td className="py-2 px-2 border-r border-slate-200 font-medium text-slate-900">
                    {item.description}
                  </td>
                  <td className="py-2 px-1.5 text-center font-mono border-r border-slate-200 text-slate-700">
                    {item.hsn_code || "—"}
                  </td>
                  <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                    {formatQty(item.qty)}
                  </td>
                  <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                    {numOnly(item.unit_price)}
                  </td>
                  <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                    {numOnly(item.taxable_amount)}
                  </td>
                  {!isNone && (
                    <td className="py-2 px-1.5 text-center font-mono border-r border-slate-200">
                      {Number(item.gst_rate)}%
                    </td>
                  )}
                  {isGst && !isInterState && (
                    <>
                      <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                        {numOnly(item.cgst_amount)}
                      </td>
                      <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                        {numOnly(item.sgst_amount)}
                      </td>
                    </>
                  )}
                  {(isInterState || isSingleTax) && (
                    <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                      {numOnly(item.igst_amount)}
                    </td>
                  )}
                  <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {numOnly(item.line_total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Totals, Bank Details & Notes */}
        <section className="grid grid-cols-5 gap-6 pt-2 pb-6 border-b border-slate-300 text-xs">
          <div className="col-span-3 space-y-3">
            {hasBankDetails && (
              <div className="border border-slate-300 rounded-md p-2.5 bg-slate-50/70 space-y-0.5 text-[11px]">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Bank / Payment Details
                </div>
                {company?.bank_name && (
                  <div className="text-slate-700">
                    <span className="font-semibold text-slate-900">Bank:</span>{" "}
                    {company.bank_name}
                  </div>
                )}
                {company?.bank_account_no && (
                  <div className="text-slate-700">
                    <span className="font-semibold text-slate-900">Account No.:</span>{" "}
                    <span className="font-mono">{company.bank_account_no}</span>
                  </div>
                )}
                {company?.bank_ifsc_swift && (
                  <div className="text-slate-700">
                    <span className="font-semibold text-slate-900">IFSC / SWIFT:</span>{" "}
                    <span className="font-mono">{company.bank_ifsc_swift}</span>
                  </div>
                )}
                {company?.bank_iban && (
                  <div className="text-slate-700">
                    <span className="font-semibold text-slate-900">IBAN:</span>{" "}
                    <span className="font-mono">{company.bank_iban}</span>
                  </div>
                )}
              </div>
            )}
            {invoice.notes && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Notes / Terms
                </div>
                <p className="text-slate-700 whitespace-pre-line">{invoice.notes}</p>
              </div>
            )}
            <div className="pt-1 text-[11px] text-slate-600">
              <div className="font-semibold text-slate-800">Declaration</div>
              <p className="mt-0.5 leading-snug">
                We declare that this invoice shows the actual price of the goods/services
                described and that all particulars are true and correct.
              </p>
            </div>
          </div>

          <div className="col-span-2 space-y-1.5 font-mono text-xs">
            <div className="flex justify-between text-slate-700">
              <span className="font-sans">Subtotal</span>
              <span className="tabular-nums">{money(invoice.subtotal)}</span>
            </div>
            {isGst && !isInterState && (
              <>
                <div className="flex justify-between text-slate-700">
                  <span className="font-sans">CGST Total</span>
                  <span className="tabular-nums">{money(invoice.cgst_total)}</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span className="font-sans">SGST Total</span>
                  <span className="tabular-nums">{money(invoice.sgst_total)}</span>
                </div>
              </>
            )}
            {isInterState && (
              <div className="flex justify-between text-slate-700">
                <span className="font-sans">IGST Total</span>
                <span className="tabular-nums">{money(invoice.igst_total)}</span>
              </div>
            )}
            {!isNone && (
              <div className="flex justify-between text-slate-700 pt-1 border-t border-slate-200">
                <span className="font-sans">Total {taxName}</span>
                <span className="tabular-nums">{money(totalTax)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-2 border-t-2 border-slate-900">
              <span className="font-sans">Grand Total</span>
              <span className="tabular-nums">{money(invoice.grand_total)}</span>
            </div>
          </div>
        </section>

        {/* Signatory Footer */}
        <footer className="flex justify-between items-end pt-8 text-xs gap-6 break-inside-avoid print-avoid-break">
          <div className="space-y-1 text-[11px] text-slate-500 max-w-md">
            {company?.invoice_footer && (
              <p className="text-slate-700 whitespace-pre-line font-medium">
                {company.invoice_footer}
              </p>
            )}
            <div>
              This is a computer-generated {taxLabels.invoiceTitle} • Powered by ZOVA ERP
            </div>
          </div>
          <div className="text-right min-w-[200px] shrink-0">
            <div className="font-bold text-slate-900">
              For {company?.name || "Company"}
            </div>
            <div className="h-12" />
            <div className="border-t border-slate-400 pt-1 text-[11px] font-semibold text-slate-700">
              Authorized Signatory
            </div>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
