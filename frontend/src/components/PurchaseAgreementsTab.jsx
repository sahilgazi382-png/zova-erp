import { useCallback, useEffect, useState } from "react";
import { Award, FileSpreadsheet, Loader2, Plus, Scale } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { formatCurrency, formatDate, formatQty, getTaxLabels } from "../utils/format";

export function PurchaseAgreementsTab({ suppliers, products, onChanged }) {
  const { company, canManagePurchases } = useAuth();
  const { showToast } = useToast();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const [agreements, setAgreements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [agType, setAgType] = useState("blanket");
  const [title, setTitle] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [prodId, setProdId] = useState("");
  const [targetQty, setTargetQty] = useState("100");
  const [unitPrice, setUnitPrice] = useState("");
  const [saving, setSaving] = useState(false);

  // Compare tender modal
  const [compareData, setCompareData] = useState(null);
  const [comparing, setComparing] = useState(false);

  // Add quote RFQ to tender
  const [quoteTargetAg, setQuoteTargetAg] = useState(null);
  const [qSupplierId, setQSupplierId] = useState("");
  const [qUnitPrice, setQUnitPrice] = useState("");
  const [qDelivery, setQDelivery] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api.listPurchaseAgreements();
      setAgreements(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load agreements", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!title.trim() || !prodId) return;
    setSaving(true);
    try {
      await api.createPurchaseAgreement({
        agreement_type: agType,
        title: title.trim(),
        supplier_id: agType === "blanket" ? supplierId || null : null,
        valid_until: validUntil || null,
        items: [
          {
            product_id: prodId,
            target_qty: Number(targetQty) || 1,
            unit_price: Number(unitPrice) || 0,
            tax_rate: products.find((p) => p.id === prodId)?.gst_rate ?? 18,
          },
        ],
      });
      setCreateOpen(false);
      setTitle("");
      setUnitPrice("");
      showToast(`${agType === "blanket" ? "Blanket Order" : "Tender"} created`, "success");
      load();
    } catch (err) {
      showToast(err.message || "Failed to create agreement", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleBlanketPo = async (ag) => {
    try {
      const created = await api.createPoFromAgreement(ag.id, {});
      showToast(`Confirmed PO ${created.po_number} created from ${ag.agreement_number}`, "success");
      load();
      onChanged?.();
    } catch (err) {
      showToast(err.message || "Failed to create PO from blanket order", "error");
    }
  };

  const handleCompare = async (ag) => {
    setComparing(true);
    try {
      const data = await api.compareAgreementQuotes(ag.id);
      setCompareData(data);
    } catch (err) {
      showToast(err.message || "Failed to compare quotes", "error");
    } finally {
      setComparing(false);
    }
  };

  const handleAward = async (agreementId, winningOrderId) => {
    try {
      const awarded = await api.createPoFromAgreement(agreementId, {
        winning_order_id: winningOrderId,
      });
      setCompareData(null);
      showToast(`Tender awarded! Confirmed ${awarded.po_number}`, "success");
      load();
      onChanged?.();
    } catch (err) {
      showToast(err.message || "Failed to award tender", "error");
    }
  };

  const handleAddTenderQuote = async (e) => {
    e.preventDefault();
    if (!quoteTargetAg || !qSupplierId) return;
    setSaving(true);
    try {
      const item = quoteTargetAg.items[0];
      await api.createProcurementOrder({
        supplier_id: qSupplierId,
        agreement_id: quoteTargetAg.id,
        expected_delivery_date: qDelivery || null,
        notes: `Tender quote for ${quoteTargetAg.agreement_number}`,
        items: [
          {
            product_id: item.product_id,
            ordered_qty: item.target_qty,
            unit_price: Number(qUnitPrice) || item.unit_price,
            tax_rate: item.tax_rate,
          },
        ],
      });
      setQuoteTargetAg(null);
      setQUnitPrice("");
      showToast("Vendor RFQ quote added to tender", "success");
      load();
      onChanged?.();
    } catch (err) {
      showToast(err.message || "Failed to add quote", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-zinc-400">
          Manage contracted Blanket Orders and Call for Tenders with side-by-side quote comparison.
        </p>
        {canManagePurchases && (
          <button
            type="button"
            id="proc-new-agreement-btn"
            onClick={() => {
              setSupplierId(suppliers[0]?.id || "");
              setProdId(products[0]?.id || "");
              setCreateOpen(true);
            }}
            className="btn-primary text-xs min-h-[36px] shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Agreement</span>
          </button>
        )}
      </div>

      {loading ? (
        <div className="surface-panel p-4"><ListSkeleton count={3} /></div>
      ) : agreements.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-1.5">
          <FileSpreadsheet className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
          <div className="text-sm font-medium text-zinc-200">No purchase agreements yet</div>
          <p className="text-xs text-zinc-500">Create a Blanket Order or Call for Tenders to compare vendor quotes.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {agreements.map((ag) => {
            const item = ag.items[0];
            const pct = item && item.target_qty > 0 ? Math.min(100, Math.round((item.ordered_qty / item.target_qty) * 100)) : 0;
            return (
              <div key={ag.id} className="surface-panel p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-zinc-100">{ag.agreement_number}</span>
                      <span className={`text-[10px] uppercase px-1.5 py-0.5 rounded border ${ag.agreement_type === "blanket" ? "bg-sky-500/10 text-sky-400 border-sky-500/20" : "bg-violet-500/10 text-violet-400 border-violet-500/20"}`}>
                        {ag.agreement_type}
                      </span>
                      <span className="text-[10px] uppercase px-1.5 py-0.5 rounded border border-[#27272a] text-zinc-400">
                        {ag.status}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-zinc-100 mt-1">{ag.title}</h3>
                    <div className="text-[11px] text-zinc-500">
                      {ag.supplier_name ? `${ag.supplier_name} • ` : `${ag.linked_order_ids.length} quotes • `}
                      {ag.valid_until ? `Valid until ${fmtDate(ag.valid_until)}` : "Open ended"}
                    </div>
                  </div>
                </div>

                {item && (
                  <div className="rounded-md bg-[#09090b] border border-[#27272a] p-2.5 space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-zinc-300 font-medium truncate">{item.description}</span>
                      <span className="font-mono text-emerald-400">{money(item.unit_price)}/u</span>
                    </div>
                    {ag.agreement_type === "blanket" && (
                      <>
                        <div className="h-1.5 rounded-full bg-[#18181b] overflow-hidden">
                          <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="flex justify-between text-[10px] font-mono text-zinc-500">
                          <span>Ordered: {formatQty(item.ordered_qty)} / {formatQty(item.target_qty)}</span>
                          <span>Remaining: {formatQty(item.remaining_qty)}</span>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {canManagePurchases && (
                  <div className="flex flex-wrap gap-2">
                    {ag.agreement_type === "blanket" && item?.remaining_qty > 0 && (
                      <button type="button" onClick={() => handleBlanketPo(ag)} className="btn-primary text-xs py-1.5">
                        Create PO
                      </button>
                    )}
                    {ag.agreement_type === "tender" && ag.status === "open" && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setQuoteTargetAg(ag);
                            setQSupplierId(suppliers[0]?.id || "");
                            setQUnitPrice(String(item?.unit_price || ""));
                          }}
                          className="btn-secondary text-xs py-1.5"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Quote
                        </button>
                        <button
                          type="button"
                          disabled={comparing || ag.linked_order_ids.length === 0}
                          onClick={() => handleCompare(ag)}
                          className="btn-primary text-xs py-1.5"
                        >
                          <Scale className="w-3.5 h-3.5" /> Compare Quotes
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create Agreement Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New Purchase Agreement">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <select value={agType} onChange={(e) => setAgType(e.target.value)} className="input-field text-xs">
              <option value="blanket">Blanket Order (Fixed Contract)</option>
              <option value="tender">Call for Tenders (Compare Quotes)</option>
            </select>
            <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="input-field text-xs font-mono" />
          </div>
          <input type="text" required placeholder="Agreement title (e.g. Q1 Packaging Tender)" value={title} onChange={(e) => setTitle(e.target.value)} className="input-field text-xs" />
          {agType === "blanket" && (
            <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="input-field text-xs">
              <option value="">Select vendor...</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <div className="grid grid-cols-3 gap-2">
            <select required value={prodId} onChange={(e) => setProdId(e.target.value)} className="input-field text-xs col-span-1">
              <option value="">Product...</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input type="number" min="1" required placeholder="Target Qty" value={targetQty} onChange={(e) => setTargetQty(e.target.value)} className="input-field text-xs font-mono" />
            <input type="number" min="0" step="0.01" required placeholder="Target Price" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} className="input-field text-xs font-mono" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Create</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Tender Quote Modal */}
      <Modal open={Boolean(quoteTargetAg)} onClose={() => setQuoteTargetAg(null)} title={`Add Vendor Quote — ${quoteTargetAg?.agreement_number || ""}`}>
        <form onSubmit={handleAddTenderQuote} className="space-y-3">
          <select required value={qSupplierId} onChange={(e) => setQSupplierId(e.target.value)} className="input-field text-xs">
            <option value="">Select supplier...</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input type="number" min="0" step="0.01" required placeholder="Quoted Unit Price" value={qUnitPrice} onChange={(e) => setQUnitPrice(e.target.value)} className="input-field text-xs font-mono" />
            <input type="date" value={qDelivery} onChange={(e) => setQDelivery(e.target.value)} className="input-field text-xs font-mono" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setQuoteTargetAg(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">Submit Quote</button>
          </div>
        </form>
      </Modal>

      {/* Quote Comparison Modal */}
      <Modal open={Boolean(compareData)} onClose={() => setCompareData(null)} title={`Quote Comparison — ${compareData?.agreement_number || ""}`}>
        {compareData && (
          <div className="space-y-3">
            <div className="divide-y divide-[#27272a] border border-[#27272a] rounded-md">
              {compareData.quotes.map((q) => {
                const isBest = q.order_id === compareData.best_price_order_id;
                const isFast = q.order_id === compareData.fastest_delivery_order_id;
                return (
                  <div key={q.order_id} className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 font-medium text-zinc-100">
                        <span>{q.supplier_name}</span>
                        <span className="font-mono text-[10px] text-zinc-500">({q.po_number})</span>
                        {isBest && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">Best Price</span>}
                        {isFast && <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20">Fastest</span>}
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        Delivery: {q.expected_delivery_date ? fmtDate(q.expected_delivery_date) : "TBD"} • {q.payment_terms || "Standard"}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-zinc-100">{money(q.grand_total)}</span>
                      <button type="button" onClick={() => handleAward(compareData.agreement_id, q.order_id)} className="btn-primary text-xs py-1 px-2.5">
                        <Award className="w-3.5 h-3.5" /> Award PO
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
