import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Calculator,
  CreditCard,
  Delete,
  FileText,
  History,
  Landmark,
  Loader2,
  Lock,
  Minus,
  Package,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Smartphone,
  Split,
  StickyNote,
  Trash2,
  Unlock,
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

function makeOrder(number = 1) {
  return {
    id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: `#${number}`,
    items: [],
    customerId: "",
    orderDiscountMode: "pct", // 'pct' | 'flat'
    orderDiscountValue: "",
    orderNote: "",
  };
}

function getCartStorageKey(companyId) {
  return `zova_pos_orders_${companyId || "default"}`;
}

function loadStoredOrders(companyId) {
  try {
    const raw = localStorage.getItem(getCartStorageKey(companyId));
    if (!raw) return [makeOrder(1)];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore storage errors
  }
  return [makeOrder(1)];
}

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

function formatTime(iso) {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function PosPage() {
  const { company, canManageSales } = useAuth();
  const { showToast } = useToast();
  const searchRef = useRef(null);

  const tax = getTaxLabels(company);
  const sym = getCurrencySymbol(tax.currencyCode);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  // Catalog & reference state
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
  const [sessions, setSessions] = useState([]);

  // Session state
  const [activeSession, setActiveSession] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [openingCash, setOpeningCash] = useState("0");
  const [openingNote, setOpeningNote] = useState("");
  const [openingSubmitting, setOpeningSubmitting] = useState(false);

  // Cash In/Out modal
  const [cashMoveOpen, setCashMoveOpen] = useState(false);
  const [cashMoveType, setCashMoveType] = useState("in");
  const [cashMoveAmount, setCashMoveAmount] = useState("");
  const [cashMoveReason, setCashMoveReason] = useState("");
  const [cashMoveSubmitting, setCashMoveSubmitting] = useState(false);

  // Close Session modal
  const [closeOpen, setCloseOpen] = useState(false);
  const [countedCash, setCountedCash] = useState("");
  const [closingNote, setClosingNote] = useState("");
  const [closingSubmitting, setClosingSubmitting] = useState(false);

  // UI view state
  const [loading, setLoading] = useState(() => api.peekCache("/products") === undefined);
  const [recentLoading, setRecentLoading] = useState(false);
  const [viewMode, setViewMode] = useState("counter"); // 'counter' | 'recent' | 'sessions'
  const [mobileTab, setMobileTab] = useState("catalog"); // 'catalog' | 'cart' | 'recent'
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");

  // Multi-order Hold / Parked Carts persisted per company
  const [orders, setOrders] = useState(() => loadStoredOrders(company?.id));
  const [activeOrderId, setActiveOrderId] = useState(() => {
    const init = loadStoredOrders(company?.id);
    return init[0]?.id || "";
  });
  const [selectedLineId, setSelectedLineId] = useState(null);
  const [numpadOpen, setNumpadOpen] = useState(false);
  const [numpadMode, setNumpadMode] = useState("qty"); // 'qty' | 'disc' | 'price'
  const [numpadBuffer, setNumpadBuffer] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);

  // Payment modal state
  const [payOpen, setPayOpen] = useState(false);
  const [payTab, setPayTab] = useState("cash");
  const [cashTendered, setCashTendered] = useState("");
  const [digitalMethod, setDigitalMethod] = useState("digital");
  const [paymentRef, setPaymentRef] = useState("");
  const [splitRows, setSplitRows] = useState([]);
  const [checkingOut, setCheckingOut] = useState(false);

  // Refund modal state
  const [refundOrder, setRefundOrder] = useState(null);
  const [refundQtys, setRefundQtys] = useState({});
  const [refundMethod, setRefundMethod] = useState("cash");
  const [refundReason, setRefundReason] = useState("");
  const [refundSubmitting, setRefundSubmitting] = useState(false);

  // Unified Thermal Receipt Modal state
  const [receiptModal, setReceiptModal] = useState(null);
  // { mode: 'sale'|'refund'|'zreport', receipt?, zReport?, isReprint? }

  // Persist open carts per company
  useEffect(() => {
    try {
      localStorage.setItem(getCartStorageKey(company?.id), JSON.stringify(orders));
    } catch {
      // ignore storage errors
    }
  }, [orders, company?.id]);

  // Reload carts cleanly if company switches
  useEffect(() => {
    const next = loadStoredOrders(company?.id);
    setOrders(next);
    setActiveOrderId(next[0]?.id || "");
    setSelectedLineId(null);
  }, [company?.id]);

  const activeOrder = useMemo(
    () => orders.find((o) => o.id === activeOrderId) || orders[0] || makeOrder(1),
    [orders, activeOrderId]
  );
  const cart = activeOrder.items || [];

  const updateActiveOrder = useCallback(
    (updater) => {
      setOrders((prev) =>
        prev.map((o) =>
          o.id === activeOrder.id
            ? typeof updater === "function"
              ? updater(o)
              : { ...o, ...updater }
            : o
        )
      );
    },
    [activeOrder.id]
  );

  const loadSession = useCallback(async () => {
    setSessionLoading(true);
    try {
      const data = await api.getActivePosSession();
      setActiveSession(data || null);
    } catch {
      setActiveSession(null);
    } finally {
      setSessionLoading(false);
    }
  }, []);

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
      const [ordData, sessData] = await Promise.all([
        api.getRecentPosOrders(20),
        api.getPosSessions(20),
      ]);
      setRecentOrders(Array.isArray(ordData) ? ordData : []);
      setSessions(Array.isArray(sessData) ? sessData : []);
    } catch (err) {
      showToast(err.message || "Failed to load recent POS history", "error");
    } finally {
      setRecentLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadSession();
    loadData();
    loadRecent();
  }, [loadSession, loadData, loadRecent]);

  useRetryListener(() => {
    loadSession();
    loadData();
    loadRecent();
  });

  // Category pills: prefer product.category when populated, else product.unit
  const hasCategories = useMemo(
    () => products.some((p) => Boolean(p.category && String(p.category).trim())),
    [products]
  );

  const categoryOptions = useMemo(() => {
    const set = new Set();
    products.forEach((p) => {
      const key = hasCategories ? p.category : p.unit;
      if (key && String(key).trim()) set.add(String(key).trim());
    });
    return ["All", ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [products, hasCategories]);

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
    return products.filter((p) => {
      if (selectedCategory !== "All") {
        const key = String((hasCategories ? p.category : p.unit) || "").trim();
        if (key !== selectedCategory) return false;
      }
      if (!q) return true;
      return (
        (p.name || "").toLowerCase().includes(q) ||
        (p.sku || "").toLowerCase().includes(q) ||
        (p.hsn_code || "").toLowerCase().includes(q)
      );
    });
  }, [products, search, selectedCategory, hasCategories]);

  // Order hold / switch handlers
  const handleHoldNewOrder = () => {
    const nextNum = orders.length + 1;
    const fresh = makeOrder(nextNum);
    setOrders((prev) => [...prev, fresh]);
    setActiveOrderId(fresh.id);
    setSelectedLineId(null);
    setNumpadBuffer("");
    setNoteOpen(false);
    showToast(`Order ${fresh.label} ready`, "info");
  };

  const handleCloseOrderTab = (orderId) => {
    if (orders.length <= 1) {
      const fresh = makeOrder(1);
      setOrders([fresh]);
      setActiveOrderId(fresh.id);
      setSelectedLineId(null);
      return;
    }
    const nextList = orders.filter((o) => o.id !== orderId);
    setOrders(nextList);
    if (activeOrderId === orderId) {
      setActiveOrderId(nextList[0].id);
      setSelectedLineId(null);
      setNumpadBuffer("");
    }
  };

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
    updateActiveOrder((order) => {
      const items = order.items || [];
      const existing = items.find((i) => i.product_id === product.id);
      if (existing) {
        if (existing.qty + 1 > stock) {
          showToast(`Only ${formatQty(stock)} left in stock for ${product.name}`, "error");
          return order;
        }
        return {
          ...order,
          items: items.map((i) =>
            i.product_id === product.id ? { ...i, qty: round2(i.qty + 1) } : i
          ),
        };
      }
      return {
        ...order,
        items: [
          ...items,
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
        ],
      };
    });
    setSelectedLineId(product.id);
    setNumpadBuffer("");
  };

  const handleSearchKeyDown = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = search.trim().toLowerCase();
    if (!q || filteredProducts.length === 0) return;
    const exactSku = filteredProducts.find((p) => (p.sku || "").toLowerCase() === q);
    const target = exactSku || filteredProducts[0];
    addProductToCart(target);
    if (exactSku) {
      setSearch("");
      showToast(`Added ${target.name}`, "success");
    }
  };

  const updateCartField = (productId, field, rawVal) => {
    updateActiveOrder((order) => ({
      ...order,
      items: (order.items || [])
        .map((item) => {
          if (item.product_id !== productId) return item;
          if (field === "qty") {
            const nextQty = Number(rawVal) || 0;
            if (nextQty <= 0) return null;
            if (nextQty > item.max_stock) {
              showToast(`Max stock: ${formatQty(item.max_stock)}`, "error");
              return { ...item, qty: item.max_stock };
            }
            return { ...item, qty: round2(nextQty) };
          }
          if (field === "discount_pct") {
            return { ...item, discount_pct: Math.max(0, Math.min(100, Number(rawVal) || 0)) };
          }
          if (field === "sale_price") {
            return { ...item, sale_price: Math.max(0, round2(Number(rawVal) || 0)) };
          }
          return item;
        })
        .filter(Boolean),
    }));
  };

  const removeCartItem = (productId) => {
    updateActiveOrder((order) => ({
      ...order,
      items: (order.items || []).filter((i) => i.product_id !== productId),
    }));
    if (selectedLineId === productId) setSelectedLineId(null);
  };

  const clearCurrentCart = () => {
    updateActiveOrder({
      items: [],
      customerId: "",
      orderDiscountMode: "pct",
      orderDiscountValue: "",
      orderNote: "",
    });
    setSelectedLineId(null);
    setNumpadBuffer("");
    setNoteOpen(false);
  };

  // Numpad input handler
  const handleNumpadPress = (key) => {
    const targetId = selectedLineId || cart[cart.length - 1]?.product_id;
    if (!targetId) {
      showToast("Select or add an item first", "info");
      return;
    }
    if (!selectedLineId) setSelectedLineId(targetId);

    let next = numpadBuffer;
    if (key === "BACK") {
      next = next.slice(0, -1);
    } else if (key === "CLR") {
      next = "";
    } else if (key === ".") {
      if (!next.includes(".")) next = (next || "0") + ".";
    } else {
      next = `${next}${key}`;
    }
    setNumpadBuffer(next);
    if (next === "" || next === ".") return;
    const num = Number(next);
    if (Number.isNaN(num)) return;

    if (numpadMode === "qty") updateCartField(targetId, "qty", num);
    if (numpadMode === "disc") updateCartField(targetId, "discount_pct", num);
    if (numpadMode === "price") updateCartField(targetId, "sale_price", num);
  };

  // Live totals matching backend exact order-discount + tax logic
  const totals = useMemo(() => {
    const compState = (company?.state_code || "").trim().toUpperCase();
    const custState = (customerMap[activeOrder.customerId]?.state_code || "")
      .trim()
      .toUpperCase();
    const isInterState =
      tax.isGst && Boolean(compState) && Boolean(custState) && compState !== custState;

    const drafts = cart.map((item) => {
      const qty = Number(item.qty) || 0;
      const gross = round2(qty * (Number(item.sale_price) || 0));
      const discPct = Math.max(0, Math.min(100, Number(item.discount_pct) || 0));
      const discAmt = round2((gross * discPct) / 100);
      const preOrderTaxable = Math.max(round2(gross - discAmt), 0);
      return { item, qty, discAmt, preOrderTaxable };
    });

    const preOrderSum = round2(drafts.reduce((acc, d) => acc + d.preOrderTaxable, 0));
    const lineDiscountTotal = round2(drafts.reduce((acc, d) => acc + d.discAmt, 0));
    const rawOrderDiscInput = Math.max(0, Number(activeOrder.orderDiscountValue) || 0);
    const orderDiscountTotal = Math.min(
      preOrderSum,
      activeOrder.orderDiscountMode === "pct"
        ? round2((preOrderSum * Math.min(rawOrderDiscInput, 100)) / 100)
        : round2(rawOrderDiscInput)
    );

    let allocatedOrderDisc = 0;
    let subtotal = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;
    let grandTotal = 0;
    let itemCount = 0;
    const lineTotals = {};

    drafts.forEach((d, idx) => {
      let share = 0;
      if (orderDiscountTotal > 0 && preOrderSum > 0) {
        if (idx === drafts.length - 1) {
          share = Math.max(round2(orderDiscountTotal - allocatedOrderDisc), 0);
        } else {
          share = Math.min(
            d.preOrderTaxable,
            round2((orderDiscountTotal * d.preOrderTaxable) / preOrderSum)
          );
        }
      }
      allocatedOrderDisc = round2(allocatedOrderDisc + share);
      const taxable = Math.max(round2(d.preOrderTaxable - share), 0);

      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      if (!tax.isNone) {
        const lineTax = round2((taxable * (Number(d.item.gst_rate) || 0)) / 100);
        if (tax.regime === "vat" || tax.regime === "sales_tax" || isInterState) {
          igst = lineTax;
        } else {
          cgst = round2(lineTax / 2);
          sgst = round2(lineTax - cgst);
        }
      }
      const lineTotal = round2(taxable + cgst + sgst + igst);
      lineTotals[d.item.product_id] = lineTotal;

      subtotal += taxable;
      cgstTotal += cgst;
      sgstTotal += sgst;
      igstTotal += igst;
      grandTotal += lineTotal;
      itemCount += d.qty;
    });

    subtotal = round2(subtotal);
    cgstTotal = round2(cgstTotal);
    sgstTotal = round2(sgstTotal);
    igstTotal = round2(igstTotal);
    const taxTotal = round2(cgstTotal + sgstTotal + igstTotal);
    grandTotal = round2(grandTotal);

    return {
      isInterState,
      subtotal,
      lineDiscountTotal,
      orderDiscountTotal,
      combinedDiscount: round2(lineDiscountTotal + orderDiscountTotal),
      cgstTotal,
      sgstTotal,
      igstTotal,
      taxTotal,
      grandTotal,
      itemCount: round2(itemCount),
      lineTotals,
    };
  }, [cart, activeOrder, company?.state_code, customerMap, tax]);

  // --- Session actions ---
  const handleOpenSession = async (e) => {
    e.preventDefault();
    if (openingSubmitting) return;
    setOpeningSubmitting(true);
    try {
      const opened = await api.openPosSession({
        opening_cash: Math.max(0, round2(Number(openingCash) || 0)),
        note: openingNote.trim() || null,
      });
      setActiveSession(opened);
      setOpeningNote("");
      showToast("Register opened", "success");
      loadRecent();
    } catch (err) {
      showToast(err.message || "Failed to open session", "error");
    } finally {
      setOpeningSubmitting(false);
    }
  };

  const handleCashMoveSubmit = async (e) => {
    e.preventDefault();
    const amt = round2(Number(cashMoveAmount) || 0);
    if (amt <= 0) {
      showToast("Enter a positive amount", "error");
      return;
    }
    if (!cashMoveReason.trim()) {
      showToast("Reason is required", "error");
      return;
    }
    setCashMoveSubmitting(true);
    try {
      const updated = await api.posCashMove({
        type: cashMoveType,
        amount: amt,
        reason: cashMoveReason.trim(),
      });
      setActiveSession(updated);
      setCashMoveOpen(false);
      setCashMoveAmount("");
      setCashMoveReason("");
      showToast(
        `${cashMoveType === "in" ? "Cash In" : "Cash Out"} of ${money(amt)} recorded`,
        "success"
      );
    } catch (err) {
      showToast(err.message || "Failed to record cash move", "error");
    } finally {
      setCashMoveSubmitting(false);
    }
  };

  const openCloseModal = () => {
    setCountedCash(String(round2(activeSession?.expected_cash || 0).toFixed(2)));
    setClosingNote("");
    setCloseOpen(true);
  };

  const handleCloseSession = async (e) => {
    e.preventDefault();
    if (closingSubmitting) return;
    setClosingSubmitting(true);
    try {
      const summary = await api.closePosSession({
        counted_cash: Math.max(0, round2(Number(countedCash) || 0)),
        closing_note: closingNote.trim() || null,
      });
      setCloseOpen(false);
      setActiveSession(null);
      setReceiptModal({ mode: "zreport", zReport: summary, isReprint: false });
      showToast("Session closed — Z-Report ready", "success");
      loadRecent();
    } catch (err) {
      showToast(err.message || "Failed to close session", "error");
    } finally {
      setClosingSubmitting(false);
    }
  };

  // --- Checkout ---
  const openPaymentModal = () => {
    if (!canManageSales) {
      showToast("Read-only access: cannot complete sales", "info");
      return;
    }
    if (!activeSession) {
      showToast("Open the register session before checking out", "error");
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
      round2(splitRows.reduce((acc, row) => acc + Math.max(0, Number(row.amount) || 0), 0)),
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
      payments = [{ method: "card", amount: totals.grandTotal, reference: paymentRef.trim() || null }];
    } else if (payTab === "digital") {
      payments = [{ method: digitalMethod, amount: totals.grandTotal, reference: paymentRef.trim() || null }];
    } else {
      payments = splitRows
        .filter((r) => Number(r.amount) > 0)
        .map((r) => ({ method: r.method, amount: round2(Number(r.amount)) }));
      if (payments.length === 0) {
        showToast("Enter at least one positive split payment amount", "error");
        return;
      }
    }

    const orderDiscRaw = Math.max(0, Number(activeOrder.orderDiscountValue) || 0);
    setCheckingOut(true);
    try {
      const result = await api.posCheckout({
        customer_id: activeOrder.customerId || null,
        customer_name: activeOrder.customerId
          ? customerMap[activeOrder.customerId]?.name || "Walk-in Customer"
          : "Walk-in Customer",
        items: cart.map((item) => ({
          product_id: item.product_id,
          qty: Number(item.qty),
          unit_price: Number(item.sale_price),
          discount_pct: Number(item.discount_pct) || 0,
        })),
        payments,
        order_discount_pct:
          activeOrder.orderDiscountMode === "pct" ? Math.min(orderDiscRaw, 100) : 0,
        order_discount_amount:
          activeOrder.orderDiscountMode === "flat" ? round2(orderDiscRaw) : 0,
        order_note: (activeOrder.orderNote || "").trim() || null,
      });

      setPayOpen(false);
      setReceiptModal({ mode: "sale", receipt: result.receipt, isReprint: false });
      clearCurrentCart();
      showToast(`Sale ${result.receipt.invoice_number} completed`, "success");
      loadData();
      loadSession();
      loadRecent();
    } catch (err) {
      showToast(err.message || "Checkout failed", "error");
    } finally {
      setCheckingOut(false);
    }
  };

  // --- Refund flow ---
  const openRefundModal = (order) => {
    const initial = {};
    (order.items || []).forEach((item) => {
      const rem = round2(Math.max(0, Number(item.qty) - Number(item.refunded_qty || 0)));
      initial[item.product_id] = rem > 0 ? 0 : 0;
    });
    setRefundOrder(order);
    setRefundQtys(initial);
    setRefundMethod("cash");
    setRefundReason("");
  };

  const refundEstimate = useMemo(() => {
    if (!refundOrder) return 0;
    let sum = 0;
    (refundOrder.items || []).forEach((item) => {
      const q = Math.max(0, Number(refundQtys[item.product_id]) || 0);
      if (q > 0 && Number(item.qty) > 0) {
        sum += (Number(item.line_total) * q) / Number(item.qty);
      }
    });
    return round2(sum);
  }, [refundOrder, refundQtys]);

  const handleConfirmRefund = async (e) => {
    e.preventDefault();
    if (!refundOrder || refundSubmitting) return;
    const items = Object.entries(refundQtys)
      .filter(([, q]) => Number(q) > 0)
      .map(([product_id, q]) => ({ product_id, qty: round2(Number(q)) }));
    if (items.length === 0) {
      showToast("Select at least one item quantity to refund", "error");
      return;
    }
    setRefundSubmitting(true);
    try {
      const receipt = await api.posRefund({
        invoice_id: refundOrder.id,
        items,
        refund_method: refundMethod,
        reason: refundReason.trim() || null,
      });
      setRefundOrder(null);
      setReceiptModal({ mode: "refund", receipt, isReprint: false });
      showToast(`Refund ${receipt.refund_number} processed`, "success");
      loadData();
      loadSession();
      loadRecent();
    } catch (err) {
      showToast(err.message || "Refund failed", "error");
    } finally {
      setRefundSubmitting(false);
    }
  };

  const handleNewSale = () => {
    setReceiptModal(null);
    setMobileTab("catalog");
    setViewMode("counter");
    setTimeout(() => searchRef.current?.focus(), 80);
  };

  const showRecentView = viewMode === "recent" || mobileTab === "recent";
  const showSessionsView = viewMode === "sessions";
  const showOpenRegisterGate =
    !sessionLoading && !activeSession && !showRecentView && !showSessionsView && canManageSales;
  const closeDiff = round2((Number(countedCash) || 0) - Number(activeSession?.expected_cash || 0));

  return (
    <div className="space-y-4">
      <PageHeader
        module="POS"
        title="Point of Sale"
        subtitle="Session register control, hold carts, split payments, refunds, and 80mm thermal Z-Reports."
        actions={
          <div className="flex items-center gap-2">
            <div className="hidden lg:inline-flex items-center rounded-md border border-[#27272a] bg-[#111113] p-0.5">
              {[
                { id: "counter", label: "Counter" },
                { id: "recent", label: `Orders (${recentOrders.length})` },
                { id: "sessions", label: `Sessions (${sessions.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setViewMode(t.id);
                    if (t.id !== "counter") loadRecent();
                  }}
                  className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                    viewMode === t.id
                      ? "bg-[#18181b] text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                loadSession();
                loadData();
                loadRecent();
              }}
              disabled={loading || recentLoading || sessionLoading}
              className="btn-secondary px-3"
              title="Refresh POS"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  loading || recentLoading || sessionLoading ? "animate-spin" : ""
                }`}
                strokeWidth={1.6}
              />
              <span className="hidden sm:inline text-xs">Refresh</span>
            </button>
          </div>
        }
      />

      {/* Compact Live Register Bar */}
      {activeSession && (
        <div className="surface-panel px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-zinc-100">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>
                Session {String(activeSession.session_id).slice(0, 8).toUpperCase()}
              </span>
            </span>
            <span className="text-zinc-400 font-mono tabular-nums">
              Expected Cash:{" "}
              <strong className="text-zinc-100">{money(activeSession.expected_cash)}</strong>
            </span>
            <span className="text-zinc-400 font-mono tabular-nums">
              Orders: <strong className="text-zinc-100">{activeSession.order_count}</strong>
            </span>
            <span className="text-zinc-400 font-mono tabular-nums">
              Sales: <strong className="text-emerald-400">{money(activeSession.net_sales)}</strong>
            </span>
          </div>

          {canManageSales && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                id="pos-cash-move-btn"
                onClick={() => setCashMoveOpen(true)}
                className="btn-secondary py-1.5 px-3 min-h-[34px] text-xs"
              >
                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.7} />
                <span>Cash In / Out</span>
              </button>
              <button
                type="button"
                id="pos-close-session-btn"
                onClick={openCloseModal}
                className="btn-secondary py-1.5 px-3 min-h-[34px] text-xs hover:border-amber-500/40 hover:text-amber-400"
              >
                <Lock className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span>Close Session</span>
              </button>
            </div>
          )}
        </div>
      )}

      {!canManageSales && (
        <div className="surface-panel px-4 py-2.5 text-xs text-amber-400 bg-amber-500/10 border-amber-500/20">
          Read-only access: your role can browse catalog and reprint receipts/Z-Reports, but cannot open sessions, process sales, or issue refunds.
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div className="lg:hidden grid grid-cols-3 gap-1.5 p-1 rounded-md bg-[#111113] border border-[#27272a]">
        {[
          { id: "catalog", label: "Catalog" },
          { id: "cart", label: `Cart (${formatQty(totals.itemCount)})` },
          { id: "recent", label: `Orders (${recentOrders.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setViewMode(t.id === "recent" ? "recent" : "counter");
              setMobileTab(t.id);
              if (t.id === "recent") loadRecent();
            }}
            className={`min-h-[38px] rounded text-xs font-medium transition-colors ${
              mobileTab === t.id
                ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                : "text-zinc-400"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Sessions / Z-Reports View */}
      {showSessionsView ? (
        <div className="surface-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-[#27272a]">
            <h2 className="text-sm font-semibold text-zinc-100">POS Sessions & Z-Reports</h2>
            <p className="text-[11px] text-zinc-500">
              Audit past open/closed register shifts and reprint 80mm Z-Reports.
            </p>
          </div>
          {recentLoading && sessions.length === 0 ? (
            <div className="p-4">
              <ListSkeleton count={4} />
            </div>
          ) : sessions.length === 0 ? (
            <div className="p-10 text-center text-xs text-zinc-500">
              No POS sessions recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-[#27272a]/80">
              {sessions.map((s) => (
                <div
                  key={s.session_id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-[#18181b]/50 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-zinc-100">
                        {String(s.session_id).slice(0, 8).toUpperCase()}
                      </span>
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded border uppercase ${
                          s.status === "open"
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                            : "bg-[#18181b] text-zinc-400 border-[#27272a]"
                        }`}
                      >
                        {s.status}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      Opened {fmtDate(s.opened_at)} {formatTime(s.opened_at)}
                      {s.closed_at ? ` • Closed ${formatTime(s.closed_at)}` : ""}
                      {` • ${s.order_count} orders`}
                    </div>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-xs font-semibold text-zinc-100">
                        Net: {money(s.net_sales)}
                      </div>
                      {s.cash_difference !== null && s.cash_difference !== undefined && (
                        <div
                          className={`text-[10px] ${
                            s.cash_difference === 0
                              ? "text-emerald-400"
                              : s.cash_difference > 0
                                ? "text-sky-400"
                                : "text-rose-400"
                          }`}
                        >
                          Diff: {s.cash_difference > 0 ? "+" : ""}
                          {money(s.cash_difference)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setReceiptModal({ mode: "zreport", zReport: s, isReprint: true })
                      }
                      className="btn-secondary py-1.5 px-3 min-h-[36px] text-xs"
                    >
                      <FileText className="w-3.5 h-3.5" strokeWidth={1.6} />
                      <span>Z-Report</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : showRecentView ? (
        /* Recent Orders View (with Refund + Reprint) */
        <div className="surface-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-[#27272a]">
            <h2 className="text-sm font-semibold text-zinc-100">Recent POS Sales</h2>
            <p className="text-[11px] text-zinc-500">
              Reprint 80mm receipts or process partial/full customer returns.
            </p>
          </div>
          {recentLoading && recentOrders.length === 0 ? (
            <div className="p-4">
              <ListSkeleton count={4} />
            </div>
          ) : recentOrders.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <History className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
              <div className="text-sm font-medium text-zinc-200">No POS sales yet</div>
            </div>
          ) : (
            <div className="divide-y divide-[#27272a]/80">
              {recentOrders.map((order) => {
                const hasRefundable = (order.items || []).some(
                  (i) => Number(i.qty) - Number(i.refunded_qty || 0) > 0
                );
                return (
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
                        {Number(order.total_refunded) > 0 && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                            Refunded {money(order.total_refunded)}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-400 mt-0.5 truncate">
                        {order.customer_name || "Walk-in Customer"} •{" "}
                        {fmtDate(order.invoice_date)}
                        {order.cashier_name ? ` • ${order.cashier_name}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                      <span className="font-mono text-sm font-semibold text-zinc-100 tabular-nums mr-1">
                        {money(order.grand_total)}
                      </span>
                      {canManageSales && hasRefundable && (
                        <button
                          type="button"
                          onClick={() => openRefundModal(order)}
                          className="btn-secondary py-1.5 px-2.5 min-h-[36px] text-xs hover:border-amber-500/40 hover:text-amber-400"
                        >
                          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
                          <span>Refund</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setReceiptModal({ mode: "sale", receipt: order, isReprint: true })
                        }
                        className="btn-secondary py-1.5 px-2.5 min-h-[36px] text-xs"
                      >
                        <Printer className="w-3.5 h-3.5" strokeWidth={1.6} />
                        <span>Reprint</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : showOpenRegisterGate ? (
        /* Session Gate: Open Register */
        <div className="max-w-md mx-auto py-8 sm:py-12">
          <form onSubmit={handleOpenSession} className="surface-panel p-6 space-y-5">
            <div className="text-center space-y-1.5">
              <div className="w-10 h-10 rounded-lg bg-[#18181b] border border-[#27272a] flex items-center justify-center mx-auto">
                <Unlock className="w-5 h-5 text-emerald-400" strokeWidth={1.6} />
              </div>
              <h2 className="text-lg font-semibold text-zinc-100">Open POS Register</h2>
              <p className="text-xs text-zinc-400">
                Enter your starting cash float to track drawer balance, cash moves, and Z-Report totals.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="pos-opening-cash" className="label-text">
                  Opening Cash Float ({sym})
                </label>
                <input
                  id="pos-opening-cash"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="input-field font-mono text-base font-semibold min-h-[44px] tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="pos-opening-note" className="label-text">
                  Shift Note (Optional)
                </label>
                <input
                  id="pos-opening-note"
                  type="text"
                  placeholder="e.g. Morning counter shift"
                  value={openingNote}
                  onChange={(e) => setOpeningNote(e.target.value)}
                  className="input-field text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              id="pos-open-session-btn"
              disabled={openingSubmitting}
              className="btn-primary w-full min-h-[44px] font-semibold"
            >
              {openingSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{openingSubmitting ? "Opening..." : "Open Register & Start Selling"}</span>
            </button>
          </form>
        </div>
      ) : (
        /* Split-screen Counter UI */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Panel: Catalog + Category Filter Strip */}
          <div
            className={`lg:col-span-7 space-y-3 ${
              mobileTab === "cart" ? "hidden lg:block" : "block"
            }`}
          >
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

            {/* Category Filter Strip */}
            {categoryOptions.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {categoryOptions.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`shrink-0 px-3 py-1.5 rounded-md border text-xs font-medium capitalize transition-colors ${
                      selectedCategory === cat
                        ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                        : "bg-[#111113] text-zinc-400 border-[#27272a] hover:text-zinc-200 hover:border-zinc-700"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {loading ? (
              <div className="surface-panel p-4">
                <ListSkeleton count={6} />
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="surface-panel p-10 text-center space-y-2">
                <Package className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
                <div className="text-sm font-medium text-zinc-200">No matching products</div>
                <p className="text-xs text-zinc-500">
                  {search || selectedCategory !== "All"
                    ? "Try clearing your search or category filter."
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

          {/* Right Panel: Multi-Cart + Numpad + Order Discount */}
          <div
            className={`lg:col-span-5 lg:sticky lg:top-16 surface-panel flex flex-col ${
              mobileTab === "cart" ? "block" : "hidden lg:flex"
            }`}
          >
            {/* Hold / Parked Order Tabs */}
            <div className="flex items-center gap-1 px-2.5 pt-2.5 pb-2 border-b border-[#27272a] overflow-x-auto">
              {orders.map((ord) => {
                const isActive = ord.id === activeOrder.id;
                const count = (ord.items || []).reduce((s, i) => s + Number(i.qty || 0), 0);
                return (
                  <div
                    key={ord.id}
                    className={`inline-flex items-center rounded-md border shrink-0 transition-colors ${
                      isActive
                        ? "bg-[#18181b] border-zinc-500 text-zinc-100"
                        : "bg-[#09090b] border-[#27272a] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveOrderId(ord.id);
                        setSelectedLineId(null);
                        setNumpadBuffer("");
                      }}
                      className="px-2.5 py-1 text-[11px] font-mono font-medium inline-flex items-center gap-1"
                    >
                      <span>{ord.label}</span>
                      {count > 0 && (
                        <span className="text-[10px] text-emerald-400">({formatQty(count)})</span>
                      )}
                    </button>
                    {orders.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleCloseOrderTab(ord.id)}
                        aria-label={`Close order ${ord.label}`}
                        className="pr-1.5 py-1 text-zinc-500 hover:text-rose-400"
                      >
                        <X className="w-3 h-3" strokeWidth={1.8} />
                      </button>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                id="pos-hold-new-order-btn"
                onClick={handleHoldNewOrder}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-dashed border-[#27272a] text-[11px] text-zinc-400 hover:text-zinc-100 hover:border-zinc-600 shrink-0"
                title="Hold current order & open new cart"
              >
                <Plus className="w-3 h-3" strokeWidth={1.8} />
                <span>Hold</span>
              </button>
            </div>

            {/* Customer + Actions Header */}
            <div className="p-3 border-b border-[#27272a] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <ShoppingCart className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.6} />
                  <span>Order {activeOrder.label} ({formatQty(totals.itemCount)})</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setNumpadOpen((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border transition-colors ${
                      numpadOpen
                        ? "bg-[#18181b] border-zinc-500 text-zinc-100"
                        : "border-[#27272a] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Calculator className="w-3 h-3" strokeWidth={1.6} />
                    <span>Keypad</span>
                  </button>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={clearCurrentCart}
                      className="text-[11px] text-zinc-400 hover:text-rose-400 transition-colors"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="relative">
                <User
                  className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.6}
                />
                <select
                  id="pos-customer-select"
                  value={activeOrder.customerId}
                  onChange={(e) => updateActiveOrder({ customerId: e.target.value })}
                  disabled={!canManageSales}
                  className="input-field pl-8 py-1.5 min-h-[36px] text-xs"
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
            <div className="max-h-[36vh] overflow-y-auto divide-y divide-[#27272a]/80">
              {cart.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-1.5">
                  <ShoppingCart className="w-6 h-6 text-zinc-600 mx-auto" strokeWidth={1.5} />
                  <div className="text-sm font-medium text-zinc-300">Cart is empty</div>
                  <p className="text-xs text-zinc-500">Tap a product tile or scan a SKU.</p>
                </div>
              ) : (
                cart.map((item) => {
                  const isSelected = item.product_id === selectedLineId;
                  return (
                    <div
                      key={item.product_id}
                      onClick={() => {
                        setSelectedLineId(item.product_id);
                        setNumpadBuffer("");
                      }}
                      className={`p-3 space-y-2 cursor-pointer transition-colors ${
                        isSelected ? "bg-[#18181b]/80" : "hover:bg-[#18181b]/40"
                      }`}
                    >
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
                            onClick={(e) => {
                              e.stopPropagation();
                              removeCartItem(item.product_id);
                            }}
                            aria-label={`Remove ${item.name}`}
                            className="p-1 rounded text-zinc-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <div className="inline-flex items-center rounded-md border border-[#27272a] bg-[#09090b]">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateCartField(item.product_id, "qty", item.qty - 1);
                            }}
                            className="w-8 h-8 flex items-center justify-center text-zinc-300 hover:bg-[#18181b] rounded-l-md"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" strokeWidth={1.8} />
                          </button>
                          <input
                            type="number"
                            min="0.01"
                            step="1"
                            value={item.qty}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              updateCartField(item.product_id, "qty", e.target.value)
                            }
                            className="w-11 h-8 text-center bg-transparent text-xs font-mono font-semibold text-zinc-100 focus:outline-none tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateCartField(item.product_id, "qty", item.qty + 1);
                            }}
                            className="w-8 h-8 flex items-center justify-center text-zinc-300 hover:bg-[#18181b] rounded-r-md"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
                          </button>
                        </div>

                        <label
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-400"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span>Disc %</span>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.5"
                            value={item.discount_pct || ""}
                            placeholder="0"
                            onChange={(e) =>
                              updateCartField(item.product_id, "discount_pct", e.target.value)
                            }
                            className="w-14 h-8 px-2 rounded-md border border-[#27272a] bg-[#18181b] text-right font-mono text-xs text-zinc-100 tabular-nums focus:outline-none"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Optional Touch Numpad */}
            {numpadOpen && (
              <div className="p-2.5 border-t border-[#27272a] bg-[#09090b] space-y-2">
                <div className="grid grid-cols-3 gap-1">
                  {[
                    { id: "qty", label: "Qty" },
                    { id: "disc", label: "Disc %" },
                    { id: "price", label: "Price" },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setNumpadMode(m.id);
                        setNumpadBuffer("");
                      }}
                      className={`py-1 rounded text-[11px] font-medium border transition-colors ${
                        numpadMode === m.id
                          ? "bg-[#18181b] border-zinc-500 text-zinc-100"
                          : "bg-[#111113] border-[#27272a] text-zinc-400"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {["7", "8", "9", "CLR", "4", "5", "6", "BACK", "1", "2", "3", ".", "0"].map(
                    (k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => handleNumpadPress(k)}
                        className={`min-h-[38px] rounded border border-[#27272a] bg-[#111113] hover:bg-[#18181b] text-xs font-mono font-semibold text-zinc-100 flex items-center justify-center transition-colors ${
                          k === "0" ? "col-span-4" : ""
                        }`}
                      >
                        {k === "BACK" ? <Delete className="w-3.5 h-3.5" /> : k}
                      </button>
                    )
                  )}
                </div>
              </div>
            )}

            {/* Order Discount, Note, Totals & Pay */}
            <div className="p-3.5 border-t border-[#27272a] space-y-2.5">
              {cart.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-400">Order Discount</span>
                    <div className="flex items-center gap-1">
                      <div className="inline-flex rounded border border-[#27272a] bg-[#09090b] p-0.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => updateActiveOrder({ orderDiscountMode: "pct" })}
                          className={`px-1.5 py-0.5 rounded font-mono ${
                            activeOrder.orderDiscountMode === "pct"
                              ? "bg-[#18181b] text-zinc-100"
                              : "text-zinc-500"
                          }`}
                        >
                          %
                        </button>
                        <button
                          type="button"
                          onClick={() => updateActiveOrder({ orderDiscountMode: "flat" })}
                          className={`px-1.5 py-0.5 rounded font-mono ${
                            activeOrder.orderDiscountMode === "flat"
                              ? "bg-[#18181b] text-zinc-100"
                              : "text-zinc-500"
                          }`}
                        >
                          {sym}
                        </button>
                      </div>
                      <input
                        id="pos-order-discount-input"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0"
                        value={activeOrder.orderDiscountValue}
                        onChange={(e) =>
                          updateActiveOrder({ orderDiscountValue: e.target.value })
                        }
                        className="w-20 h-7 px-2 rounded-md border border-[#27272a] bg-[#18181b] text-right font-mono text-xs text-zinc-100 tabular-nums focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setNoteOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                  >
                    <StickyNote className="w-3 h-3" strokeWidth={1.6} />
                    <span>{noteOpen || activeOrder.orderNote ? "Order note" : "Add order note"}</span>
                  </button>
                  {(noteOpen || activeOrder.orderNote) && (
                    <input
                      type="text"
                      placeholder="Order or receipt note..."
                      value={activeOrder.orderNote}
                      onChange={(e) => updateActiveOrder({ orderNote: e.target.value })}
                      className="input-field py-1.5 min-h-[34px] text-xs"
                    />
                  )}
                </div>
              )}

              <div className="space-y-1 text-xs font-mono tabular-nums">
                <div className="flex justify-between text-zinc-400">
                  <span className="font-sans">Subtotal</span>
                  <span>{money(totals.subtotal)}</span>
                </div>
                {totals.combinedDiscount > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span className="font-sans">
                      Discount{totals.orderDiscountTotal > 0 ? " (incl. order)" : ""}
                    </span>
                    <span>-{money(totals.combinedDiscount)}</span>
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
                  <span className="font-sans text-sm font-semibold text-zinc-100">Total Due</span>
                  <span className="text-lg font-bold text-zinc-100 tabular-nums">
                    {money(totals.grandTotal)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                id="pos-pay-checkout-btn"
                onClick={openPaymentModal}
                disabled={cart.length === 0 || !canManageSales || !activeSession}
                className="btn-primary w-full min-h-[44px] text-sm font-semibold"
              >
                <Banknote className="w-4 h-4" strokeWidth={1.7} />
                <span>Pay {cart.length > 0 ? money(totals.grandTotal) : ""}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cash In / Out Modal */}
      <Modal
        open={cashMoveOpen}
        onClose={() => !cashMoveSubmitting && setCashMoveOpen(false)}
        title="Cash In / Out"
        subtitle={`Expected drawer cash: ${money(activeSession?.expected_cash || 0)}`}
      >
        <form onSubmit={handleCashMoveSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setCashMoveType("in")}
              className={`min-h-[40px] rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                cashMoveType === "in"
                  ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-400"
                  : "bg-[#111113] border-[#27272a] text-zinc-400"
              }`}
            >
              <ArrowDownLeft className="w-3.5 h-3.5" />
              <span>Cash In</span>
            </button>
            <button
              type="button"
              onClick={() => setCashMoveType("out")}
              className={`min-h-[40px] rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                cashMoveType === "out"
                  ? "bg-rose-500/10 border-rose-500/40 text-rose-400"
                  : "bg-[#111113] border-[#27272a] text-zinc-400"
              }`}
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>Cash Out</span>
            </button>
          </div>
          <div>
            <label htmlFor="pos-move-amount" className="label-text">
              Amount ({sym}) *
            </label>
            <input
              id="pos-move-amount"
              type="number"
              step="0.01"
              min="0.01"
              required
              value={cashMoveAmount}
              onChange={(e) => setCashMoveAmount(e.target.value)}
              className="input-field font-mono tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="pos-move-reason" className="label-text">
              Reason *
            </label>
            <input
              id="pos-move-reason"
              type="text"
              required
              placeholder={cashMoveType === "in" ? "e.g. Change float added" : "e.g. Safe drop / petty cash"}
              value={cashMoveReason}
              onChange={(e) => setCashMoveReason(e.target.value)}
              className="input-field text-xs"
            />
          </div>

          {(activeSession?.cash_moves || []).length > 0 && (
            <div className="border-t border-[#27272a] pt-2.5 space-y-1 max-h-32 overflow-y-auto">
              <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                Recent Drawer Moves
              </div>
              {activeSession.cash_moves.slice(0, 5).map((m) => (
                <div key={m.id} className="flex justify-between text-xs font-mono tabular-nums">
                  <span className="font-sans text-zinc-400 truncate pr-2">{m.reason}</span>
                  <span className={m.type === "in" ? "text-emerald-400" : "text-rose-400"}>
                    {m.type === "in" ? "+" : "-"}
                    {money(m.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#27272a]">
            <button type="button" onClick={() => setCashMoveOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={cashMoveSubmitting} className="btn-primary">
              {cashMoveSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save Move</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Close Session Modal */}
      <Modal
        open={closeOpen}
        onClose={() => !closingSubmitting && setCloseOpen(false)}
        title="Close Register Session"
        subtitle="Count your cash drawer to generate the final Z-Report."
      >
        <form onSubmit={handleCloseSession} className="space-y-4">
          <div className="rounded-md bg-[#09090b] border border-[#27272a] p-3 space-y-1 text-xs font-mono tabular-nums">
            <div className="flex justify-between text-zinc-400">
              <span className="font-sans">Opening Float</span>
              <span>{money(activeSession?.opening_cash || 0)}</span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span className="font-sans">+ Cash Sales</span>
              <span>{money(activeSession?.cash_sales || 0)}</span>
            </div>
            {Number(activeSession?.cash_refunds) > 0 && (
              <div className="flex justify-between text-amber-400">
                <span className="font-sans">- Cash Refunds</span>
                <span>-{money(activeSession?.cash_refunds || 0)}</span>
              </div>
            )}
            <div className="flex justify-between text-zinc-400">
              <span className="font-sans">Net Cash In / Out</span>
              <span>{money(Number(activeSession?.cash_in || 0) - Number(activeSession?.cash_out || 0))}</span>
            </div>
            <div className="flex justify-between font-bold text-zinc-100 pt-1.5 border-t border-[#27272a]">
              <span className="font-sans">Expected Cash</span>
              <span>{money(activeSession?.expected_cash || 0)}</span>
            </div>
          </div>

          <div>
            <label htmlFor="pos-counted-cash" className="label-text">
              Counted Cash in Drawer ({sym}) *
            </label>
            <input
              id="pos-counted-cash"
              type="number"
              step="0.01"
              min="0"
              required
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              className="input-field font-mono text-base font-semibold min-h-[44px] tabular-nums"
            />
          </div>

          <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3 flex justify-between items-center text-xs font-mono tabular-nums">
            <span className="font-sans text-zinc-400">Cash Difference (Over / Short)</span>
            <span
              className={`font-bold text-sm ${
                closeDiff === 0 ? "text-emerald-400" : closeDiff > 0 ? "text-sky-400" : "text-rose-400"
              }`}
            >
              {closeDiff > 0 ? "+" : ""}
              {money(closeDiff)}
            </span>
          </div>

          <div>
            <label htmlFor="pos-closing-note" className="label-text">
              Closing Note (Optional)
            </label>
            <input
              id="pos-closing-note"
              type="text"
              placeholder="e.g. Verified and handed over"
              value={closingNote}
              onChange={(e) => setClosingNote(e.target.value)}
              className="input-field text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#27272a]">
            <button type="button" onClick={() => setCloseOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="submit"
              id="pos-confirm-close-btn"
              disabled={closingSubmitting}
              className="btn-primary"
            >
              {closingSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Close & View Z-Report</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Refund / Return Modal */}
      <Modal
        open={Boolean(refundOrder)}
        onClose={() => !refundSubmitting && setRefundOrder(null)}
        title="Process Refund / Return"
        subtitle={refundOrder ? `${refundOrder.invoice_number} • ${refundOrder.customer_name}` : ""}
      >
        {refundOrder && (
          <form onSubmit={handleConfirmRefund} className="space-y-4">
            <div className="divide-y divide-[#27272a] border border-[#27272a] rounded-md overflow-hidden">
              {(refundOrder.items || []).map((item) => {
                const maxRem = round2(Math.max(0, Number(item.qty) - Number(item.refunded_qty || 0)));
                const val = refundQtys[item.product_id] ?? 0;
                return (
                  <div key={item.product_id} className="p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-zinc-100 truncate">
                        {item.description}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500">
                        Sold {formatQty(item.qty)} • Refundable {formatQty(maxRem)}
                      </div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={maxRem}
                      step="1"
                      disabled={maxRem <= 0}
                      value={val}
                      onChange={(e) => {
                        const clamped = Math.max(0, Math.min(maxRem, Number(e.target.value) || 0));
                        setRefundQtys((prev) => ({ ...prev, [item.product_id]: clamped }));
                      }}
                      className="input-field w-20 text-right font-mono text-xs tabular-nums min-h-[36px]"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label-text">Refund Method</label>
                <select
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value)}
                  className="input-field text-xs min-h-[38px]"
                >
                  {SPLIT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label-text">Reason (Optional)</label>
                <input
                  type="text"
                  placeholder="Damaged, exchange..."
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  className="input-field text-xs min-h-[38px]"
                />
              </div>
            </div>

            <div className="rounded-md bg-[#09090b] border border-[#27272a] p-3 flex justify-between items-center text-xs font-mono tabular-nums">
              <span className="font-sans text-zinc-400">Refund Total</span>
              <span className="text-base font-bold text-amber-400">
                {money(refundEstimate)}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#27272a]">
              <button type="button" onClick={() => setRefundOrder(null)} className="btn-secondary">
                Cancel
              </button>
              <button
                type="submit"
                id="pos-confirm-refund-btn"
                disabled={refundSubmitting || refundEstimate <= 0}
                className="btn-primary"
              >
                {refundSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Confirm Refund</span>
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Payment Modal */}
      <Modal
        open={payOpen}
        onClose={() => !checkingOut && setPayOpen(false)}
        title="Complete Payment"
        subtitle={`Total Due: ${money(totals.grandTotal)}`}
      >
        <div className="space-y-4">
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
                  className={`min-h-[40px] rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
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
                  className={`min-h-[40px] rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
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
                  placeholder="e.g. UTR123456"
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
                        prev.map((r) => (r.key === row.key ? { ...r, method: e.target.value } : r))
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
                        prev.map((r) => (r.key === row.key ? { ...r, amount: e.target.value } : r))
                      )
                    }
                    className="input-field font-mono text-xs min-h-[40px] w-32 text-right tabular-nums"
                  />
                  {splitRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSplitRows((prev) => prev.filter((r) => r.key !== row.key))}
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

      {/* Thermal Receipt / Refund Receipt / Z-Report */}
      <ThermalReceipt
        mode={receiptModal?.mode || "sale"}
        receipt={receiptModal?.receipt || null}
        zReport={receiptModal?.zReport || null}
        company={company}
        isReprint={Boolean(receiptModal?.isReprint)}
        onClose={() => setReceiptModal(null)}
        onNewSale={handleNewSale}
      />
    </div>
  );
}
