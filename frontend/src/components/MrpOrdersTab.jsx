import { useMemo, useState } from "react";
import {
  Download,
  Factory,
  Loader2,
  Mail,
  MessageSquare,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Send,
  Share2,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmModal";
import { Modal } from "./Modal";
import { PrintableMrpOrder } from "./PrintableMrpOrder";
import { formatCurrency, formatDate } from "../utils/format";
import { downloadElementAsPdf, sanitizeFilename } from "../utils/pdfExport";

const STATE_FILTERS = ["all", "draft", "confirmed", "in_progress", "done", "cancelled"];

const STATE_BADGES = {
  draft: "bg-[#18181b] text-zinc-400 border-[#27272a]",
  confirmed: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  in_progress: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  done: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  cancelled: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

export function MrpOrdersTab({ orders, boms, products, onRefresh }) {
  const { company, canManageMrp } = useAuth();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const money = (v) => formatCurrency(v, company?.currency_code || "INR");
  const fmtDate = (v) => formatDate(v, company?.date_format || "DD/MM/YYYY");

  const [stateFilter, setStateFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState("");

  // Create MO modal
  const [createOpen, setCreateOpen] = useState(false);
  const [bomId, setBomId] = useState("");
  const [qty, setQty] = useState("1");
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().slice(0, 10));
  const [sourceRef, setSourceRef] = useState("");
  const [notes, setNotes] = useState("");
  const [creating, setCreating] = useState(false);

  // Produce modal
  const [produceOrder, setProduceOrder] = useState(null);
  const [produceQty, setProduceQty] = useState("");
  const [actualLabor, setActualLabor] = useState("");
  const [lotNote, setLotNote] = useState("");
  const [producing, setProducing] = useState(false);

  // Unbuild modal
  const [unbuildOrder, setUnbuildOrder] = useState(null);
  const [unbuildQty, setUnbuildQty] = useState("");
  const [unbuildReason, setUnbuildReason] = useState("");
  const [unbuilding, setUnbuilding] = useState(false);

  // Chatter modal
  const [chatterOrder, setChatterOrder] = useState(null);
  const [chatterEntries, setChatterEntries] = useState([]);
  const [chatterMsg, setChatterMsg] = useState("");
  const [chatterLoading, setChatterLoading] = useState(false);
  const [chatterPosting, setChatterPosting] = useState(false);

  // Print/PDF state
  const [printOrder, setPrintOrder] = useState(null);
  const [exportingId, setExportingId] = useState("");

  const activeBoms = useMemo(() => boms.filter((b) => b.active !== false), [boms]);
  const selectedBom = useMemo(() => activeBoms.find((b) => b.id === bomId) || null, [activeBoms, bomId]);

  const liveAvailability = useMemo(() => {
    if (!selectedBom) return [];
    const targetQty = Math.max(0, Number(qty || 0));
    const factor = targetQty / Math.max(0.01, Number(selectedBom.quantity || 1));
    return (selectedBom.components || []).map((c) => {
      const prod = products.find((p) => p.id === c.product_id);
      const req = Number(((Number(c.effective_qty || c.qty || 0)) * factor).toFixed(2));
      const avail = Number(prod?.stock_qty || 0);
      return {
        ...c,
        required: req,
        available: avail,
        ready: avail >= req,
      };
    });
  }, [selectedBom, products, qty]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (stateFilter !== "all" && o.state !== stateFilter) return false;
      if (!q) return true;
      return (
        String(o.mo_number || "").toLowerCase().includes(q) ||
        String(o.product_name || "").toLowerCase().includes(q) ||
        String(o.bom_code || "").toLowerCase().includes(q)
      );
    });
  }, [orders, stateFilter, search]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!bomId) {
      showToast("Select a Bill of Materials", "error");
      return;
    }
    setCreating(true);
    try {
      const res = await api.createMrpOrder({
        bom_id: bomId,
        qty_to_produce: Number(qty || 1),
        scheduled_date: scheduledDate,
        source_reference: sourceRef.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      showToast(`Created ${res.mo_number}`, "success");
      setCreateOpen(false);
      setBomId("");
      setQty("1");
      setSourceRef("");
      setNotes("");
      await onRefresh();
    } catch (err) {
      showToast(err.message || "Could not create Manufacturing Order", "error");
    } finally {
      setCreating(false);
    }
  };

  const handleStateChange = async (order, nextState) => {
    if (nextState === "cancelled") {
      const ok = await confirm({
        title: `Cancel ${order.mo_number}?`,
        message: "This stops the production run without modifying inventory stock.",
        confirmLabel: "Cancel MO",
        danger: true,
      });
      if (!ok) return;
    }
    setBusyId(order.id);
    try {
      await api.updateMrpOrderState(order.id, { state: nextState });
      showToast(`${order.mo_number} → ${nextState.replace("_", " ")}`, "success");
      await onRefresh();
    } catch (err) {
      showToast(err.message || "State transition failed", "error");
    } finally {
      setBusyId("");
    }
  };

  const openProduceModal = (order) => {
    const remaining = Math.max(0, Number(order.qty_to_produce || 0) - Number(order.qty_produced || 0));
    setProduceOrder(order);
    setProduceQty(String(remaining));
    setActualLabor("");
    setLotNote("");
  };

  const handleProduce = async (e) => {
    e.preventDefault();
    if (!produceOrder) return;
    setProducing(true);
    try {
      const res = await api.produceMrpOrder(produceOrder.id, {
        qty_to_produce: Number(produceQty),
        actual_labor_cost: actualLabor !== "" ? Number(actualLabor) : undefined,
        lot_note: lotNote.trim() || undefined,
      });
      showToast(
        res.state === "done"
          ? `${produceOrder.mo_number} completed & stock updated`
          : `Recorded partial production on ${produceOrder.mo_number}`,
        "success"
      );
      setProduceOrder(null);
      await onRefresh();
    } catch (err) {
      showToast(err.message || "Production failed", "error");
    } finally {
      setProducing(false);
    }
  };

  const openUnbuildModal = (order) => {
    setUnbuildOrder(order);
    setUnbuildQty(String(order.qty_produced || order.qty_to_produce || 1));
    setUnbuildReason("");
  };

  const handleUnbuild = async (e) => {
    e.preventDefault();
    if (!unbuildOrder) return;
    setUnbuilding(true);
    try {
      const res = await api.createMrpUnbuild({
        mo_id: unbuildOrder.id,
        qty: Number(unbuildQty),
        reason: unbuildReason.trim() || undefined,
      });
      showToast(`Unbuilt via ${res.ub_number} — raw materials restored`, "success");
      setUnbuildOrder(null);
      await onRefresh();
    } catch (err) {
      showToast(err.message || "Unbuild failed", "error");
    } finally {
      setUnbuilding(false);
    }
  };

  const openChatter = async (order) => {
    setChatterOrder(order);
    setChatterMsg("");
    setChatterLoading(true);
    try {
      const rows = await api.getMrpChatter(order.id);
      setChatterEntries(Array.isArray(rows) ? rows : []);
    } catch {
      setChatterEntries([]);
    } finally {
      setChatterLoading(false);
    }
  };

  const postChatter = async (e) => {
    e.preventDefault();
    if (!chatterOrder || !chatterMsg.trim()) return;
    setChatterPosting(true);
    try {
      const entry = await api.postMrpChatter(chatterOrder.id, {
        entry_type: "note",
        message: chatterMsg.trim(),
      });
      setChatterEntries((prev) => [entry, ...prev]);
      setChatterMsg("");
    } catch (err) {
      showToast(err.message || "Could not post note", "error");
    } finally {
      setChatterPosting(false);
    }
  };

  const handlePrint = (order) => {
    setPrintOrder(order);
    window.setTimeout(() => window.print(), 120);
  };

  const handlePdf = async (order) => {
    setPrintOrder(order);
    setExportingId(order.id);
    await new Promise((r) => window.setTimeout(r, 120));
    try {
      const el = document.getElementById("printable-mrp-order-sheet");
      const fname = `${sanitizeFilename(order.mo_number, "mo-traveler")}.pdf`;
      await downloadElementAsPdf(el, fname);
      showToast(`Downloaded ${fname}`, "success");
    } catch (err) {
      showToast(err.message || "PDF export failed", "error");
    } finally {
      setExportingId("");
    }
  };

  const buildShareText = (order) =>
    `${company?.name || "ZOVA ERP"} — Manufacturing Order ${order.mo_number}\nProduct: ${order.product_name}\nQty: ${order.qty_produced || 0}/${order.qty_to_produce} ${order.product_unit || "pcs"}\nStatus: ${String(order.state || "").toUpperCase()}\nScheduled: ${fmtDate(order.scheduled_date)}`;

  const handleWhatsApp = (order) => {
    const text = encodeURIComponent(buildShareText(order));
    window.open(`https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
  };

  const handleEmail = (order) => {
    const subject = encodeURIComponent(`Manufacturing Order ${order.mo_number} — ${order.product_name}`);
    const body = encodeURIComponent(buildShareText(order));
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search MO #, product, or BOM..."
            className="input-field pl-9"
          />
        </div>
        {canManageMrp && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="btn-primary text-xs min-h-[40px] px-3.5 inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>New MO</span>
          </button>
        )}
      </div>

      {/* State Filter Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {STATE_FILTERS.map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStateFilter(st)}
            className={`px-3 py-1.5 min-h-[34px] rounded-md text-xs font-medium capitalize whitespace-nowrap border transition-colors ${
              stateFilter === st
                ? "bg-[#18181b] text-zinc-100 border-zinc-600"
                : "bg-transparent text-zinc-400 border-[#27272a] hover:text-zinc-200"
            }`}
          >
            {st.replace("_", " ")}
          </button>
        ))}
      </div>

      {/* Orders List */}
      {filteredOrders.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <Factory className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.6} />
          <div>
            <p className="text-sm font-medium text-zinc-200">No manufacturing orders found</p>
            <p className="text-xs text-zinc-500 mt-1">
              {activeBoms.length === 0
                ? "Create a Bill of Materials first, then launch your first production run."
                : "Start a new MO to track raw material consumption and finished output."}
            </p>
          </div>
          {canManageMrp && activeBoms.length > 0 && (
            <button type="button" onClick={() => setCreateOpen(true)} className="btn-secondary text-xs min-h-[40px] mx-auto">
              Create First MO
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredOrders.map((o) => {
            const busy = busyId === o.id;
            const availBadge =
              o.availability_status === "shortage"
                ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                : o.availability_status === "ready"
                ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                : "bg-[#18181b] text-zinc-400 border-[#27272a]";

            return (
              <div key={o.id} className="surface-panel p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono tabular-nums text-sm font-semibold text-zinc-100">
                        {o.mo_number}
                      </span>
                      <span className={`text-[10px] uppercase tracking-wider font-medium px-2 py-0.5 rounded-md border ${STATE_BADGES[o.state] || STATE_BADGES.draft}`}>
                        {String(o.state).replace("_", " ")}
                      </span>
                      {o.state !== "done" && o.state !== "cancelled" && (
                        <span className={`text-[10px] uppercase tracking-wider font-medium px-2 py-0.5 rounded-md border ${availBadge}`}>
                          {o.availability_status === "shortage"
                            ? `${o.shortage_count} Shortage`
                            : "Materials Ready"}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-medium text-zinc-200">
                      {o.product_name}{" "}
                      <span className="text-xs font-mono tabular-nums text-zinc-400">
                        · {o.qty_produced || 0} / {o.qty_to_produce} {o.product_unit || "pcs"}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                      <span>BOM: {o.bom_code || "Manual"}</span>
                      <span>Due: {fmtDate(o.scheduled_date)}</span>
                      <span>Est Cost: {money(o.estimated_cost)}</span>
                      {o.actual_cost > 0 && <span>Actual: {money(o.actual_cost)}</span>}
                    </div>
                  </div>

                  {/* Lifecycle + Utility Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {canManageMrp && o.state === "draft" && (
                      <button type="button" disabled={busy} onClick={() => handleStateChange(o, "confirmed")} className="btn-primary text-xs px-2.5 py-1.5 min-h-[34px]">
                        Confirm
                      </button>
                    )}
                    {canManageMrp && o.state === "confirmed" && (
                      <button type="button" disabled={busy} onClick={() => handleStateChange(o, "in_progress")} className="btn-secondary text-xs px-2.5 py-1.5 min-h-[34px]">
                        Start
                      </button>
                    )}
                    {canManageMrp && ["confirmed", "in_progress"].includes(o.state) && (
                      <button type="button" disabled={busy} onClick={() => openProduceModal(o)} className="btn-primary text-xs px-2.5 py-1.5 min-h-[34px]">
                        Produce
                      </button>
                    )}
                    {canManageMrp && o.state === "done" && (
                      <button type="button" onClick={() => openUnbuildModal(o)} className="btn-secondary text-xs px-2.5 py-1.5 min-h-[34px] inline-flex items-center gap-1">
                        <RotateCcw className="w-3.5 h-3.5" /> Unbuild
                      </button>
                    )}
                    {canManageMrp && ["draft", "confirmed", "in_progress"].includes(o.state) && (
                      <button type="button" disabled={busy} onClick={() => handleStateChange(o, "cancelled")} className="btn-danger text-xs px-2.5 py-1.5 min-h-[34px]">
                        Cancel
                      </button>
                    )}

                    <button type="button" onClick={() => handlePrint(o)} title="Print Traveler" className="btn-secondary p-1.5 min-h-[34px] min-w-[34px]">
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" disabled={exportingId === o.id} onClick={() => handlePdf(o)} title="Download PDF" className="btn-secondary p-1.5 min-h-[34px] min-w-[34px]">
                      {exportingId === o.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    </button>
                    <button type="button" onClick={() => handleWhatsApp(o)} title="Share on WhatsApp" className="btn-secondary p-1.5 min-h-[34px] min-w-[34px]">
                      <Share2 className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => handleEmail(o)} title="Share via Email" className="btn-secondary p-1.5 min-h-[34px] min-w-[34px]">
                      <Mail className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => openChatter(o)} title="Chatter notes" className="btn-secondary p-1.5 min-h-[34px] min-w-[34px]">
                      <MessageSquare className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create MO Modal */}
      <Modal
        open={createOpen}
        onClose={() => !creating && setCreateOpen(false)}
        title="New Manufacturing Order"
        subtitle="Select a BOM and quantity to preview live raw material availability."
        size="md"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="label-text">Bill of Materials *</label>
            <select value={bomId} onChange={(e) => setBomId(e.target.value)} required className="input-field">
              <option value="">Select BOM...</option>
              {activeBoms.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bom_code} — {b.product_name} (batch {b.quantity})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Qty to Produce *</label>
              <input type="number" min="0.01" step="0.01" value={qty} onChange={(e) => setQty(e.target.value)} className="input-field font-mono" required />
            </div>
            <div>
              <label className="label-text">Scheduled Date</label>
              <input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} className="input-field font-mono" />
            </div>
          </div>
          <div>
            <label className="label-text">Source Ref (optional)</label>
            <input type="text" value={sourceRef} onChange={(e) => setSourceRef(e.target.value)} placeholder="SO-2027-001" className="input-field" />
          </div>

          {liveAvailability.length > 0 && (
            <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3 space-y-1.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Live Material Check
              </div>
              {liveAvailability.map((c, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs gap-2">
                  <span className="text-zinc-200 truncate">{c.product_name}</span>
                  <span className={`font-mono tabular-nums shrink-0 ${c.ready ? "text-emerald-400" : "text-amber-400"}`}>
                    Need {c.required} / Avail {c.available}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div>
            <label className="label-text">Notes</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="input-field" />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary min-h-[40px] text-xs px-4">Cancel</button>
            <button type="submit" disabled={creating} className="btn-primary min-h-[40px] text-xs px-4">
              {creating ? "Creating..." : "Create MO"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Produce Modal */}
      <Modal
        open={Boolean(produceOrder)}
        onClose={() => !producing && setProduceOrder(null)}
        title={`Produce — ${produceOrder?.mo_number || ""}`}
        subtitle="Consumes raw materials and adds finished goods to inventory atomically."
        size="sm"
      >
        {produceOrder && (
          <form onSubmit={handleProduce} className="space-y-3">
            <div>
              <label className="label-text">Quantity to Produce Now *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={produceQty}
                onChange={(e) => setProduceQty(e.target.value)}
                className="input-field font-mono"
                required
              />
            </div>
            <div>
              <label className="label-text">Actual Labor Cost (optional)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={actualLabor}
                onChange={(e) => setActualLabor(e.target.value)}
                placeholder="Leave blank to use BOM estimate"
                className="input-field font-mono"
              />
            </div>
            <div>
              <label className="label-text">Lot / Batch Note (optional)</label>
              <input type="text" value={lotNote} onChange={(e) => setLotNote(e.target.value)} placeholder="BATCH-2027-A" className="input-field" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setProduceOrder(null)} className="btn-secondary min-h-[40px] text-xs px-4">Cancel</button>
              <button type="submit" disabled={producing} className="btn-primary min-h-[40px] text-xs px-4">
                {producing ? "Recording..." : "Confirm Production"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Unbuild Modal */}
      <Modal
        open={Boolean(unbuildOrder)}
        onClose={() => !unbuilding && setUnbuildOrder(null)}
        title={`Unbuild — ${unbuildOrder?.mo_number || ""}`}
        subtitle="Deducts finished good stock and restores raw material components."
        size="sm"
      >
        {unbuildOrder && (
          <form onSubmit={handleUnbuild} className="space-y-3">
            <div>
              <label className="label-text">Qty to Unbuild *</label>
              <input type="number" min="0.01" step="0.01" value={unbuildQty} onChange={(e) => setUnbuildQty(e.target.value)} className="input-field font-mono" required />
            </div>
            <div>
              <label className="label-text">Reason</label>
              <input type="text" value={unbuildReason} onChange={(e) => setUnbuildReason(e.target.value)} placeholder="QC rework / disassembly" className="input-field" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setUnbuildOrder(null)} className="btn-secondary min-h-[40px] text-xs px-4">Cancel</button>
              <button type="submit" disabled={unbuilding} className="btn-primary min-h-[40px] text-xs px-4">
                {unbuilding ? "Unbuilding..." : "Confirm Unbuild"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Chatter Modal */}
      <Modal
        open={Boolean(chatterOrder)}
        onClose={() => setChatterOrder(null)}
        title={`Chatter — ${chatterOrder?.mo_number || ""}`}
        subtitle="Internal production notes and activity history."
        size="sm"
      >
        <div className="space-y-4">
          {canManageMrp && (
            <form onSubmit={postChatter} className="flex gap-2">
              <input
                type="text"
                value={chatterMsg}
                onChange={(e) => setChatterMsg(e.target.value)}
                placeholder="Write a note..."
                className="input-field flex-1"
              />
              <button type="submit" disabled={chatterPosting || !chatterMsg.trim()} className="btn-primary px-3 min-h-[40px]">
                {chatterPosting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </form>
          )}
          {chatterLoading ? (
            <div className="text-xs text-zinc-500 py-4 text-center">Loading notes...</div>
          ) : chatterEntries.length === 0 ? (
            <div className="text-xs text-zinc-500 py-6 text-center">No chatter notes yet.</div>
          ) : (
            <div className="space-y-2.5 max-h-[50vh] overflow-y-auto">
              {chatterEntries.map((entry) => (
                <div key={entry.id} className="rounded-md bg-[#18181b] border border-[#27272a] p-3 text-xs space-y-1">
                  <div className="flex justify-between text-[11px] text-zinc-500">
                    <span className="font-medium text-zinc-300">{entry.author_name}</span>
                    <span className="font-mono">{fmtDate(entry.created_at)}</span>
                  </div>
                  <p className="text-zinc-200 whitespace-pre-wrap">{entry.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <PrintableMrpOrder order={printOrder} company={company} />
    </div>
  );
}
