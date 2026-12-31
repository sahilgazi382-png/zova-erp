import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Loader2,
  Plus,
  Printer,
  Search,
  Send,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmModal";
import { Modal } from "../components/Modal";
import { ListSkeleton } from "../components/Skeleton";
import { PrintableInvoice } from "../components/PrintableInvoice";
import { QuotationsTab } from "../components/QuotationsTab";
import { InvoiceStatusBadge } from "../components/StatusBadge";
import { GST_RATES, INDIAN_STATES } from "../constants/indianStates";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import {
  calculateInvoicePreview,
  formatDate,
  formatINR,
  formatQty,
} from "../utils/format";

const STATUS_FILTERS = ["all", "draft", "issued", "paid", "cancelled"];
const PAYMENT_MODES = [
  { value: "upi", label: "UPI" },
  { value: "cash", label: "Cash" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "card", label: "Card" },
  { value: "cheque", label: "Cheque" },
];

function makeEmptyLine() {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    product_id: "",
    qty: "1",
    unit_price: "",
    gst_rate: "18",
  };
}

export function InvoicesPage() {
  const { company, isAdmin } = useAuth();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState(
    searchParams.get("tab") === "quotations" ? "quotations" : "invoices"
  );
  const [quoteCreateOpen, setQuoteCreateOpen] = useState(false);

  const [invoices, setInvoices] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [statusFilter, setStatusFilter] = useState(() => {
    const paramStatus = searchParams.get("status");
    return paramStatus && STATUS_FILTERS.includes(paramStatus) ? paramStatus : "all";
  });
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const debouncedInvoiceSearch = useDebouncedValue(invoiceSearch, 280);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([makeEmptyLine()]);
  const [submitting, setSubmitting] = useState(false);

  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);

  // Payment tracking state
  const [paymentInfo, setPaymentInfo] = useState(null);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState("upi");
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [recordingPay, setRecordingPay] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [invData, custData, prodData] = await Promise.all([
        api.listInvoices(statusFilter !== "all" ? { status: statusFilter } : undefined),
        api.listCustomers(),
        api.listProducts(),
      ]);
      setInvoices(Array.isArray(invData) ? invData : []);
      setCustomers(Array.isArray(custData) ? custData : []);
      setProducts(Array.isArray(prodData) ? prodData : []);
    } catch (err) {
      showToast(err.message || "Failed to load invoices", "error");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openCreateModal = useCallback(() => {
    setCustomerId("");
    setPlaceOfSupply("");
    setNotes("");
    setLines([makeEmptyLine()]);
    setCreateOpen(true);
  }, []);

  useEffect(() => {
    const paramStatus = searchParams.get("status");
    if (searchParams.get("new") === "1" && isAdmin) {
      openCreateModal();
      setSearchParams({}, { replace: true });
    } else if (paramStatus && STATUS_FILTERS.includes(paramStatus)) {
      setActiveTab("invoices");
      setStatusFilter(paramStatus);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, isAdmin, openCreateModal, setSearchParams]);

  const customerMap = useMemo(
    () => Object.fromEntries(customers.map((c) => [c.id, c])),
    [customers]
  );
  const productMap = useMemo(
    () => Object.fromEntries(products.map((p) => [p.id, p])),
    [products]
  );

  const filteredInvoices = useMemo(() => {
    const q = debouncedInvoiceSearch.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter((inv) => {
      const custName = (customerMap[inv.customer_id]?.name || "").toLowerCase();
      return (
        String(inv.invoice_number || "").toLowerCase().includes(q) ||
        custName.includes(q) ||
        String(inv.place_of_supply || "").toLowerCase().includes(q)
      );
    });
  }, [invoices, debouncedInvoiceSearch, customerMap]);

  const handleCustomerChange = (nextId) => {
    setCustomerId(nextId);
    const cust = customerMap[nextId];
    setPlaceOfSupply(cust?.state_code || "");
  };

  const handleLineProductChange = (lineKey, nextProductId) => {
    const prod = productMap[nextProductId];
    setLines((prev) =>
      prev.map((line) =>
        line.key === lineKey
          ? {
              ...line,
              product_id: nextProductId,
              unit_price: prod ? String(prod.sale_price) : line.unit_price,
              gst_rate: prod ? String(Number(prod.gst_rate)) : line.gst_rate,
            }
          : line
      )
    );
  };

  const handleLineFieldChange = (lineKey, field, value) => {
    setLines((prev) =>
      prev.map((line) => (line.key === lineKey ? { ...line, [field]: value } : line))
    );
  };

  const addLine = () => setLines((prev) => [...prev, makeEmptyLine()]);
  const removeLine = (lineKey) =>
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== lineKey) : prev));

  const effectiveSupplyState =
    placeOfSupply || customerMap[customerId]?.state_code || "";

  const preview = useMemo(
    () =>
      calculateInvoicePreview({
        items: lines,
        companyStateCode: company?.state_code,
        supplyStateCode: effectiveSupplyState,
      }),
    [lines, company?.state_code, effectiveSupplyState]
  );

  const handleCreateInvoice = async (targetStatus) => {
    if (!customerId) {
      showToast("Please select a customer", "error");
      return;
    }
    const validItems = lines.filter((l) => l.product_id && Number(l.qty) > 0);
    if (validItems.length === 0) {
      showToast("Add at least one product line item with quantity > 0", "error");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        customer_id: customerId,
        status: targetStatus,
        place_of_supply: effectiveSupplyState || null,
        notes: notes.trim() || null,
        items: validItems.map((line) => ({
          product_id: line.product_id,
          qty: Number(line.qty),
          unit_price: line.unit_price !== "" ? Number(line.unit_price) : undefined,
          gst_rate: Number(line.gst_rate),
        })),
      };

      const created = await api.createInvoice(payload);
      showToast(
        `Invoice ${created.invoice_number} ${
          targetStatus === "issued" ? "issued" : "saved as draft"
        }`,
        "success"
      );
      setCreateOpen(false);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to create invoice", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (invoice, nextStatus) => {
    if (nextStatus === "cancelled") {
      const ok = await confirm({
        title: `Cancel invoice ${invoice.invoice_number}?`,
        message:
          invoice.status === "issued"
            ? "Product stock deducted for this invoice will be restored to inventory."
            : "This draft invoice will be marked as cancelled.",
        confirmLabel: "Cancel Invoice",
        variant: "danger",
      });
      if (!ok) return;
    }
    setUpdatingId(invoice.id);
    try {
      const updated = await api.updateInvoiceStatus(invoice.id, nextStatus);
      showToast(`Invoice ${updated.invoice_number} marked as ${nextStatus}`, "success");
      if (selectedInvoice?.id === invoice.id) {
        setSelectedInvoice(updated);
      }
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to update status", "error");
    } finally {
      setUpdatingId(null);
    }
  };

  const openDetailModal = async (invoice) => {
    setDetailLoading(true);
    setSelectedInvoice(invoice);
    setPaymentInfo(null);
    try {
      const [full, payData] = await Promise.all([
        api.getInvoice(invoice.id),
        api.listPayments({ invoice_id: invoice.id }),
      ]);
      setSelectedInvoice(full);
      setPaymentInfo(payData);
    } catch (err) {
      showToast(err.message || "Failed to load invoice details", "error");
    } finally {
      setDetailLoading(false);
    }
  };

  const openRecordPaymentModal = () => {
    if (!selectedInvoice) return;
    const remaining =
      paymentInfo?.remaining_balance ?? Number(selectedInvoice.grand_total || 0);
    setPayAmount(remaining > 0 ? remaining.toFixed(2) : "");
    setPayMode("upi");
    setPayDate(new Date().toISOString().slice(0, 10));
    setPayRef("");
    setPayNotes("");
    setPaymentModalOpen(true);
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!selectedInvoice) return;
    setRecordingPay(true);
    try {
      const result = await api.recordPayment({
        invoice_id: selectedInvoice.id,
        amount: Number(payAmount),
        mode: payMode,
        payment_date: payDate || undefined,
        reference: payRef.trim() || null,
        notes: payNotes.trim() || null,
      });
      showToast(
        result.invoice_status === "paid"
          ? `Payment recorded — ${selectedInvoice.invoice_number} is now PAID!`
          : `Payment of ${formatINR(payAmount)} recorded`,
        "success"
      );
      setPaymentModalOpen(false);
      setSelectedInvoice((prev) =>
        prev ? { ...prev, status: result.invoice_status } : prev
      );
      const refreshedPay = await api.listPayments({ invoice_id: selectedInvoice.id });
      setPaymentInfo(refreshedPay);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to record payment", "error");
    } finally {
      setRecordingPay(false);
    }
  };

  useEffect(() => {
    const clearPrintMode = () => {
      document.body.classList.remove("printing-invoice");
    };
    window.addEventListener("afterprint", clearPrintMode);
    return () => {
      window.removeEventListener("afterprint", clearPrintMode);
      clearPrintMode();
    };
  }, []);

  const handlePrintInvoice = () => {
    if (!selectedInvoice || detailLoading) return;
    document.body.classList.add("printing-invoice");
    // Wait one frame so portal DOM and print styles apply cleanly before print dialog opens.
    requestAnimationFrame(() => {
      window.print();
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-50">
            Sales &amp; Billing
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            GST invoices, payment tracking, printable A4 tax PDFs, and convertible quotations.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            id={activeTab === "invoices" ? "new-invoice-btn" : "new-quotation-btn"}
            onClick={() =>
              activeTab === "invoices" ? openCreateModal() : setQuoteCreateOpen(true)
            }
            className="btn-primary self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>{activeTab === "invoices" ? "Create Invoice" : "New Quotation"}</span>
          </button>
        )}
      </div>

      {/* Section Tabs */}
      <div className="grid grid-cols-2 sm:inline-grid gap-1 p-1 rounded-xl bg-obsidian-950/80 border border-slate-800/80">
        <button
          type="button"
          onClick={() => setActiveTab("invoices")}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-all ${
            activeTab === "invoices"
              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
              : "text-slate-400 hover:text-slate-200 border border-transparent"
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>Invoices ({invoices.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("quotations")}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-all ${
            activeTab === "quotations"
              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
              : "text-slate-400 hover:text-slate-200 border border-transparent"
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>Quotations</span>
        </button>
      </div>

      {activeTab === "quotations" ? (
        <QuotationsTab
          customers={customers}
          products={products}
          customerMap={customerMap}
          productMap={productMap}
          createOpen={quoteCreateOpen}
          setCreateOpen={setQuoteCreateOpen}
          onConverted={() => {
            setActiveTab("invoices");
            loadAll();
          }}
        />
      ) : (
        <>
          {/* Search Bar */}
          <div className="glass-panel p-3.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                id="invoice-search-input"
                placeholder="Search by invoice #, customer name, or place of supply..."
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                className="input-field pl-10"
              />
            </div>
          </div>

          {/* Status Filter Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold capitalize border whitespace-nowrap transition-colors ${
                  statusFilter === st
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                    : "bg-obsidian-900/70 text-slate-400 border-slate-700/50 hover:text-slate-200"
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {/* List */}
      {loading ? (
        <ListSkeleton count={4} />
      ) : filteredInvoices.length === 0 ? (
        <div className="glass-panel p-10 text-center space-y-3">
          <FileText className="w-9 h-9 text-slate-600 mx-auto" />
          <div>
            <p className="text-sm font-semibold text-slate-200">No invoices found</p>
            <p className="text-xs text-slate-500 mt-1">
              {invoiceSearch || statusFilter !== "all"
                ? "Try clearing your search or status filter."
                : "Create your first GST sales invoice to get started."}
            </p>
          </div>
          {invoiceSearch || statusFilter !== "all" ? (
            <button
              type="button"
              onClick={() => {
                setInvoiceSearch("");
                setStatusFilter("all");
              }}
              className="btn-secondary min-h-[42px] text-xs mx-auto"
            >
              Clear filters
            </button>
          ) : (
            isAdmin && (
              <button
                type="button"
                onClick={openCreateModal}
                className="btn-primary min-h-[42px] text-xs mx-auto"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Invoice</span>
              </button>
            )
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredInvoices.map((inv) => {
            const cust = customerMap[inv.customer_id];
            const isInter = Number(inv.igst_total) > 0;
            const busy = updatingId === inv.id;

            return (
              <div
                key={inv.id}
                className="glass-panel p-4 flex flex-col gap-3.5 hover:border-slate-600/60 transition-colors"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold text-slate-100">
                        {inv.invoice_number}
                      </span>
                      <InvoiceStatusBadge status={inv.status} />
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-800/80 text-slate-300 border border-slate-700/60">
                        {isInter ? "IGST" : "CGST + SGST"}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-1.5">
                      <span className="text-slate-200 font-medium">
                        {cust?.name || "Customer"}
                      </span>{" "}
                      • {formatDate(inv.invoice_date)}
                      {inv.place_of_supply && (
                        <span className="font-mono"> • POS {inv.place_of_supply}</span>
                      )}
                    </div>
                  </div>

                  <div className="sm:text-right shrink-0">
                    <div className="font-mono text-lg font-extrabold text-emerald-300 tabular-nums">
                      {formatINR(inv.grand_total)}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      Taxable {formatINR(inv.subtotal)}
                    </div>
                  </div>
                </div>

                {/* Action row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800/70">
                  <button
                    type="button"
                    onClick={() => openDetailModal(inv)}
                    className="btn-secondary py-1.5 px-3 text-xs"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View Items</span>
                  </button>

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2">
                      {inv.status === "draft" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStatusChange(inv, "issued")}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 px-3 py-1.5 text-xs font-semibold text-sky-300 transition-colors disabled:opacity-50"
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>Issue</span>
                        </button>
                      )}
                      {inv.status === "issued" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStatusChange(inv, "paid")}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors disabled:opacity-50"
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>Mark Paid</span>
                        </button>
                      )}
                      {(inv.status === "draft" || inv.status === "issued") && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStatusChange(inv, "cancelled")}
                          className="btn-danger py-1.5 px-3 text-xs"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Create GST Invoice Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create GST Sales Invoice"
        subtitle={
          company?.state_code
            ? `Company State: ${company.state_code} — matching state splits CGST/SGST, different state applies IGST.`
            : "Set company & customer state codes for IGST; otherwise defaults to CGST + SGST."
        }
        size="xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="inv-customer" className="label-text">
                Customer *
              </label>
              <select
                id="inv-customer"
                value={customerId}
                onChange={(e) => handleCustomerChange(e.target.value)}
                className="input-field"
              >
                <option value="">Select customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.state_code ? `(State ${c.state_code})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="inv-pos" className="label-text">
                Place of Supply
              </label>
              <select
                id="inv-pos"
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
                className="input-field"
              >
                <option value="">Auto (customer state)</option>
                {INDIAN_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Line Items */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="label-text mb-0">Line Items</span>
              <button
                type="button"
                onClick={addLine}
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Item</span>
              </button>
            </div>

            {lines.map((line, index) => {
              const linePreview = preview.lines[index] || { line_total: 0 };
              const prod = productMap[line.product_id];
              return (
                <div
                  key={line.key}
                  className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-3 space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Product line ${index + 1}`}
                      value={line.product_id}
                      onChange={(e) => handleLineProductChange(line.key, e.target.value)}
                      className="input-field py-2 text-xs flex-1"
                    >
                      <option value="">Select product...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {formatINR(p.sale_price)} (Stock: {formatQty(p.stock_qty)})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeLine(line.key)}
                      disabled={lines.length === 1}
                      className="p-2 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 disabled:opacity-30 transition-colors"
                      aria-label="Remove line item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-slate-500 block mb-1">
                        Qty {prod ? `(${prod.unit})` : ""}
                      </span>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={line.qty}
                        onChange={(e) => handleLineFieldChange(line.key, "qty", e.target.value)}
                        className="input-field py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-slate-500 block mb-1">
                        Price (₹)
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.unit_price}
                        onChange={(e) =>
                          handleLineFieldChange(line.key, "unit_price", e.target.value)
                        }
                        placeholder="0.00"
                        className="input-field py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-slate-500 block mb-1">
                        GST %
                      </span>
                      <select
                        value={line.gst_rate}
                        onChange={(e) =>
                          handleLineFieldChange(line.key, "gst_rate", e.target.value)
                        }
                        className="input-field py-1.5 text-xs font-mono"
                      >
                        {GST_RATES.map((r) => (
                          <option key={r} value={String(r)}>
                            {r}%
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 pt-1">
                    <span>
                      Taxable: {formatINR(linePreview.taxable_amount || 0)}
                    </span>
                    <span className="text-slate-200 font-semibold">
                      Line: {formatINR(linePreview.line_total || 0)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div>
            <label htmlFor="inv-notes" className="label-text">
              Notes (Optional)
            </label>
            <textarea
              id="inv-notes"
              rows={2}
              placeholder="Payment terms, PO reference, delivery notes..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="input-field resize-none text-xs"
            />
          </div>

          {/* Live GST Tax Preview */}
          <div className="rounded-xl bg-emerald-500/8 border border-emerald-500/25 p-4 space-y-1.5 font-mono text-xs">
            <div className="flex items-center justify-between mb-2">
              <span className="font-sans text-xs font-bold uppercase tracking-wider text-emerald-300">
                Live Tax Summary
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-200 border border-emerald-500/30 text-[11px]">
                {preview.isInterState ? "Inter-State (IGST)" : "Intra-State (CGST + SGST)"}
              </span>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Subtotal (Taxable)</span>
              <span className="tabular-nums">{formatINR(preview.subtotal)}</span>
            </div>
            {preview.isInterState ? (
              <div className="flex justify-between text-slate-300">
                <span>IGST</span>
                <span className="tabular-nums">{formatINR(preview.igstTotal)}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between text-slate-300">
                  <span>CGST</span>
                  <span className="tabular-nums">{formatINR(preview.cgstTotal)}</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>SGST</span>
                  <span className="tabular-nums">{formatINR(preview.sgstTotal)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between text-sm font-bold text-slate-50 pt-2 mt-1 border-t border-emerald-500/25">
              <span>Grand Total</span>
              <span className="tabular-nums text-emerald-300">
                {formatINR(preview.grandTotal)}
              </span>
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="btn-secondary min-h-[42px]"
              disabled={submitting}
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => handleCreateInvoice("draft")}
              disabled={submitting}
              className="btn-secondary min-h-[42px] border-slate-600/70"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save as Draft</span>
            </button>
            <button
              type="button"
              onClick={() => handleCreateInvoice("issued")}
              disabled={submitting}
              className="btn-primary min-h-[42px]"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>{submitting ? "Saving..." : "Issue Invoice"}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Invoice Detail Modal */}
      <Modal
        open={Boolean(selectedInvoice)}
        onClose={() => setSelectedInvoice(null)}
        title={selectedInvoice ? selectedInvoice.invoice_number : "Invoice"}
        subtitle={
          selectedInvoice
            ? `${customerMap[selectedInvoice.customer_id]?.name || "Customer"} • ${formatDate(
                selectedInvoice.invoice_date
              )}`
            : ""
        }
        size="lg"
      >
        {selectedInvoice && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <InvoiceStatusBadge status={selectedInvoice.status} />
              <span className="text-xs font-mono text-slate-400">
                {selectedInvoice.place_of_supply
                  ? `Place of Supply: ${selectedInvoice.place_of_supply}`
                  : "Intra-state GST"}
              </span>
            </div>

            {detailLoading ? (
              <ListSkeleton count={2} />
            ) : (
              <div className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 divide-y divide-slate-800/70">
                {(selectedInvoice.items || []).map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-100">{item.description}</div>
                      <div className="font-mono text-slate-400 mt-1">
                        {formatQty(item.qty)} × {formatINR(item.unit_price)} • GST{" "}
                        {Number(item.gst_rate)}%
                        {item.hsn_code ? ` • HSN ${item.hsn_code}` : ""}
                      </div>
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <div className="font-bold text-slate-100 tabular-nums">
                        {formatINR(item.line_total)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {Number(item.igst_amount) > 0
                          ? `IGST ${formatINR(item.igst_amount)}`
                          : `C ${formatINR(item.cgst_amount)} + S ${formatINR(
                              item.sgst_amount
                            )}`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-xl bg-obsidian-950/60 border border-slate-800/80 p-3.5 font-mono text-xs space-y-1.5">
              <div className="flex justify-between text-slate-300">
                <span>Subtotal</span>
                <span>{formatINR(selectedInvoice.subtotal)}</span>
              </div>
              {Number(selectedInvoice.igst_total) > 0 ? (
                <div className="flex justify-between text-slate-300">
                  <span>IGST</span>
                  <span>{formatINR(selectedInvoice.igst_total)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-slate-300">
                    <span>CGST</span>
                    <span>{formatINR(selectedInvoice.cgst_total)}</span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>SGST</span>
                    <span>{formatINR(selectedInvoice.sgst_total)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between text-sm font-bold text-emerald-300 pt-2 border-t border-slate-800">
                <span>Grand Total</span>
                <span>{formatINR(selectedInvoice.grand_total)}</span>
              </div>
            </div>

            {/* Payments Summary & History */}
            {(selectedInvoice.status === "issued" || selectedInvoice.status === "paid") && (
              <div className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                      Payments
                    </div>
                    <div className="text-xs font-mono text-slate-400 mt-0.5">
                      Paid:{" "}
                      <span className="text-emerald-300 font-semibold">
                        {formatINR(paymentInfo?.total_paid ?? 0)}
                      </span>{" "}
                      • Balance Due:{" "}
                      <span className="text-amber-300 font-semibold">
                        {formatINR(
                          paymentInfo?.remaining_balance ??
                            Math.max(Number(selectedInvoice.grand_total) - (paymentInfo?.total_paid ?? 0), 0)
                        )}
                      </span>
                    </div>
                  </div>
                  {isAdmin &&
                    selectedInvoice.status === "issued" &&
                    (paymentInfo?.remaining_balance ?? Number(selectedInvoice.grand_total)) > 0 && (
                      <button
                        type="button"
                        id="open-record-payment-btn"
                        onClick={openRecordPaymentModal}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors"
                      >
                        <IndianRupee className="w-3.5 h-3.5" />
                        <span>Record Payment</span>
                      </button>
                    )}
                </div>

                {(paymentInfo?.payments || []).length > 0 && (
                  <div className="divide-y divide-slate-800/70 border-t border-slate-800/70 pt-2">
                    {paymentInfo.payments.map((pay) => (
                      <div
                        key={pay.id}
                        className="py-1.5 flex items-center justify-between gap-2 text-xs font-mono"
                      >
                        <div className="text-slate-300">
                          <span className="uppercase text-sky-300 font-semibold">
                            {String(pay.mode).replace("_", " ")}
                          </span>{" "}
                          • {formatDate(pay.payment_date)}
                          {pay.reference && (
                            <span className="text-slate-500"> • Ref: {pay.reference}</span>
                          )}
                        </div>
                        <span className="font-bold text-emerald-300 tabular-nums">
                          {formatINR(pay.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {selectedInvoice.notes && (
              <p className="text-xs text-slate-400 bg-obsidian-950/50 rounded-xl p-3 border border-slate-800/70">
                {selectedInvoice.notes}
              </p>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-3 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => setSelectedInvoice(null)}
                className="btn-secondary"
              >
                Close
              </button>
              <button
                type="button"
                id="print-invoice-btn"
                onClick={handlePrintInvoice}
                disabled={detailLoading || !selectedInvoice.items}
                className="btn-primary"
              >
                <Printer className="w-4 h-4" />
                <span>Print / Save PDF</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Record Payment Modal */}
      <Modal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title="Record Payment"
        subtitle={
          selectedInvoice
            ? `${selectedInvoice.invoice_number} • Balance Due: ${formatINR(
                paymentInfo?.remaining_balance ?? selectedInvoice.grand_total
              )}`
            : ""
        }
      >
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pay-amount" className="label-text">
                Amount Received (₹) *
              </label>
              <input
                id="pay-amount"
                type="number"
                step="0.01"
                min="0.01"
                max={paymentInfo?.remaining_balance ?? selectedInvoice?.grand_total ?? undefined}
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="input-field font-mono"
              />
            </div>
            <div>
              <label htmlFor="pay-date" className="label-text">
                Payment Date
              </label>
              <input
                id="pay-date"
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="input-field font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pay-mode" className="label-text">
                Payment Mode
              </label>
              <select
                id="pay-mode"
                value={payMode}
                onChange={(e) => setPayMode(e.target.value)}
                className="input-field"
              >
                {PAYMENT_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="pay-ref" className="label-text">
                Reference / UTR (Optional)
              </label>
              <input
                id="pay-ref"
                type="text"
                placeholder="e.g. UPI/TXN12345"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                className="input-field font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="pay-notes" className="label-text">
              Notes (Optional)
            </label>
            <textarea
              id="pay-notes"
              rows={2}
              placeholder="Partial payment, bank details..."
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="input-field resize-none text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setPaymentModalOpen(false)}
              className="btn-secondary min-h-[42px]"
            >
              Cancel
            </button>
            <button type="submit" disabled={recordingPay} className="btn-primary min-h-[42px]">
              {recordingPay && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{recordingPay ? "Saving..." : "Save Payment"}</span>
            </button>
          </div>
        </form>
      </Modal>

      <PrintableInvoice
        invoice={selectedInvoice}
        company={company}
        customer={selectedInvoice ? customerMap[selectedInvoice.customer_id] : null}
      />
    </div>
  );
}
