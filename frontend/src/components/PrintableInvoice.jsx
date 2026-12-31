import { createPortal } from "react-dom";
import { getStateLabel } from "../constants/indianStates";
import { formatDate, formatINR, formatQty } from "../utils/format";

export function PrintableInvoice({ invoice, company, customer }) {
  if (!invoice || typeof document === "undefined") return null;

  const isInterState = Number(invoice.igst_total) > 0;
  const items = invoice.items || [];
  const totalTax = isInterState
    ? Number(invoice.igst_total || 0)
    : Number(invoice.cgst_total || 0) + Number(invoice.sgst_total || 0);

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div className="print-invoice-sheet">
        {/* Top Header */}
        <header className="flex justify-between items-start gap-6 pb-4 border-b-2 border-slate-900">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              {company?.name || "Company Name"}
            </h1>
            <div className="mt-1.5 text-xs text-slate-700 space-y-0.5">
              <div>
                <span className="font-semibold text-slate-900">GSTIN:</span>{" "}
                <span className="font-mono">{company?.gstin || "Unregistered / Not Set"}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900">State:</span>{" "}
                {company?.state_code ? getStateLabel(company.state_code) : "Not Set"}
              </div>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-xl font-extrabold tracking-wider text-slate-900">
              TAX INVOICE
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
              <span className="font-semibold text-slate-900">GSTIN:</span>{" "}
              <span className="font-mono">{customer?.gstin || "Unregistered"}</span>
            </div>
            {customer?.state_code && (
              <div className="text-slate-700">
                <span className="font-semibold text-slate-900">State:</span>{" "}
                {getStateLabel(customer.state_code)}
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
                {formatDate(invoice.invoice_date)}
              </span>
            </div>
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
          </div>
        </section>

        {/* Itemized HSN Table */}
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
                  HSN
                </th>
                <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-12">
                  Qty
                </th>
                <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                  Rate (₹)
                </th>
                <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                  Taxable (₹)
                </th>
                <th className="py-2 px-1.5 text-center font-bold border-r border-slate-300 w-12">
                  GST
                </th>
                {isInterState ? (
                  <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                    IGST (₹)
                  </th>
                ) : (
                  <>
                    <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                      CGST (₹)
                    </th>
                    <th className="py-2 px-1.5 text-right font-bold border-r border-slate-300 w-20">
                      SGST (₹)
                    </th>
                  </>
                )}
                <th className="py-2 px-2 text-right font-bold w-24">Total (₹)</th>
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
                    {formatINR(item.unit_price).replace("₹", "")}
                  </td>
                  <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                    {formatINR(item.taxable_amount).replace("₹", "")}
                  </td>
                  <td className="py-2 px-1.5 text-center font-mono border-r border-slate-200">
                    {Number(item.gst_rate)}%
                  </td>
                  {isInterState ? (
                    <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                      {formatINR(item.igst_amount).replace("₹", "")}
                    </td>
                  ) : (
                    <>
                      <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatINR(item.cgst_amount).replace("₹", "")}
                      </td>
                      <td className="py-2 px-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatINR(item.sgst_amount).replace("₹", "")}
                      </td>
                    </>
                  )}
                  <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {formatINR(item.line_total).replace("₹", "")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Totals & Notes */}
        <section className="grid grid-cols-5 gap-6 pt-2 pb-6 border-b border-slate-300 text-xs">
          <div className="col-span-3 space-y-2">
            {invoice.notes && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Notes / Terms
                </div>
                <p className="text-slate-700 whitespace-pre-line">{invoice.notes}</p>
              </div>
            )}
            <div className="pt-2 text-[11px] text-slate-600">
              <div className="font-semibold text-slate-800">Declaration</div>
              <p className="mt-0.5 leading-snug">
                We declare that this invoice shows the actual price of the goods/services
                described and that all particulars are true and correct.
              </p>
            </div>
          </div>

          <div className="col-span-2 space-y-1.5 font-mono text-xs">
            <div className="flex justify-between text-slate-700">
              <span className="font-sans">Subtotal (Taxable)</span>
              <span className="tabular-nums">{formatINR(invoice.subtotal)}</span>
            </div>
            {isInterState ? (
              <div className="flex justify-between text-slate-700">
                <span className="font-sans">IGST Total</span>
                <span className="tabular-nums">{formatINR(invoice.igst_total)}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between text-slate-700">
                  <span className="font-sans">CGST Total</span>
                  <span className="tabular-nums">{formatINR(invoice.cgst_total)}</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span className="font-sans">SGST Total</span>
                  <span className="tabular-nums">{formatINR(invoice.sgst_total)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between text-slate-700 pt-1 border-t border-slate-200">
              <span className="font-sans">Total GST</span>
              <span className="tabular-nums">{formatINR(totalTax)}</span>
            </div>
            <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-2 border-t-2 border-slate-900">
              <span className="font-sans">Grand Total</span>
              <span className="tabular-nums">{formatINR(invoice.grand_total)}</span>
            </div>
          </div>
        </section>

        {/* Signatory Footer */}
        <footer className="flex justify-between items-end pt-8 text-xs">
          <div className="text-[11px] text-slate-500">
            This is a computer-generated GST Tax Invoice • Powered by ZOVA ERP
          </div>
          <div className="text-right min-w-[200px]">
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
