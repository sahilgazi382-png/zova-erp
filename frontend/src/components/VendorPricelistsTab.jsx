import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Tag } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { formatCurrency, formatQty, getTaxLabels } from "../utils/format";

export function VendorPricelistsTab({ suppliers, products }) {
  const { company, canManagePurchases } = useAuth();
  const { showToast } = useToast();
  const tax = getTaxLabels(company);
  const money = (v, curr) => formatCurrency(v, curr || tax.currencyCode);

  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [supplierId, setSupplierId] = useState("");
  const [productId, setProductId] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [minQty, setMinQty] = useState("1");
  const [leadDays, setLeadDays] = useState("7");
  const [saving, setSaving] = useState(false);

  const loadRules = useCallback(async () => {
    try {
      const data = await api.listVendorPricelists();
      setRules(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load vendor pricelists", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!supplierId || !productId) return;
    setSaving(true);
    try {
      await api.saveVendorPricelist({
        supplier_id: supplierId,
        product_id: productId,
        unit_price: Number(unitPrice) || 0,
        min_qty: Math.max(1, Number(minQty) || 1),
        lead_time_days: Math.max(0, Number(leadDays) || 7),
        currency_code: tax.currencyCode,
      });
      setUnitPrice("");
      showToast("Vendor pricelist rule saved", "success");
      loadRules();
    } catch (err) {
      showToast(err.message || "Failed to save rule", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {canManagePurchases && (
        <form onSubmit={handleSave} className="surface-panel p-4 space-y-3">
          <div className="text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-zinc-400" />
            <span>Add / Update Vendor Price Rule</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="input-field text-xs">
              <option value="">Supplier...</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select required value={productId} onChange={(e) => setProductId(e.target.value)} className="input-field text-xs">
              <option value="">Product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input type="number" min="0" step="0.01" required placeholder="Unit price" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} className="input-field text-xs font-mono" />
            <input type="number" min="1" step="1" placeholder="MOQ" value={minQty} onChange={(e) => setMinQty(e.target.value)} className="input-field text-xs font-mono" />
            <div className="flex gap-2">
              <input type="number" min="0" placeholder="Days" value={leadDays} onChange={(e) => setLeadDays(e.target.value)} className="input-field text-xs font-mono w-20" />
              <button type="submit" disabled={saving} className="btn-primary text-xs flex-1 min-h-[38px]">
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>Save</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {loading ? (
        <div className="surface-panel p-6 text-center text-xs text-zinc-500">Loading pricelists...</div>
      ) : rules.length === 0 ? (
        <div className="surface-panel p-10 text-center text-xs text-zinc-500">
          No vendor price rules configured yet.
        </div>
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="table-head">
              <tr>
                <th className="py-2.5 px-3 text-left">Supplier</th>
                <th className="py-2.5 px-3 text-left">Product</th>
                <th className="py-2.5 px-3 text-right">Vendor Price</th>
                <th className="py-2.5 px-3 text-right">MOQ</th>
                <th className="py-2.5 px-3 text-right">Lead Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272a]/70">
              {rules.map((r) => (
                <tr key={r.id} className="table-row">
                  <td className="py-2.5 px-3 text-zinc-200">{r.supplier_name}</td>
                  <td className="py-2.5 px-3 text-zinc-300">{r.product_name}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-400 font-semibold">{money(r.unit_price, r.currency_code)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-zinc-400">{formatQty(r.min_qty)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-zinc-400">{r.lead_time_days}d</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
