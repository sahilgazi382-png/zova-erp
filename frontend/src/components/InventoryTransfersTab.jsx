import { useCallback, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Download, Loader2, Plus, Printer, Warehouse, XCircle } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { PrintableInventoryDocs } from "./PrintableInventoryDocs";
import { formatDate, formatQty, getTaxLabels } from "../utils/format";
import { downloadElementAsPdf, sanitizeFilename } from "../utils/pdfExport";

const TR_STYLE = {
  draft: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  ready: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  done: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  cancelled: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

export function InventoryTransfersTab({ products = [] }) {
  const { company, canManageInventory } = useAuth();
  const tax = getTaxLabels(company);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [warehouses, setWarehouses] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [printTr, setPrintTr] = useState(null);

  const [whOpen, setWhOpen] = useState(false);
  const [whForm, setWhForm] = useState({ code: "", name: "", address: "", locationsText: "" });
  const [savingWh, setSavingWh] = useState(false);

  const [trOpen, setTrOpen] = useState(false);
  const [trForm, setTrForm] = useState({
    source_warehouse_id: "wh_main",
    source_location: "WH/Stock",
    dest_warehouse_id: "wh_main",
    dest_location: "WH/Output",
    product_id: "",
    qty: "1",
    lot_number: "",
    notes: "",
  });
  const [savingTr, setSavingTr] = useState(false);

  const loadAll = useCallback(async () => {
    const cached = api.peekCache("/inventory/transfers");
    if (Array.isArray(cached)) setTransfers(cached);
    if (cached === undefined) setLoading(true);
    try {
      const [whRes, trRes] = await Promise.allSettled([
        api.listWarehouses(),
        api.listTransfers(),
      ]);
      if (whRes.status === "fulfilled") setWarehouses(Array.isArray(whRes.value) ? whRes.value : []);
      if (trRes.status === "fulfilled") setTransfers(Array.isArray(trRes.value) ? trRes.value : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveWh = async (e) => {
    e.preventDefault();
    setSavingWh(true);
    try {
      const locations = whForm.locationsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await api.saveWarehouse({
        code: whForm.code.trim(),
        name: whForm.name.trim(),
        address: whForm.address.trim() || null,
        locations,
      });
      showToast("Warehouse saved", "success");
      setWhOpen(false);
      setWhForm({ code: "", name: "", address: "", locationsText: "" });
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save warehouse", "error");
    } finally {
      setSavingWh(false);
    }
  };

  const handleCreateTr = async (e) => {
    e.preventDefault();
    if (!trForm.product_id) {
      showToast("Select a product", "error");
      return;
    }
    setSavingTr(true);
    try {
      const res = await api.createTransfer({
        source_warehouse_id: trForm.source_warehouse_id,
        source_location: trForm.source_location,
        dest_warehouse_id: trForm.dest_warehouse_id,
        dest_location: trForm.dest_location,
        notes: trForm.notes.trim() || null,
        items: [
          {
            product_id: trForm.product_id,
            qty: Number(trForm.qty || 1),
            lot_number: trForm.lot_number.trim() || null,
          },
        ],
      });
      showToast(`Created transfer ${res.transfer_number}`, "success");
      setTrOpen(false);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to create transfer", "error");
    } finally {
      setSavingTr(false);
    }
  };

  const handleValidate = async (tr, nextStatus) => {
    setBusyId(tr.id);
    try {
      await api.validateTransfer(tr.id, { status: nextStatus });
      showToast(`${tr.transfer_number} → ${nextStatus}`, "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to update transfer", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handlePrint = (tr) => {
    setPrintTr(tr);
    window.setTimeout(() => window.print(), 80);
  };

  const handlePdf = async (tr) => {
    setPrintTr(tr);
    window.setTimeout(async () => {
      try {
        const el = document.getElementById("printable-inventory-sheet");
        await downloadElementAsPdf(el, `${sanitizeFilename(tr.transfer_number)}.pdf`);
        showToast(`Downloaded ${tr.transfer_number}.pdf`, "success");
      } catch (err) {
        showToast(err.message || "PDF export failed", "error");
      }
    }, 120);
  };

  if (loading) return <ListSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      {/* Warehouses */}
      <div className="surface-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Warehouse className="w-4 h-4 text-sky-400" strokeWidth={1.6} />
            <h3 className="text-sm font-semibold text-zinc-100">Warehouses & Locations</h3>
          </div>
          {canManageInventory && (
            <button type="button" onClick={() => setWhOpen(true)} className="btn-secondary text-xs py-1.5">
              <Plus className="w-3.5 h-3.5" />
              <span>Add Warehouse</span>
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {warehouses.map((w) => (
            <div key={w.id} className="rounded-md border border-[#27272a] bg-[#09090b] p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs text-zinc-100">{w.name}</span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-sky-400">
                  {w.code}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {(w.locations || []).map((loc) => (
                  <span key={loc} className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#111113] border border-[#27272a] text-zinc-400">
                    {loc}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Transfers */}
      <div className="surface-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Internal Transfers</h3>
            <p className="text-xs text-zinc-400">Move inventory between warehouses, racks, and QC bins.</p>
          </div>
          {canManageInventory && (
            <button type="button" onClick={() => setTrOpen(true)} className="btn-primary text-xs min-h-[38px]">
              <Plus className="w-3.5 h-3.5" />
              <span>New Transfer</span>
            </button>
          )}
        </div>

        {transfers.length === 0 ? (
          <p className="text-xs text-zinc-500 py-6 text-center">No internal transfers created yet.</p>
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-xs min-w-[680px]">
              <thead className="table-head">
                <tr>
                  <th className="py-2 px-3 text-left">Transfer #</th>
                  <th className="py-2 px-3 text-left">Route</th>
                  <th className="py-2 px-3 text-left">Items</th>
                  <th className="py-2 px-3 text-left">Date</th>
                  <th className="py-2 px-3 text-left">Status</th>
                  <th className="py-2 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((tr) => (
                  <tr key={tr.id} className="table-row">
                    <td className="py-2 px-3 font-mono font-semibold text-zinc-100">{tr.transfer_number}</td>
                    <td className="py-2 px-3 text-zinc-300">
                      <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                        {tr.source_location} <ArrowRight className="w-3 h-3 text-zinc-500" /> {tr.dest_location}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-zinc-300">
                      {(tr.items || []).map((it) => `${it.description} (${formatQty(it.qty)})`).join(", ")}
                    </td>
                    <td className="py-2 px-3 font-mono text-zinc-400">{fmtDate(tr.scheduled_date || tr.created_at)}</td>
                    <td className="py-2 px-3">
                      <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium capitalize border ${TR_STYLE[tr.status] || TR_STYLE.draft}`}>
                        {tr.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {canManageInventory && tr.status === "draft" && (
                          <button type="button" disabled={busyId === tr.id} onClick={() => handleValidate(tr, "ready")} className="btn-secondary py-1 px-2 text-[11px]">
                            Ready
                          </button>
                        )}
                        {canManageInventory && ["draft", "ready"].includes(tr.status) && (
                          <button type="button" disabled={busyId === tr.id} onClick={() => handleValidate(tr, "done")} className="btn-primary py-1 px-2 text-[11px]">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Done</span>
                          </button>
                        )}
                        {canManageInventory && ["draft", "ready"].includes(tr.status) && (
                          <button type="button" disabled={busyId === tr.id} onClick={() => handleValidate(tr, "cancelled")} className="btn-danger py-1 px-1.5 text-[11px]">
                            <XCircle className="w-3 h-3" />
                          </button>
                        )}
                        <button type="button" onClick={() => handlePrint(tr)} className="btn-secondary py-1 px-1.5" title="Print Picking Slip">
                          <Printer className="w-3 h-3" />
                        </button>
                        <button type="button" onClick={() => handlePdf(tr)} className="btn-secondary py-1 px-1.5" title="Download PDF">
                          <Download className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Warehouse Modal */}
      <Modal open={whOpen} onClose={() => setWhOpen(false)} title="Add Warehouse" subtitle="Define code, name, and comma-separated locations.">
        <form onSubmit={handleSaveWh} className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label-text">Code *</label>
              <input type="text" required placeholder="WH2" value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} className="input-field font-mono uppercase" />
            </div>
            <div className="col-span-2">
              <label className="label-text">Name *</label>
              <input type="text" required placeholder="Branch Warehouse" value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} className="input-field" />
            </div>
          </div>
          <div>
            <label className="label-text">Locations (comma-separated)</label>
            <input type="text" placeholder="WH2/Stock, WH2/Input, WH2/Rack-A" value={whForm.locationsText} onChange={(e) => setWhForm({ ...whForm, locationsText: e.target.value })} className="input-field font-mono text-xs" />
          </div>
          <div>
            <label className="label-text">Address</label>
            <input type="text" value={whForm.address} onChange={(e) => setWhForm({ ...whForm, address: e.target.value })} className="input-field text-xs" />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setWhOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingWh} className="btn-primary">
              {savingWh && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* New Transfer Modal */}
      <Modal open={trOpen} onClose={() => setTrOpen(false)} title="New Internal Transfer" subtitle="Schedule stock movement across warehouses or bins.">
        <form onSubmit={handleCreateTr} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">From Warehouse</label>
              <select value={trForm.source_warehouse_id} onChange={(e) => setTrForm({ ...trForm, source_warehouse_id: e.target.value })} className="input-field text-xs">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
              </select>
            </div>
            <div>
              <label className="label-text">From Location</label>
              <input type="text" value={trForm.source_location} onChange={(e) => setTrForm({ ...trForm, source_location: e.target.value })} className="input-field font-mono text-xs" />
            </div>
            <div>
              <label className="label-text">To Warehouse</label>
              <select value={trForm.dest_warehouse_id} onChange={(e) => setTrForm({ ...trForm, dest_warehouse_id: e.target.value })} className="input-field text-xs">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
              </select>
            </div>
            <div>
              <label className="label-text">To Location</label>
              <input type="text" value={trForm.dest_location} onChange={(e) => setTrForm({ ...trForm, dest_location: e.target.value })} className="input-field font-mono text-xs" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="label-text">Product *</label>
              <select required value={trForm.product_id} onChange={(e) => setTrForm({ ...trForm, product_id: e.target.value })} className="input-field text-xs">
                <option value="">Select product...</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name} (Stock: {formatQty(p.stock_qty)})</option>)}
              </select>
            </div>
            <div>
              <label className="label-text">Qty *</label>
              <input type="number" min="0.01" step="0.01" required value={trForm.qty} onChange={(e) => setTrForm({ ...trForm, qty: e.target.value })} className="input-field font-mono text-xs tabular-nums" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Lot / Serial #</label>
              <input type="text" value={trForm.lot_number} onChange={(e) => setTrForm({ ...trForm, lot_number: e.target.value })} className="input-field font-mono text-xs" />
            </div>
            <div>
              <label className="label-text">Note</label>
              <input type="text" value={trForm.notes} onChange={(e) => setTrForm({ ...trForm, notes: e.target.value })} className="input-field text-xs" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setTrOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={savingTr} className="btn-primary">
              {savingTr && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Create Transfer</span>
            </button>
          </div>
        </form>
      </Modal>

      <PrintableInventoryDocs mode="transfer" company={company} transfer={printTr} />
    </div>
  );
}
