import { createPortal } from "react-dom";
import { formatCurrency, formatDate, formatQty, getTaxLabels } from "../utils/format";

/**
 * Deterministic lightweight SVG barcode pattern inspired by Code128.
 */
function BarcodeSvg({ value = "000000" }) {
  const str = String(value || "ZOVA").slice(0, 24);
  const bars = [];
  let x = 2;
  // Start guard
  bars.push({ x, w: 2 }); x += 3;
  bars.push({ x, w: 1 }); x += 2;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    const pattern = [(code % 3) + 1, ((code >> 2) % 2) + 1, ((code >> 4) % 3) + 1];
    pattern.forEach((w, idx) => {
      if (idx % 2 === 0) bars.push({ x, w });
      x += w + 1;
    });
  }
  // End guard
  bars.push({ x, w: 1 }); x += 2;
  bars.push({ x, w: 2 }); x += 4;
  return (
    <svg
      viewBox={`0 0 ${x} 36`}
      className="w-full h-9"
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      aria-label={`Barcode ${str}`}
    >
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y="0" width={b.w} height="36" fill="#000000" />
      ))}
    </svg>
  );
}

/**
 * Pure-white A4 printable sheets for:
 *  - mode="transfer" (Internal Transfer / Picking Slip TR-...)
 *  - mode="labels" (Product Barcode Labels Sheet)
 *  - mode="scrap" (Scrap Order Slip SC-...)
 */
export function PrintableInventoryDocs({
  mode = "transfer",
  company,
  transfer = null,
  scrap = null,
  products = [],
}) {
  if (typeof document === "undefined") return null;
  if (mode === "transfer" && !transfer) return null;
  if (mode === "scrap" && !scrap) return null;
  if (mode === "labels" && (!products || products.length === 0)) return null;

  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  if (mode === "labels") {
    return createPortal(
      <div className="print-labels-root" aria-hidden="true">
        <div id="printable-labels-sheet" className="print-labels-sheet">
          <div className="flex justify-between items-center pb-2.5 mb-3.5 border-b border-slate-300">
            <div className="text-sm font-extrabold text-slate-900">
              {company?.name || "ZOVA ERP"} — Product Barcode Labels
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600">
              {products.length} {products.length === 1 ? "label" : "labels"}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {products.map((p) => {
              const code =
                p.barcode ||
                p.sku ||
                String(p.id || "").slice(0, 8).toUpperCase() ||
                "ZOVA";
              return (
                <div
                  key={p.id || code}
                  className="print-label-card border border-slate-400 rounded p-2.5 text-center space-y-1 bg-white text-slate-900 break-inside-avoid"
                >
                  <div className="text-[9px] font-semibold text-slate-500 uppercase tracking-wide truncate">
                    {company?.name || "ZOVA ERP"}
                  </div>
                  <div className="text-xs font-bold text-slate-900 leading-tight line-clamp-2">
                    {p.name}
                  </div>
                  {(p.sku || p.hsn_code) && (
                    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[9px] font-mono tabular-nums text-slate-600">
                      {p.sku && <span>SKU: {p.sku}</span>}
                      {p.hsn_code && <span>HSN: {p.hsn_code}</span>}
                    </div>
                  )}
                  <div className="pt-0.5">
                    <BarcodeSvg value={code} />
                  </div>
                  <div className="font-mono text-[9.5px] font-medium text-slate-800 tracking-wider truncate">
                    {code}
                  </div>
                  <div className="font-mono tabular-nums text-xs font-extrabold text-slate-900 pt-0.5 border-t border-slate-200">
                    {money(p.sale_price)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div className="print-invoice-root" aria-hidden="true">
      <div id="printable-inventory-sheet" className="print-invoice-sheet">
        {mode === "scrap" ? (
          <div>
            <header className="flex justify-between items-start pb-4 border-b-2 border-slate-900">
              <div>
                <h1 className="text-xl font-extrabold text-slate-900">
                  {company?.name || "ZOVA ERP"}
                </h1>
                <div className="text-xs text-slate-600 mt-1">Inventory Write-Off Document</div>
              </div>
              <div className="text-right">
                <div className="text-lg font-extrabold tracking-wider text-slate-900">
                  SCRAP ORDER
                </div>
                <div className="font-mono text-sm font-bold text-slate-800">
                  {scrap.scrap_number}
                </div>
              </div>
            </header>
            <section className="grid grid-cols-2 gap-4 py-4 border-b border-slate-300 text-xs">
              <div className="space-y-1">
                <div>
                  <span className="font-semibold text-slate-600">Warehouse:</span>{" "}
                  <span className="font-bold text-slate-900">{scrap.warehouse_name}</span>
                </div>
                <div>
                  <span className="font-semibold text-slate-600">Date:</span>{" "}
                  <span className="font-mono">{fmtDate(scrap.created_at)}</span>
                </div>
                {scrap.lot_number && (
                  <div>
                    <span className="font-semibold text-slate-600">Lot/Serial:</span>{" "}
                    <span className="font-mono">{scrap.lot_number}</span>
                  </div>
                )}
              </div>
              <div className="space-y-1">
                <div>
                  <span className="font-semibold text-slate-600">Reason:</span>{" "}
                  <span>{scrap.reason}</span>
                </div>
                <div>
                  <span className="font-semibold text-slate-600">Recorded By:</span>{" "}
                  <span>{scrap.created_by || "—"}</span>
                </div>
              </div>
            </section>
            <table className="w-full text-xs border-collapse mt-4">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-2 px-2 font-bold">Product</th>
                  <th className="py-2 px-2 font-bold text-right">Qty Scrapped</th>
                  <th className="py-2 px-2 font-bold text-right">Unit Cost</th>
                  <th className="py-2 px-2 font-bold text-right">Total Loss</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-slate-200">
                  <td className="py-2 px-2 font-semibold text-slate-900">{scrap.product_name}</td>
                  <td className="py-2 px-2 text-right font-mono">{formatQty(scrap.qty)}</td>
                  <td className="py-2 px-2 text-right font-mono">{money(scrap.unit_cost)}</td>
                  <td className="py-2 px-2 text-right font-mono font-bold text-slate-900">
                    {money(scrap.loss_value)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div>
            <header className="flex justify-between items-start pb-4 border-b-2 border-slate-900">
              <div>
                <h1 className="text-xl font-extrabold text-slate-900">
                  {company?.name || "ZOVA ERP"}
                </h1>
                <div className="text-xs text-slate-600 mt-1">Internal Stock Transfer / Picking</div>
              </div>
              <div className="text-right">
                <div className="text-lg font-extrabold tracking-wider text-slate-900">
                  PICKING SLIP
                </div>
                <div className="font-mono text-sm font-bold text-slate-800">
                  {transfer.transfer_number}
                </div>
                <div className="mt-1 inline-block border border-slate-400 rounded px-2 py-0.5 text-[10px] font-bold uppercase">
                  {transfer.status}
                </div>
              </div>
            </header>

            <section className="grid grid-cols-2 gap-4 py-4 border-b border-slate-300 text-xs">
              <div className="border border-slate-300 rounded p-2.5 bg-slate-50">
                <div className="text-[10px] font-bold uppercase text-slate-500">From (Source)</div>
                <div className="font-bold text-slate-900 mt-0.5">{transfer.source_warehouse_name}</div>
                <div className="font-mono text-slate-700">{transfer.source_location}</div>
              </div>
              <div className="border border-slate-300 rounded p-2.5 bg-slate-50">
                <div className="text-[10px] font-bold uppercase text-slate-500">To (Destination)</div>
                <div className="font-bold text-slate-900 mt-0.5">{transfer.dest_warehouse_name}</div>
                <div className="font-mono text-slate-700">{transfer.dest_location}</div>
              </div>
            </section>

            <table className="w-full text-xs border-collapse mt-4">
              <thead>
                <tr className="border-b-2 border-slate-900 bg-slate-100 text-left">
                  <th className="py-2 px-2 font-bold">#</th>
                  <th className="py-2 px-2 font-bold">Product / SKU</th>
                  <th className="py-2 px-2 font-bold">Lot / Note</th>
                  <th className="py-2 px-2 font-bold text-right">Qty</th>
                </tr>
              </thead>
              <tbody>
                {(transfer.items || []).map((it, idx) => (
                  <tr key={`${it.product_id}-${idx}`} className="border-b border-slate-200">
                    <td className="py-2 px-2 font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2 px-2">
                      <div className="font-semibold text-slate-900">{it.description}</div>
                      {it.sku && <div className="font-mono text-[10px] text-slate-500">{it.sku}</div>}
                    </td>
                    <td className="py-2 px-2 text-slate-600">
                      {[it.lot_number, it.note].filter(Boolean).join(" • ") || "—"}
                    </td>
                    <td className="py-2 px-2 text-right font-mono font-bold text-slate-900">
                      {formatQty(it.qty)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {transfer.notes && (
              <div className="mt-4 pt-3 border-t border-slate-200 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">Notes:</span> {transfer.notes}
              </div>
            )}

            <footer className="mt-10 pt-4 border-t border-slate-300 flex justify-between text-[11px] text-slate-600">
              <div>
                <div className="h-8 border-b border-slate-400 w-40 mb-1" />
                <span>Dispatched By</span>
              </div>
              <div className="text-right">
                <div className="h-8 border-b border-slate-400 w-40 mb-1" />
                <span>Received By</span>
              </div>
            </footer>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
