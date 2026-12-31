import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  PackageCheck,
  Plus,
  Printer,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  Truck,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { PrintablePurchaseOrder } from "./PrintablePurchaseOrder";
import { formatCurrency, formatDate, formatQty, getTaxLabels } from "../utils/format";
import {
  buildMailtoUrl,
  buildWhatsAppShareUrl,
  downloadElementAsPdf,
  sanitizeFilename,
} from "../utils/pdfExport";

const STATUS_PILLS = [
  { id: "all", label: "All" },
  { id: "rfq", label: "RFQ" },
  { id: "sent", label: "Sent" },
  { id: "pending_approval", label: "Pending Approval" },
  { id: "confirmed", label: "PO Confirmed" },
  { id: "partially_received", label: "Partial" },
  { id: "received", label: "Received" },
  { id: "billed", label: "Billed" },
  { id: "locked", label: "Locked" },
  { id: "cancelled", label: "Cancelled" },
];

const PIPELINE_STEPS = [
  { id: "rfq", label: "RFQ" },
  { id: "sent", label: "Sent" },
  { id: "confirmed", label: "PO" },
  { id: "received", label: "Received" },
  { id: "billed", label: "Billed" },
  { id: "locked", label: "Locked" },
];

const STATUS_BADGE = {
  rfq: "bg-[#18181b] text-zinc-300 border-[#27272a]",
  sent: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  pending_approval: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  confirmed: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  partially_received: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  received: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  billed: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  locked: "bg-[#18181b] text-zinc-400 border-zinc-700",
  cancelled: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

const MATCH_BADGE = {
  matched: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  qty_mismatch: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  pending_receipt: "bg-[#18181b] text-zinc-400 border-[#27272a]",
};

function makeRfqLine(initial = {}) {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    product_id: initial.product_id || "",
    ordered_qty: initial.ordered_qty ? String(initial.ordered_qty) : "1",
    unit_price: initial.unit_price !== undefined ? String(initial.unit_price) : "",
    tax_rate: initial.tax_rate !== undefined ? String(initial.tax_rate) : "18",
    discount_pct: "0",
  };
}

export function ProcurementTab({
  suppliers,
  products,
  prefillRfq,
  onPrefillConsumed,
  onChanged,
}) {
  const { company, canManagePurchases, canManageSettings } = useAuth();
  const { showToast } = useToast();
  const tax = getTaxLabels(company);
  const money = (v, curr) => formatCurrency(v, curr || tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const [orders, setOrders] = useState(() => api.peekCache("/procurement/orders") || []);
  const [loading, setLoading] = useState(() => api.peekCache("/procurement/orders") === undefined);
  const [statusFilter, setStatusFilter] = useState("all");

  // Create RFQ Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [rfqSupplierId, setRfqSupplierId] = useState("");
  const [rfqDelivery, setRfqDelivery] = useState("");
  const [rfqTerms, setRfqTerms] = useState("Net 30");
  const [rfqLandedEst, setRfqLandedEst] = useState("0");
  const [rfqApprovalLimit, setRfqApprovalLimit] = useState("");
  const [rfqNotes, setRfqNotes] = useState("");
  const [rfqLines, setRfqLines] = useState([makeRfqLine()]);
  const [submitting, setSubmitting] = useState(false);

  // PO Detail Modal
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [busy, setBusy] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // GRN Modal
  const [grnOpen, setGrnOpen] = useState(false);
  const [grnQtys, setGrnQtys] = useState({});
  const [grnNotes, setGrnNotes] = useState({});
  const [grnHeaderNote, setGrnHeaderNote] = useState("");

  // Landed Costs Modal
  const [lcOpen, setLcOpen] = useState(false);
  const [lcFreight, setLcFreight] = useState("0");
  const [lcCustoms, setLcCustoms] = useState("0");
  const [lcHandling, setLcHandling] = useState("0");
  const [lcMethod, setLcMethod] = useState("by_value");
  const [lcNote, setLcNote] = useState("");

  // Return / Debit Note Modal
  const [retOpen, setRetOpen] = useState(false);
  const [retQtys, setRetQtys] = useState({});
  const [retReason, setRetReason] = useState("");

  const loadOrders = useCallback(async () => {
    const params = statusFilter !== "all" ? { status: statusFilter } : undefined;
    try {
      const data = await api.listProcurementOrders(params);
      setOrders(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load procurement orders", "error");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, showToast]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  // Handle prefill triggered from Low Stock / Reorder tab
  useEffect(() => {
    if (!prefillRfq) return;
    setRfqSupplierId(prefillRfq.preferred_supplier_id || (suppliers[0]?.id || ""));
    setRfqLines([
      makeRfqLine({
        product_id: prefillRfq.product_id,
        ordered_qty: prefillRfq.suggested_qty,
        unit_price: prefillRfq.estimated_unit_price,
        tax_rate: products.find((p) => p.id === prefillRfq.product_id)?.gst_rate ?? 18,
      }),
    ]);
    setRfqNotes(`Auto-reorder suggestion for ${prefillRfq.product_name}`);
    setCreateOpen(true);
    onPrefillConsumed?.();
  }, [prefillRfq, suppliers, products, onPrefillConsumed]);

  useEffect(() => {
    const clear = () => document.body.classList.remove("printing-invoice");
    window.addEventListener("afterprint", clear);
    return () => {
      window.removeEventListener("afterprint", clear);
      clear();
    };
  }, []);

  const refreshOrderAndList = (updated) => {
    setSelectedOrder(updated);
    loadOrders();
    onChanged?.();
  };

  const handleCreateRfq = async (e) => {
    e.preventDefault();
    if (!rfqSupplierId) {
      showToast("Select a supplier", "error");
      return;
    }
    const valid = rfqLines.filter((l) => l.product_id && Number(l.ordered_qty) > 0);
    if (valid.length === 0) {
      showToast("Add at least one valid line item", "error");
      return;
    }
    setSubmitting(true);
    try {
      const created = await api.createProcurementOrder({
        supplier_id: rfqSupplierId,
        expected_delivery_date: rfqDelivery || null,
        payment_terms: rfqTerms || null,
        landed_cost_estimate: Number(rfqLandedEst) || 0,
        approval_limit: rfqApprovalLimit ? Number(rfqApprovalLimit) : null,
        notes: rfqNotes.trim() || null,
        items: valid.map((l) => ({
          product_id: l.product_id,
          ordered_qty: Number(l.ordered_qty),
          unit_price: l.unit_price !== "" ? Number(l.unit_price) : undefined,
          tax_rate: Number(l.tax_rate) || 0,
          discount_pct: Number(l.discount_pct) || 0,
        })),
      });
      setCreateOpen(false);
      setRfqLines([makeRfqLine()]);
      setRfqNotes("");
      setSelectedOrder(created);
      showToast(`Created ${created.po_number}`, "success");
      loadOrders();
    } catch (err) {
      showToast(err.message || "Failed to create RFQ", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStateMove = async (nextStatus) => {
    if (!selectedOrder || busy) return;
    setBusy(true);
    try {
      const updated = await api.updateProcurementState(selectedOrder.id, { status: nextStatus });
      showToast(`Order moved to ${nextStatus.replace(/_/g, " ")}`, "success");
      refreshOrderAndList(updated);
    } catch (err) {
      showToast(err.message || "Failed to update state", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!selectedOrder || busy) return;
    setBusy(true);
    try {
      const updated = await api.approveProcurementOrder(selectedOrder.id);
      showToast(`${updated.po_number} approved & confirmed`, "success");
      refreshOrderAndList(updated);
    } catch (err) {
      showToast(err.message || "Approval failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const openGrnModal = () => {
    if (!selectedOrder) return;
    const initQ = {};
    const initN = {};
    selectedOrder.items.forEach((i) => {
      initQ[i.product_id] = Math.max(0, Number(i.ordered_qty) - Number(i.received_qty));
      initN[i.product_id] = "";
    });
    setGrnQtys(initQ);
    setGrnNotes(initN);
    setGrnHeaderNote("");
    setGrnOpen(true);
  };

  const handleConfirmGrn = async (e) => {
    e.preventDefault();
    const items = Object.entries(grnQtys)
      .filter(([, q]) => Number(q) > 0)
      .map(([product_id, q]) => ({
        product_id,
        receive_qty: Number(q),
        lot_note: grnNotes[product_id] || null,
      }));
    if (items.length === 0) {
      showToast("Enter receive quantity > 0 for at least one line", "error");
      return;
    }
    setBusy(true);
    try {
      const updated = await api.receiveProcurementGoods(selectedOrder.id, {
        items,
        note: grnHeaderNote.trim() || null,
      });
      setGrnOpen(false);
      showToast("Goods received & stock updated", "success");
      refreshOrderAndList(updated);
    } catch (err) {
      showToast(err.message || "GRN failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBill = async () => {
    if (!selectedOrder || busy) return;
    setBusy(true);
    try {
      const updated = await api.createProcurementBill(selectedOrder.id, {});
      showToast("Vendor Bill created & 3-way matched", "success");
      refreshOrderAndList(updated);
    } catch (err) {
      showToast(err.message || "Bill creation failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAllocateLanded = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const updated = await api.allocateProcurementLandedCosts(selectedOrder.id, {
        freight: Number(lcFreight) || 0,
        customs: Number(lcCustoms) || 0,
        handling: Number(lcHandling) || 0,
        allocation_method: lcMethod,
        note: lcNote.trim() || null,
      });
      setLcOpen(false);
      showToast("Landed costs allocated across PO lines", "success");
      refreshOrderAndList(updated);
    } catch (err) {
      showToast(err.message || "Failed to allocate landed costs", "error");
    } finally {
      setBusy(false);
    }
  };

  const openReturnModal = () => {
    const init = {};
    selectedOrder.items.forEach((i) => {
      init[i.product_id] = 0;
    });
    setRetQtys(init);
    setRetReason("");
    setRetOpen(true);
  };

  const handleConfirmReturn = async (e) => {
    e.preventDefault();
    const items = Object.entries(retQtys)
      .filter(([, q]) => Number(q) > 0)
      .map(([product_id, q]) => ({
        product_id,
        return_qty: Number(q),
        reason: retReason.trim() || null,
      }));
    if (items.length === 0) {
      showToast("Enter return qty > 0", "error");
      return;
    }
    setBusy(true);
    try {
      const updated = await api.returnProcurementGoods(selectedOrder.id, {
        items,
        note: retReason.trim() || null,
      });
      setRetOpen(false);
      showToast("Debit Note issued & stock deducted", "success");
      refreshOrderAndList(updated);
    } catch (err) {
      showToast(err.message || "Return failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePrintPo = () => {
    document.body.classList.add("printing-invoice");
    requestAnimationFrame(() => window.print());
  };

  const handleDownloadPoPdf = async () => {
    const el = document.getElementById("printable-po-sheet");
    if (!el || !selectedOrder) return;
    setExportingPdf(true);
    try {
      const name = `${sanitizeFilename(selectedOrder.po_number, "PO")}.pdf`;
      await downloadElementAsPdf(el, name);
      showToast(`Downloaded ${name}`, "success");
    } catch (err) {
      showToast(err.message || "PDF export failed", "error");
    } finally {
      setExportingPdf(false);
    }
  };

  const shareSummary = useMemo(() => {
    if (!selectedOrder) return null;
    const title = `${["rfq", "sent"].includes(selectedOrder.status) ? "RFQ" : "PO"} ${selectedOrder.po_number}`;
    const text = [
      `Hello ${selectedOrder.supplier_name},`,
      `${title} from ${company?.name || "ZOVA ERP"}`,
      `Total: ${money(selectedOrder.grand_total, selectedOrder.currency_code)}`,
      selectedOrder.expected_delivery_date
        ? `Expected Delivery: ${fmtDate(selectedOrder.expected_delivery_date)}`
        : null,
      selectedOrder.payment_terms ? `Terms: ${selectedOrder.payment_terms}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    return {
      whatsAppUrl: buildWhatsAppShareUrl(selectedOrder.supplier_phone || "", text),
      mailtoUrl: buildMailtoUrl(selectedOrder.supplier_email || "", title, text),
    };
  }, [selectedOrder, company?.name]);

  const activeStepIdx = useMemo(() => {
    if (!selectedOrder) return 0;
    const st = selectedOrder.status === "partially_received" ? "received" : selectedOrder.status === "pending_approval" ? "sent" : selectedOrder.status;
    return PIPELINE_STEPS.findIndex((s) => s.id === st);
  }, [selectedOrder]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {STATUS_PILLS.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id)}
              className={`shrink-0 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                statusFilter === pill.id
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                  : "bg-[#111113] text-zinc-400 border-[#27272a] hover:text-zinc-200"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {canManagePurchases && (
          <button
            type="button"
            id="proc-new-rfq-btn"
            onClick={() => {
              setRfqSupplierId(suppliers[0]?.id || "");
              setRfqLines([makeRfqLine()]);
              setCreateOpen(true);
            }}
            className="btn-primary text-xs min-h-[38px] shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New RFQ</span>
          </button>
        )}
      </div>

      {loading ? (
        <div className="surface-panel p-4"><ListSkeleton count={4} /></div>
      ) : orders.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-2">
          <Truck className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
          <div className="text-sm font-medium text-zinc-200">No RFQs or Purchase Orders</div>
          <p className="text-xs text-zinc-500">
            Create an RFQ to manage approvals, GRN partial receiving, 3-way matching, and debit notes.
          </p>
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="table-head">
              <tr>
                <th className="py-2.5 px-3 text-left">PO / RFQ #</th>
                <th className="py-2.5 px-3 text-left">Supplier</th>
                <th className="py-2.5 px-3 text-left">Status</th>
                <th className="py-2.5 px-3 text-left">3-Way Match</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272a]/70">
              {orders.map((ord) => (
                <tr key={ord.id} className="table-row">
                  <td className="py-2.5 px-3 font-mono font-semibold text-zinc-100 whitespace-nowrap">
                    {ord.po_number}
                  </td>
                  <td className="py-2.5 px-3 text-zinc-300 truncate max-w-[180px]">
                    {ord.supplier_name}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className={`text-[10px] font-medium uppercase px-1.5 py-0.5 rounded border ${STATUS_BADGE[ord.status] || STATUS_BADGE.rfq}`}>
                      {ord.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className={`text-[10px] font-medium uppercase px-1.5 py-0.5 rounded border ${MATCH_BADGE[ord.match_status] || MATCH_BADGE.pending_receipt}`}>
                      {ord.match_status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-zinc-100 tabular-nums whitespace-nowrap">
                    {money(ord.grand_total, ord.currency_code)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedOrder(ord)}
                      className="btn-secondary py-1 px-2.5 text-[11px] min-h-[30px]"
                    >
                      <Eye className="w-3 h-3" />
                      <span>Open</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create RFQ Modal */}
      <Modal
        open={createOpen}
        onClose={() => !submitting && setCreateOpen(false)}
        title="Create Request for Quotation (RFQ)"
        subtitle="Vendor pricelist rates apply automatically when available."
      >
        <form onSubmit={handleCreateRfq} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Supplier *</label>
              <select
                required
                value={rfqSupplierId}
                onChange={(e) => setRfqSupplierId(e.target.value)}
                className="input-field text-xs"
              >
                <option value="">Select supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-text">Expected Delivery</label>
              <input
                type="date"
                value={rfqDelivery}
                onChange={(e) => setRfqDelivery(e.target.value)}
                className="input-field text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="label-text">Payment Terms</label>
              <input type="text" value={rfqTerms} onChange={(e) => setRfqTerms(e.target.value)} className="input-field text-xs" />
            </div>
            <div>
              <label className="label-text">Landed Cost Est.</label>
              <input type="number" step="0.01" min="0" value={rfqLandedEst} onChange={(e) => setRfqLandedEst(e.target.value)} className="input-field text-xs font-mono" />
            </div>
            <div>
              <label className="label-text">Approval Limit (opt.)</label>
              <input type="number" step="0.01" min="0" placeholder="Auto-approve" value={rfqApprovalLimit} onChange={(e) => setRfqApprovalLimit(e.target.value)} className="input-field text-xs font-mono" />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="label-text mb-0">Line Items</span>
              <button
                type="button"
                onClick={() => setRfqLines((prev) => [...prev, makeRfqLine()])}
                className="text-xs text-sky-400 hover:underline"
              >
                + Add line
              </button>
            </div>
            {rfqLines.map((line) => (
              <div key={line.key} className="grid grid-cols-12 gap-1.5 items-center">
                <select
                  value={line.product_id}
                  onChange={(e) => {
                    const pid = e.target.value;
                    const p = products.find((x) => x.id === pid);
                    setRfqLines((prev) =>
                      prev.map((l) =>
                        l.key === line.key
                          ? {
                              ...l,
                              product_id: pid,
                              unit_price: p ? String(p.purchase_price || 0) : "",
                              tax_rate: p ? String(p.gst_rate || 0) : "18",
                            }
                          : l
                      )
                    );
                  }}
                  className="input-field text-xs col-span-5"
                >
                  <option value="">Product...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder="Qty"
                  value={line.ordered_qty}
                  onChange={(e) =>
                    setRfqLines((prev) =>
                      prev.map((l) => (l.key === line.key ? { ...l, ordered_qty: e.target.value } : l))
                    )
                  }
                  className="input-field text-xs font-mono col-span-2"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Price"
                  value={line.unit_price}
                  onChange={(e) =>
                    setRfqLines((prev) =>
                      prev.map((l) => (l.key === line.key ? { ...l, unit_price: e.target.value } : l))
                    )
                  }
                  className="input-field text-xs font-mono col-span-3"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  placeholder="Tax%"
                  value={line.tax_rate}
                  onChange={(e) =>
                    setRfqLines((prev) =>
                      prev.map((l) => (l.key === line.key ? { ...l, tax_rate: e.target.value } : l))
                    )
                  }
                  className="input-field text-xs font-mono col-span-1 px-1"
                />
                <button
                  type="button"
                  onClick={() => setRfqLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== line.key) : prev))}
                  className="col-span-1 flex justify-center text-zinc-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <textarea
            rows={2}
            placeholder="Terms / delivery notes..."
            value={rfqNotes}
            onChange={(e) => setRfqNotes(e.target.value)}
            className="input-field text-xs resize-none"
          />

          <div className="flex justify-end gap-2 pt-2 border-t border-[#27272a]">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={submitting} className="btn-primary">
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Create RFQ</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* PO Detail Modal */}
      <Modal
        open={Boolean(selectedOrder)}
        onClose={() => setSelectedOrder(null)}
        title={selectedOrder ? `${selectedOrder.po_number} — ${selectedOrder.supplier_name}` : ""}
        subtitle={
          selectedOrder
            ? `Status: ${selectedOrder.status.replace(/_/g, " ").toUpperCase()} • Match: ${selectedOrder.match_status.replace(/_/g, " ").toUpperCase()}`
            : ""
        }
      >
        {selectedOrder && (
          <div className="space-y-4">
            {/* Odoo-style Status Progression Bar */}
            {selectedOrder.status !== "cancelled" && (
              <div className="grid grid-cols-6 gap-1">
                {PIPELINE_STEPS.map((step, idx) => (
                  <div
                    key={step.id}
                    className={`text-center py-1 rounded text-[10px] font-medium border ${
                      idx <= activeStepIdx
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                        : "bg-[#09090b] text-zinc-500 border-[#27272a]"
                    }`}
                  >
                    {step.label}
                  </div>
                ))}
              </div>
            )}

            {/* 3-Way Match Line Items */}
            <div className="border border-[#27272a] rounded-md overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead className="bg-[#09090b] text-zinc-400 border-b border-[#27272a]">
                  <tr>
                    <th className="py-2 px-2.5 text-left">Item</th>
                    <th className="py-2 px-2 text-right">Ord</th>
                    <th className="py-2 px-2 text-right">Rec</th>
                    <th className="py-2 px-2 text-right">Bill</th>
                    <th className="py-2 px-2 text-right">Landed</th>
                    <th className="py-2 px-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#27272a]/70 font-mono tabular-nums">
                  {selectedOrder.items.map((item) => (
                    <tr key={item.product_id}>
                      <td className="py-2 px-2.5 font-sans text-zinc-200">{item.description}</td>
                      <td className="py-2 px-2 text-right text-zinc-300">{formatQty(item.ordered_qty)}</td>
                      <td className="py-2 px-2 text-right text-emerald-400">{formatQty(item.received_qty)}</td>
                      <td className="py-2 px-2 text-right text-sky-400">{formatQty(item.billed_qty)}</td>
                      <td className="py-2 px-2 text-right text-zinc-400">{money(item.landed_cost_allocated, selectedOrder.currency_code)}</td>
                      <td className="py-2 px-2.5 text-right font-semibold text-zinc-100">{money(item.line_total, selectedOrder.currency_code)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Workflow Action Buttons */}
            {canManagePurchases && (
              <div className="flex flex-wrap gap-2">
                {selectedOrder.status === "rfq" && (
                  <button type="button" disabled={busy} onClick={() => handleStateMove("sent")} className="btn-secondary text-xs py-1.5">
                    <Send className="w-3.5 h-3.5" /> Mark Sent
                  </button>
                )}
                {["rfq", "sent"].includes(selectedOrder.status) && (
                  <button type="button" disabled={busy} onClick={() => handleStateMove("confirmed")} className="btn-primary text-xs py-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Confirm PO
                  </button>
                )}
                {selectedOrder.status === "pending_approval" && canManageSettings && (
                  <button type="button" disabled={busy} onClick={handleApprove} className="btn-primary text-xs py-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" /> Approve PO
                  </button>
                )}
                {["confirmed", "partially_received", "billed"].includes(selectedOrder.status) && (
                  <button type="button" disabled={busy} onClick={openGrnModal} className="btn-primary text-xs py-1.5">
                    <PackageCheck className="w-3.5 h-3.5" /> Receive (GRN)
                  </button>
                )}
                {["confirmed", "partially_received", "received"].includes(selectedOrder.status) && (
                  <button type="button" disabled={busy} onClick={handleCreateBill} className="btn-secondary text-xs py-1.5">
                    <FileText className="w-3.5 h-3.5" /> Create Vendor Bill
                  </button>
                )}
                {!["locked", "cancelled"].includes(selectedOrder.status) && (
                  <button type="button" disabled={busy} onClick={() => setLcOpen(true)} className="btn-secondary text-xs py-1.5">
                    Landed Costs
                  </button>
                )}
                {selectedOrder.items.some((i) => i.received_qty - i.returned_qty > 0) && (
                  <button type="button" disabled={busy} onClick={openReturnModal} className="btn-secondary text-xs py-1.5">
                    <RotateCcw className="w-3.5 h-3.5" /> Return / Debit Note
                  </button>
                )}
                {["confirmed", "received", "billed"].includes(selectedOrder.status) && (
                  <button type="button" disabled={busy} onClick={() => handleStateMove("locked")} className="btn-secondary text-xs py-1.5">
                    <Lock className="w-3.5 h-3.5" /> Lock
                  </button>
                )}
                {!["locked", "cancelled"].includes(selectedOrder.status) && (
                  <button type="button" disabled={busy} onClick={() => handleStateMove("cancelled")} className="btn-secondary text-xs py-1.5 hover:text-rose-400">
                    <XCircle className="w-3.5 h-3.5" /> Cancel
                  </button>
                )}
              </div>
            )}

            {/* GRN & Debit Note History */}
            {(selectedOrder.grn_history.length > 0 || selectedOrder.debit_notes.length > 0) && (
              <div className="rounded-md bg-[#09090b] border border-[#27272a] p-3 space-y-2 text-[11px]">
                {selectedOrder.grn_history.map((g, i) => (
                  <div key={i} className="flex justify-between font-mono text-emerald-400">
                    <span>{g.grn_number}</span>
                    <span className="text-zinc-500">{fmtDate(g.received_at)}</span>
                  </div>
                ))}
                {selectedOrder.debit_notes.map((d, i) => (
                  <div key={i} className="flex justify-between font-mono text-amber-400">
                    <span>{d.debit_note_number} (-{money(d.debit_total, selectedOrder.currency_code)})</span>
                    <span className="text-zinc-500">{fmtDate(d.returned_at)}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Print / Download PDF / Share */}
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#27272a] print:hidden">
              <button type="button" onClick={handlePrintPo} className="btn-secondary text-xs py-1.5">
                <Printer className="w-3.5 h-3.5" /> Print
              </button>
              <button type="button" onClick={handleDownloadPoPdf} disabled={exportingPdf} className="btn-secondary text-xs py-1.5">
                {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>{exportingPdf ? "Generating..." : "Download PDF"}</span>
              </button>
              {shareSummary && (
                <>
                  <a href={shareSummary.whatsAppUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs py-1.5 text-emerald-400">
                    <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                  </a>
                  <a href={shareSummary.mailtoUrl} className="btn-secondary text-xs py-1.5 text-sky-400">
                    <Mail className="w-3.5 h-3.5" /> Email
                  </a>
                </>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* GRN Receive Modal */}
      <Modal open={grnOpen} onClose={() => setGrnOpen(false)} title="Receive Goods (GRN)">
        <form onSubmit={handleConfirmGrn} className="space-y-3">
          {selectedOrder?.items.map((item) => {
            const rem = Math.max(0, Number(item.ordered_qty) - Number(item.received_qty));
            return (
              <div key={item.product_id} className="grid grid-cols-12 gap-2 items-center text-xs">
                <div className="col-span-5 truncate">
                  <div className="text-zinc-100 font-medium">{item.description}</div>
                  <div className="text-[10px] text-zinc-500">Remaining: {formatQty(rem)}</div>
                </div>
                <input
                  type="number"
                  min="0"
                  max={rem}
                  step="0.01"
                  value={grnQtys[item.product_id] ?? 0}
                  onChange={(e) => setGrnQtys((p) => ({ ...p, [item.product_id]: e.target.value }))}
                  className="input-field font-mono col-span-3"
                />
                <input
                  type="text"
                  placeholder="Lot/note"
                  value={grnNotes[item.product_id] ?? ""}
                  onChange={(e) => setGrnNotes((p) => ({ ...p, [item.product_id]: e.target.value }))}
                  className="input-field col-span-4"
                />
              </div>
            );
          })}
          <input type="text" placeholder="Delivery challan / GRN note" value={grnHeaderNote} onChange={(e) => setGrnHeaderNote(e.target.value)} className="input-field text-xs" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setGrnOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="btn-primary">Confirm Receipt</button>
          </div>
        </form>
      </Modal>

      {/* Landed Costs Modal */}
      <Modal open={lcOpen} onClose={() => setLcOpen(false)} title="Allocate Landed Costs">
        <form onSubmit={handleAllocateLanded} className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <div><label className="label-text">Freight</label><input type="number" min="0" step="0.01" value={lcFreight} onChange={(e) => setLcFreight(e.target.value)} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">Customs</label><input type="number" min="0" step="0.01" value={lcCustoms} onChange={(e) => setLcCustoms(e.target.value)} className="input-field font-mono text-xs" /></div>
            <div><label className="label-text">Handling</label><input type="number" min="0" step="0.01" value={lcHandling} onChange={(e) => setLcHandling(e.target.value)} className="input-field font-mono text-xs" /></div>
          </div>
          <select value={lcMethod} onChange={(e) => setLcMethod(e.target.value)} className="input-field text-xs">
            <option value="by_value">Allocate proportionally by value</option>
            <option value="by_qty">Allocate proportionally by quantity</option>
          </select>
          <input type="text" placeholder="Note (e.g. DHL Air Freight)" value={lcNote} onChange={(e) => setLcNote(e.target.value)} className="input-field text-xs" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setLcOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="btn-primary">Allocate</button>
          </div>
        </form>
      </Modal>

      {/* Return / Debit Note Modal */}
      <Modal open={retOpen} onClose={() => setRetOpen(false)} title="Vendor Return / Debit Note">
        <form onSubmit={handleConfirmReturn} className="space-y-3">
          {selectedOrder?.items.map((item) => {
            const maxRet = Math.max(0, Number(item.received_qty) - Number(item.returned_qty));
            return (
              <div key={item.product_id} className="flex items-center justify-between gap-2 text-xs">
                <div className="truncate text-zinc-200">{item.description} (max {formatQty(maxRet)})</div>
                <input
                  type="number"
                  min="0"
                  max={maxRet}
                  step="0.01"
                  disabled={maxRet <= 0}
                  value={retQtys[item.product_id] ?? 0}
                  onChange={(e) => setRetQtys((p) => ({ ...p, [item.product_id]: e.target.value }))}
                  className="input-field w-24 text-right font-mono"
                />
              </div>
            );
          })}
          <input type="text" placeholder="Return reason (damaged, excess...)" value={retReason} onChange={(e) => setRetReason(e.target.value)} className="input-field text-xs" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRetOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={busy} className="btn-primary">Issue Debit Note</button>
          </div>
        </form>
      </Modal>

      <PrintablePurchaseOrder order={selectedOrder} company={company} />
    </div>
  );
}
