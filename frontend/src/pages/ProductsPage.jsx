import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Edit3,
  Package,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { Modal } from "../components/Modal";
import { GstBadge } from "../components/StatusBadge";
import { GST_RATES } from "../constants/indianStates";
import { formatINR, formatQty } from "../utils/format";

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

export function ProductsPage() {
  const { isAdmin } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState("");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listProducts({
        search: search.trim() || undefined,
        low_stock: lowStockOnly ? "true" : undefined,
      });
      setProducts(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load products", "error");
    } finally {
      setLoading(false);
    }
  }, [search, lowStockOnly, showToast]);

  useEffect(() => {
    const timer = setTimeout(loadProducts, 200);
    return () => clearTimeout(timer);
  }, [loadProducts]);

  const openCreateModal = useCallback(() => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    if (searchParams.get("new") === "1" && isAdmin) {
      openCreateModal();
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

  const handleSave = async (e) => {
    e.preventDefault();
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

  const handleDelete = async (product) => {
    if (!window.confirm(`Archive "${product.name}"? It will be hidden from active inventory.`)) {
      return;
    }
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
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-50">Products</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Inventory, HSN codes, Indian GST slabs, and low-stock alerts.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            id="add-product-btn"
            onClick={openCreateModal}
            className="btn-primary self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Add Product</span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="glass-panel p-3.5 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            id="product-search-input"
            placeholder="Search by name, SKU, or HSN code..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field pl-10"
          />
        </div>
        <button
          type="button"
          onClick={() => setLowStockOnly((prev) => !prev)}
          className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium border transition-colors shrink-0 ${
            lowStockOnly
              ? "bg-rose-500/15 text-rose-300 border-rose-500/35"
              : "bg-obsidian-950/75 text-slate-300 border-slate-700/60 hover:border-slate-600"
          }`}
        >
          <AlertTriangle className="w-4 h-4" />
          <span>Low Stock Only</span>
        </button>
      </div>

      {/* List */}
      {loading ? (
        <div className="glass-panel p-10 text-center text-sm text-slate-400">
          Loading products...
        </div>
      ) : products.length === 0 ? (
        <div className="glass-panel p-10 text-center">
          <Package className="w-9 h-9 text-slate-600 mx-auto mb-2.5" />
          <p className="text-sm font-semibold text-slate-200">No products found</p>
          <p className="text-xs text-slate-500 mt-1">
            {search || lowStockOnly
              ? "Try clearing your search or low-stock filter."
              : "Add your first product with HSN code and GST slab to start billing."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {products.map((product) => {
            const isLow = Number(product.stock_qty) <= Number(product.low_stock_threshold);
            return (
              <div
                key={product.id}
                className="glass-panel p-4 flex flex-col justify-between gap-4 hover:border-slate-600/60 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-100 truncate">
                      {product.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 mt-1 font-mono">
                      <span>SKU: {product.sku || "—"}</span>
                      <span>HSN: {product.hsn_code || "—"}</span>
                    </div>
                  </div>
                  <GstBadge rate={product.gst_rate} />
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-xl bg-obsidian-950/65 border border-slate-800/80 p-3">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Sale Price
                    </div>
                    <div className="font-mono text-sm font-bold text-emerald-300 tabular-nums mt-0.5">
                      {formatINR(product.sale_price)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Purchase
                    </div>
                    <div className="font-mono text-sm font-medium text-slate-200 tabular-nums mt-0.5">
                      {formatINR(product.purchase_price)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Stock
                    </div>
                    <div className="mt-0.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-mono font-semibold border ${
                          isLow
                            ? "bg-rose-500/15 text-rose-300 border-rose-500/35"
                            : "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                        }`}
                      >
                        {isLow && <AlertTriangle className="w-3 h-3" />}
                        {formatQty(product.stock_qty)} {product.unit}
                      </span>
                    </div>
                  </div>
                </div>

                {isAdmin && (
                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-800/60">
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
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletingId === product.id ? "..." : "Delete"}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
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
                className="input-field font-mono"
              />
            </div>
            <div>
              <label htmlFor="prod-hsn" className="label-text">
                HSN Code
              </label>
              <input
                id="prod-hsn"
                type="text"
                placeholder="e.g. 6205"
                value={form.hsn_code}
                onChange={(e) => setForm({ ...form, hsn_code: e.target.value })}
                className="input-field font-mono"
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
                Sale Price (₹)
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
                className="input-field font-mono"
              />
            </div>
            <div>
              <label htmlFor="prod-purchase-price" className="label-text">
                Purchase (₹)
              </label>
              <input
                id="prod-purchase-price"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={form.purchase_price}
                onChange={(e) => setForm({ ...form, purchase_price: e.target.value })}
                className="input-field font-mono"
              />
            </div>
            <div>
              <label htmlFor="prod-gst" className="label-text">
                GST Slab
              </label>
              <select
                id="prod-gst"
                value={form.gst_rate}
                onChange={(e) => setForm({ ...form, gst_rate: e.target.value })}
                className="input-field font-mono"
              >
                {GST_RATES.map((rate) => (
                  <option key={rate} value={String(rate)}>
                    {rate}% GST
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
                className="input-field font-mono"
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
                className="input-field font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? "Saving..." : editing ? "Save Changes" : "Create Product"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
