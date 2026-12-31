import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRightCircle,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";
import { Modal } from "./Modal";
import { ListSkeleton } from "./Skeleton";
import { InvoiceStatusBadge } from "./StatusBadge";
import { GST_RATES, INDIAN_STATES } from "../constants/indianStates";
import {
  calculateInvoicePreview,
  formatCurrency,
  formatDate,
  formatQty,
  getCurrencySymbol,
  getTaxLabels,
} from "../utils/format";

const QUOTE_FILTERS = ["all", "draft", "sent", "accepted", "converted", "rejected"];

function makeEmptyLine() {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    product_id: "",
    qty: "1",
    unit_price: "",
    gst_rate: "18",
  };
}

export function QuotationsTab({
  customers = [],
  products = [],
  customerMap = {},
  productMap = {},
  refsLoading = false,
  refsError = "",
  onRefreshRefs,
  onConverted,
  createOpen,
  setCreateOpen,
}) {
  const { company, canManageSales: isAdmin } = useAuth();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const sym = getCurrencySymbol(tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);
  const { showToast } = useToast();

  const [quotations, setQuotations] = useState([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);

  const [customerId, setCustomerId] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([makeEmptyLine()]);
  const [submitting, setSubmitting] = useState(false);

  const [selectedQuote, setSelectedQuote] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const loadQuotations = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listQuotations(
        statusFilter !== "all" ? { status: statusFilter } : undefined
      );
      setQuotations(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load quotations", "error");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, showToast]);

  useEffect(() => {
    loadQuotations();
  }, [loadQuotations]);

  useEffect(() => {
    if (createOpen) {
      setCustomerId("");
      setPlaceOfSupply("");
      setValidUntil("");
      setNotes("");
      setLines([makeEmptyLine()]);
      if (customers.length === 0 || products.length === 0) {
        onRefreshRefs?.();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createOpen]);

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

  const handleCreateQuotation = async () => {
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
      const created = await api.createQuotation({
        customer_id: customerId,
        valid_until: validUntil || null,
        place_of_supply: effectiveSupplyState || null,
        notes: notes.trim() || null,
        items: validItems.map((line) => ({
          product_id: line.product_id,
          qty: Number(line.qty),
          unit_price: line.unit_price !== "" ? Number(line.unit_price) : undefined,
          gst_rate: Number(line.gst_rate),
        })),
      });
      showToast(`Quotation ${created.quote_number} created`, "success");
      setCreateOpen(false);
      loadQuotations();
    } catch (err) {
      showToast(err.message || "Failed to create quotation", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (quote, nextStatus) => {
    setBusyId(quote.id);
    try {
      await api.updateQuotationStatus(quote.id, nextStatus);
      showToast(`Quotation ${quote.quote_number} marked as ${nextStatus}`, "success");
      loadQuotations();
    } catch (err) {
      showToast(err.message || "Failed to update status", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleConvert = async (quote, targetStatus = "draft") => {
    setBusyId(quote.id);
    try {
      const invoice = await api.convertQuotation(quote.id, targetStatus);
      showToast(
        `Converted ${quote.quote_number} → ${invoice.invoice_number} (${invoice.status})`,
"success"
      );
      setSelectedQuote(null);
      loadQuotations();
      onConverted?.(invoice);
    } catch (err) {
      showToast(err.message || "Failed to convert quotation", "error");
    } finally {
      setBusyId(null);
    }
  };

  const openDetail = async (quote) => {
    setSelectedQuote(quote);
    setDetailLoading(true);
    try {
      const full = await api.getQuotation(quote.id);
      setSelectedQuote(full);
    } catch (err) {
      showToast(err.message || "Failed to load quotation items", "error");
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {QUOTE_FILTERS.map((st) => (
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
        <ListSkeleton count={3} />
      ) : quotations.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <FileSpreadsheet className="w-9 h-9 text-zinc-600 mx-auto" />
          <div>
            <p className="text-sm font-semibold text-zinc-200">No quotations found</p>
            <p className="text-xs text-zinc-500 mt-1">
              {statusFilter !== "all"
                ? `No ${statusFilter} quotations yet.`
                : "Send a GST estimate to a customer and convert it to an invoice in one tap."}
            </p>
          </div>
          {statusFilter !== "all" ? (
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className="btn-secondary min-h-[40px] text-xs mx-auto"
            >
              Show all quotations
            </button>
          ) : (
            isAdmin && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="btn-primary min-h-[40px] text-xs mx-auto"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Quotation</span>
              </button>
            )
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {quotations.map((quote) => {
            const cust = customerMap[quote.customer_id];
            const busy = busyId === quote.id;
            const canConvert = quote.status !== "converted" && quote.status !== "rejected";
            return (
              <div
                key={quote.id}
                className="surface-panel p-4 flex flex-col gap-3.5 hover:border-zinc-700 transition-colors"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold text-zinc-100 tabular-nums">
                        {quote.quote_number}
                      </span>
                      <InvoiceStatusBadge status={quote.status} />
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[#18181b] text-zinc-300 border border-[#27272a] tabular-nums">
                        {Number(quote.igst_total) > 0 ? "IGST" : "CGST + SGST"}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 mt-1.5">
                      <span className="text-zinc-200 font-medium">
                        {cust?.name || "Customer"}
                      </span>{" "}
                      • {fmtDate(quote.quote_date)}
                      {quote.valid_until && (
                        <span> • Valid till {fmtDate(quote.valid_until)}</span>
                      )}
                    </div>
                  </div>
                  <div className="sm:text-right shrink-0">
                    <div className="font-mono text-lg font-semibold text-sky-400 tabular-nums">
                      {money(quote.grand_total)}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
                      Taxable {money(quote.subtotal)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#27272a]/80">
                  <button
                    type="button"
                    onClick={() => openDetail(quote)}
                    className="btn-secondary py-1.5 px-3 text-xs"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View Items</span>
                  </button>

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2">
                      {quote.status === "draft" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStatusChange(quote, "sent")}
                          className="inline-flex items-center gap-1.5 rounded-md bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-400 transition-colors disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Mark Sent</span>
                        </button>
                      )}
                      {quote.status === "sent" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStatusChange(quote, "accepted")}
                          className="inline-flex items-center gap-1.5 rounded-md bg-teal-500/10 hover:bg-teal-500/15 border border-teal-500/20 px-3 py-1.5 text-xs font-semibold text-teal-400 transition-colors disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                      )}
                      {canConvert && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleConvert(quote, "draft")}
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-400 transition-colors disabled:opacity-50"
                        >
                          <ArrowRightCircle className="w-3.5 h-3.5" />
                          <span>Convert to Invoice</span>
                        </button>
                      )}
                      {canConvert && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStatusChange(quote, "rejected")}
                          className="btn-danger py-1.5 px-3 text-xs"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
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

      {/* Create Quotation Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={`Create ${tax.taxName} Quotation`}
        subtitle="Prepare an estimate with live GST preview. Convert to an invoice anytime in one tap."
        size="xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="qt-customer" className="label-text">
                Customer *
              </label>
              <select
                id="qt-customer"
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
                    {c.name} {c.state_code ? `(${c.state_code})` : ""}
                  </option>
                ))}
              </select>
              {refsError && (
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-rose-400">
                  <span className="truncate">{refsError}</span>
                  <button
                    type="button"
                    onClick={() => onRefreshRefs?.()}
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
              <label htmlFor="qt-pos" className="label-text">
                Place of Supply
              </label>
              <select
                id="qt-pos"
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
            <div>
              <label htmlFor="qt-valid" className="label-text">
                Valid Until
              </label>
              <input
                id="qt-valid"
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="input-field font-mono tabular-nums"
              />
            </div>
          </div>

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
              const linePreview = preview.lines[index] || { line_total: 0, taxable_amount: 0 };
              const prod = productMap[line.product_id];
              return (
                <div
                  key={line.key}
                  className="rounded-md bg-[#18181b] border border-[#27272a] p-3 space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Quotation product line ${index + 1}`}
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
                          {p.name} — {money(p.sale_price)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeLine(line.key)}
                      disabled={lines.length === 1}
                      className="p-2 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-30 transition-colors"
                      aria-label="Remove line"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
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
                  <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 tabular-nums">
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
            <label htmlFor="qt-notes" className="label-text">
              Notes / Terms
            </label>
            <textarea
              id="qt-notes"
              rows={2}
              placeholder="Validity terms, delivery timeline..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="input-field resize-none text-xs"
            />
          </div>

          <div className="rounded-md bg-[#18181b] border border-sky-500/20 p-4 space-y-1.5 font-mono text-xs tabular-nums">
            <div className="flex items-center justify-between mb-1">
              <span className="font-sans text-xs font-bold uppercase tracking-wider text-sky-400">
                Quote Estimate Summary
              </span>
              <span className="text-[11px] text-sky-400">
                {tax.isNone ? "No Tax" : tax.isGst ? (preview.isInterState ? "Inter-State (IGST)" : "Intra-State (CGST + SGST)") : tax.taxName}
              </span>
            </div>
            <div className="flex justify-between text-zinc-300">
              <span>Subtotal</span>
              <span>{money(preview.subtotal)}</span>
            </div>
            {(preview.isInterState || preview.isSingleTax) ? (
              <div className="flex justify-between text-zinc-300">
                <span>{tax.isGst ? "IGST" : tax.taxName}</span>
                <span>{money(preview.igstTotal)}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between text-zinc-300">
                  <span>CGST</span>
                  <span>{money(preview.cgstTotal)}</span>
                </div>
                <div className="flex justify-between text-zinc-300">
                  <span>SGST</span>
                  <span>{money(preview.sgstTotal)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between text-sm font-bold text-sky-400 pt-2 border-t border-sky-500/20">
              <span>Estimated Total</span>
              <span>{money(preview.grandTotal)}</span>
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="btn-secondary min-h-[40px]"
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCreateQuotation}
              disabled={submitting}
              className="btn-primary min-h-[40px]"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{submitting ? "Creating..." : "Save Quotation"}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Quotation Detail Modal */}
      <Modal
        open={Boolean(selectedQuote)}
        onClose={() => setSelectedQuote(null)}
        title={selectedQuote ? selectedQuote.quote_number : "Quotation"}
        subtitle={
          selectedQuote
            ? `${customerMap[selectedQuote.customer_id]?.name || "Customer"} • ${fmtDate(
                selectedQuote.quote_date
              )}`
            : ""
        }
        size="lg"
      >
        {selectedQuote && (
          <div className="space-y-4">
            <InvoiceStatusBadge status={selectedQuote.status} />

            {detailLoading ? (
              <ListSkeleton count={2} />
            ) : (
              <div className="rounded-md bg-[#18181b] border border-[#27272a] divide-y divide-[#27272a]/80">
                {(selectedQuote.items || []).map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-zinc-100">{item.description}</div>
                      <div className="font-mono text-zinc-400 mt-1 tabular-nums">
                        {formatQty(item.qty)} × {money(item.unit_price)} • GST{" "}
                        {Number(item.gst_rate)}%
                      </div>
                    </div>
                    <div className="text-right font-mono font-bold text-zinc-100 tabular-nums">
                      {money(item.line_total)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5 font-mono text-xs space-y-1.5 tabular-nums">
              <div className="flex justify-between text-zinc-300">
                <span>Subtotal</span>
                <span>{money(selectedQuote.subtotal)}</span>
              </div>
              {(Number(selectedQuote.igst_total) > 0 || (!tax.isGst && !tax.isNone)) ? (
                <div className="flex justify-between text-zinc-300">
                  <span>{tax.isGst ? "IGST" : tax.taxName}</span>
                  <span>{money(selectedQuote.igst_total)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-zinc-300">
                    <span>CGST</span>
                    <span>{money(selectedQuote.cgst_total)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-300">
                    <span>SGST</span>
                    <span>{money(selectedQuote.sgst_total)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between text-sm font-bold text-sky-400 pt-2 border-t border-[#27272a]">
                <span>Grand Total</span>
                <span>{money(selectedQuote.grand_total)}</span>
              </div>
            </div>

            {isAdmin &&
              selectedQuote.status !== "converted" &&
              selectedQuote.status !== "rejected" && (
                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-[#27272a]">
                  <button
                    type="button"
                    disabled={busyId === selectedQuote.id}
                    onClick={() => handleConvert(selectedQuote, "draft")}
                    className="btn-secondary min-h-[40px]"
                  >
                    Convert as Draft
                  </button>
                  <button
                    type="button"
                    disabled={busyId === selectedQuote.id}
                    onClick={() => handleConvert(selectedQuote, "issued")}
                    className="btn-primary min-h-[40px]"
                  >
                    {busyId === selectedQuote.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ArrowRightCircle className="w-4 h-4" />
                    )}
                    <span>Convert &amp; Issue Invoice</span>
                  </button>
                </div>
              )}
          </div>
        )}
      </Modal>
    </div>
  );
}
