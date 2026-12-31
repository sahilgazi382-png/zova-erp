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
  MessageSquare,
  PackageCheck,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmModal";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { PrintableSalesOrder } from "./PrintableSalesOrder";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { formatCurrency, formatDate, formatQty, getCurrencySymbol, getTaxLabels } from "../utils/format";
import {
  buildMailtoUrl,
  buildWhatsAppShareUrl,
  downloadElementAsPdf,
  sanitizeFilename,
} from "../utils/pdfExport";

const ORDER_STATUSES = [
  "all",
  "draft",
  "sent",
  "pending_approval",
  "confirmed",
  "partially_delivered",
  "delivered",
  "invoiced",
  "locked",
  "cancelled",
];

const STATUS_STYLE = {
  draft: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
  sent: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  pending_approval: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  confirmed: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  partially_delivered: "bg-teal-500/10 text-teal-400 border-teal-500/20",
  delivered: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  invoiced: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  locked: "bg-zinc-200/10 text-zinc-200 border-zinc-500/30",
  cancelled: "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

const MATCH_STYLE = {
  pending_delivery: "text-zinc-400",
  partially_delivered: "text-amber-400",
  ready_to_invoice: "text-sky-400",
  matched: "text-emerald-400",
  qty_mismatch: "text-rose-400",
};

function emptyLine() {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    product_id: "",
    ordered_qty: "1",
    unit_price: "",
    discount_pct: "0",
    tax_rate: "18",
  };
}

export function SalesOrdersTab({
  customers = [],
  products = [],
  createOpen,
  setCreateOpen,
  onInvoiceCreated,
}) {
  const { company, canManageSales, canManageSettings } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v, c) => formatCurrency(v, c || tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();
  const confirm = useConfirm();

  const [orders, setOrders] = useState([]);
  const [pricelists, setPricelists] = useState([]);
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);

  // Create form
  const [form, setForm] = useState({
    customer_id: "",
    pricelist_id: "",
    team_id: "",
    payment_terms: "immediate",
    validity_date: "",
    expected_delivery_date: "",
    shipping_address: "",
    notes: "",
  });
  const [lines, setLines] = useState([emptyLine()]);
  const [creating, setCreating] = useState(false);

  // Detail & workflow
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [printSpec, setPrintSpec] = useState({ mode: "order", deliveryNote: null, creditNote: null });
  const [exportingPdf, setExportingPdf] = useState(false);

  // Deliver modal
  const [deliverOpen, setDeliverOpen] = useState(false);
  const [deliverQtyMap, setDeliverQtyMap] = useState({});
  const [deliverNote, setDeliverNote] = useState("");

  // Credit Note modal
  const [cnOpen, setCnOpen] = useState(false);
  const [cnQtyMap, setCnQtyMap] = useState({});
  const [cnReason, setCnReason] = useState("");

  // Chatter
  const [chatter, setChatter] = useState([]);
  const [chatterText, setChatterText] = useState("");
  const [chatterType, setChatterType] = useState("note");
  const [activityKind, setActivityKind] = useState("call");
  const [dueDate, setDueDate] = useState("");
  const [attachName, setAttachName] = useState("");
  const [attachUrl, setAttachUrl] = useState("");
  const [postingChatter, setPostingChatter] = useState(false);

  const loadAll = useCallback(async () => {
    const params = statusFilter !== "all" ? { status: statusFilter } : undefined;
    const cached = api.peekCache("/sales/orders", params);
    if (Array.isArray(cached)) setOrders(cached);
    if (cached === undefined) setLoading(true);
    try {
      const [ordRes, plRes, tmRes] = await Promise.allSettled([
        api.listSalesOrders(params),
        api.listSalesPricelists(),
        api.listSalesTeams(),
      ]);
      if (ordRes.status === "fulfilled") setOrders(Array.isArray(ordRes.value) ? ordRes.value : []);
      if (plRes.status === "fulfilled") setPricelists(Array.isArray(plRes.value) ? plRes.value : []);
      if (tmRes.status === "fulfilled") setTeams(Array.isArray(tmRes.value) ? tmRes.value : []);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const loadChatter = useCallback(async (orderId) => {
    try {
      const data = await api.getSalesChatter("order", orderId);
      setChatter(Array.isArray(data) ? data : []);
    } catch {
      setChatter([]);
    }
  }, []);

  const openOrder = (order) => {
    setSelected(order);
    setPrintSpec({ mode: "order", deliveryNote: null, creditNote: null });
    loadChatter(order.id);
  };

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.order_number?.toLowerCase().includes(q) ||
        o.customer_name?.toLowerCase().includes(q) ||
        o.salesperson_name?.toLowerCase().includes(q)
    );
  }, [orders, debouncedSearch]);

  const handleLineProduct = (key, pid) => {
    const prod = products.find((p) => p.id === pid);
    const activePl = pricelists.find((pl) => pl.id === form.pricelist_id);
    const override = activePl?.overrides?.[pid];
    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              product_id: pid,
              unit_price: override != null ? String(override) : prod ? String(prod.sale_price ?? "") : "",
              tax_rate: prod ? String(prod.gst_rate ?? 18) : l.tax_rate,
              discount_pct:
                override == null && activePl ? String(activePl.discount_pct || 0) : l.discount_pct,
            }
          : l
      )
    );
  };

  const handleCreateOrder = async (e) => {
    e.preventDefault();
    if (!form.customer_id) {
      showToast("Please select a customer", "error");
      return;
    }
    const validItems = lines.filter((l) => l.product_id && Number(l.ordered_qty) > 0);
    if (validItems.length === 0) {
      showToast("Add at least one valid product line", "error");
      return;
    }
    setCreating(true);
    try {
      const res = await api.createSalesOrder({
        customer_id: form.customer_id,
        pricelist_id: form.pricelist_id || null,
        team_id: form.team_id || null,
        payment_terms: form.payment_terms,
        validity_date: form.validity_date || null,
        expected_delivery_date: form.expected_delivery_date || null,
        shipping_address: form.shipping_address.trim() || null,
        notes: form.notes.trim() || null,
        items: validItems.map((l) => ({
          product_id: l.product_id,
          ordered_qty: Number(l.ordered_qty),
          unit_price: l.unit_price !== "" ? Number(l.unit_price) : null,
          tax_rate: l.tax_rate !== "" ? Number(l.tax_rate) : null,
          discount_pct: Number(l.discount_pct || 0),
        })),
      });
      showToast(`Created ${res.order_number}`, "success");
      setCreateOpen(false);
      setForm({
        customer_id: "",
        pricelist_id: "",
        team_id: "",
        payment_terms: "immediate",
        validity_date: "",
        expected_delivery_date: "",
        shipping_address: "",
        notes: "",
      });
      setLines([emptyLine()]);
      await loadAll();
      openOrder(res);
    } catch (err) {
      showToast(err.message || "Failed to create sales order", "error");
    } finally {
      setCreating(false);
    }
  };

  const handleState = async (target) => {
    if (!selected) return;
    if (target === "cancelled") {
      const ok = await confirm({
        title: `Cancel ${selected.order_number}?`,
        message: "This will mark the quotation/order as cancelled.",
        confirmLabel: "Cancel Order",
        variant: "danger",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const updated = await api.updateSalesOrderState(selected.id, { status: target });
      setSelected(updated);
      showToast(`Order moved to ${updated.status.replace(/_/g, " ")}`, "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to update state", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const updated = await api.approveSalesOrder(selected.id);
      setSelected(updated);
      showToast(`${updated.order_number} approved & confirmed`, "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Approval failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const openDeliverModal = () => {
    if (!selected) return;
    const map = {};
    selected.items.forEach((it) => {
      const rem = Math.max(0, Number(it.ordered_qty) - Number(it.delivered_qty));
      map[it.product_id] = rem > 0 ? String(rem) : "";
    });
    setDeliverQtyMap(map);
    setDeliverNote("");
    setDeliverOpen(true);
  };

  const handleDeliver = async (e) => {
    e.preventDefault();
    const items = Object.entries(deliverQtyMap)
      .filter(([, q]) => Number(q) > 0)
      .map(([product_id, q]) => ({ product_id, deliver_qty: Number(q) }));
    if (items.length === 0) {
      showToast("Enter at least one quantity to deliver", "error");
      return;
    }
    setBusy(true);
    try {
      const updated = await api.deliverSalesOrder(selected.id, {
        items,
        note: deliverNote.trim() || null,
      });
      setSelected(updated);
      setDeliverOpen(false);
      showToast("Delivery note issued & stock deducted", "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to deliver goods", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvoice = async (mode) => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await api.createInvoiceFromSalesOrder(selected.id, {
        invoice_mode: mode,
        status: "issued",
      });
      setSelected(res.order);
      showToast(`Invoice ${res.invoice_number} created!`, "success");
      loadAll();
      if (onInvoiceCreated) onInvoiceCreated();
    } catch (err) {
      showToast(err.message || "Failed to create invoice", "error");
    } finally {
      setBusy(false);
    }
  };

  const openCnModal = () => {
    if (!selected) return;
    const map = {};
    selected.items.forEach((it) => {
      const ret = Math.max(0, Number(it.delivered_qty) - Number(it.returned_qty));
      map[it.product_id] = ret > 0 ? String(ret) : "";
    });
    setCnQtyMap(map);
    setCnReason("");
    setCnOpen(true);
  };

  const handleCreditNote = async (e) => {
    e.preventDefault();
    const items = Object.entries(cnQtyMap)
      .filter(([, q]) => Number(q) > 0)
      .map(([product_id, q]) => ({ product_id, return_qty: Number(q), reason: cnReason.trim() || null }));
    if (items.length === 0) {
      showToast("Enter at least one quantity to return", "error");
      return;
    }
    setBusy(true);
    try {
      const updated = await api.createSalesCreditNote(selected.id, {
        items,
        reason: cnReason.trim() || null,
      });
      setSelected(updated);
      setCnOpen(false);
      showToast("Credit note issued & stock restored", "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to issue credit note", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePrintDoc = (mode = "order", dn = null, cn = null) => {
    setPrintSpec({ mode, deliveryNote: dn, creditNote: cn });
    window.setTimeout(() => window.print(), 80);
  };

  const handleDownloadPdf = async (mode = "order", dn = null, cn = null) => {
    setPrintSpec({ mode, deliveryNote: dn, creditNote: cn });
    setExportingPdf(true);
    window.setTimeout(async () => {
      try {
        const el = document.getElementById("printable-sales-sheet");
        const docName =
          mode === "delivery" && dn
            ? dn.dn_number
            : mode === "credit_note" && cn
              ? cn.cn_number
              : selected.order_number;
        await downloadElementAsPdf(el, `${sanitizeFilename(docName)}.pdf`);
        showToast(`Downloaded ${docName}.pdf`, "success");
      } catch (err) {
        showToast(err.message || "PDF export failed", "error");
      } finally {
        setExportingPdf(false);
      }
    }, 120);
  };

  const handlePostChatter = async (e) => {
    e.preventDefault();
    if (!selected || !chatterText.trim()) return;
    setPostingChatter(true);
    try {
      const entry = await api.postSalesChatter("order", selected.id, {
        entry_type: chatterType,
        activity_kind: chatterType === "activity" ? activityKind : null,
        due_date: chatterType === "activity" && dueDate ? dueDate : null,
        message: chatterText.trim(),
        attachment:
          chatterType === "attachment" && attachName.trim()
            ? { filename: attachName.trim(), url: attachUrl.trim() || null }
            : null,
      });
      setChatter((prev) => [entry, ...prev]);
      setChatterText("");
      setDueDate("");
      setAttachName("");
      setAttachUrl("");
      showToast("Posted to chatter", "success");
    } catch (err) {
      showToast(err.message || "Failed to post note", "error");
    } finally {
      setPostingChatter(false);
    }
  };

  const shareSummary = selected
    ? `${company?.name || "ZOVA ERP"} — ${selected.order_number}\nCustomer: ${selected.customer_name}\nTotal: ${money(selected.grand_total, selected.currency_code)}\nStatus: ${selected.status}`
    : "";

  const previewTotal = useMemo(() => {
    return lines.reduce((sum, l) => {
      const q = Number(l.ordered_qty) || 0;
      const p = Number(l.unit_price) || 0;
      const d = Number(l.discount_pct) || 0;
      const t = Number(l.tax_rate) || 0;
      const net = q * p * (1 - d / 100);
      return sum + net * (1 + t / 100);
    }, 0);
  }, [lines]);

  return (
    <div className="space-y-4">
      <div className="surface-panel p-3.5">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
          <input
            type="search"
            placeholder="Search by SO number, customer, or salesperson..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field pl-9"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {ORDER_STATUSES.map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize border whitespace-nowrap transition-colors ${
              statusFilter === st
                ? "bg-[#18181b] text-zinc-100 border-zinc-600"
                : "bg-[#111113] text-zinc-400 border-[#27272a] hover:text-zinc-200"
            }`}
          >
            {st.replace(/_/g, " ")}
          </button>
        ))}
      </div>

      {loading ? (
        <ListSkeleton rows={4} />
      ) : filtered.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-2">
          <FileText className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-semibold text-zinc-200">No sales orders yet</p>
          <p className="text-xs text-zinc-500">
            Create a quotation to manage approval rules, delivery notes, invoicing, and credit notes.
          </p>
          {canManageSales && (
            <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary text-xs mx-auto mt-2">
              <Plus className="w-4 h-4" />
              <span>New Quotation</span>
            </button>
          )}
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs min-w-[740px]">
            <thead className="table-head">
              <tr>
                <th className="py-2.5 px-3 text-left">Order #</th>
                <th className="py-2.5 px-3 text-left">Customer</th>
                <th className="py-2.5 px-3 text-left">Salesperson</th>
                <th className="py-2.5 px-3 text-left">Status</th>
                <th className="py-2.5 px-3 text-left">3-Way Match</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((o) => (
                <tr key={o.id} className="table-row cursor-pointer" onClick={() => openOrder(o)}>
                  <td className="py-2.5 px-3 font-mono font-semibold text-zinc-100">
                    {o.order_number}
                  </td>
                  <td className="py-2.5 px-3 text-zinc-200">{o.customer_name}</td>
                  <td className="py-2.5 px-3 text-zinc-400">{o.salesperson_name || "—"}</td>
                  <td className="py-2.5 px-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${STATUS_STYLE[o.status] || STATUS_STYLE.draft}`}>
                      {o.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className={`py-2.5 px-3 capitalize font-medium ${MATCH_STYLE[o.match_status] || "text-zinc-400"}`}>
                    {String(o.match_status || "").replace(/_/g, " ")}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-zinc-100 tabular-nums">
                    {money(o.grand_total, o.currency_code)}
                  </td>
                  <td className="py-2.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => openOrder(o)}
                      className="btn-secondary py-1 px-2.5 text-xs"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Open</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Quotation / Sales Order Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Quotation / Sales Order"
        subtitle="Apply pricelists, discounts, payment terms, and tax rules automatically."
        size="lg"
      >
        <form onSubmit={handleCreateOrder} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="label-text">Customer *</label>
              <select
                required
                value={form.customer_id}
                onChange={(e) => setForm({ ...form, customer_id: e.target.value })}
                className="input-field"
              >
                <option value="">Select customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-text">Payment Terms</label>
              <select
                value={form.payment_terms}
                onChange={(e) => setForm({ ...form, payment_terms: e.target.value })}
                className="input-field"
              >
                <option value="immediate">Immediate</option>
                <option value="net_15">Net 15</option>
                <option value="net_30">Net 30</option>
                <option value="net_60">Net 60</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="label-text">Pricelist</label>
              <select
                value={form.pricelist_id}
                onChange={(e) => setForm({ ...form, pricelist_id: e.target.value })}
                className="input-field text-xs"
              >
                <option value="">Default</option>
                {pricelists.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name} (-{pl.discount_pct}%)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-text">Sales Team</label>
              <select
                value={form.team_id}
                onChange={(e) => setForm({ ...form, team_id: e.target.value })}
                className="input-field text-xs"
              >
                <option value="">None</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-text">Valid Until</label>
              <input
                type="date"
                value={form.validity_date}
                onChange={(e) => setForm({ ...form, validity_date: e.target.value })}
                className="input-field font-mono text-xs"
              />
            </div>
            <div>
              <label className="label-text">Expected Delivery</label>
              <input
                type="date"
                value={form.expected_delivery_date}
                onChange={(e) => setForm({ ...form, expected_delivery_date: e.target.value })}
                className="input-field font-mono text-xs"
              />
            </div>
          </div>

          {/* Line items */}
          <div className="space-y-2 border-t border-[#27272a] pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200">Order Lines</span>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyLine()])}
                className="btn-secondary py-1 px-2.5 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Line</span>
              </button>
            </div>
            <div className="space-y-2">
              {lines.map((l) => (
                <div key={l.key} className="grid grid-cols-12 gap-2 items-end bg-[#09090b] p-2 rounded-md border border-[#27272a]">
                  <div className="col-span-12 sm:col-span-4">
                    <label className="text-[10px] text-zinc-500">Product</label>
                    <select
                      value={l.product_id}
                      onChange={(e) => handleLineProduct(l.key, e.target.value)}
                      className="input-field text-xs"
                    >
                      <option value="">Select...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (Stock: {formatQty(p.stock_qty)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-3 sm:col-span-2">
                    <label className="text-[10px] text-zinc-500">Qty</label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={l.ordered_qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row) => (row.key === l.key ? { ...row, ordered_qty: e.target.value } : row))
                        )
                      }
                      className="input-field font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-2">
                    <label className="text-[10px] text-zinc-500">Price ({sym})</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={l.unit_price}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row) => (row.key === l.key ? { ...row, unit_price: e.target.value } : row))
                        )
                      }
                      className="input-field font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-2">
                    <label className="text-[10px] text-zinc-500">Disc %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={l.discount_pct}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row) => (row.key === l.key ? { ...row, discount_pct: e.target.value } : row))
                        )
                      }
                      className="input-field font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="text-[10px] text-zinc-500">Tax%</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={l.tax_rate}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row) => (row.key === l.key ? { ...row, tax_rate: e.target.value } : row))
                        )
                      }
                      className="input-field font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <button
                      type="button"
                      disabled={lines.length === 1}
                      onClick={() => setLines((prev) => prev.filter((row) => row.key !== l.key))}
                      className="btn-danger py-2 px-2 disabled:opacity-30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label-text">Shipping Address</label>
              <textarea
                rows={2}
                value={form.shipping_address}
                onChange={(e) => setForm({ ...form, shipping_address: e.target.value })}
                className="input-field resize-none text-xs"
                placeholder="Optional delivery address..."
              />
            </div>
            <div>
              <label className="label-text">Notes / Terms</label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="input-field resize-none text-xs"
                placeholder="Quotation notes..."
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#27272a]">
            <div className="text-xs text-zinc-400">
              Estimated Total:{" "}
              <span className="font-mono font-semibold text-sm text-zinc-100 tabular-nums">
                {money(previewTotal)}
              </span>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={creating} className="btn-primary">
                {creating && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Create Quotation</span>
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Detail Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.order_number} — ${selected.customer_name}` : ""}
        subtitle={
          selected
            ? `${selected.payment_terms.replace("_", " ").toUpperCase()} • ${fmtDate(selected.created_at)} • Match: ${String(selected.match_status || "").replace(/_/g, " ")}`
            : ""
        }
        size="lg"
      >
        {selected && (
          <div className="space-y-4">
            {/* Print/PDF/Share Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handlePrintDoc("order")}
                className="btn-secondary text-xs py-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => handleDownloadPdf("order")}
                className="btn-secondary text-xs py-1.5"
              >
                {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>PDF</span>
              </button>
              <a
                href={buildWhatsAppShareUrl(selected.customer_phone, shareSummary)}
                target="_blank"
                rel="noreferrer"
                className="btn-secondary text-xs py-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
                <span>WhatsApp</span>
              </a>
              <a
                href={buildMailtoUrl(selected.customer_email, `${selected.order_number} from ${company?.name || "ZOVA ERP"}`, shareSummary)}
                className="btn-secondary text-xs py-1.5"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Email</span>
              </a>
            </div>

            {/* Workflow Actions & Approval Badge */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[#09090b] border border-[#27272a]">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize border ${STATUS_STYLE[selected.status] || STATUS_STYLE.draft}`}>
                  {selected.status.replace(/_/g, " ")}
                </span>
                {selected.requires_approval && !selected.approved_at && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
                    <ShieldCheck className="w-3 h-3" />
                    <span>Needs {selected.required_approval_role || "admin"} approval</span>
                  </span>
                )}
                {selected.approved_by && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approved by {selected.approved_by}</span>
                  </span>
                )}
              </div>

              {canManageSales && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {selected.status === "draft" && (
                    <button type="button" disabled={busy} onClick={() => handleState("sent")} className="btn-secondary py-1 px-2.5 text-xs">
                      <Send className="w-3.5 h-3.5" />
                      <span>Send Quote</span>
                    </button>
                  )}
                  {["draft", "sent"].includes(selected.status) && (
                    <button type="button" disabled={busy} onClick={() => handleState("confirmed")} className="btn-primary py-1 px-2.5 text-xs">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Confirm SO</span>
                    </button>
                  )}
                  {selected.requires_approval && !selected.approved_at && canManageSettings && (
                    <button type="button" disabled={busy} onClick={handleApprove} className="btn-primary py-1 px-2.5 text-xs">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                  )}
                  {["confirmed", "partially_delivered", "invoiced"].includes(selected.status) && (
                    <button type="button" disabled={busy} onClick={openDeliverModal} className="btn-secondary py-1 px-2.5 text-xs">
                      <PackageCheck className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Deliver (DN)</span>
                    </button>
                  )}
                  {["confirmed", "partially_delivered", "delivered"].includes(selected.status) && (
                    <>
                      <button type="button" disabled={busy} onClick={() => handleCreateInvoice("delivered")} className="btn-primary py-1 px-2.5 text-xs">
                        <span>Invoice Delivered</span>
                      </button>
                      <button type="button" disabled={busy} onClick={() => handleCreateInvoice("ordered")} className="btn-secondary py-1 px-2.5 text-xs">
                        <span>Invoice Ordered</span>
                      </button>
                    </>
                  )}
                  {selected.deliveries?.length > 0 && (
                    <button type="button" disabled={busy} onClick={openCnModal} className="btn-secondary py-1 px-2.5 text-xs">
                      <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                      <span>Credit Note</span>
                    </button>
                  )}
                  {["confirmed", "delivered", "invoiced"].includes(selected.status) && (
                    <button type="button" disabled={busy} onClick={() => handleState("locked")} className="btn-secondary py-1 px-2.5 text-xs">
                      <Lock className="w-3.5 h-3.5" />
                      <span>Lock</span>
                    </button>
                  )}
                  {!["locked", "cancelled"].includes(selected.status) && (
                    <button type="button" disabled={busy} onClick={() => handleState("cancelled")} className="btn-danger py-1 px-2.5 text-xs">
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 3-Way Match Table */}
            <div className="table-shell overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="table-head">
                  <tr>
                    <th className="py-2 px-3 text-left">Item</th>
                    <th className="py-2 px-3 text-right">Ord</th>
                    <th className="py-2 px-3 text-right">Del</th>
                    <th className="py-2 px-3 text-right">Inv</th>
                    <th className="py-2 px-3 text-right">Ret</th>
                    <th className="py-2 px-3 text-right">Disc%</th>
                    <th className="py-2 px-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.items.map((it) => (
                    <tr key={it.product_id} className="table-row">
                      <td className="py-2 px-3 font-medium text-zinc-200">{it.description}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatQty(it.ordered_qty)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-sky-400">{formatQty(it.delivered_qty)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-400">{formatQty(it.invoiced_qty)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-400">{formatQty(it.returned_qty)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{it.discount_pct}%</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-zinc-100">
                        {money(it.line_total, selected.currency_code)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end text-xs">
              <div className="w-64 space-y-1 font-mono tabular-nums">
                <div className="flex justify-between text-zinc-400">
                  <span>Subtotal</span>
                  <span>{money(selected.subtotal, selected.currency_code)}</span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>{tax.taxLabel}</span>
                  <span>{money(selected.tax_total, selected.currency_code)}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-zinc-100 pt-1 border-t border-[#27272a]">
                  <span>Grand Total</span>
                  <span>{money(selected.grand_total, selected.currency_code)}</span>
                </div>
              </div>
            </div>

            {/* Deliveries & Credit Notes */}
            {(selected.deliveries?.length > 0 || selected.credit_notes?.length > 0 || selected.linked_invoice_numbers?.length > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {selected.deliveries?.length > 0 && (
                  <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3 space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      Delivery Notes
                    </div>
                    {selected.deliveries.map((dn) => (
                      <div key={dn.dn_number} className="flex items-center justify-between text-xs">
                        <span className="font-mono text-sky-400">{dn.dn_number}</span>
                        <div className="flex gap-1">
                          <button type="button" onClick={() => handlePrintDoc("delivery", dn)} className="btn-secondary py-0.5 px-2 text-[11px]">
                            Print
                          </button>
                          <button type="button" onClick={() => handleDownloadPdf("delivery", dn)} className="btn-secondary py-0.5 px-2 text-[11px]">
                            PDF
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {selected.credit_notes?.length > 0 && (
                  <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3 space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      Credit Notes
                    </div>
                    {selected.credit_notes.map((cn) => (
                      <div key={cn.cn_number} className="flex items-center justify-between text-xs">
                        <span className="font-mono text-amber-400">
                          {cn.cn_number} ({money(cn.total_amount, selected.currency_code)})
                        </span>
                        <div className="flex gap-1">
                          <button type="button" onClick={() => handlePrintDoc("credit_note", null, cn)} className="btn-secondary py-0.5 px-2 text-[11px]">
                            Print
                          </button>
                          <button type="button" onClick={() => handleDownloadPdf("credit_note", null, cn)} className="btn-secondary py-0.5 px-2 text-[11px]">
                            PDF
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {selected.linked_invoice_numbers?.length > 0 && (
                  <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3 sm:col-span-2 text-xs">
                    <span className="text-zinc-400 font-semibold mr-2">Linked Invoices:</span>
                    {selected.linked_invoice_numbers.map((n) => (
                      <span key={n} className="font-mono text-emerald-400 mr-2">
                        {n}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Chatter & Activities */}
            <div className="border-t border-[#27272a] pt-3 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Chatter & Scheduled Activities</span>
              </div>
              {canManageSales && (
                <form onSubmit={handlePostChatter} className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={chatterType}
                      onChange={(e) => setChatterType(e.target.value)}
                      className="input-field w-auto text-xs"
                    >
                      <option value="note">Internal Note</option>
                      <option value="activity">Schedule Activity</option>
                      <option value="attachment">Attachment Ref</option>
                    </select>
                    {chatterType === "activity" && (
                      <>
                        <select
                          value={activityKind}
                          onChange={(e) => setActivityKind(e.target.value)}
                          className="input-field w-auto text-xs"
                        >
                          <option value="call">Call</option>
                          <option value="email">Email</option>
                          <option value="meeting">Meeting</option>
                          <option value="followup">Follow-up</option>
                        </select>
                        <input
                          type="date"
                          value={dueDate}
                          onChange={(e) => setDueDate(e.target.value)}
                          className="input-field w-auto text-xs font-mono"
                        />
                      </>
                    )}
                    {chatterType === "attachment" && (
                      <>
                        <input
                          type="text"
                          placeholder="Filename"
                          value={attachName}
                          onChange={(e) => setAttachName(e.target.value)}
                          className="input-field w-36 text-xs"
                        />
                        <input
                          type="url"
                          placeholder="URL (optional)"
                          value={attachUrl}
                          onChange={(e) => setAttachUrl(e.target.value)}
                          className="input-field flex-1 text-xs"
                        />
                      </>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Write a note, follow-up, or attachment comment..."
                      value={chatterText}
                      onChange={(e) => setChatterText(e.target.value)}
                      className="input-field flex-1 text-xs"
                    />
                    <button type="submit" disabled={postingChatter} className="btn-primary text-xs px-3">
                      {postingChatter ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Post"}
                    </button>
                  </div>
                </form>
              )}
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {chatter.map((c) => (
                  <div key={c.id} className="text-xs rounded-md bg-[#09090b] border border-[#27272a] p-2.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span className="font-semibold text-zinc-300">
                        {c.author_name || "Team"} •{" "}
                        <span className="uppercase">{c.activity_kind || c.entry_type}</span>
                        {c.due_date ? ` (Due ${c.due_date})` : ""}
                      </span>
                      <span className="font-mono">{fmtDate(c.created_at)}</span>
                    </div>
                    <p className="text-zinc-200 mt-1">{c.message}</p>
                    {c.attachment?.filename && (
                      <div className="flex items-center gap-1 mt-1 text-[11px] text-sky-400">
                        <Paperclip className="w-3 h-3" />
                        {c.attachment.url ? (
                          <a href={c.attachment.url} target="_blank" rel="noreferrer" className="underline">
                            {c.attachment.filename}
                          </a>
                        ) : (
                          <span>{c.attachment.filename}</span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {chatter.length === 0 && (
                  <p className="text-[11px] text-zinc-500">No chatter entries yet.</p>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Deliver Goods (DN) Modal */}
      <Modal
        open={deliverOpen}
        onClose={() => setDeliverOpen(false)}
        title="Deliver Goods (Delivery Note)"
        subtitle="Deduct stock and issue a timestamped DN-S delivery note."
      >
        <form onSubmit={handleDeliver} className="space-y-3">
          {selected?.items.map((it) => {
            const rem = Math.max(0, Number(it.ordered_qty) - Number(it.delivered_qty));
            return (
              <div key={it.product_id} className="flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-zinc-200 truncate">{it.description}</div>
                  <div className="text-[11px] text-zinc-500">Remaining: {formatQty(rem)}</div>
                </div>
                <input
                  type="number"
                  min="0"
                  max={rem}
                  step="0.01"
                  value={deliverQtyMap[it.product_id] ?? ""}
                  onChange={(e) =>
                    setDeliverQtyMap({ ...deliverQtyMap, [it.product_id]: e.target.value })
                  }
                  className="input-field w-24 font-mono tabular-nums text-xs"
                />
              </div>
            );
          })}
          <div>
            <label className="label-text">Dispatch / Lot Note</label>
            <input
              type="text"
              placeholder="Carrier, tracking #, or batch info"
              value={deliverNote}
              onChange={(e) => setDeliverNote(e.target.value)}
              className="input-field text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setDeliverOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="btn-primary">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Issue Delivery Note</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Credit Note Modal */}
      <Modal
        open={cnOpen}
        onClose={() => setCnOpen(false)}
        title="Customer Return / Credit Note"
        subtitle="Restore returned inventory and issue a CN credit note."
      >
        <form onSubmit={handleCreditNote} className="space-y-3">
          {selected?.items.map((it) => {
            const maxRet = Math.max(0, Number(it.delivered_qty) - Number(it.returned_qty));
            return (
              <div key={it.product_id} className="flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-zinc-200 truncate">{it.description}</div>
                  <div className="text-[11px] text-zinc-500">Returnable: {formatQty(maxRet)}</div>
                </div>
                <input
                  type="number"
                  min="0"
                  max={maxRet}
                  step="0.01"
                  value={cnQtyMap[it.product_id] ?? ""}
                  onChange={(e) => setCnQtyMap({ ...cnQtyMap, [it.product_id]: e.target.value })}
                  className="input-field w-24 font-mono tabular-nums text-xs"
                />
              </div>
            );
          })}
          <div>
            <label className="label-text">Reason</label>
            <input
              type="text"
              placeholder="Damaged in transit, customer return..."
              value={cnReason}
              onChange={(e) => setCnReason(e.target.value)}
              className="input-field text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
            <button type="button" onClick={() => setCnOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="btn-primary">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Issue Credit Note</span>
            </button>
          </div>
        </form>
      </Modal>

      <PrintableSalesOrder
        order={selected}
        company={company}
        mode={printSpec.mode}
        deliveryNote={printSpec.deliveryNote}
        creditNote={printSpec.creditNote}
      />
    </div>
  );
}
