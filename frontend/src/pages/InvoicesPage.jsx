import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Loader2,
  Mail,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShoppingBag,
  Tag,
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
import { SalesOrdersTab } from "../components/SalesOrdersTab";
import { SalesPricelistsTab } from "../components/SalesPricelistsTab";
import { RecurringSalesTab } from "../components/RecurringSalesTab";
import { SalesAnalyticsTab } from "../components/SalesAnalyticsTab";
import { InvoiceStatusBadge } from "../components/StatusBadge";
import { PageHeader } from "../components/PageHeader";
import { GST_RATES, INDIAN_STATES } from "../constants/indianStates";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import {
  calculateInvoicePreview,
  formatCurrency,
  formatDate,
  formatQty,
  getCurrencySymbol,
  getTaxLabels,
} from "../utils/format";
import {
  buildMailtoUrl,
  buildWhatsAppShareUrl,
  canUseNativeShare,
  downloadElementAsPdf,
  sanitizeFilename,
} from "../utils/pdfExport";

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
  const { company, canManageSales: isAdmin } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get("tab");
    if (["orders", "invoices", "quotations", "pricelists", "recurring", "analytics"].includes(t)) {
      return t;
    }
    return "invoices";
  });
  const [quoteCreateOpen, setQuoteCreateOpen] = useState(false);
  const [orderCreateOpen, setOrderCreateOpen] = useState(false);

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
  const [refsLoading, setRefsLoading] = useState(false);
  const [refsError, setRefsError] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([makeEmptyLine()]);
  const [submitting, setSubmitting] = useState(false);

  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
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

  const refreshReferenceData = useCallback(async () => {
    setRefsLoading(true);
    setRefsError("");
    try {
      const [custRes, prodRes] = await Promise.allSettled([
        api.listCustomers(),
        api.listProducts(),
      ]);
      const errors = [];
      if (custRes.status === "fulfilled") {
        setCustomers(Array.isArray(custRes.value) ? custRes.value : []);
      } else {
        errors.push(custRes.reason?.message || "Failed to load customers");
      }
      if (prodRes.status === "fulfilled") {
        setProducts(Array.isArray(prodRes.value) ? prodRes.value : []);
      } else {
        errors.push(prodRes.reason?.message || "Failed to load products");
      }
      if (errors.length > 0) {
        setRefsError(errors.join(" • "));
      }
    } finally {
      setRefsLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    const invParams = statusFilter !== "all" ? { status: statusFilter } : undefined;
    const cachedInv = api.peekCache("/invoices", invParams);
    const cachedCust = api.peekCache("/customers");
    const cachedProd = api.peekCache("/products");
    if (Array.isArray(cachedInv)) setInvoices(cachedInv);
    if (Array.isArray(cachedCust)) setCustomers(cachedCust);
    if (Array.isArray(cachedProd)) setProducts(cachedProd);

    const hasCache = cachedInv !== undefined;
    if (!hasCache) setLoading(true);
    if (cachedCust === undefined || cachedProd === undefined) setRefsLoading(true);
    setRefsError("");
    try {
      const [invRes, custRes, prodRes] = await Promise.allSettled([
        api.listInvoices(invParams),
        api.listCustomers(),
        api.listProducts(),
      ]);
      if (invRes.status === "fulfilled") {
        setInvoices(Array.isArray(invRes.value) ? invRes.value : []);
      } else if (!hasCache) {
        showToast(invRes.reason?.message || "Failed to load invoices", "error");
      }
      const refErrors = [];
      if (custRes.status === "fulfilled") {
        setCustomers(Array.isArray(custRes.value) ? custRes.value : []);
      } else {
        refErrors.push(custRes.reason?.message || "Failed to load customers");
      }
      if (prodRes.status === "fulfilled") {
        setProducts(Array.isArray(prodRes.value) ? prodRes.value : []);
      } else {
        refErrors.push(prodRes.reason?.message || "Failed to load products");
      }
      if (refErrors.length > 0 && cachedCust === undefined && cachedProd === undefined) {
        const msg = refErrors.join(" • ");
        setRefsError(msg);
        showToast(msg, "error");
      }
    } finally {
      setLoading(false);
      setRefsLoading(false);
    }
  }, [statusFilter, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onRetry = () => loadAll();
    window.addEventListener("zova:retry", onRetry);
    return () => window.removeEventListener("zova:retry", onRetry);
  }, [loadAll]);

  const openCreateModal = useCallback(() => {
    setCustomerId("");
    setPlaceOfSupply("");
    setNotes("");
    setLines([makeEmptyLine()]);
    setCreateOpen(true);
    if (customers.length === 0 || products.length === 0) {
      refreshReferenceData();
    }
  }, [customers.length, products.length, refreshReferenceData]);

  useEffect(() => {
    const paramTab = searchParams.get("tab");
    if (
      paramTab &&
      ["orders", "invoices", "quotations", "pricelists", "recurring", "analytics"].includes(paramTab)
    ) {
      setActiveTab(paramTab);
    }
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
        taxRegime: tax.regime,
        supplyStateCode: effectiveSupplyState,
      }),
    [lines, company?.state_code, tax.regime, effectiveSupplyState]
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
          : `Payment of ${money(payAmount)} recorded`,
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

  const handleDownloadInvoicePdf = async () => {
    if (!selectedInvoice || detailLoading || !selectedInvoice.items || exportingPdf) return;
    const sheetEl = document.getElementById("printable-invoice-sheet");
    if (!sheetEl) {
      showToast("Invoice layout is not ready yet. Please try again.", "error");
      return;
    }
    setExportingPdf(true);
    try {
      const filename = `${sanitizeFilename(selectedInvoice.invoice_number, "invoice")}.pdf`;
      await downloadElementAsPdf(sheetEl, filename);
      showToast(`Downloaded ${filename}`, "success");
    } catch (err) {
      showToast(err.message || "Failed to generate invoice PDF", "error");
    } finally {
      setExportingPdf(false);
    }
  };

  const getInvoiceShareData = () => {
    if (!selectedInvoice) return null;
    const activeCustomer = customerMap[selectedInvoice.customer_id];
    const remaining =
      selectedInvoice.status === "paid"
        ? 0
        : paymentInfo?.remaining_balance ??
          Math.max(
            Number(selectedInvoice.grand_total || 0) - Number(paymentInfo?.total_paid || 0),
            0
          );
    const title = `${tax.invoiceTitle || "Invoice"} ${selectedInvoice.invoice_number}`;
    const companyName = company?.name || "ZOVA ERP";
    const lines = [
      `Hello${activeCustomer?.name ? ` ${activeCustomer.name}` : ""},`,
      "",
      `Please find your ${title.toLowerCase()} summary from ${companyName}:`,
      `• Document #: ${selectedInvoice.invoice_number}`,
      selectedInvoice.invoice_date
        ? `• Date: ${fmtDate(selectedInvoice.invoice_date)}`
        : null,
      `• Total Amount: ${money(selectedInvoice.grand_total)}`,
      selectedInvoice.status === "paid"
        ? "• Status: Paid"
        : remaining > 0
          ? `• Balance Due: ${money(remaining)}`
          : `• Status: ${selectedInvoice.status}`,
      selectedInvoice.due_date ? `• Due Date: ${fmtDate(selectedInvoice.due_date)}` : null,
      "",
      `Thank you for your business!`,
      companyName,
    ].filter((line) => line !== null);

    const text = lines.join("\n");
    return {
      title: `${title} from ${companyName}`,
      text,
      phone: activeCustomer?.phone || "",
      email: activeCustomer?.email || "",
      whatsAppUrl: buildWhatsAppShareUrl(activeCustomer?.phone || "", text),
      mailtoUrl: buildMailtoUrl(activeCustomer?.email || "", `${title} - ${companyName}`, text),
    };
  };

  const handleNativeShareInvoice = async () => {
    const share = getInvoiceShareData();
    if (!share || !canUseNativeShare()) return;
    try {
      await navigator.share({ title: share.title, text: share.text });
    } catch (err) {
      if (err?.name !== "AbortError") {
        showToast("Unable to open share menu", "error");
      }
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        module="Sales"
        title="Sales & Billing"
        subtitle="Orders & quotes, delivery notes, tax invoices, credit notes, pricelists, recurring orders, and analytics."
        actions={
          isAdmin &&
          ["invoices", "quotations", "orders"].includes(activeTab) && (
            <button
              type="button"
              id={activeTab === "invoices" ? "new-invoice-btn" : "new-quotation-btn"}
              onClick={() => {
                if (activeTab === "invoices") openCreateModal();
                else if (activeTab === "orders") setOrderCreateOpen(true);
                else setQuoteCreateOpen(true);
              }}
              className="btn-primary"
            >
              <Plus className="w-4 h-4" strokeWidth={1.6} />
              <span>
                {activeTab === "invoices"
                  ? "Create Invoice"
                  : activeTab === "orders"
                    ? "New Sales Order"
                    : "New Quotation"}
              </span>
            </button>
          )
        }
      />

      {/* Section Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] overflow-x-auto no-scrollbar -mx-1 px-1">
        {[
          { id: "orders", label: "Orders & Quotes", icon: ShoppingBag },
          { id: "invoices", label: `Invoices (${invoices.length})`, icon: FileText },
          { id: "quotations", label: "Classic Quotes", icon: FileSpreadsheet },
          { id: "pricelists", label: "Pricelists & Teams", icon: Tag },
          { id: "recurring", label: "Recurring", icon: CalendarClock },
          { id: "analytics", label: "Analytics", icon: BarChart3 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setSearchParams(tab.id === "invoices" ? {} : { tab: tab.id }, { replace: true });
              }}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap min-h-[36px] ${
                active
                  ? "bg-[#27272a] text-zinc-100 border border-zinc-700"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === "orders" ? (
        <SalesOrdersTab
          customers={customers}
          products={products}
          createOpen={orderCreateOpen}
          setCreateOpen={setOrderCreateOpen}
          onInvoiceCreated={() => loadAll()}
        />
      ) : activeTab === "pricelists" ? (
        <SalesPricelistsTab products={products} />
      ) : activeTab === "recurring" ? (
        <RecurringSalesTab
          customers={customers}
          products={products}
          onGenerated={() => setActiveTab("orders")}
        />
      ) : activeTab === "analytics" ? (
        <SalesAnalyticsTab />
      ) : activeTab === "quotations" ? (
        <QuotationsTab
          customers={customers}
          products={products}
          customerMap={customerMap}
          productMap={productMap}
          refsLoading={refsLoading}
          refsError={refsError}
          onRefreshRefs={refreshReferenceData}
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
          <div className="surface-panel p-3.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
              <input
                type="search"
                id="invoice-search-input"
                placeholder="Search by invoice #, customer name, or place of supply..."
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                className="input-field pl-9"
              />
            </div>
          </div>

          {/* Status Filter Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold capitalize border whitespace-nowrap transition-colors ${
                  statusFilter === st
                    ? "bg-[#18181b] text-zinc-100 border-zinc-600"
                    : "bg-[#111113] text-zinc-400 border-[#27272a] hover:text-zinc-200"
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
        <div className="surface-panel p-10 text-center space-y-3">
          <FileText className="w-9 h-9 text-zinc-600 mx-auto" />
          <div>
            <p className="text-sm font-semibold text-zinc-200">No invoices found</p>
            <p className="text-xs text-zinc-500 mt-1">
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
              className="btn-secondary min-h-[40px] text-xs mx-auto"
            >
              Clear filters
            </button>
          ) : (
            isAdmin && (
              <button
                type="button"
                onClick={openCreateModal}
                className="btn-primary min-h-[40px] text-xs mx-auto"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Invoice</span>
              </button>
            )
          )}
        </div>
      ) : (
        <div className="table-shell">
          {/* Desktop Enterprise Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[640px] text-left border-collapse">
              <thead className="table-head">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Invoice</th>
                  <th className="px-4 py-2.5 font-medium">Customer</th>
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-4 py-2.5 font-medium">Tax</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Taxable</th>
                  <th className="px-4 py-2.5 font-medium text-right">Total</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="text-xs">
                {filteredInvoices.map((inv) => {
                  const cust = customerMap[inv.customer_id];
                  const isInter = Number(inv.igst_total) > 0;
                  const busy = updatingId === inv.id;
                  return (
                    <tr key={inv.id} className="table-row">
                      <td className="px-4 py-3 font-mono font-medium text-zinc-100 tabular-nums whitespace-nowrap">
                        {inv.invoice_number}
                      </td>
                      <td className="px-4 py-3 text-zinc-300 truncate max-w-[180px]">
                        {cust?.name || "Customer"}
                        {inv.place_of_supply && (
                          <span className="ml-1.5 text-[10px] font-mono text-zinc-500 tabular-nums">
                            ({inv.place_of_supply})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                        {fmtDate(inv.invoice_date)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                        {tax.isNone ? "No Tax" : tax.isGst ? (isInter ? "IGST" : "CGST+SGST") : tax.taxName}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <InvoiceStatusBadge status={inv.status} />
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                        {money(inv.subtotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium text-zinc-100 tabular-nums whitespace-nowrap">
                        {money(inv.grand_total)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetailModal(inv)}
                            className="btn-secondary py-1 px-2.5 min-h-[30px] text-[11px]"
                          >
                            <Eye className="w-3.5 h-3.5" strokeWidth={1.6} />
                            <span>View</span>
                          </button>
                          {isAdmin && inv.status === "draft" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleStatusChange(inv, "issued")}
                              className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/20 px-2.5 py-1 min-h-[30px] text-[11px] font-medium text-sky-400 transition-colors disabled:opacity-50"
                            >
                              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" strokeWidth={1.6} />}
                              <span>Issue</span>
                            </button>
                          )}
                          {isAdmin && inv.status === "issued" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleStatusChange(inv, "paid")}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-2.5 py-1 min-h-[30px] text-[11px] font-medium text-emerald-400 transition-colors disabled:opacity-50"
                            >
                              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" strokeWidth={1.6} />}
                              <span>Paid</span>
                            </button>
                          )}
                          {isAdmin && (inv.status === "draft" || inv.status === "issued") && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleStatusChange(inv, "cancelled")}
                              className="btn-danger py-1 px-2 min-h-[30px]"
                              aria-label={`Cancel ${inv.invoice_number}`}
                              title="Cancel invoice"
                            >
                              <XCircle className="w-3.5 h-3.5" strokeWidth={1.6} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Rows */}
          <div className="md:hidden divide-y divide-[#27272a]/80">
            {filteredInvoices.map((inv) => {
              const cust = customerMap[inv.customer_id];
              const isInter = Number(inv.igst_total) > 0;
              const busy = updatingId === inv.id;

              return (
                <div key={inv.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-medium text-zinc-100 tabular-nums">
                          {inv.invoice_number}
                        </span>
                        <InvoiceStatusBadge status={inv.status} />
                      </div>
                      <div className="text-xs text-zinc-400 mt-1">
                        <span className="text-zinc-200">{cust?.name || "Customer"}</span> •{" "}
                        <span className="font-mono tabular-nums">{fmtDate(inv.invoice_date)}</span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                        {money(inv.grand_total)}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-500 tabular-nums">
                        {tax.isNone ? "No Tax" : tax.isGst ? (isInter ? "IGST" : "CGST+SGST") : tax.taxName}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#27272a]/60">
                    <button
                      type="button"
                      onClick={() => openDetailModal(inv)}
                      className="btn-secondary py-1.5 px-3 min-h-[36px] text-xs"
                    >
                      <Eye className="w-3.5 h-3.5" strokeWidth={1.6} />
                      <span>View</span>
                    </button>

                    {isAdmin && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {inv.status === "draft" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStatusChange(inv, "issued")}
                            className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/20 px-3 py-1.5 min-h-[36px] text-xs font-medium text-sky-400 transition-colors disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" strokeWidth={1.6} />}
                            <span>Issue</span>
                          </button>
                        )}
                        {inv.status === "issued" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStatusChange(inv, "paid")}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-3 py-1.5 min-h-[36px] text-xs font-medium text-emerald-400 transition-colors disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.6} />}
                            <span>Mark Paid</span>
                          </button>
                        )}
                        {(inv.status === "draft" || inv.status === "issued") && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStatusChange(inv, "cancelled")}
                            className="btn-danger py-1.5 px-2.5 min-h-[36px]"
                            aria-label={`Cancel ${inv.invoice_number}`}
                          >
                            <XCircle className="w-3.5 h-3.5" strokeWidth={1.6} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
        </>
      )}

      {/* Create GST Invoice Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={`Create ${tax.invoiceTitle}`}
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
                disabled={refsLoading && customers.length === 0}
                onChange={(e) => handleCustomerChange(e.target.value)}
                className="input-field disabled:opacity-60"
              >
                <option value="">
                  {refsLoading && customers.length === 0
                    ? "Loading customers..."
                    : customers.length === 0
                    ? "No customers yet"
                    : "Select customer..."}
                </option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.state_code ? `(State ${c.state_code})` : ""}
                  </option>
                ))}
              </select>
              {refsError && (
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-rose-400">
                  <span className="truncate">{refsError}</span>
                  <button
                    type="button"
                    onClick={refreshReferenceData}
                    className="inline-flex items-center gap-1 font-medium text-zinc-200 hover:underline shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" strokeWidth={1.6} />
                    <span>Retry</span>
                  </button>
                </div>
              )}
              {!refsLoading && !refsError && customers.length === 0 && (
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span>No customers found.</span>
                  <Link
                    to="/customers?new=1"
                    onClick={() => setCreateOpen(false)}
                    className="font-medium text-emerald-400 hover:underline shrink-0"
                  >
                    + Add Customer first
                  </Link>
                </div>
              )}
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
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-400 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Item</span>
              </button>
            </div>

            {!refsLoading && !refsError && products.length === 0 && (
              <div className="rounded-md bg-[#18181b] border border-[#27272a] px-3 py-2 flex items-center justify-between gap-2 text-xs text-zinc-400">
                <span>No products found yet.</span>
                <Link
                  to="/products?new=1"
                  onClick={() => setCreateOpen(false)}
                  className="font-medium text-emerald-400 hover:underline shrink-0"
                >
                  + Add Product first
                </Link>
              </div>
            )}

            {lines.map((line, index) => {
              const linePreview = preview.lines[index] || { line_total: 0 };
              const prod = productMap[line.product_id];
              return (
                <div
                  key={line.key}
                  className="rounded-md bg-[#18181b] border border-[#27272a] p-3 space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Product line ${index + 1}`}
                      value={line.product_id}
                      disabled={refsLoading && products.length === 0}
                      onChange={(e) => handleLineProductChange(line.key, e.target.value)}
                      className="input-field py-2 text-xs flex-1 disabled:opacity-60"
                    >
                      <option value="">
                        {refsLoading && products.length === 0
                          ? "Loading products..."
                          : products.length === 0
                          ? "No products yet"
                          : "Select product..."}
                      </option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {money(p.sale_price)} (Stock: {formatQty(p.stock_qty)})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeLine(line.key)}
                      disabled={lines.length === 1}
                      className="p-2 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-30 transition-colors"
                      aria-label="Remove line item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-zinc-500 block mb-1">
                        Qty {prod ? `(${prod.unit})` : ""}
                      </span>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={line.qty}
                        onChange={(e) => handleLineFieldChange(line.key, "qty", e.target.value)}
                        className="input-field py-1.5 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-zinc-500 block mb-1">
                        Price ({sym})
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
                        className="input-field py-1.5 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-zinc-500 block mb-1">
                        {tax.taxName} %
                      </span>
                      <select
                        value={line.gst_rate}
                        onChange={(e) =>
                          handleLineFieldChange(line.key, "gst_rate", e.target.value)
                        }
                        className="input-field py-1.5 text-xs font-mono tabular-nums"
                      >
                        {GST_RATES.map((r) => (
                          <option key={r} value={String(r)}>
                            {r}%
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 pt-1 tabular-nums">
                    <span>
                      Taxable: {money(linePreview.taxable_amount || 0)}
                    </span>
                    <span className="text-zinc-200 font-semibold">
                      Line: {money(linePreview.line_total || 0)}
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
          <div className="rounded-md bg-[#18181b] border border-emerald-500/20 p-4 space-y-1.5 font-mono text-xs tabular-nums">
            <div className="flex items-center justify-between mb-2">
              <span className="font-sans text-xs font-bold uppercase tracking-wider text-emerald-400">
                Live Tax Summary
              </span>
              <span className="px-2 py-0.5 rounded bg-[#27272a] text-zinc-100 border border-zinc-700 text-[11px]">
                {tax.isNone ? "No Tax" : tax.isGst ? (preview.isInterState ? "Inter-State (IGST)" : "Intra-State (CGST + SGST)") : tax.taxName}
              </span>
            </div>
            <div className="flex justify-between text-zinc-300">
              <span>Subtotal (Taxable)</span>
              <span className="tabular-nums">{money(preview.subtotal)}</span>
            </div>
            {(preview.isInterState || preview.isSingleTax) ? (
              <div className="flex justify-between text-zinc-300">
                <span>{tax.isGst ? "IGST" : tax.taxName}</span>
                <span className="tabular-nums">{money(preview.igstTotal)}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between text-zinc-300">
                  <span>CGST</span>
                  <span className="tabular-nums">{money(preview.cgstTotal)}</span>
                </div>
                <div className="flex justify-between text-zinc-300">
                  <span>SGST</span>
                  <span className="tabular-nums">{money(preview.sgstTotal)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between text-sm font-bold text-zinc-100 pt-2 mt-1 border-t border-emerald-500/20">
              <span>Grand Total</span>
              <span className="tabular-nums text-emerald-400">
                {money(preview.grandTotal)}
              </span>
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="btn-secondary min-h-[40px]"
              disabled={submitting}
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => handleCreateInvoice("draft")}
              disabled={submitting}
              className="btn-secondary min-h-[40px] border-zinc-700"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save as Draft</span>
            </button>
            <button
              type="button"
              onClick={() => handleCreateInvoice("issued")}
              disabled={submitting}
              className="btn-primary min-h-[40px]"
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
            ? `${customerMap[selectedInvoice.customer_id]?.name || "Customer"} • ${fmtDate(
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
              <span className="text-xs font-mono text-zinc-400 tabular-nums">
                {selectedInvoice.place_of_supply
                  ? `Place of Supply: ${selectedInvoice.place_of_supply}`
                  : "Intra-state GST"}
              </span>
            </div>

            {detailLoading ? (
              <ListSkeleton count={2} />
            ) : (
              <div className="rounded-md bg-[#18181b] border border-[#27272a] divide-y divide-[#27272a]/80">
                {(selectedInvoice.items || []).map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-zinc-100">{item.description}</div>
                      <div className="font-mono text-zinc-400 mt-1 tabular-nums">
                        {formatQty(item.qty)} × {money(item.unit_price)} • GST{" "}
                        {Number(item.gst_rate)}%
                        {item.hsn_code ? ` • HSN ${item.hsn_code}` : ""}
                      </div>
                    </div>
                    <div className="text-right font-mono shrink-0 tabular-nums">
                      <div className="font-bold text-zinc-100 tabular-nums">
                        {money(item.line_total)}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {tax.isNone ? "No Tax" : !tax.isGst ? `${tax.taxName} ${money(item.igst_amount)}` : Number(item.igst_amount) > 0 ? `IGST ${money(item.igst_amount)}`
                          : `C ${money(item.cgst_amount)} + S ${money(
                              item.sgst_amount
                            )}`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5 font-mono text-xs space-y-1.5 tabular-nums">
              <div className="flex justify-between text-zinc-300">
                <span>Subtotal</span>
                <span>{money(selectedInvoice.subtotal)}</span>
              </div>
              {(Number(selectedInvoice.igst_total) > 0 || (!tax.isGst && !tax.isNone)) ? (
                <div className="flex justify-between text-zinc-300">
                  <span>{tax.isGst ? "IGST" : tax.taxName}</span>
                  <span>{money(selectedInvoice.igst_total)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-zinc-300">
                    <span>CGST</span>
                    <span>{money(selectedInvoice.cgst_total)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-300">
                    <span>SGST</span>
                    <span>{money(selectedInvoice.sgst_total)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between text-sm font-bold text-emerald-400 pt-2 border-t border-[#27272a]">
                <span>Grand Total</span>
                <span>{money(selectedInvoice.grand_total)}</span>
              </div>
            </div>

            {/* Payments Summary & History */}
            {(selectedInvoice.status === "issued" || selectedInvoice.status === "paid") && (
              <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                      Payments
                    </div>
                    <div className="text-xs font-mono text-zinc-400 mt-0.5 tabular-nums">
                      Paid:{" "}
                      <span className="text-emerald-400 font-semibold">
                        {money(paymentInfo?.total_paid ?? 0)}
                      </span>{" "}
                      • Balance Due:{" "}
                      <span className="text-amber-400 font-semibold">
                        {money(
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
                        className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-400 transition-colors"
                      >
                        <IndianRupee className="w-3.5 h-3.5" />
                        <span>Record Payment</span>
                      </button>
                    )}
                </div>

                {(paymentInfo?.payments || []).length > 0 && (
                  <div className="divide-y divide-[#27272a]/80 border-t border-[#27272a]/80 pt-2">
                    {paymentInfo.payments.map((pay) => (
                      <div
                        key={pay.id}
                        className="py-1.5 flex items-center justify-between gap-2 text-xs font-mono tabular-nums"
                      >
                        <div className="text-zinc-300">
                          <span className="uppercase text-sky-400 font-semibold">
                            {String(pay.mode).replace("_", " ")}
                          </span>{" "}
                          • {fmtDate(pay.payment_date)}
                          {pay.reference && (
                            <span className="text-zinc-500"> • Ref: {pay.reference}</span>
                          )}
                        </div>
                        <span className="font-bold text-emerald-400 tabular-nums">
                          {money(pay.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {selectedInvoice.notes && (
              <p className="text-xs text-zinc-400 bg-[#141417] rounded-md p-3 border border-[#27272a]/80">
                {selectedInvoice.notes}
              </p>
            )}

            {(() => {
              const share = getInvoiceShareData();
              const disabledDoc = detailLoading || !selectedInvoice.items;
              return (
                <div className="space-y-2.5 pt-3 border-t border-[#27272a] print:hidden">
                  {/* Share row */}
                  {share && (
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        id="share-invoice-whatsapp-btn"
                        href={share.whatsAppUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-md border border-[#27272a] bg-[#18181b] hover:border-emerald-500/40 hover:bg-emerald-500/10 text-xs font-medium text-emerald-400 transition-colors flex-1 sm:flex-initial"
                        title={
                          share.phone
                            ? `Send on WhatsApp (${share.phone})`
                            : "Share summary on WhatsApp"
                        }
                      >
                        <MessageCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                        <span>WhatsApp</span>
                      </a>
                      <a
                        id="share-invoice-email-btn"
                        href={share.mailtoUrl}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-md border border-[#27272a] bg-[#18181b] hover:border-sky-500/40 hover:bg-sky-500/10 text-xs font-medium text-sky-400 transition-colors flex-1 sm:flex-initial"
                        title={
                          share.email
                            ? `Email invoice summary to ${share.email}`
                            : "Share summary via email"
                        }
                      >
                        <Mail className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                        <span>Email</span>
                      </a>
                      {canUseNativeShare() && (
                        <button
                          type="button"
                          id="share-invoice-native-btn"
                          onClick={handleNativeShareInvoice}
                          className="btn-secondary py-1.5 px-3 min-h-[38px] text-xs"
                          title="Share via device menu"
                          aria-label="Share invoice summary"
                        >
                          <Share2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                          <span className="sm:hidden">Share</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Primary actions row */}
                  <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedInvoice(null)}
                      className="btn-secondary min-h-[38px]"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      id="print-invoice-btn"
                      onClick={handlePrintInvoice}
                      disabled={disabledDoc}
                      className="btn-secondary min-h-[38px]"
                    >
                      <Printer className="w-4 h-4" strokeWidth={1.6} />
                      <span>Print</span>
                    </button>
                    <button
                      type="button"
                      id="download-invoice-pdf-btn"
                      onClick={handleDownloadInvoicePdf}
                      disabled={disabledDoc || exportingPdf}
                      className="btn-primary min-h-[38px]"
                    >
                      {exportingPdf ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4" strokeWidth={1.6} />
                      )}
                      <span>{exportingPdf ? "Generating..." : "Download PDF"}</span>
                    </button>
                  </div>
                </div>
              );
            })()}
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
            ? `${selectedInvoice.invoice_number} • Balance Due: ${money(
                paymentInfo?.remaining_balance ?? selectedInvoice.grand_total
              )}`
            : ""
        }
      >
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pay-amount" className="label-text">
                Amount Received ({sym}) *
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
                className="input-field font-mono tabular-nums"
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
                className="input-field font-mono tabular-nums"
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
                className="input-field font-mono tabular-nums"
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

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setPaymentModalOpen(false)}
              className="btn-secondary min-h-[40px]"
            >
              Cancel
            </button>
            <button type="submit" disabled={recordingPay} className="btn-primary min-h-[40px]">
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
