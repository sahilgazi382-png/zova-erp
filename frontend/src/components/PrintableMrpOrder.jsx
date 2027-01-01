import { createPortal } from "react-dom";
import { formatDate } from "../utils/format";

export function PrintableMrpOrder({ order, company }) {
  if (!order || typeof document === "undefined") return null;

  const fmtDate = (v) => formatDate(v, company?.date_format || "DD/MM/YYYY");
  const components = Array.isArray(order.components) ? order.components : [];
  const workOrders = Array.isArray(order.work_orders) ? order.work_orders : [];

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div id="printable-mrp-order-sheet" className="print-invoice-sheet">
        <header className="flex justify-between items-start pb-4 border-b-2 border-slate-900">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
              {company?.name || "ZOVA ERP"}
            </h1>
            <div className="text-xs text-slate-600 mt-0.5">
              Production Shop Floor Traveler Sheet
            </div>
            {company?.gstin && (
              <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                {company?.tax_id_label || "Tax ID"}: {company.gstin}
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-base font-extrabold tracking-wider text-slate-900">
              MANUFACTURING ORDER
            </div>
            <div className="font-mono text-sm font-bold text-slate-800 mt-0.5">
              {order.mo_number}
            </div>
            <div className="mt-1 inline-block border border-slate-800 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-900">
              {String(order.state || "draft").replace("_", " ")}
            </div>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-4 py-4 border-b border-slate-300 text-xs">
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Finished Product
            </div>
            <div className="text-sm font-bold text-slate-900">{order.product_name}</div>
            {order.product_sku && (
              <div className="font-mono text-slate-700">SKU: {order.product_sku}</div>
            )}
            <div className="text-slate-700">
              Target Qty:{" "}
              <span className="font-mono font-bold">
                {order.qty_to_produce} {order.product_unit || "pcs"}
              </span>{" "}
              (Produced:{" "}
              <span className="font-mono">{order.qty_produced || 0}</span>)
            </div>
          </div>
          <div className="border border-slate-300 rounded p-2.5 bg-slate-50 space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-500">BOM Code:</span>
              <span className="font-mono font-semibold">{order.bom_code || "Manual"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Scheduled:</span>
              <span className="font-mono">{fmtDate(order.scheduled_date)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Responsible:</span>
              <span>{order.responsible || "—"}</span>
            </div>
            {order.source_reference && (
              <div className="flex justify-between">
                <span className="text-slate-500">Source Ref:</span>
                <span className="font-mono">{order.source_reference}</span>
              </div>
            )}
          </div>
        </section>

        {/* BOM Components Checklist */}
        <section className="py-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            Bill of Materials — Raw Material Picking Checklist
          </h2>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                <th className="py-1.5 px-2 w-8 text-center">Done</th>
                <th className="py-1.5 px-2">Component</th>
                <th className="py-1.5 px-2">SKU</th>
                <th className="py-1.5 px-2 text-right">Required</th>
                <th className="py-1.5 px-2 text-right">Consumed</th>
                <th className="py-1.5 px-2 text-right">On Hand</th>
              </tr>
            </thead>
            <tbody>
              {components.map((c, idx) => (
                <tr key={`${c.product_id}-${idx}`} className="border-b border-slate-200">
                  <td className="py-2 px-2 text-center font-mono text-slate-500">[ ]</td>
                  <td className="py-2 px-2 font-medium text-slate-900">{c.product_name}</td>
                  <td className="py-2 px-2 font-mono text-slate-600">{c.sku || "—"}</td>
                  <td className="py-2 px-2 text-right font-mono">
                    {c.required_qty} {c.unit || "pcs"}
                  </td>
                  <td className="py-2 px-2 text-right font-mono">{c.consumed_qty || 0}</td>
                  <td className="py-2 px-2 text-right font-mono">{c.available_qty ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Work Order Routing Steps */}
        {workOrders.length > 0 && (
          <section className="py-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
              Shop Floor Routing & Work Orders
            </h2>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-1.5 px-2 w-12">Seq</th>
                  <th className="py-1.5 px-2">Operation</th>
                  <th className="py-1.5 px-2">Work Center</th>
                  <th className="py-1.5 px-2 text-right">Est. Mins</th>
                  <th className="py-1.5 px-2 text-right">Actual Mins</th>
                  <th className="py-1.5 px-2">Sign</th>
                </tr>
              </thead>
              <tbody>
                {workOrders.map((wo) => (
                  <tr key={wo.id} className="border-b border-slate-200">
                    <td className="py-2 px-2 font-mono">{wo.seq}</td>
                    <td className="py-2 px-2 font-medium text-slate-900">{wo.name}</td>
                    <td className="py-2 px-2 text-slate-700">{wo.work_center_name}</td>
                    <td className="py-2 px-2 text-right font-mono">{wo.estimated_duration_mins}</td>
                    <td className="py-2 px-2 text-right font-mono">{wo.actual_duration_mins || 0}</td>
                    <td className="py-2 px-2 text-slate-400">____________</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {/* Lot / Notes */}
        <section className="mt-3 p-3 border border-slate-300 rounded bg-slate-50 text-xs min-h-[70px]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Lot / Batch / QC Notes
          </div>
          <div className="text-slate-700 whitespace-pre-wrap">{order.notes || " "}</div>
        </section>

        {/* Signatures */}
        <footer className="mt-12 pt-4 grid grid-cols-3 gap-6 text-[11px] text-slate-600 break-inside-avoid print-avoid-break">
          <div className="border-t border-slate-400 pt-1.5 text-center">Prepared By</div>
          <div className="border-t border-slate-400 pt-1.5 text-center">Shop Floor Operator</div>
          <div className="border-t border-slate-400 pt-1.5 text-center">QC & Supervisor</div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
