import { useCallback, useEffect, useState } from "react";
import { Loader2, MessageSquare, Paperclip } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { formatDate, getTaxLabels } from "../utils/format";

const TABS = [
  { key: "general", label: "General" },
  { key: "sales", label: "Sales" },
  { key: "purchase", label: "Purchase" },
  { key: "inventory", label: "Inventory" },
  { key: "accounting", label: "Accounting / GST" },
  { key: "chatter", label: "Variants & Chatter" },
];

export function ProductDetailModal({ product, onClose }) {
  const { company, canManageInventory } = useAuth();
  const tax = getTaxLabels(company);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [tab, setTab] = useState("general");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [meta, setMeta] = useState({
    product_type: "storable",
    barcode: "",
    uom: "pcs",
    weight: "",
    volume: "",
    costing_method: "avco",
    tracking: "none",
    min_stock: "",
    max_stock: "",
    lead_time_days: "",
    sale_notes: "",
    purchase_notes: "",
    accounting_notes: "",
  });

  const [chatter, setChatter] = useState([]);
  const [msg, setMsg] = useState("");
  const [posting, setPosting] = useState(false);

  const load = useCallback(async () => {
    if (!product) return;
    setLoading(true);
    try {
      const [mRes, cRes] = await Promise.allSettled([
        api.getProductMeta(product.id),
        api.getInventoryChatter("product", product.id),
      ]);
      if (mRes.status === "fulfilled" && mRes.value) {
        const m = mRes.value;
        setMeta({
          product_type: m.product_type || "storable",
          barcode: m.barcode || "",
          uom: m.uom || product.unit || "pcs",
          weight: m.weight != null ? String(m.weight) : "",
          volume: m.volume != null ? String(m.volume) : "",
          costing_method: m.costing_method || "avco",
          tracking: m.tracking || "none",
          min_stock: m.min_stock != null ? String(m.min_stock) : "",
          max_stock: m.max_stock != null ? String(m.max_stock) : "",
          lead_time_days: m.lead_time_days != null ? String(m.lead_time_days) : "",
          sale_notes: m.sale_notes || "",
          purchase_notes: m.purchase_notes || "",
          accounting_notes: m.accounting_notes || "",
        });
      }
      if (cRes.status === "fulfilled") setChatter(Array.isArray(cRes.value) ? cRes.value : []);
    } finally {
      setLoading(false);
    }
  }, [product]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveMeta = async () => {
    if (!product) return;
    setSaving(true);
    try {
      await api.saveProductMeta(product.id, {
        product_type: meta.product_type,
        barcode: meta.barcode.trim() || null,
        uom: meta.uom.trim() || "pcs",
        weight: meta.weight === "" ? null : Number(meta.weight),
        volume: meta.volume === "" ? null : Number(meta.volume),
        costing_method: meta.costing_method,
        tracking: meta.tracking,
        min_stock: meta.min_stock === "" ? null : Number(meta.min_stock),
        max_stock: meta.max_stock === "" ? null : Number(meta.max_stock),
        lead_time_days: meta.lead_time_days === "" ? null : Number(meta.lead_time_days),
        sale_notes: meta.sale_notes || null,
        purchase_notes: meta.purchase_notes || null,
        accounting_notes: meta.accounting_notes || null,
      });
      showToast("Product details saved", "success");
    } catch (err) {
      showToast(err.message || "Failed to save metadata", "error");
    } finally {
      setSaving(false);
    }
  };

  const handlePost = async (e) => {
    e.preventDefault();
    if (!product || !msg.trim()) return;
    setPosting(true);
    try {
      const entry = await api.postInventoryChatter("product", product.id, {
        entry_type: "note",
        message: msg.trim(),
      });
      setChatter((prev) => [entry, ...prev]);
      setMsg("");
    } catch (err) {
      showToast(err.message || "Failed to post note", "error");
    } finally {
      setPosting(false);
    }
  };

  return (
    <Modal
      open={Boolean(product)}
      onClose={onClose}
      title={product?.name || "Product"}
      subtitle={`SKU: ${product?.sku || "—"} • HSN: ${product?.hsn_code || "—"}`}
      size="lg"
    >
      {loading ? (
        <div className="py-8 flex justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-zinc-400" />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex gap-1 overflow-x-auto p-1 rounded-md bg-[#18181b] border border-[#27272a]">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`px-2.5 py-1.5 rounded text-xs font-medium whitespace-nowrap ${
                  tab === t.key ? "bg-[#27272a] text-zinc-100 border border-zinc-700" : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === "general" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="label-text">Product Type</label>
                <select value={meta.product_type} onChange={(e) => setMeta({ ...meta, product_type: e.target.value })} className="input-field">
                  <option value="storable">Storable Product</option>
                  <option value="consumable">Consumable</option>
                  <option value="service">Service</option>
                </select>
              </div>
              <div>
                <label className="label-text">Barcode (EAN / Code128)</label>
                <input type="text" value={meta.barcode} onChange={(e) => setMeta({ ...meta, barcode: e.target.value })} className="input-field font-mono" placeholder="8901234567890" />
              </div>
              <div>
                <label className="label-text">Unit of Measure (UoM)</label>
                <input type="text" value={meta.uom} onChange={(e) => setMeta({ ...meta, uom: e.target.value })} className="input-field" />
              </div>
              <div>
                <label className="label-text">Costing Method</label>
                <select value={meta.costing_method} onChange={(e) => setMeta({ ...meta, costing_method: e.target.value })} className="input-field">
                  <option value="fifo">FIFO</option>
                  <option value="avco">Average Cost (AVCO)</option>
                  <option value="standard">Standard Price</option>
                </select>
              </div>
            </div>
          )}

          {tab === "sales" && (
            <div>
              <label className="label-text">Sales Description / Quotation Notes</label>
              <textarea rows={4} value={meta.sale_notes} onChange={(e) => setMeta({ ...meta, sale_notes: e.target.value })} className="input-field text-xs resize-none" placeholder="Printed on sales orders and quotations..." />
            </div>
          )}

          {tab === "purchase" && (
            <div className="space-y-3">
              <div>
                <label className="label-text">Vendor Lead Time (days)</label>
                <input type="number" min="0" value={meta.lead_time_days} onChange={(e) => setMeta({ ...meta, lead_time_days: e.target.value })} className="input-field font-mono" />
              </div>
              <div>
                <label className="label-text">Purchase / RFQ Notes</label>
                <textarea rows={3} value={meta.purchase_notes} onChange={(e) => setMeta({ ...meta, purchase_notes: e.target.value })} className="input-field text-xs resize-none" />
              </div>
            </div>
          )}

          {tab === "inventory" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label-text">Tracking</label>
                <select value={meta.tracking} onChange={(e) => setMeta({ ...meta, tracking: e.target.value })} className="input-field">
                  <option value="none">No Tracking</option>
                  <option value="lot">By Lots / Batches</option>
                  <option value="serial">By Unique Serial Number</option>
                </select>
              </div>
              <div>
                <label className="label-text">Weight (kg)</label>
                <input type="number" min="0" step="0.01" value={meta.weight} onChange={(e) => setMeta({ ...meta, weight: e.target.value })} className="input-field font-mono" />
              </div>
              <div>
                <label className="label-text">Min Stock</label>
                <input type="number" min="0" step="0.01" value={meta.min_stock} onChange={(e) => setMeta({ ...meta, min_stock: e.target.value })} className="input-field font-mono" />
              </div>
              <div>
                <label className="label-text">Max Stock</label>
                <input type="number" min="0" step="0.01" value={meta.max_stock} onChange={(e) => setMeta({ ...meta, max_stock: e.target.value })} className="input-field font-mono" />
              </div>
            </div>
          )}

          {tab === "accounting" && (
            <div>
              <label className="label-text">Accounting / Tax Notes ({tax.taxName})</label>
              <textarea rows={4} value={meta.accounting_notes} onChange={(e) => setMeta({ ...meta, accounting_notes: e.target.value })} className="input-field text-xs resize-none" placeholder="Income/Expense account notes, HSN remarks..." />
            </div>
          )}

          {tab === "chatter" && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Product Chatter</span>
              </div>
              {canManageInventory && (
                <form onSubmit={handlePost} className="flex gap-2">
                  <input type="text" placeholder="Add internal note..." value={msg} onChange={(e) => setMsg(e.target.value)} className="input-field flex-1 text-xs" />
                  <button type="submit" disabled={posting} className="btn-primary text-xs px-3">
                    {posting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Post"}
                  </button>
                </form>
              )}
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {chatter.map((c) => (
                  <div key={c.id} className="rounded border border-[#27272a] bg-[#09090b] p-2.5 text-xs">
                    <div className="flex justify-between text-[11px] text-zinc-500">
                      <span className="font-semibold text-zinc-300">{c.author_name || "Team"}</span>
                      <span className="font-mono">{fmtDate(c.created_at)}</span>
                    </div>
                    <p className="text-zinc-200 mt-1">{c.message}</p>
                    {c.attachment?.filename && (
                      <div className="flex items-center gap-1 text-[11px] text-sky-400 mt-1">
                        <Paperclip className="w-3 h-3" />
                        <span>{c.attachment.filename}</span>
                      </div>
                    )}
                  </div>
                ))}
                {chatter.length === 0 && <p className="text-xs text-zinc-500">No notes yet.</p>}
              </div>
            </div>
          )}

          {tab !== "chatter" && canManageInventory && (
            <div className="flex justify-end gap-2 pt-3 border-t border-[#27272a]">
              <button type="button" onClick={onClose} className="btn-secondary">Close</button>
              <button type="button" disabled={saving} onClick={handleSaveMeta} className="btn-primary">
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save Details</span>
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
