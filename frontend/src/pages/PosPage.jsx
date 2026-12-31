import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banknote,
  CreditCard,
  History,
  Landmark,
  Loader2,
  Minus,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShoppingCart,
  Smartphone,
  Split,
  Trash2,
  User,
  X,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { ListSkeleton } from "../components/Skeleton";
import { ThermalReceipt } from "../components/ThermalReceipt";
import { useRetryListener } from "../hooks/useRetryListener";
import {
  formatCurrency,
  formatDate,
  formatQty,
  getCurrencySymbol,
  getTaxLabels,
  round2,
} from "../utils/format";

const PAY_TABS = [
  { id: "cash", label: "Cash", icon: Banknote },
  { id: "card", label: "Card", icon: CreditCard },
  { id: "digital", label: "Digital / Bank", icon: Smartphone },
  { id: "split", label: "Split", icon: Split },
];

const SPLIT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "digital", label: "Digital / UPI" },
  { value: "bank", label: "Bank Transfer" },
];

function buildQuickCashAmounts(total, currencyCode) {
  const exact = round2(total);
  if (exact <= 0) return [0];
  const steps =
    String(currencyCode || "INR").toUpperCase() === "INR"
      ? [50, 100, 200, 500, 1000, 2000]
      : [10, 20, 50, 100, 200, 500];
  const suggestions = new Set([exact]);
  steps.forEach((step) => {
    const rounded = Math.ceil(exact / step) * step;
    if (rounded > exact) suggestions.add(round2(rounded));
  });
  return Array.from(suggestions)
    .sort((a, b) => a - b)
    .slice(0, 4);
}

function makeSplitRow(method = "cash", amount = "") {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    method,
    amount: amount !== "" ? String(amount) : "",
  };
}

export function PosPage() {
  const { company, canManageSales } = useAuth();
  const { showToast } = useToast();
  const searchRef = useRef(null);

  const tax = getTaxLabels(company);
  const sym = getCurrencySymbol(tax.currencyCode);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const [products, setProducts] = useState(() => {
    const c = api.peekCache("/products");
    return Array.isArray(c) ? c.filter((p) => p.is_active !== false) : [];
  });
  const [customers, setCustomers] = useState(() => {
    const c = api.peekCache("/customers");
    return Array.isArray(c) ? c.filter((p) => p.is_active !== false) : [];
  });
  const [recentOrders, setRecentOrders] = useState(() => {
    const c = api.peekCache("/pos/recent?limit=20");
    return Array.isArray(c) ? c : [];
  });

  const [loading, setLoading] = useState(() => api.peekCache("/products") === undefined);
  const [recentLoading, setRecentLoading] = useState(false);

  const [viewMode, setViewMode] = useState("counter"); // 'counter' | 'recent'
  const [mobileTab, setMobileTab] = useState("catalog"); // 'catalog' | 'cart' | 'recent'
  const [search, setSearch] = useState("");

  // Cart state
  const [cart, setCart] = useState([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [orderNotes, setOrderNotes] = useState("");

  // Payment modal state
  const [payOpen, setPayOpen] = useState(false);
  const [payTab, setPayTab] = useState("cash");
  const [cashTendered, setCashTendered] = useState("");
  const [digitalMethod, setDigitalMethod] = useState("digital"); // 'digital' | 'bank'
  const [paymentRef, setPaymentRef] = useState("");
  const [splitRows, setSplitRows] = useState([]);
  const [checkingOut, setCheckingOut] = useState(false);

  // Receipt modal state
  const [activeReceipt, setActiveReceipt] = useState(null);
  const [receiptIsReprint, setReceiptIsReprint] = useState(false);

  const loadData = useCallback(async () => {
    const hasProducts = api.peekCache("/products") !== undefined;
    if (!hasProducts) setLoading(true);
    try {
      const [prodData, custData] = await Promise.all([
        api.listProducts(),
        api.listCustomers(),
      ]);
      setProducts(
        Array.isArray(prodData) ? prodData.filter((p) => p.is_active !== false) : []
      );
      setCustomers(
        Array.isArray(custData) ? custData.filter((c) => c.is_active !== false) : []
      );
    } catch (err) {
      if (!hasProducts) {
        showToast(err.message || "Failed to load catalog", "error");
      }
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const loadRecent = useCallback(async () => {
    setRecentLoading(true);
    try {
      const data = await api.getRecentPosOrders(20);
      setRecentOrders(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(err.message || "Failed to load recent POS orders", "error");
    } finally {
      setRecentLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadData();
    loadRecent();
  }, [loadData, loadRecent]);

  useRetryListener(() => {
    loadData();
    loadRecent();
  });

  const customerMap = useMemo(() => {
    const map = {};
    customers.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [customers]);

  const cartQtyById = useMemo(() => {
    const map = {};
    cart.forEach((item) => {
      map[item.product_id] = item.qty;
    });
    return map;
  }, [cart]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        (p.name || "").toLowerCase().includes(q) ||
        (p.sku || "").toLowerCase().includes(q) ||
        (p.hsn_code || "").toLowerCase().includes(q)
    );
  }, [products, search]);

  const addProductToCart = (product) => {
    if (!canManageSales) {
      showToast("Read-only access: cannot add items to cart", "info");
      return;
    }
    const stock = Number(product.stock_qty) || 0;
    if (stock <= 0) {
      showToast(`${product.name} is out of stock`, "error");
      return;
    }
    setCart((prev) => {
      const existing = prev.find((item) => item.product_id === product.id);
      if (existing) {
        if (existing.qty + 1 > stock) {
          showToast(`Only ${formatQty(stock)} left in stock for ${product.name}`, "error");
          return prev;
        }
        return prev.map((item) =>
          item.product_id === product.id
            ? { ...item, qty: round2(item.qty + 1) }
            : item
        );
      }
      return [
        ...prev,
        {
          product_id: product.id,
          name: product.name,
          sku: product.sku,
          sale_price: Number(product.sale_price) || 0,
          gst_rate: Number(product.gst_rate) || 0,
          max_stock: stock,
          qty: 1,
          discount_pct: 0,
        },
      ];
    });
  };

  const handleSearchKeyDown = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = search.trim().toLowerCase();
    if (!q || filteredProducts.length === 0) return;

    const exactSku = filteredProducts.find(
      (p) => (p.sku || "").toLowerCase() === q
    );
    const target = exactSku || filteredProducts[0];
    addProductToCart(target);
    if (exactSku) {
      setSearch("");
      showToast(`Added ${target.name}`, "success");
    }
  };

  const updateCartQty = (productId, nextQty) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product_id !== productId) return item;
          if (nextQty <= 0) return null;
          if (nextQty > item.max_stock) {
            showToast(`Max available stock is ${formatQty(item.max_stock)}`, "error");
            return { ...item, qty: item.max_stock };
          }
          return { ...item, qty: round2(nextQty) };
        })
        .filter(Boolean)
    );
  };

  const updateCartDiscount = (productId, rawValue) => {
    const num = Math.max(0, Math.min(100, Number(rawValue) || 0));
    setCart((prev) =>
      prev.map((item) =>
        item.product_id === productId ? { ...item, discount_pct: num } : item
      )
    );
  };

  const removeCartItem = (productId) => {
    setCart((prev) => prev.filter((item) => item.product_id !== productId));
  };

  const clearCart = () => {
    setCart([]);
    setSelectedCustomerId("");
    setOrderNotes("");
  };

  // Live totals calculation matching backend Decimal logic
  const totals = useMemo(() => {
    const compState = (company?.state_code || "").trim().toUpperCase();
    const custState = (customerMap[selectedCustomerId]?.state_code || "")
      .trim()
      .toUpperCase();
    const isInterState =
      tax.isGst && Boolean(compState) && Boolean(custState) && compState !== custState;

    let subtotal = 0;
    let discountTotal = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;
    let grandTotal = 0;
    let itemCount = 0;

    const lineTotals = {};

    cart.forEach((item) => {
      const qty = Number(item.qty) || 0;
      const gross = round2(qty * (Number(item.sale_price) || 0));
      const discPct = Math.max(0, Math.min(100, Number(item.discount_pct) || 0));
      const discAmt = round2((gross * discPct) / 100);
      const taxable = Math.max(round2(gross - discAmt), 0);

      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      if (!tax.isNone) {
        const lineTax = round2((taxable * (Number(item.gst_rate) || 0)) / 100);
        if (tax.regime === "vat" || tax.regime === "sales_tax" || isInterState) {
          igst = lineTax;
        } else {
          cgst = round2(lineTax / 2);
          sgst = round2(lineTax - cgst);
        }
      }
      const lineTotal = round2(taxable + cgst + sgst + igst);
      lineTotals[item.product_id] = lineTotal;

      subtotal += taxable;
      discountTotal += discAmt;
      cgstTotal += cgst;
      sgstTotal += sgst;
      igstTotal += igst;
      grandTotal += lineTotal;
      itemCount += qty;
    });

    subtotal = round2(subtotal);
    discountTotal = round2(discountTotal);
    cgstTotal = round2(cgstTotal);
    sgstTotal = round2(sgstTotal);
    igstTotal = round2(igstTotal);
    const taxTotal = round2(cgstTotal + sgstTotal + igstTotal);
    grandTotal = round2(grandTotal);

    return {
      isInterState,
      subtotal,
      discountTotal,
      cgstTotal,
      sgstTotal,
      igstTotal,
      taxTotal,
      grandTotal,
      itemCount: round2(itemCount),
      lineTotals,
    };
  }, [cart, company?.state_code, customerMap, selectedCustomerId, tax]);

  const openPaymentModal = () => {
    if (!canManageSales) {
      showToast("Read-only access: cannot complete sales", "info");
      return;
    }
    if (cart.length === 0) {
      showToast("Add at least one product to the cart first", "error");
      return;
    }
    setPayTab("cash");
    setCashTendered(totals.grandTotal.toFixed(2));
    setDigitalMethod("digital");
    setPaymentRef("");
    setSplitRows([
      makeSplitRow("cash", round2(totals.grandTotal / 2).toFixed(2)),
      makeSplitRow("card", round2(totals.grandTotal - round2(totals.grandTotal / 2)).toFixed(2)),
    ]);
    setPayOpen(true);
  };

  const quickCashOptions = useMemo(
    () => buildQuickCashAmounts(totals.grandTotal, tax.currencyCode),
    [totals.grandTotal, tax.currencyCode]
  );

  const splitSum = useMemo(
    () =>
      round2(
        splitRows.reduce((acc, row) => acc + (Math.max(0, Number(row.amount) || 0)), 0)
      ),
    [splitRows]
  );

  const tenderedTotal = useMemo(() => {
    if (payTab === "cash") return round2(Math.max(0, Number(cashTendered) || 0));
    if (payTab === "split") return splitSum;
    return totals.grandTotal;
  }, [payTab, cashTendered, splitSum, totals.grandTotal]);

  const changeDue = round2(Math.max(0, tenderedTotal - totals.grandTotal));
  const balanceShort = round2(Math.max(0, totals.grandTotal - tenderedTotal));

  const handleCompleteSale = async () => {
    if (cart.length === 0 || checkingOut) return;
    if (balanceShort > 0) {
      showToast(`Tendered amount is short by ${money(balanceShort)}`, "error");
      return;
    }

    let payments = [];
    if (payTab === "cash") {
      payments = [{ method: "cash", amount: round2(Number(cashTendered) || totals.grandTotal) }];
    } else if (payTab === "card") {
      payments = [
        {
          method: "card",
          amount: totals.grandTotal,
          reference: paymentRef.trim() || null,
        },
      ];
    } else if (payTab === "digital") {
      payments = [
        {
          method: digitalMethod,
          amount: totals.grandTotal,
          reference: paymentRef.trim() || null,
        },
      ];
    } else {
      payments = splitRows
        .filter((r) => Number(r.amount) > 0)
        .map((r) => ({ method: r.method, amount: round2(Number(r.amount)) }));
      if (payments.length === 0) {
        showToast("Enter at least one positive split payment amount", "error");
        return;
      }
    }

    setCheckingOut(true);
    try {
      const result = await api.posCheckout({
        customer_id: selectedCustomerId || null,
        customer_name: selectedCustomerId
          ? customerMap[selectedCustomerId]?.name || "Walk-in Customer"
          : "Walk-in Customer",
        items: cart.map((item) => ({
          product_id: item.product_id,
          qty: Number(item.qty),
          unit_price: Number(item.sale_price),
          discount_pct: Number(item.discount_pct) || 0,
        })),
        payments,
        notes: orderNotes.trim() || null,
      });

      setPayOpen(false);
      setReceiptIsReprint(false);
      setActiveReceipt(result.receipt);
      clearCart();
      showToast(
        `Sale ${result.receipt.invoice_number} completed`,
        "success"
      );
      loadData();
      loadRecent();
    } catch (err) {
      showToast(err.message || "Checkout failed", "error");
    } finally {
      setCheckingOut(false);
    }
  };

  const handleNewSale = () => {
    setActiveReceipt(null);
    setReceiptIsReprint(false);
    setMobileTab("catalog");
    setViewMode("counter");
    setTimeout(() => searchRef.current?.focus(), 80);
  };

  const showCatalogPanel =
    viewMode === "counter" && (mobileTab === "catalog" || typeof window === "undefined");
  const showRecentView = viewMode === "recent" || mobileTab === "recent";

  return (
    <div className="space-y-4">
      <PageHeader
        module="POS"
        title="Point of Sale"
        subtitle="Fast counter billing, split payments, live stock deduction, and 80mm thermal receipts."
        actions={
          <div className="flex items-center gap-2">
            <div className="hidden lg:inline-flex items-center rounded-md border border-[#27272a] bg-[#111113] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("counter")}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                  viewMode === "counter"
                    ? "bg-[#18181b] text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Counter
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode("recent");
                  loadRecent();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                  viewMode === "recent"
                    ? "bg-[#18181b] text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <History className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span>Recent ({recentOrders.length})</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                loadData();
                loadRecent();
              }}
              disabled={loading || recentLoading}
              className="btn-secondary px-3"
              title="Refresh catalog and orders"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading || recentLoading ? "animate-spin" : ""}`}
                strokeWidth={1.6}
              />
              <span className="hidden sm:inline text-xs">Refresh</span>
            </button>
          </div>
        }
      />

      {!canManageSales && (
        <div className="surface-panel px-4 py-2.5 text-xs text-amber-400 bg-amber-500/10 border-amber-500/20">
          Read-only access: your role can browse the catalog and reprint recent POS receipts, but cannot complete sales.
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div className="lg:hidden grid grid-cols-3 gap-1.5 p-1 rounded-md bg-[#111113] border border-[#27272a]">
        <button
          type="button"
          onClick={() => {
            setViewMode("counter");
            setMobileTab("catalog");
          }}
          className={`min-h-[38px] rounded text-xs font-medium transition-colors ${
            mobileTab === "catalog"
              ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
              : "text-zinc-400"
          }`}
        >
          Catalog
        </button>
        <button
          type="button"
          onClick={() => {
            setViewMode("counter");
            setMobileTab("cart");
          }}
          className={`min-h-[38px] rounded text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
            mobileTab === "cart"
              ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
              : "text-zinc-400"
          }`}
        >
          <ShoppingCart className="w-3.5 h-3.5" strokeWidth={1.6} />
          <span>Cart ({formatQty(totals.itemCount)})</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileTab("recent");
            loadRecent();
          }}
          className={`min-h-[38px] rounded text-xs font-medium transition-colors ${
            mobileTab === "recent"
              ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
              : "text-zinc-400"
          }`}
        >
          Recent ({recentOrders.length})
        </button>
      </div>

      {/* Recent Orders View */}
      {showRecentView ? (
        <div className="surface-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-[#27272a] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Recent POS Sales</h2>
              <p className="text-[11px] text-zinc-500">
                Latest {recentOrders.length} counter transactions for instant thermal reprint.
              </p>
            </div>
          </div>

          {recentLoading && recentOrders.length === 0 ? (
            <div className="p-4">
              <ListSkeleton count={4} />
            </div>
          ) : recentOrders.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <History className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
              <div className="text-sm font-medium text-zinc-200">No POS sales yet</div>
              <p className="text-xs text-zinc-500">
                Complete your first counter checkout to see receipts here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#27272a]/80">
              {recentOrders.map((order) => (
                <div
                  key={order.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-[#18181b]/50 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-zinc-100">
                        {order.invoice_number}
                      </span>
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        Paid
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5 truncate">
                      {order.customer_name || "Walk-in Customer"} •{" "}
                      {fmtDate(order.invoice_date)}
                      {order.cashier_name ? ` • ${order.cashier_name}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <span className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                      {money(order.grand_total)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setReceiptIsReprint(true);
                        setActiveReceipt(order);
                      }}
                      className="btn-secondary py-1.5 px-3 min-h-[36px] text-xs"
                    >
                      <Printer className="w-3.5 h-3.5" strokeWidth={1.6} />
                      <span>Reprint</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Split-screen Counter UI */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Panel: Catalog */}
          <div
            className={`lg:col-span-7 space-y-3 ${
              mobileTab === "cart" ? "hidden lg:block" : "block"
            } ${showCatalogPanel ? "" : ""}`}
          >
            {/* Quick Search / Barcode */}
            <div className="relative">
              <Search
                className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.6}
              />
              <input
                ref={searchRef}
                id="pos-product-search"
                type="search"
                autoComplete="off"
                placeholder="Search product name, SKU, or scan barcode (Enter to add)..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                className="input-field pl-9 pr-9 min-h-[42px] text-sm"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-500 hover:text-zinc-200"
                >
                  <X className="w-4 h-4" strokeWidth={1.6} />
                </button>
              )}
            </div>

            {loading ? (
              <div className="surface-panel p-4">
                <ListSkeleton count={6} />
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="surface-panel p-10 text-center space-y-2">
                <Package className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
                <div className="text-sm font-medium text-zinc-200">
                  No matching products
                </div>
                <p className="text-xs text-zinc-500">
                  {search
                    ? "Try a different product name or SKU."
                    : "Add active products in Inventory to start billing."}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {filteredProducts.map((product) => {
                  const stock = Number(product.stock_qty) || 0;
                  const low = stock > 0 && stock <= Number(product.low_stock_threshold || 5);
                  const out = stock <= 0;
                  const inCartQty = cartQtyById[product.id] || 0;

                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => addProductToCart(product)}
                      disabled={out || !canManageSales}
                      className={`group relative text-left rounded-lg border p-3 min-h-[112px] flex flex-col justify-between transition-colors ${
                        out
                          ? "bg-[#111113]/60 border-[#27272a]/70 opacity-60 cursor-not-allowed"
                          : inCartQty > 0
                            ? "bg-[#18181b] border-zinc-500 hover:border-zinc-300"
                            : "bg-[#111113] border-[#27272a] hover:bg-[#18181b] hover:border-zinc-700"
                      }`}
                    >
                      {inCartQty > 0 && (
                        <span className="absolute -top-2 -right-2 min-w-[22px] h-[22px] px-1.5 rounded-full bg-zinc-100 text-zinc-950 text-[11px] font-bold font-mono flex items-center justify-center tabular-nums">
                          {formatQty(inCartQty)}
                        </span>
                      )}

                      <div className="space-y-1 min-w-0">
                        <div className="text-[13px] font-medium text-zinc-100 line-clamp-2 leading-snug">
                          {product.name}
                        </div>
                        {product.sku && (
                          <div className="text-[10px] font-mono text-zinc-500 truncate">
                            {product.sku}
                          </div>
                        )}
                      </div>

                      <div className="pt-2.5 flex items-end justify-between gap-1.5">
                        <div>
                          <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                            {money(product.sale_price)}
                          </div>
                          {!tax.isNone && (
                            <div className="text-[10px] text-zinc-500 font-mono">
                              +{Number(product.gst_rate)}% {tax.taxName}
                            </div>
                          )}
                        </div>
                        <span
                          className={`text-[10px] font-mono font-medium px-1.5 py-0.5 rounded border tabular-nums ${
                            out
                              ? "bg-rose-500/10 text-rose-400 border-rose-500/20"
                              : low
                                ? "bg-amber-500/10 text-amber-400 border-amber-500/20"
                                : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                          }`}
                        >
                          {out ? "Out" : formatQty(stock)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Panel: Live Cart */}
          <div
            className={`lg:col-span-5 lg:sticky lg:top-16 surface-panel flex flex-col ${
              mobileTab === "cart" ? "block" : "hidden lg:flex"
            }`}
          >
            {/* Customer selector */}
            <div className="p-3.5 border-b border-[#27272a] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <ShoppingCart className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.6} />
                  <span>Current Order ({formatQty(totals.itemCount)})</span>
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={clearCart}
                    className="text-[11px] text-zinc-400 hover:text-rose-400 transition-colors"
                  >
                    Clear cart
                  </button>
                )}
              </div>

              <div className="relative">
                <User
                  className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.6}
                />
                <select
                  id="pos-customer-select"
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  disabled={!canManageSales}
                  className="input-field pl-8 py-2 min-h-[38px] text-xs"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.phone ? ` (${c.phone})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Cart Items */}
            <div className="max-h-[46vh] overflow-y-auto divide-y divide-[#27272a]/80">
              {cart.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-2">
                  <ShoppingCart className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
                  <div className="text-sm font-medium text-zinc-300">Cart is empty</div>
                  <p className="text-xs text-zinc-500">
                    Tap a product tile or scan a SKU to start billing.
                  </p>
                </div>
              ) : (
                cart.map((item) => (
                  <div key={item.product_id} className="p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-zinc-100 truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
                          {money(item.sale_price)}
                          {!tax.isNone ? ` + ${item.gst_rate}% ${tax.taxName}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-xs font-semibold text-zinc-100 tabular-nums">
                          {money(totals.lineTotals[item.product_id] || 0)}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeCartItem(item.product_id)}
                          aria-label={`Remove ${item.name}`}
                          className="p-1 rounded text-zinc-500 hover:text-rose-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      {/* Qty Stepper */}
                      <div className="inline-flex items-center rounded-md border border-[#27272a] bg-[#09090b]">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.product_id, item.qty - 1)}
                          className="w-8 h-8 flex items-center justify-center text-zinc-300 hover:bg-[#18181b] rounded-l-md transition-colors"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="w-3.5 h-3.5" strokeWidth={1.8} />
                        </button>
                        <input
                          type="number"
                          min="0.01"
                          step="1"
                          value={item.qty}
                          onChange={(e) =>
                            updateCartQty(item.product_id, Number(e.target.value) || 0)
                          }
                          className="w-12 h-8 text-center bg-transparent text-xs font-mono font-semibold text-zinc-100 focus:outline-none tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.product_id, item.qty + 1)}
                          className="w-8 h-8 flex items-center justify-center text-zinc-300 hover:bg-[#18181b] rounded-r-md transition-colors"
                          aria-label="Increase quantity"
                        >
                          <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
                        </button>
                      </div>

                      {/* Discount % */}
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                        <span>Disc %</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={item.discount_pct || ""}
                          placeholder="0"
                          onChange={(e) =>
                            updateCartDiscount(item.product_id, e.target.value)
                          }
                          className="w-14 h-8 px-2 rounded-md border border-[#27272a] bg-[#18181b] text-right font-mono text-xs text-zinc-100 tabular-nums focus:outline-none focus-visible:ring-1 focus-visible:ring-zinc-500"
                        />
                      </label>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Order Note + Totals + Pay */}
            <div className="p-3.5 border-t border-[#27272a] space-y-3">
              {cart.length > 0 && (
                <input
                  type="text"
                  placeholder="Optional receipt note..."
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  className="input-field py-1.5 min-h-[36px] text-xs"
                />
              )}

              <div className="space-y-1.5 text-xs font-mono tabular-nums">
                <div className="flex justify-between text-zinc-400">
                  <span className="font-sans">Subtotal</span>
                  <span>{money(totals.subtotal)}</span>
                </div>
                {totals.discountTotal > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span className="font-sans">Discount</span>
                    <span>-{money(totals.discountTotal)}</span>
                  </div>
                )}
                {!tax.isNone && (
                  <>
                    {tax.isGst && !totals.isInterState && (
                      <>
                        <div className="flex justify-between text-zinc-400">
                          <span className="font-sans">CGST</span>
                          <span>{money(totals.cgstTotal)}</span>
                        </div>
                        <div className="flex justify-between text-zinc-400">
                          <span className="font-sans">SGST</span>
                          <span>{money(totals.sgstTotal)}</span>
                        </div>
                      </>
                    )}
                    {tax.isGst && totals.isInterState && (
                      <div className="flex justify-between text-zinc-400">
                        <span className="font-sans">IGST</span>
                        <span>{money(totals.igstTotal)}</span>
                      </div>
                    )}
                    {!tax.isGst && (
                      <div className="flex justify-between text-zinc-400">
                        <span className="font-sans">{tax.singleTaxLabel}</span>
                        <span>{money(totals.taxTotal)}</span>
                      </div>
                    )}
                  </>
                )}
                <div className="flex justify-between items-baseline pt-2 border-t border-[#27272a]">
                  <span className="font-sans text-sm font-semibold text-zinc-100">
                    Total Due
                  </span>
                  <span className="text-lg font-bold text-zinc-100 tabular-nums">
                    {money(totals.grandTotal)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                id="pos-pay-checkout-btn"
                onClick={openPaymentModal}
                disabled={cart.length === 0 || !canManageSales}
                className="btn-primary w-full min-h-[44px] text-sm font-semibold"
              >
                <Banknote className="w-4 h-4" strokeWidth={1.7} />
                <span>
                  Pay {cart.length > 0 ? money(totals.grandTotal) : ""}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment Modal */}
      <Modal
        open={payOpen}
        onClose={() => !checkingOut && setPayOpen(false)}
        title="Complete Payment"
        subtitle={`Total Due: ${money(totals.grandTotal)}`}
      >
        <div className="space-y-4">
          {/* Payment Mode Tabs */}
          <div className="grid grid-cols-4 gap-1.5 p-1 rounded-md bg-[#09090b] border border-[#27272a]">
            {PAY_TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setPayTab(id)}
                className={`min-h-[40px] px-2 py-1.5 rounded text-xs font-medium flex flex-col sm:flex-row items-center justify-center gap-1 transition-colors ${
                  payTab === id
                    ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          {payTab === "cash" && (
            <div className="space-y-3">
              <div>
                <label htmlFor="pos-cash-tendered" className="label-text">
                  Cash Tendered ({sym})
                </label>
                <input
                  id="pos-cash-tendered"
                  type="number"
                  step="0.01"
                  min="0"
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  className="input-field font-mono text-base font-semibold min-h-[44px] tabular-nums"
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {quickCashOptions.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setCashTendered(amt.toFixed(2))}
                    className="btn-secondary py-2 min-h-[38px] text-xs font-mono tabular-nums"
                  >
                    {amt === totals.grandTotal ? "Exact" : money(amt)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {payTab === "card" && (
            <div className="space-y-3">
              <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3 text-xs text-zinc-300 flex items-center justify-between">
                <span>Charge to Card</span>
                <span className="font-mono font-bold text-zinc-100 tabular-nums">
                  {money(totals.grandTotal)}
                </span>
              </div>
              <div>
                <label htmlFor="pos-card-ref" className="label-text">
                  Auth / Last 4 Digits (Optional)
                </label>
                <input
                  id="pos-card-ref"
                  type="text"
                  placeholder="e.g. TXN-8821"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  className="input-field font-mono text-xs"
                />
              </div>
            </div>
          )}

          {payTab === "digital" && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDigitalMethod("digital")}
                  className={`min-h-[40px] rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    digitalMethod === "digital"
                      ? "bg-[#18181b] border-zinc-500 text-zinc-100"
                      : "bg-[#111113] border-[#27272a] text-zinc-400"
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>Digital / UPI</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDigitalMethod("bank")}
                  className={`min-h-[40px] rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    digitalMethod === "bank"
                      ? "bg-[#18181b] border-zinc-500 text-zinc-100"
                      : "bg-[#111113] border-[#27272a] text-zinc-400"
                  }`}
                >
                  <Landmark className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>Bank Transfer</span>
                </button>
              </div>
              <div>
                <label htmlFor="pos-digital-ref" className="label-text">
                  Reference / UTR (Optional)
                </label>
                <input
                  id="pos-digital-ref"
                  type="text"
                  placeholder="e.g. UPI/REF123456"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  className="input-field font-mono text-xs"
                />
              </div>
            </div>
          )}

          {payTab === "split" && (
            <div className="space-y-2.5">
              {splitRows.map((row) => (
                <div key={row.key} className="flex items-center gap-2">
                  <select
                    value={row.method}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r) =>
                          r.key === row.key ? { ...r, method: e.target.value } : r
                        )
                      )
                    }
                    className="input-field text-xs min-h-[40px] flex-1"
                  >
                    {SPLIT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={row.amount}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r) =>
                          r.key === row.key ? { ...r, amount: e.target.value } : r
                        )
                      )
                    }
                    className="input-field font-mono text-xs min-h-[40px] w-32 text-right tabular-nums"
                  />
                  {splitRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSplitRows((prev) => prev.filter((r) => r.key !== row.key))
                      }
                      className="p-2 rounded text-zinc-500 hover:text-rose-400"
                      aria-label="Remove payment row"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setSplitRows((prev) => [
                    ...prev,
                    makeSplitRow("digital", balanceShort > 0 ? balanceShort.toFixed(2) : ""),
                  ])
                }
                className="btn-secondary w-full py-1.5 min-h-[36px] text-xs"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span>Add Payment Split</span>
              </button>
            </div>
          )}

          {/* Live Change / Remaining Summary */}
          <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3 flex items-center justify-between text-xs font-mono tabular-nums">
            <span className="font-sans text-zinc-400">
              {balanceShort > 0 ? "Remaining Balance" : "Change Due"}
            </span>
            <span
              className={`text-base font-bold ${
                balanceShort > 0 ? "text-amber-400" : "text-emerald-400"
              }`}
            >
              {balanceShort > 0 ? money(balanceShort) : money(changeDue)}
            </span>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2 border-t border-[#27272a]">
            <button
              type="button"
              onClick={() => setPayOpen(false)}
              disabled={checkingOut}
              className="btn-secondary min-h-[40px]"
            >
              Cancel
            </button>
            <button
              type="button"
              id="pos-complete-sale-btn"
              onClick={handleCompleteSale}
              disabled={checkingOut || balanceShort > 0}
              className="btn-primary min-h-[40px]"
            >
              {checkingOut && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{checkingOut ? "Processing..." : "Complete Sale"}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Thermal Receipt Preview & Print */}
      <ThermalReceipt
        receipt={activeReceipt}
        company={company}
        isReprint={receiptIsReprint}
        onClose={() => setActiveReceipt(null)}
        onNewSale={handleNewSale}
      />
    </div>
  );
}
