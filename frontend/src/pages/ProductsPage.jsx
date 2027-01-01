import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpDown,
  BarChart3,
  Boxes,
  ClipboardCheck,
  Edit3,
  History,
  Loader2,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Warehouse,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmModal";
import { Modal } from "../components/Modal";
import { CardGridSkeleton, ListSkeleton } from "../components/Skeleton";
import { GstBadge } from "../components/StatusBadge";
import { PageHeader } from "../components/PageHeader";
import { InventoryTransfersTab } from "../components/InventoryTransfersTab";
import { InventoryOpsTab } from "../components/InventoryOpsTab";
import { InventoryLotsTab } from "../components/InventoryLotsTab";
import { InventoryReorderTab } from "../components/InventoryReorderTab";
import { InventoryAnalyticsTab } from "../components/InventoryAnalyticsTab";
import { ProductDetailModal } from "../components/ProductDetailModal";
import { PrintableInventoryDocs } from "../components/PrintableInventoryDocs";
import { GST_RATES } from "../constants/indianStates";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import {
  formatCurrency,
  formatDate,
  formatQty,
  getCurrencySymbol,
  getTaxLabels,
} from "../utils/format";

const EMPTY_FORM = {
  name: "",
  sku: "",
  hsn_code: "",
  unit: "pcs",
  sale_price: "",
  purchase_price: "",
  gst_rate: "18",
  stock_qty: "0",
  low_stock_threshold: "5",
};

const MOVEMENT_FILTERS = [
  { value: "", label: "All Types" },
  { value: "sale", label: "Sale" },
  { value: "purchase", label: "Purchase" },
  { value: "adjustment_in", label: "Adj In" },
  { value: "adjustment_out", label: "Adj Out" },
  { value: "return", label: "Return" },
];

const MOVEMENT_TYPE_LABELS = {
  sale: "Sale",
  purchase: "Purchase",
  adjustment_in: "Adjustment In",
  adjustment_out: "Adjustment Out",
  return: "Return",
  initial: "Initial",
};

export function ProductsPage() {
  const { company, canManageInventory: isAdmin } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState("inventory");

  // Inventory state
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 280);
  const [lowStockOnly, setLowStockOnly] = useState(
    () => searchParams.get("low_stock") === "1"
  );
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  // Stock adjustment modal state
  const [adjustProduct, setAdjustProduct] = useState(null);
  const [adjustType, setAdjustType] = useState("adjustment_in");
  const [adjustQty, setAdjustQty] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjusting, setAdjusting] = useState(false);

  // Stock history state
  const [movements, setMovements] = useState([]);
  const [movementTypeFilter, setMovementTypeFilter] = useState("");
  const [movementsLoading, setMovementsLoading] = useState(false);

  // Stage 17: 6-tab product detail modal & barcode labels print
  const [detailProduct, setDetailProduct] = useState(null);
  const [printLabels, setPrintLabels] = useState([]);

  useEffect(() => {
    const clearPrintMode = () => {
      document.body.classList.remove("printing-labels");
    };
    window.addEventListener("afterprint", clearPrintMode);
    return () => {
      window.removeEventListener("afterprint", clearPrintMode);
      clearPrintMode();
    };
  }, []);

  const handlePrintLabels = useCallback((items) => {
    if (!Array.isArray(items) || items.length === 0) return;
    setPrintLabels(items);
    document.body.classList.remove("printing-invoice", "printing-receipt");
    document.body.classList.add("printing-labels");
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        window.print();
      }, 100);
    });
  }, []);

  const loadProducts = useCallback(async () => {
    const params = {
      search: debouncedSearch.trim() || undefined,
      low_stock: lowStockOnly ? "true" : undefined,
    };
    const cached = api.peekCache("/products", params);
    if (Array.isArray(cached)) {
      setProducts(cached);
    }
    if (cached === undefined) setLoading(true);
    try {
      const data = await api.listProducts(params);
      setProducts(Array.isArray(data) ? data : []);
    } catch (err) {
      if (cached === undefined) {
        showToast(err.message || "Failed to load products", "error");
      }
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, lowStockOnly, showToast]);

  const loadMovements = useCallback(async () => {
    const params = {
      movement_type: movementTypeFilter || undefined,
      limit: 100,
    };
    const cached = api.peekCache("/stock/movements", params);
    if (Array.isArray(cached)) {
      setMovements(cached);
    }
    if (cached === undefined) setMovementsLoading(true);
    try {
      const data = await api.listStockMovements(params);
      setMovements(Array.isArray(data) ? data : []);
    } catch (err) {
      if (cached === undefined) {
        showToast(err.message || "Failed to load stock history", "error");
      }
    } finally {
      setMovementsLoading(false);
    }
  }, [movementTypeFilter, showToast]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (activeTab === "history") {
      loadMovements();
    }
  }, [activeTab, loadMovements]);

  useEffect(() => {
    const onRetry = () => {
      loadProducts();
      if (activeTab === "history") loadMovements();
    };
    window.addEventListener("zova:retry", onRetry);
    return () => window.removeEventListener("zova:retry", onRetry);
  }, [loadProducts, loadMovements, activeTab]);

  const openCreateModal = useCallback(() => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    if (searchParams.get("new") === "1" && isAdmin) {
      openCreateModal();
      setSearchParams({}, { replace: true });
    } else if (searchParams.get("low_stock") === "1") {
      setActiveTab("inventory");
      setLowStockOnly(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, isAdmin, openCreateModal, setSearchParams]);

  const openEditModal = (product) => {
    setEditing(product);
    setForm({
      name: product.name || "",
      sku: product.sku || "",
      hsn_code: product.hsn_code || "",
      unit: product.unit || "pcs",
      sale_price: String(product.sale_price ?? ""),
      purchase_price: String(product.purchase_price ?? ""),
      gst_rate: String(Number(product.gst_rate ?? 18)),
      stock_qty: String(product.stock_qty ?? 0),
      low_stock_threshold: String(product.low_stock_threshold ?? 5),
    });
    setModalOpen(true);
  };

  const openAdjustModal = (product) => {
    setAdjustProduct(product);
    setAdjustType("adjustment_in");
    setAdjustQty("");
    setAdjustReason("");
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      showToast("Product name is required", "error");
      return;
    }
    if (Number(form.sale_price || 0) < 0 || Number(form.purchase_price || 0) < 0) {
      showToast("Prices cannot be negative", "error");
      return;
    }
    setSaving(true);
    const payload = {
      name: form.name.trim(),
      sku: form.sku.trim() || null,
      hsn_code: form.hsn_code.trim() || null,
      unit: form.unit.trim() || "pcs",
      sale_price: Number(form.sale_price || 0),
      purchase_price: Number(form.purchase_price || 0),
      gst_rate: Number(form.gst_rate),
      stock_qty: Number(form.stock_qty || 0),
      low_stock_threshold: Number(form.low_stock_threshold || 0),
    };

    try {
      if (editing) {
        await api.updateProduct(editing.id, payload);
        showToast("Product updated", "success");
      } else {
        await api.createProduct(payload);
        showToast("Product created", "success");
      }
      setModalOpen(false);
      loadProducts();
    } catch (err) {
      showToast(err.message || "Failed to save product", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustSubmit = async (e) => {
    e.preventDefault();
    if (!adjustProduct) return;
    if (!adjustQty || Number(adjustQty) <= 0) {
      showToast("Enter a quantity greater than 0", "error");
      return;
    }
    setAdjusting(true);
    try {
      const move = await api.adjustStock({
        product_id: adjustProduct.id,
        movement_type: adjustType,
        qty: Number(adjustQty),
        reason: adjustReason.trim() || null,
      });
      showToast(
        `Stock updated: ${adjustProduct.name} balance is now ${formatQty(move.balance_after)}`,
"success"
      );
      setAdjustProduct(null);
      loadProducts();
      if (activeTab === "history") loadMovements();
    } catch (err) {
      showToast(err.message || "Failed to adjust stock", "error");
    } finally {
      setAdjusting(false);
    }
  };

  const handleDelete = async (product) => {
    const ok = await confirm({
      title: `Archive "${product.name}"?`,
      message: "It will be hidden from active inventory and new invoices.",
      confirmLabel: "Archive",
      variant: "danger",
    });
    if (!ok) return;
    setDeletingId(product.id);
    try {
      await api.deleteProduct(product.id);
      showToast(`Archived ${product.name}`, "success");
      loadProducts();
    } catch (err) {
      showToast(err.message || "Failed to archive product", "error");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5 print:hidden">
      <PageHeader
        module="Inventory"
        title="Products & Inventory"
        subtitle="Warehouses, internal transfers, lots/serials, cycle counts, scrap, reorder rules, and barcode labels."
        actions={
          activeTab === "inventory" && (
            <div className="flex flex-wrap items-center gap-2">
              {products.length > 0 && (
                <button
                  type="button"
                  onClick={() => handlePrintLabels(products)}
                  className="btn-secondary text-xs min-h-[38px]"
                >
                  <Printer className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>Print Labels</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  id="add-product-btn"
                  onClick={openCreateModal}
                  className="btn-primary"
                >
                  <Plus className="w-4 h-4" strokeWidth={1.6} />
                  <span>Add Product</span>
                </button>
              )}
            </div>
          )
        }
      />

      {/* Section Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] overflow-x-auto no-scrollbar -mx-1 px-1">
        {[
          { id: "inventory", label: `Products (${products.length})`, icon: Package },
          { id: "transfers", label: "Transfers & WH", icon: Warehouse },
          { id: "ops", label: "Adjust & Scrap", icon: ClipboardCheck },
          { id: "lots", label: "Lots & Serials", icon: Boxes },
          { id: "reorder", label: "Reorder Rules", icon: RefreshCw },
          { id: "history", label: "Stock History", icon: History },
          { id: "analytics", label: "Analytics", icon: BarChart3 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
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

      {activeTab === "transfers" ? (
        <InventoryTransfersTab products={products} />
      ) : activeTab === "ops" ? (
        <InventoryOpsTab products={products} onStockChanged={loadProducts} />
      ) : activeTab === "lots" ? (
        <InventoryLotsTab products={products} />
      ) : activeTab === "reorder" ? (
        <InventoryReorderTab products={products} />
      ) : activeTab === "analytics" ? (
        <InventoryAnalyticsTab />
      ) : activeTab === "history" ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {MOVEMENT_FILTERS.map((f) => (
              <button
                key={f.value || "all"}
                type="button"
                onClick={() => setMovementTypeFilter(f.value)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold border whitespace-nowrap transition-colors ${
                  movementTypeFilter === f.value
                    ? "bg-[#18181b] text-zinc-100 border-zinc-600"
                    : "bg-[#111113] text-zinc-400 border-[#27272a] hover:text-zinc-200"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {movementsLoading ? (
            <ListSkeleton count={4} />
          ) : movements.length === 0 ? (
            <div className="surface-panel p-10 text-center space-y-3">
              <History className="w-9 h-9 text-zinc-600 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-zinc-200">No stock movements yet</p>
                <p className="text-xs text-zinc-500 mt-1">
                  Issued invoices, received purchase bills, and manual adjustments are logged here automatically.
                </p>
              </div>
              {movementTypeFilter && (
                <button
                  type="button"
                  onClick={() => setMovementTypeFilter("")}
                  className="btn-secondary min-h-[40px] text-xs mx-auto"
                >
                  Show all movement types
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {movements.map((move) => {
                const isPositive = Number(move.qty_change) >= 0;
                return (
                  <div
                    key={move.id}
                    className="surface-panel p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-zinc-100 truncate">
                          {move.product_name || "Product"}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#18181b] text-zinc-300 border border-[#27272a]">
                          {MOVEMENT_TYPE_LABELS[move.movement_type] || move.movement_type}
                        </span>
                        {move.product_sku && (
                          <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                            {move.product_sku}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-400 mt-1">
                        {move.reason || "—"}
                        {move.created_by_name && (
                          <span className="text-zinc-500"> • by {move.created_by_name}</span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500 mt-0.5 tabular-nums">
                        {fmtDate(move.created_at)}
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-md font-mono text-sm font-bold border tabular-nums ${
                          isPositive
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                            : "bg-rose-500/10 text-rose-400 border-rose-500/20"
                        }`}
                      >
                        {isPositive ? `+${formatQty(move.qty_change)}` : formatQty(move.qty_change)}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                        Balance: {formatQty(move.balance_after)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Filters */}
          <div className="surface-panel p-3.5 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
              <input
                type="search"
                id="product-search-input"
                placeholder="Search by name, SKU, or HSN code..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="input-field pl-9"
              />
            </div>
            <button
              type="button"
              onClick={() => setLowStockOnly((prev) => !prev)}
              className={`inline-flex items-center justify-center gap-2 rounded-md px-4 py-2.5 min-h-[40px] text-sm font-medium border transition-colors shrink-0 ${
                lowStockOnly
                  ? "bg-rose-500/10 text-rose-400 border-rose-500/20"
                  : "bg-[#18181b] text-zinc-300 border-[#27272a] hover:border-zinc-700"
              }`}
            >
              <AlertTriangle className="w-4 h-4" />
              <span>Low Stock Only</span>
            </button>
          </div>

          {/* List */}
          {loading ? (
            <CardGridSkeleton count={4} />
          ) : products.length === 0 ? (
            <div className="surface-panel p-10 text-center space-y-3">
              <Package className="w-9 h-9 text-zinc-600 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-zinc-200">No products found</p>
                <p className="text-xs text-zinc-500 mt-1">
                  {search || lowStockOnly
                    ? "Try clearing your search or low-stock filter."
                    : "Add your first product with HSN code and GST slab to start billing."}
                </p>
              </div>
              {search || lowStockOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setLowStockOnly(false);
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
                    <span>Add First Product</span>
                  </button>
                )
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {products.map((product) => {
                const isLow = Number(product.stock_qty) <= Number(product.low_stock_threshold);
                return (
                  <div
                    key={product.id}
                    className="surface-panel p-4 flex flex-col justify-between gap-4 hover:border-zinc-700 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-zinc-100 truncate">
                          {product.name}
                        </h3>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400 mt-1 font-mono tabular-nums">
                          <span>SKU: {product.sku || "—"}</span>
                          <span>HSN: {product.hsn_code || "—"}</span>
                        </div>
                      </div>
                      <GstBadge rate={product.gst_rate} label={tax.isNone ? 'none' : tax.taxName} />
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-md bg-[#18181b] border border-[#27272a] p-3">
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                          Sale Price
                        </div>
                        <div className="font-mono text-sm font-bold text-emerald-400 tabular-nums mt-0.5">
                          {money(product.sale_price)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                          Purchase
                        </div>
                        <div className="font-mono text-sm font-medium text-zinc-200 tabular-nums mt-0.5">
                          {money(product.purchase_price)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                          Stock
                        </div>
                        <div className="mt-0.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-mono font-semibold border ${
                              isLow
                                ? "bg-rose-500/10 text-rose-400 border-rose-500/20"
                                : "bg-[#18181b] text-zinc-100 border-zinc-600"
                            }`}
                          >
                            {isLow && <AlertTriangle className="w-3 h-3" />}
                            {formatQty(product.stock_qty)} {product.unit}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-[#27272a]/70">
                      <button
                        type="button"
                        onClick={() => setDetailProduct(product)}
                        className="btn-secondary py-1.5 px-3 text-xs"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>Details</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintLabels([product])}
                        className="btn-secondary py-1.5 px-2.5 text-xs"
                        title="Print Barcode Label"
                        aria-label={`Print barcode label for ${product.name}`}
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => openAdjustModal(product)}
                            className="inline-flex items-center gap-1.5 rounded-md bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-400 transition-colors"
                          >
                            <ArrowUpDown className="w-3.5 h-3.5" />
                            <span>Adjust Stock</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(product)}
                            className="btn-secondary py-1.5 px-3 text-xs"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === product.id}
                            onClick={() => handleDelete(product)}
                            className="btn-danger py-1.5 px-3 text-xs"
                          >
                            {deletingId === product.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                            <span>{deletingId === product.id ? "Archiving..." : "Delete"}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit Product" : "Add New Product"}
        subtitle="Configure pricing, HSN code, Indian GST rate, and stock alert level."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="prod-name" className="label-text">
              Product Name *
            </label>
            <input
              id="prod-name"
              type="text"
              required
              placeholder="e.g. Cotton Kurta XL"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="input-field"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="prod-sku" className="label-text">
                SKU
              </label>
              <input
                id="prod-sku"
                type="text"
                placeholder="e.g. CK-XL-01"
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="prod-hsn" className="label-text">
                {tax.taxCodeLabel}
              </label>
              <input
                id="prod-hsn"
                type="text"
                placeholder="e.g. 6205"
                value={form.hsn_code}
                onChange={(e) => setForm({ ...form, hsn_code: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="prod-unit" className="label-text">
                Unit
              </label>
              <input
                id="prod-unit"
                type="text"
                required
                placeholder="pcs, kg, box"
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="prod-sale-price" className="label-text">
                Sale Price ({sym})
              </label>
              <input
                id="prod-sale-price"
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="0.00"
                value={form.sale_price}
                onChange={(e) => setForm({ ...form, sale_price: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="prod-purchase-price" className="label-text">
                Purchase ({sym})
              </label>
              <input
                id="prod-purchase-price"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={form.purchase_price}
                onChange={(e) => setForm({ ...form, purchase_price: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="prod-gst" className="label-text">
                {tax.isNone ? 'Tax (Disabled)' : `${tax.taxName} Rate`}
              </label>
              <select
                id="prod-gst"
                value={form.gst_rate}
                onChange={(e) => setForm({ ...form, gst_rate: e.target.value })}
                className="input-field font-mono tabular-nums"
              >
                {GST_RATES.map((rate) => (
                  <option key={rate} value={String(rate)}>
                    {tax.isNone ? 'No Tax' : `${rate}% ${tax.taxName}`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="prod-stock" className="label-text">
                Current Stock
              </label>
              <input
                id="prod-stock"
                type="number"
                step="0.01"
                required
                value={form.stock_qty}
                onChange={(e) => setForm({ ...form, stock_qty: e.target.value })}
                className="input-field font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="prod-low-stock" className="label-text">
                Low Stock Alert
              </label>
              <input
                id="prod-low-stock"
                type="number"
                step="0.01"
                min="0"
                required
                value={form.low_stock_threshold}
                onChange={(e) =>
                  setForm({ ...form, low_stock_threshold: e.target.value })
                }
                className="input-field font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="btn-secondary min-h-[40px]"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary min-h-[40px]">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? "Saving..." : editing ? "Save Changes" : "Create Product"}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Manual Stock Adjustment Modal */}
      <Modal
        open={Boolean(adjustProduct)}
        onClose={() => setAdjustProduct(null)}
        title="Adjust Stock"
        subtitle={
          adjustProduct
            ? `${adjustProduct.name} • Current Balance: ${formatQty(adjustProduct.stock_qty)} ${
                adjustProduct.unit
              }`
            : ""
        }
      >
        <form onSubmit={handleAdjustSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="adj-type" className="label-text">
                Adjustment Type
              </label>
              <select
                id="adj-type"
                value={adjustType}
                onChange={(e) => setAdjustType(e.target.value)}
                className="input-field"
              >
                <option value="adjustment_in">Add Stock (+)</option>
                <option value="adjustment_out">Deduct Stock (−)</option>
                <option value="return">Customer Return (+)</option>
              </select>
            </div>
            <div>
              <label htmlFor="adj-qty" className="label-text">
                Quantity *
              </label>
              <input
                id="adj-qty"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="e.g. 10"
                value={adjustQty}
                onChange={(e) => setAdjustQty(e.target.value)}
                className="input-field font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label htmlFor="adj-reason" className="label-text">
              Reason / Note
            </label>
            <input
              id="adj-reason"
              type="text"
              placeholder="e.g. Damaged piece, opening count, stock audit"
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              className="input-field"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setAdjustProduct(null)}
              className="btn-secondary min-h-[40px]"
            >
              Cancel
            </button>
            <button type="submit" disabled={adjusting} className="btn-primary min-h-[40px]">
              {adjusting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{adjusting ? "Updating..." : "Record Adjustment"}</span>
            </button>
          </div>
        </form>
      </Modal>

      <ProductDetailModal
        product={detailProduct}
        onClose={() => setDetailProduct(null)}
      />

      <PrintableInventoryDocs
        mode="labels"
        company={company}
        products={printLabels}
      />
    </div>
  );
}
