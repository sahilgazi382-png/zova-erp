import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Mail,
  MapPin,
  PackageCheck,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  Tag,
  Trash2,
  Truck,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmModal";
import { Modal } from "../components/Modal";
import { CardGridSkeleton, ListSkeleton } from "../components/Skeleton";
import { InvoiceStatusBadge } from "../components/StatusBadge";
import { PageHeader } from "../components/PageHeader";
import { ProcurementTab } from "../components/ProcurementTab";
import { PurchaseAgreementsTab } from "../components/PurchaseAgreementsTab";
import { PurchaseAnalyticsTab } from "../components/PurchaseAnalyticsTab";
import { RecurringPosTab } from "../components/RecurringPosTab";
import { VendorPricelistsTab } from "../components/VendorPricelistsTab";
import { ReorderSuggestionsTab } from "../components/ReorderSuggestionsTab";
import { GST_RATES, INDIAN_STATES, getStateLabel } from "../constants/indianStates";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import {
  calculateInvoicePreview,
  formatCurrency,
  formatDate,
  formatQty,
  getCurrencySymbol,
  getTaxLabels,
} from "../utils/format";

const BILL_STATUS_FILTERS = ["all", "draft", "received", "paid", "cancelled"];

const EMPTY_SUPPLIER = {
  name: "",
  phone: "",
  email: "",
  gstin: "",
  state_code: "",
  address: "",
};

function makeEmptyLine() {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    product_id: "",
    qty: "1",
    unit_cost: "",
    gst_rate: "18",
  };
}

export function PurchasesPage() {
  const { company, canManagePurchases: isAdmin } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();
  const confirm = useConfirm();

  const [activeTab, setActiveTab] = useState("orders");
  const [prefillRfq, setPrefillRfq] = useState(null);
  const [bills, setBills] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [billSearch, setBillSearch] = useState("");
  const debouncedBillSearch = useDebouncedValue(billSearch, 280);
  const [supplierSearch, setSupplierSearch] = useState("");
  const debouncedSupplierSearch = useDebouncedValue(supplierSearch, 280);
  const [loading, setLoading] = useState(true);

  // Purchase bill modal
  const [createOpen, setCreateOpen] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([makeEmptyLine()]);
  const [submitting, setSubmitting] = useState(false);

  // Bill detail modal
  const [selectedBill, setSelectedBill] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);

  // Supplier modal
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState(null);
  const [supplierForm, setSupplierForm] = useState(EMPTY_SUPPLIER);
  const [savingSupplier, setSavingSupplier] = useState(false);
  const [deletingSupplierId, setDeletingSupplierId] = useState(null);

  const loadAll = useCallback(async () => {
    const billParams = statusFilter !== "all" ? { status: statusFilter } : undefined;
    const supParams = debouncedSupplierSearch.trim()
      ? { search: debouncedSupplierSearch.trim() }
      : undefined;
    const cachedBills = api.peekCache("/purchases", billParams);
    const cachedSups = api.peekCache("/suppliers", supParams);
    const cachedProds = api.peekCache("/products");

    if (Array.isArray(cachedBills)) setBills(cachedBills);
    if (Array.isArray(cachedSups)) setSuppliers(cachedSups);
    if (Array.isArray(cachedProds)) setProducts(cachedProds);

    const hasCache = cachedBills !== undefined || cachedSups !== undefined;
    if (!hasCache) setLoading(true);
    try {
      const [billData, supData, prodData] = await Promise.all([
        api.listPurchases(billParams),
        api.listSuppliers(supParams),
        api.listProducts(),
      ]);
      setBills(Array.isArray(billData) ? billData : []);
      setSuppliers(Array.isArray(supData) ? supData : []);
      setProducts(Array.isArray(prodData) ? prodData : []);
    } catch (err) {
      if (!hasCache) {
        showToast(err.message || "Failed to load purchases data", "error");
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, debouncedSupplierSearch, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onRetry = () => loadAll();
    window.addEventListener("zova:retry", onRetry);
    return () => window.removeEventListener("zova:retry", onRetry);
  }, [loadAll]);

  const supplierMap = useMemo(
    () => Object.fromEntries(suppliers.map((s) => [s.id, s])),
    [suppliers]
  );
  const productMap = useMemo(
    () => Object.fromEntries(products.map((p) => [p.id, p])),
    [products]
  );

  const filteredBills = useMemo(() => {
    const q = debouncedBillSearch.trim().toLowerCase();
    if (!q) return bills;
    return bills.filter((bill) => {
      const supName = (supplierMap[bill.supplier_id]?.name || "").toLowerCase();
      return (
        String(bill.bill_number || "").toLowerCase().includes(q) ||
        supName.includes(q)
      );
    });
  }, [bills, debouncedBillSearch, supplierMap]);

  // Purchase bill handlers
  const openCreateBillModal = () => {
    setSupplierId("");
    setBillNumber("");
    setNotes("");
    setLines([makeEmptyLine()]);
    setCreateOpen(true);
  };

  const handleLineProductChange = (lineKey, nextProductId) => {
    const prod = productMap[nextProductId];
    setLines((prev) =>
      prev.map((line) =>
        line.key === lineKey
          ? {
              ...line,
              product_id: nextProductId,
              unit_cost: prod ? String(prod.purchase_price) : line.unit_cost,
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

  const selectedSupplier = supplierMap[supplierId];
  const preview = useMemo(
    () =>
      calculateInvoicePreview({
        items: lines.map((l) => ({
          qty: l.qty,
          unit_price: l.unit_cost,
          gst_rate: l.gst_rate,
        })),
        companyStateCode: company?.state_code,
        taxRegime: tax.regime,
        supplyStateCode: selectedSupplier?.state_code,
      }),
    [lines, company?.state_code, tax.regime, selectedSupplier?.state_code]
  );

  const handleCreateBill = async (targetStatus) => {
    if (!supplierId) {
      showToast("Please select a supplier", "error");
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
        supplier_id: supplierId,
        bill_number: billNumber.trim() || null,
        status: targetStatus,
        notes: notes.trim() || null,
        items: validItems.map((line) => ({
          product_id: line.product_id,
          qty: Number(line.qty),
          unit_cost: line.unit_cost !== "" ? Number(line.unit_cost) : undefined,
          gst_rate: Number(line.gst_rate),
        })),
      };

      const created = await api.createPurchase(payload);
      showToast(
        `Bill ${created.bill_number} ${
          targetStatus === "received"
            ? "received & stock added"
            : "saved as draft"
        }`,
"success"
      );
      setCreateOpen(false);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to create purchase bill", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleBillStatusChange = async (bill, nextStatus) => {
    if (nextStatus === "cancelled") {
      const ok = await confirm({
        title: `Cancel bill ${bill.bill_number}?`,
        message:
          bill.status === "received"
            ? "Stock added from this bill will be deducted back from inventory."
            : "This draft purchase bill will be marked as cancelled.",
        confirmLabel: "Cancel Bill",
        variant: "danger",
      });
      if (!ok) return;
    }
    setUpdatingId(bill.id);
    try {
      const updated = await api.updatePurchaseStatus(bill.id, nextStatus);
      showToast(`Bill ${updated.bill_number} marked as ${nextStatus}`, "success");
      if (selectedBill?.id === bill.id) {
        setSelectedBill(updated);
      }
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to update bill status", "error");
    } finally {
      setUpdatingId(null);
    }
  };

  const openBillDetail = async (bill) => {
    setDetailLoading(true);
    setSelectedBill(bill);
    try {
      const full = await api.getPurchase(bill.id);
      setSelectedBill(full);
    } catch (err) {
      showToast(err.message || "Failed to load bill details", "error");
    } finally {
      setDetailLoading(false);
    }
  };

  // Supplier handlers
  const openCreateSupplier = () => {
    setEditingSupplier(null);
    setSupplierForm(EMPTY_SUPPLIER);
    setSupplierModalOpen(true);
  };

  const openEditSupplier = (supplier) => {
    setEditingSupplier(supplier);
    setSupplierForm({
      name: supplier.name || "",
      phone: supplier.phone || "",
      email: supplier.email || "",
      gstin: supplier.gstin || "",
      state_code: supplier.state_code || "",
      address: supplier.address || "",
    });
    setSupplierModalOpen(true);
  };

  const handleSaveSupplier = async (e) => {
    e.preventDefault();
    if (!supplierForm.name.trim()) {
      showToast("Supplier name is required", "error");
      return;
    }
    setSavingSupplier(true);
    const payload = {
      name: supplierForm.name.trim(),
      phone: supplierForm.phone.trim() || null,
      email: supplierForm.email.trim() || null,
      gstin: supplierForm.gstin.trim().toUpperCase() || null,
      state_code: supplierForm.state_code.trim().toUpperCase() || null,
      address: supplierForm.address.trim() || null,
    };

    try {
      if (editingSupplier) {
        await api.updateSupplier(editingSupplier.id, payload);
        showToast("Supplier updated", "success");
      } else {
        await api.createSupplier(payload);
        showToast("Supplier added", "success");
      }
      setSupplierModalOpen(false);
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to save supplier", "error");
    } finally {
      setSavingSupplier(false);
    }
  };

  const handleDeleteSupplier = async (supplier) => {
    const ok = await confirm({
      title: `Archive "${supplier.name}"?`,
      message: "This supplier will be hidden from active supplier lists and new purchase bills.",
      confirmLabel: "Archive",
      variant: "danger",
    });
    if (!ok) return;
    setDeletingSupplierId(supplier.id);
    try {
      await api.deleteSupplier(supplier.id);
      showToast(`Archived ${supplier.name}`, "success");
      loadAll();
    } catch (err) {
      showToast(err.message || "Failed to archive supplier", "error");
    } finally {
      setDeletingSupplierId(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        module="Purchases"
        title="Purchases & Procurement"
        subtitle="Manage RFQs & POs, GRN partial receiving, 3-way matching, debit notes, vendor bills, pricelists & reorders."
        actions={
          isAdmin && (activeTab === "bills" || activeTab === "suppliers") && (
            <button
              type="button"
              id={activeTab === "bills" ? "new-purchase-btn" : "new-supplier-btn"}
              onClick={activeTab === "bills" ? openCreateBillModal : openCreateSupplier}
              className="btn-primary"
            >
              <Plus className="w-4 h-4" strokeWidth={1.6} />
              <span>{activeTab === "bills" ? "New Purchase Bill" : "Add Supplier"}</span>
            </button>
          )
        }
      />

      {/* Section Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] overflow-x-auto no-scrollbar -mx-1 px-1">
        {[
          { id: "orders", label: "RFQs & POs", icon: FileText },
          { id: "agreements", label: "Agreements", icon: FileSpreadsheet },
          { id: "bills", label: `Vendor Bills (${bills.length})`, icon: ShoppingBag },
          { id: "suppliers", label: `Suppliers (${suppliers.length})`, icon: Truck },
          { id: "pricelists", label: "Pricelists", icon: Tag },
          { id: "reorder", label: "Reorder", icon: AlertTriangle },
          { id: "recurring", label: "Recurring", icon: CalendarClock },
          { id: "analytics", label: "Analytics", icon: BarChart3 },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            id={`purchases-tab-${id}`}
            onClick={() => setActiveTab(id)}
            className={`shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors min-h-[36px] ${
              activeTab === id
                ? "bg-[#27272a] text-zinc-100 border border-zinc-700"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {activeTab === "orders" ? (
        <ProcurementTab
          suppliers={suppliers}
          products={products}
          prefillRfq={prefillRfq}
          onPrefillConsumed={() => setPrefillRfq(null)}
          onChanged={loadAll}
        />
      ) : activeTab === "agreements" ? (
        <PurchaseAgreementsTab
          suppliers={suppliers}
          products={products}
          onChanged={loadAll}
        />
      ) : activeTab === "analytics" ? (
        <PurchaseAnalyticsTab />
      ) : activeTab === "recurring" ? (
        <RecurringPosTab
          suppliers={suppliers}
          products={products}
          onChanged={loadAll}
        />
      ) : activeTab === "pricelists" ? (
        <VendorPricelistsTab suppliers={suppliers} products={products} />
      ) : activeTab === "reorder" ? (
        <ReorderSuggestionsTab
          onCreateRfq={(suggestion) => {
            setPrefillRfq(suggestion);
            setActiveTab("orders");
          }}
        />
      ) : activeTab === "bills" ? (
        <>
          <div className="surface-panel p-3.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
              <input
                type="search"
                id="purchase-search-input"
                placeholder="Search bills by number or supplier name..."
                value={billSearch}
                onChange={(e) => setBillSearch(e.target.value)}
                className="input-field pl-9"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {BILL_STATUS_FILTERS.map((st) => (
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

          {loading ? (
            <ListSkeleton count={4} />
          ) : filteredBills.length === 0 ? (
            <div className="surface-panel p-10 text-center space-y-3">
              <ShoppingBag className="w-9 h-9 text-zinc-600 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-zinc-200">No purchase bills found</p>
                <p className="text-xs text-zinc-500 mt-1">
                  {billSearch || statusFilter !== "all"
                    ? "Try clearing your search or status filter."
                    : "Add a supplier first, then record bills to automatically add product stock and track Input GST."}
                </p>
              </div>
              {billSearch || statusFilter !== "all" ? (
                <button
                  type="button"
                  onClick={() => {
                    setBillSearch("");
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
                    onClick={openCreateBillModal}
                    className="btn-primary min-h-[40px] text-xs mx-auto"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create First Purchase Bill</span>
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
                      <th className="px-4 py-2.5 font-medium">Bill #</th>
                      <th className="px-4 py-2.5 font-medium">Supplier</th>
                      <th className="px-4 py-2.5 font-medium">Date</th>
                      <th className="px-4 py-2.5 font-medium">Input Tax</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Taxable</th>
                      <th className="px-4 py-2.5 font-medium text-right">Total</th>
                      <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="text-xs">
                    {filteredBills.map((bill) => {
                      const sup = supplierMap[bill.supplier_id];
                      const isInter = Number(bill.igst_total) > 0;
                      const busy = updatingId === bill.id;
                      return (
                        <tr key={bill.id} className="table-row">
                          <td className="px-4 py-3 font-mono font-medium text-zinc-100 tabular-nums whitespace-nowrap">
                            {bill.bill_number}
                          </td>
                          <td className="px-4 py-3 text-zinc-300 truncate max-w-[180px]">
                            {sup?.name || "Supplier"}
                          </td>
                          <td className="px-4 py-3 font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                            {fmtDate(bill.bill_date)}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                            {tax.isNone ? "No Tax" : tax.isGst ? (isInter ? "IGST" : "CGST+SGST") : tax.taxName}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <InvoiceStatusBadge status={bill.status} />
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                            {money(bill.subtotal)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-medium text-zinc-100 tabular-nums whitespace-nowrap">
                            {money(bill.grand_total)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openBillDetail(bill)}
                                className="btn-secondary py-1 px-2.5 min-h-[30px] text-[11px]"
                              >
                                <Eye className="w-3.5 h-3.5" strokeWidth={1.6} />
                                <span>View</span>
                              </button>
                              {isAdmin && bill.status === "draft" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleBillStatusChange(bill, "received")}
                                  className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/20 px-2.5 py-1 min-h-[30px] text-[11px] font-medium text-sky-400 transition-colors disabled:opacity-50"
                                >
                                  {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <PackageCheck className="w-3 h-3" strokeWidth={1.6} />}
                                  <span>Receive</span>
                                </button>
                              )}
                              {isAdmin && bill.status === "received" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleBillStatusChange(bill, "paid")}
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-2.5 py-1 min-h-[30px] text-[11px] font-medium text-emerald-400 transition-colors disabled:opacity-50"
                                >
                                  {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" strokeWidth={1.6} />}
                                  <span>Paid</span>
                                </button>
                              )}
                              {isAdmin && (bill.status === "draft" || bill.status === "received") && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleBillStatusChange(bill, "cancelled")}
                                  className="btn-danger py-1 px-2 min-h-[30px]"
                                  aria-label={`Cancel ${bill.bill_number}`}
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
                {filteredBills.map((bill) => {
                  const sup = supplierMap[bill.supplier_id];
                  const isInter = Number(bill.igst_total) > 0;
                  const busy = updatingId === bill.id;
                  return (
                    <div key={bill.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-sm font-medium text-zinc-100 tabular-nums">
                              {bill.bill_number}
                            </span>
                            <InvoiceStatusBadge status={bill.status} />
                          </div>
                          <div className="text-xs text-zinc-400 mt-1">
                            <span className="text-zinc-200">{sup?.name || "Supplier"}</span> •{" "}
                            <span className="font-mono tabular-nums">{fmtDate(bill.bill_date)}</span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                            {money(bill.grand_total)}
                          </div>
                          <div className="text-[10px] font-mono text-zinc-500">
                            {tax.isNone ? "No Tax" : tax.isGst ? (isInter ? "IGST" : "CGST+SGST") : tax.taxName}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#27272a]/60">
                        <button
                          type="button"
                          onClick={() => openBillDetail(bill)}
                          className="btn-secondary py-1.5 px-3 min-h-[36px] text-xs"
                        >
                          <Eye className="w-3.5 h-3.5" strokeWidth={1.6} />
                          <span>View</span>
                        </button>

                        {isAdmin && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {bill.status === "draft" && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleBillStatusChange(bill, "received")}
                                className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/20 px-3 py-1.5 min-h-[36px] text-xs font-medium text-sky-400 transition-colors disabled:opacity-50"
                              >
                                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PackageCheck className="w-3.5 h-3.5" strokeWidth={1.6} />}
                                <span>Receive</span>
                              </button>
                            )}
                            {bill.status === "received" && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleBillStatusChange(bill, "paid")}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-3 py-1.5 min-h-[36px] text-xs font-medium text-emerald-400 transition-colors disabled:opacity-50"
                              >
                                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.6} />}
                                <span>Mark Paid</span>
                              </button>
                            )}
                            {(bill.status === "draft" || bill.status === "received") && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleBillStatusChange(bill, "cancelled")}
                                className="btn-danger py-1.5 px-2.5 min-h-[36px]"
                                aria-label={`Cancel ${bill.bill_number}`}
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
      ) : (
        <>
          <div className="surface-panel p-3.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
              <input
                type="search"
                placeholder="Search suppliers by name, phone, email, or GSTIN..."
                value={supplierSearch}
                onChange={(e) => setSupplierSearch(e.target.value)}
                className="input-field pl-9"
              />
            </div>
          </div>

          {loading ? (
            <CardGridSkeleton count={4} />
          ) : suppliers.length === 0 ? (
            <div className="surface-panel p-10 text-center space-y-3">
              <Truck className="w-9 h-9 text-zinc-600 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-zinc-200">No suppliers found</p>
                <p className="text-xs text-zinc-500 mt-1">
                  {supplierSearch
                    ? "Try clearing your supplier search."
                    : "Add suppliers with their GSTIN and state code to record purchase bills."}
                </p>
              </div>
              {supplierSearch ? (
                <button
                  type="button"
                  onClick={() => setSupplierSearch("")}
                  className="btn-secondary min-h-[40px] text-xs mx-auto"
                >
                  Clear search
                </button>
              ) : (
                isAdmin && (
                  <button
                    type="button"
                    onClick={openCreateSupplier}
                    className="btn-primary min-h-[40px] text-xs mx-auto"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add First Supplier</span>
                  </button>
                )
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {suppliers.map((sup) => (
                <div
                  key={sup.id}
                  className="surface-panel p-4 flex flex-col justify-between gap-3.5 hover:border-zinc-700 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-zinc-100 truncate">
                        {sup.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 mt-1.5">
                        {sup.gstin ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono bg-amber-500/10 text-amber-400 border border-amber-500/20 tabular-nums">
                            {tax.taxIdLabel}: {sup.gstin}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] bg-[#18181b] text-zinc-400 border border-[#27272a]">
                            Unregistered
                          </span>
                        )}
                        {sup.state_code && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono bg-[#27272a] text-zinc-100 border border-zinc-700 tabular-nums">
                            State {sup.state_code}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Link
                        to={`/ledger?type=supplier&id=${sup.id}`}
                        className="btn-secondary py-1.5 px-2.5 text-xs min-h-[36px]"
                        title={`View ledger for ${sup.name}`}
                        aria-label={`View ledger for ${sup.name}`}
                      >
                        <BookOpen className="w-3.5 h-3.5" strokeWidth={1.6} />
                        <span className="hidden sm:inline">View Ledger</span>
                      </Link>
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditSupplier(sup)}
                            className="btn-secondary py-1.5 px-2.5 text-xs min-h-[36px]"
                            aria-label={`Edit ${sup.name}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" strokeWidth={1.6} />
                          </button>
                          <button
                            type="button"
                            disabled={deletingSupplierId === sup.id}
                            onClick={() => handleDeleteSupplier(sup)}
                            className="btn-danger py-1.5 px-2.5 text-xs min-h-[36px]"
                            aria-label={`Delete ${sup.name}`}
                          >
                            {deletingSupplierId === sup.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs text-zinc-300 pt-2 border-t border-[#27272a]/80">
                    {sup.phone && (
                      <div className="flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="font-mono tabular-nums">{sup.phone}</span>
                      </div>
                    )}
                    {sup.email && (
                      <div className="flex items-center gap-2 truncate">
                        <Mail className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="truncate">{sup.email}</span>
                      </div>
                    )}
                    {(sup.address || sup.state_code) && (
                      <div className="flex items-start gap-2">
                        <MapPin className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                        <span className="text-zinc-400">
                          {sup.address || getStateLabel(sup.state_code)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Create Purchase Bill Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Purchase Bill"
        subtitle="Mark as Received to automatically increment product stock levels."
        size="xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="po-supplier" className="label-text">
                Supplier *
              </label>
              <select
                id="po-supplier"
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="input-field"
              >
                <option value="">Select supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.state_code ? `(State ${s.state_code})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="po-number" className="label-text">
                Bill Number (Optional)
              </label>
              <input
                id="po-number"
                type="text"
                placeholder="Auto: PO-YYYYMMDD-XXXX"
                value={billNumber}
                onChange={(e) => setBillNumber(e.target.value)}
                className="input-field font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="label-text mb-0">Purchased Items</span>
              <button
                type="button"
                onClick={addLine}
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-400 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Item</span>
              </button>
            </div>

            {lines.map((line, index) => {
              const linePreview = preview.lines[index] || { line_total: 0, taxable_amount: 0 };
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
                      onChange={(e) => handleLineProductChange(line.key, e.target.value)}
                      className="input-field py-2 text-xs flex-1"
                    >
                      <option value="">Select product...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — Cost {money(p.purchase_price)} (Stock: {formatQty(p.stock_qty)})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeLine(line.key)}
                      disabled={lines.length === 1}
                      className="p-2 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-30 transition-colors"
                      aria-label="Remove item"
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
                        Unit Cost ({sym})
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.unit_cost}
                        onChange={(e) =>
                          handleLineFieldChange(line.key, "unit_cost", e.target.value)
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
                    <span>Taxable: {money(linePreview.taxable_amount || 0)}</span>
                    <span className="text-zinc-200 font-semibold">
                      Line: {money(linePreview.line_total || 0)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div>
            <label htmlFor="po-notes" className="label-text">
              Notes (Optional)
            </label>
            <textarea
              id="po-notes"
              rows={2}
              placeholder="Supplier reference, transport details..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="input-field resize-none text-xs"
            />
          </div>

          {/* Input GST Preview */}
          <div className="rounded-md bg-[#18181b] border border-amber-500/20 p-4 space-y-1.5 font-mono text-xs tabular-nums">
            <div className="flex items-center justify-between mb-2">
              <span className="font-sans text-xs font-bold uppercase tracking-wider text-amber-400">
                Input GST Summary
              </span>
              <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 text-[11px]">
                {tax.isNone ? "No Tax" : tax.isGst ? (preview.isInterState ? "Inter-State (IGST)" : "Intra-State (CGST + SGST)") : tax.taxName}
              </span>
            </div>
            <div className="flex justify-between text-zinc-300">
              <span>Subtotal (Taxable)</span>
              <span className="tabular-nums">{money(preview.subtotal)}</span>
            </div>
            {(preview.isInterState || preview.isSingleTax) ? (
              <div className="flex justify-between text-zinc-300">
                <span>{tax.isGst ? "IGST (Input Credit)" : `${tax.taxName} (Input Credit)`}</span>
                <span className="tabular-nums">{money(preview.igstTotal)}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between text-zinc-300">
                  <span>CGST (Input Credit)</span>
                  <span className="tabular-nums">{money(preview.cgstTotal)}</span>
                </div>
                <div className="flex justify-between text-zinc-300">
                  <span>SGST (Input Credit)</span>
                  <span className="tabular-nums">{money(preview.sgstTotal)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between text-sm font-bold text-zinc-100 pt-2 mt-1 border-t border-amber-500/20">
              <span>Grand Total</span>
              <span className="tabular-nums text-amber-400">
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
              onClick={() => handleCreateBill("draft")}
              disabled={submitting}
              className="btn-secondary min-h-[40px] border-zinc-700"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save as Draft</span>
            </button>
            <button
              type="button"
              onClick={() => handleCreateBill("received")}
              disabled={submitting}
              className="btn-primary min-h-[40px]"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <PackageCheck className="w-4 h-4" />
              )}
              <span>{submitting ? "Saving..." : "Receive & Stock In"}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Bill Detail Modal */}
      <Modal
        open={Boolean(selectedBill)}
        onClose={() => setSelectedBill(null)}
        title={selectedBill ? selectedBill.bill_number : "Purchase Bill"}
        subtitle={
          selectedBill
            ? `${supplierMap[selectedBill.supplier_id]?.name || "Supplier"} • ${fmtDate(
                selectedBill.bill_date
              )}`
            : ""
        }
        size="lg"
      >
        {selectedBill && (
          <div className="space-y-4">
            <InvoiceStatusBadge status={selectedBill.status} />

            {detailLoading ? (
              <ListSkeleton count={2} />
            ) : (
              <div className="rounded-md bg-[#18181b] border border-[#27272a] divide-y divide-[#27272a]/80">
                {(selectedBill.items || []).map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-zinc-100">{item.description}</div>
                      <div className="font-mono text-zinc-400 mt-1 tabular-nums">
                        {formatQty(item.qty)} × {money(item.unit_cost)} • GST{" "}
                        {Number(item.gst_rate)}%
                        {item.hsn_code ? ` • HSN ${item.hsn_code}` : ""}
                      </div>
                    </div>
                    <div className="text-right font-mono shrink-0 tabular-nums">
                      <div className="font-bold text-zinc-100 tabular-nums">
                        {money(item.line_total)}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {Number(item.igst_amount) > 0
                          ? `IGST ${money(item.igst_amount)}`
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
                <span>{money(selectedBill.subtotal)}</span>
              </div>
              {(Number(selectedBill.igst_total) > 0 || (!tax.isGst && !tax.isNone)) ? (
                <div className="flex justify-between text-zinc-300">
                  <span>{tax.isGst ? "IGST Input" : `${tax.taxName} Input`}</span>
                  <span>{money(selectedBill.igst_total)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-zinc-300">
                    <span>CGST Input</span>
                    <span>{money(selectedBill.cgst_total)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-300">
                    <span>SGST Input</span>
                    <span>{money(selectedBill.sgst_total)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between text-sm font-bold text-amber-400 pt-2 border-t border-[#27272a]">
                <span>Grand Total</span>
                <span>{money(selectedBill.grand_total)}</span>
              </div>
            </div>

            {selectedBill.notes && (
              <p className="text-xs text-zinc-400 bg-[#141417] rounded-md p-3 border border-[#27272a]/80">
                {selectedBill.notes}
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* Supplier Add / Edit Modal */}
      <Modal
        open={supplierModalOpen}
        onClose={() => setSupplierModalOpen(false)}
        title={editingSupplier ? "Edit Supplier" : "Add Supplier"}
        subtitle="Add vendor GSTIN and state code for accurate Input Tax Credit tracking."
      >
        <form onSubmit={handleSaveSupplier} className="space-y-4">
          <div>
            <label htmlFor="sup-name" className="label-text">
              Supplier Name *
            </label>
            <input
              id="sup-name"
              type="text"
              required
              placeholder="e.g. Apex Wholesale Distributors"
              value={supplierForm.name}
              onChange={(e) => setSupplierForm({ ...supplierForm, name: e.target.value })}
              className="input-field"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="sup-phone" className="label-text">
                Phone
              </label>
              <input
                id="sup-phone"
                type="tel"
                placeholder="+91 98765 43210"
                value={supplierForm.phone}
                onChange={(e) => setSupplierForm({ ...supplierForm, phone: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="sup-email" className="label-text">
                Email
              </label>
              <input
                id="sup-email"
                type="email"
                placeholder="accounts@supplier.com"
                value={supplierForm.email}
                onChange={(e) => setSupplierForm({ ...supplierForm, email: e.target.value })}
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="sup-gstin" className="label-text">
                {tax.taxIdLabel}
              </label>
              <input
                id="sup-gstin"
                type="text"
                maxLength={20}
                placeholder="e.g. 27ABCDE1234F1Z5"
                value={supplierForm.gstin}
                onChange={(e) =>
                  setSupplierForm({ ...supplierForm, gstin: e.target.value.toUpperCase() })
                }
                className="input-field font-mono uppercase tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="sup-state" className="label-text">
                State Code
              </label>
              <select
                id="sup-state"
                value={supplierForm.state_code}
                onChange={(e) => setSupplierForm({ ...supplierForm, state_code: e.target.value })}
                className="input-field"
              >
                <option value="">Select state...</option>
                {INDIAN_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="sup-address" className="label-text">
              Address
            </label>
            <textarea
              id="sup-address"
              rows={2}
              placeholder="Warehouse/billing address"
              value={supplierForm.address}
              onChange={(e) => setSupplierForm({ ...supplierForm, address: e.target.value })}
              className="input-field resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setSupplierModalOpen(false)}
              className="btn-secondary min-h-[40px]"
            >
              Cancel
            </button>
            <button type="submit" disabled={savingSupplier} className="btn-primary min-h-[40px]">
              {savingSupplier && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {savingSupplier
                  ? "Saving..."
                  : editingSupplier
                  ? "Save Changes"
                  : "Add Supplier"}
              </span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
