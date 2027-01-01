import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Calculator,
  ChefHat,
  CreditCard,
  Delete,
  FileText,
  Gift,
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
  Settings2,
  ShoppingCart,
  Smartphone,
  Split,
  StickyNote,
  Tag,
  Trash2,
  Unlock,
  User,
  UtensilsCrossed,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { ListSkeleton } from "../components/Skeleton";
import { ThermalReceipt } from "../components/ThermalReceipt";
import { PosConfigModal } from "../components/PosConfigModal";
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

const DEFAULT_REGISTER = {
  id: "main",
  name: "Main Counter",
  location: "Primary Store",
  mode: "retail",
  active: true,
  has_open_session: false,
};

const DEFAULT_PRICELIST = {
  id: "retail",
  name: "Retail (Standard)",
  discount_pct: 0,
  customer_tier: "retail",
  overrides: {},
  active: true,
};

function makeOrder(number = 1, extra = {}) {
  return {
    id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: `#${number}`,
    items: [],
    customerId: "",
    pricelistId: "retail",
    orderDiscountMode: "pct",
    orderDiscountValue: "",
    couponCode: "",
    couponDiscount: 0,
    giftCardCode: "",
    giftCardAmount: 0,
    loyaltyPointsRedeem: 0,
    tableId: null,
    tableName: null,
    guestCount: 2,
    kotPrinted: false,
    orderNote: "",
    ...extra,
  };
}

function nsKey(companyId, suffix) {
  return `zova_pos_${companyId || "default"}_${suffix}`;
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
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
  return Array.from(suggestions).sort((a, b) => a - b).slice(0, 4);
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
  const { company, user, canManageSales } = useAuth();
  const { showToast } = useToast();
  const searchRef = useRef(null);
  const companyId = company?.id || "default";

  const tax = getTaxLabels(company);
  const sym = getCurrencySymbol(tax.currencyCode);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  // Online / offline queue state
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [offlineQueue, setOfflineQueue] = useState(() =>
    loadJson(nsKey(companyId, "offline_queue"), [])
  );
  const [syncingQueue, setSyncingQueue] = useState(false);

  // Catalog & Stage 14.2 config (hydrated from offline cache / SWR)
  const [products, setProducts] = useState(() =>
    loadJson(nsKey(companyId, "catalog"), api.peekCache("/products") || [])
  );
  const [customers, setCustomers] = useState(() =>
    loadJson(nsKey(companyId, "customers"), api.peekCache("/customers") || [])
  );
  const [registers, setRegisters] = useState(() =>
    loadJson(nsKey(companyId, "registers"), [DEFAULT_REGISTER])
  );
  const [activeRegisterId, setActiveRegisterId] = useState(() =>
    loadJson(nsKey(companyId, "active_register"), "main")
  );
  const [pricelists, setPricelists] = useState(() =>
    loadJson(nsKey(companyId, "pricelists"), [DEFAULT_PRICELIST])
  );
  const [promotions, setPromotions] = useState(() =>
    loadJson(nsKey(companyId, "promotions"), [])
  );
  const [catalogMeta, setCatalogMeta] = useState(() =>
    loadJson(nsKey(companyId, "catalog_meta"), [])
  );
  const [tables, setTables] = useState(() =>
    loadJson(nsKey(companyId, "tables"), [])
  );
  const [recentOrders, setRecentOrders] = useState(() =>
    api.peekCache("/pos/recent?limit=20") || []
  );
  const [sessions, setSessions] = useState([]);

  // Session state
  const [activeSession, setActiveSession] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [openingCash, setOpeningCash] = useState("0");
  const [openingNote, setOpeningNote] = useState("");
  const [openingSubmitting, setOpeningSubmitting] = useState(false);

  // Modals
  const [configOpen, setConfigOpen] = useState(false);
  const [cashMoveOpen, setCashMoveOpen] = useState(false);
  const [cashMoveType, setCashMoveType] = useState("in");
  const [cashMoveAmount, setCashMoveAmount] = useState("");
  const [cashMoveReason, setCashMoveReason] = useState("");
  const [cashMoveSubmitting, setCashMoveSubmitting] = useState(false);

  const [closeOpen, setCloseOpen] = useState(false);
  const [countedCash, setCountedCash] = useState("");
  const [closingNote, setClosingNote] = useState("");
  const [closingSubmitting, setClosingSubmitting] = useState(false);

  // Variant picker modal
  const [variantProduct, setVariantProduct] = useState(null);

  // View state
  const [loading, setLoading] = useState(products.length === 0);
  const [recentLoading, setRecentLoading] = useState(false);
  const [viewMode, setViewMode] = useState("counter"); // 'counter' | 'tables' | 'recent' | 'sessions'
  const [mobileTab, setMobileTab] = useState("catalog"); // 'catalog' | 'cart' | 'tables' | 'recent'
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");

  // Multi-order Hold / Parked Carts persisted per company
  const [orders, setOrders] = useState(() => {
    const saved = loadJson(nsKey(companyId, "orders"), []);
    return Array.isArray(saved) && saved.length > 0 ? saved : [makeOrder(1)];
  });
  const [activeOrderId, setActiveOrderId] = useState(() => {
    const saved = loadJson(nsKey(companyId, "orders"), []);
    return Array.isArray(saved) && saved[0]?.id ? saved[0].id : "";
  });
  const [selectedLineKey, setSelectedLineKey] = useState(null);
  const [numpadOpen, setNumpadOpen] = useState(false);
  const [numpadMode, setNumpadMode] = useState("qty");
  const [numpadBuffer, setNumpadBuffer] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [promosOpen, setPromosOpen] = useState(false);

  // Loyalty & Promo inputs
  const [loyaltyInfo, setLoyaltyInfo] = useState(null);
  const [couponInput, setCouponInput] = useState("");
  const [giftCardInput, setGiftCardInput] = useState("");
  const [validatingPromo, setValidatingPromo] = useState(false);

  // Payment modal
  const [payOpen, setPayOpen] = useState(false);
  const [payTab, setPayTab] = useState("cash");
  const [cashTendered, setCashTendered] = useState("");
  const [digitalMethod, setDigitalMethod] = useState("digital");
  const [paymentRef, setPaymentRef] = useState("");
  const [splitRows, setSplitRows] = useState([]);
  const [checkingOut, setCheckingOut] = useState(false);

  // Refund modal
  const [refundOrder, setRefundOrder] = useState(null);
  const [refundQtys, setRefundQtys] = useState({});
  const [refundMethod, setRefundMethod] = useState("cash");
  const [refundReason, setRefundReason] = useState("");
  const [refundSubmitting, setRefundSubmitting] = useState(false);

  // Unified Thermal Receipt / KOT / Z-Report modal
  const [receiptModal, setReceiptModal] = useState(null);

  // Persist local caches
  useEffect(() => saveJson(nsKey(companyId, "orders"), orders), [orders, companyId]);
  useEffect(() => saveJson(nsKey(companyId, "offline_queue"), offlineQueue), [offlineQueue, companyId]);
  useEffect(() => saveJson(nsKey(companyId, "active_register"), activeRegisterId), [activeRegisterId, companyId]);

  const activeRegister = useMemo(
    () => registers.find((r) => r.id === activeRegisterId) || registers[0] || DEFAULT_REGISTER,
    [registers, activeRegisterId]
  );
  const isRestaurantMode = activeRegister.mode === "restaurant";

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

  // Maps
  const customerMap = useMemo(() => {
    const m = {};
    customers.forEach((c) => {
      m[c.id] = c;
    });
    return m;
  }, [customers]);

  const pricelistMap = useMemo(() => {
    const m = {};
    pricelists.forEach((pl) => {
      m[pl.id] = pl;
    });
    return m;
  }, [pricelists]);

  const catalogMetaMap = useMemo(() => {
    const m = {};
    catalogMeta.forEach((entry) => {
      m[entry.product_id] = entry;
    });
    return m;
  }, [catalogMeta]);

  const activePricelist = pricelistMap[activeOrder.pricelistId] || DEFAULT_PRICELIST;

  // Data loading
  const loadSession = useCallback(async () => {
    setSessionLoading(true);
    try {
      const data = await api.getActivePosSession(activeRegisterId);
      setActiveSession(data || null);
    } catch {
      // keep existing session if offline
      if (isOnline) setActiveSession(null);
    } finally {
      setSessionLoading(false);
    }
  }, [activeRegisterId, isOnline]);

  const loadConfig = useCallback(async () => {
    try {
      const [regs, pls, promos, meta, tbls] = await Promise.all([
        api.getPosRegisters(),
        api.getPosPricelists(),
        api.getPosPromotions(),
        api.getPosCatalogMeta(),
        api.getPosTables(),
      ]);
      if (Array.isArray(regs) && regs.length > 0) {
        setRegisters(regs);
        saveJson(nsKey(companyId, "registers"), regs);
      }
      if (Array.isArray(pls) && pls.length > 0) {
        setPricelists(pls);
        saveJson(nsKey(companyId, "pricelists"), pls);
      }
      if (Array.isArray(promos)) {
        setPromotions(promos);
        saveJson(nsKey(companyId, "promotions"), promos);
      }
      if (Array.isArray(meta)) {
        setCatalogMeta(meta);
        saveJson(nsKey(companyId, "catalog_meta"), meta);
      }
      if (Array.isArray(tbls)) {
        setTables(tbls);
        saveJson(nsKey(companyId, "tables"), tbls);
      }
    } catch {
      // offline fallback uses localStorage cache
    }
  }, [companyId]);

  const loadData = useCallback(async () => {
    if (products.length === 0) setLoading(true);
    try {
      const [prodData, custData] = await Promise.all([
        api.listProducts(),
        api.listCustomers(),
      ]);
      const activeProds = Array.isArray(prodData)
        ? prodData.filter((p) => p.is_active !== false)
        : [];
      const activeCusts = Array.isArray(custData)
        ? custData.filter((c) => c.is_active !== false)
        : [];
      setProducts(activeProds);
      setCustomers(activeCusts);
      saveJson(nsKey(companyId, "catalog"), activeProds);
      saveJson(nsKey(companyId, "customers"), activeCusts);
    } catch (err) {
      if (products.length === 0) {
        showToast(err.message || "Failed to load catalog", "error");
      }
    } finally {
      setLoading(false);
    }
  }, [companyId, products.length, showToast]);

  const loadRecent = useCallback(async () => {
    setRecentLoading(true);
    try {
      const [ordData, sessData] = await Promise.all([
        api.getRecentPosOrders(20),
        api.getPosSessions(activeRegisterId, 20),
      ]);
      setRecentOrders(Array.isArray(ordData) ? ordData : []);
      setSessions(Array.isArray(sessData) ? sessData : []);
    } catch {
      // ignore offline
    } finally {
      setRecentLoading(false);
    }
  }, [activeRegisterId]);

  useEffect(() => {
    loadData();
    loadConfig();
    loadRecent();
  }, [loadData, loadConfig, loadRecent]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useRetryListener(() => {
    loadSession();
    loadData();
    loadConfig();
    loadRecent();
  });

  // Load loyalty points whenever selected customer changes
  useEffect(() => {
    if (!activeOrder.customerId || !isOnline) {
      setLoyaltyInfo(null);
      return;
    }
    let cancelled = false;
    api
      .getCustomerLoyalty(activeOrder.customerId)
      .then((res) => {
        if (!cancelled) setLoyaltyInfo(res);
      })
      .catch(() => {
        if (!cancelled) setLoyaltyInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrder.customerId, isOnline]);

  // Offline queue sync
  const syncOfflineQueue = useCallback(async () => {
    if (syncingQueue || offlineQueue.length === 0) return;
    setSyncingQueue(true);
    const remaining = [];
    let syncedCount = 0;

    for (const queued of offlineQueue) {
      try {
        await api.posCheckout(queued.payload);
        syncedCount += 1;
      } catch (err) {
        // Keep in queue if network error; drop only if hard 4xx validation error
        if (!err?.status || err.status >= 500) {
          remaining.push(queued);
        } else {
          showToast(`Offline order ${queued.localNumber} failed: ${err.message}`, "error");
        }
      }
    }

    setOfflineQueue(remaining);
    setSyncingQueue(false);
    if (syncedCount > 0) {
      showToast(`Synced ${syncedCount} offline order${syncedCount > 1 ? "s" : ""}`, "success");
      loadData();
      loadSession();
      loadRecent();
    }
  }, [offlineQueue, syncingQueue, showToast, loadData, loadSession, loadRecent]);

  // Online/offline listeners
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      showToast("Back online — syncing pending orders...", "info");
      syncOfflineQueue();
    };
    const onOffline = () => {
      setIsOnline(false);
      showToast("Offline mode active — sales will queue locally", "info");
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [syncOfflineQueue, showToast]);

  // Category strip
  const hasCategories = useMemo(
    () => products.some((p) => Boolean(p.category && String(p.category).trim())),
    [products]
  );
  const categoryOptions = useMemo(() => {
    const s = new Set();
    products.forEach((p) => {
      const k = hasCategories ? p.category : p.unit;
      if (k && String(k).trim()) s.add(String(k).trim());
    });
    return ["All", ...Array.from(s).sort((a, b) => a.localeCompare(b))];
  }, [products, hasCategories]);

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

  // Helper: resolve unit price using active pricelist
  const resolvePricelistPrice = useCallback(
    (product, basePrice, pl) => {
      if (!pl) return round2(basePrice);
      if (pl.overrides && pl.overrides[product.id] !== undefined) {
        return round2(Number(pl.overrides[product.id]));
      }
      const disc = Number(pl.discount_pct || 0);
      if (disc > 0) return round2(basePrice * (1 - disc / 100));
      return round2(basePrice);
    },
    []
  );

  // Cart item manipulation
  const addLineItem = (product, variant = null) => {
    const stock = Number(product.stock_qty) || 0;
    const vLabel = variant?.label || null;
    const vDelta = Number(variant?.price_delta || 0);
    const lineKey = vLabel ? `${product.id}::${vLabel}` : product.id;

    updateActiveOrder((order) => {
      const items = order.items || [];
      const existing = items.find((i) => i.line_key === lineKey);
      if (existing) {
        if (existing.qty + 1 > stock) {
          showToast(`Only ${formatQty(stock)} left in stock`, "error");
          return order;
        }
        return {
          ...order,
          items: items.map((i) =>
            i.line_key === lineKey ? { ...i, qty: round2(i.qty + 1) } : i
          ),
        };
      }
      return {
        ...order,
        items: [
          ...items,
          {
            line_key: lineKey,
            product_id: product.id,
            name: product.name,
            sku: product.sku,
            variant_label: vLabel,
            variant_price_delta: vDelta,
            base_price: Number(product.sale_price) || 0,
            price_override: null,
            gst_rate: Number(product.gst_rate) || 0,
            max_stock: stock,
            qty: 1,
            discount_pct: 0,
          },
        ],
      };
    });
    setSelectedLineKey(lineKey);
    setNumpadBuffer("");
  };

  const handleProductTileClick = (product) => {
    if (!canManageSales) {
      showToast("Read-only access", "info");
      return;
    }
    if ((Number(product.stock_qty) || 0) <= 0) {
      showToast(`${product.name} is out of stock`, "error");
      return;
    }
    const meta = catalogMetaMap[product.id];
    if (meta?.variants && meta.variants.length > 0) {
      setVariantProduct({ product, variants: meta.variants });
      return;
    }
    addLineItem(product, null);
  };

  const handleSearchKeyDown = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = search.trim().toLowerCase();
    if (!q || filteredProducts.length === 0) return;
    const exactSku = filteredProducts.find((p) => (p.sku || "").toLowerCase() === q);
    const target = exactSku || filteredProducts[0];
    handleProductTileClick(target);
    if (exactSku) setSearch("");
  };

  const updateCartField = (lineKey, field, rawVal) => {
    updateActiveOrder((order) => ({
      ...order,
      items: (order.items || [])
        .map((item) => {
          if (item.line_key !== lineKey) return item;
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
            return { ...item, price_override: Math.max(0, round2(Number(rawVal) || 0)) };
          }
          return item;
        })
        .filter(Boolean),
    }));
  };

  const clearCurrentCart = () => {
    updateActiveOrder({
      items: [],
      customerId: "",
      orderDiscountMode: "pct",
      orderDiscountValue: "",
      couponCode: "",
      couponDiscount: 0,
      giftCardCode: "",
      giftCardAmount: 0,
      loyaltyPointsRedeem: 0,
      orderNote: "",
      kotPrinted: false,
    });
    setCouponInput("");
    setGiftCardInput("");
    setSelectedLineKey(null);
    setNumpadBuffer("");
    setNoteOpen(false);
    setPromosOpen(false);
  };

  const handleHoldNewOrder = (tableInfo = null) => {
    if (tableInfo) {
      const existing = orders.find((o) => o.tableId === tableInfo.id);
      if (existing) {
        setActiveOrderId(existing.id);
        setViewMode("counter");
        setMobileTab("catalog");
        return;
      }
    }
    const fresh = makeOrder(
      orders.length + 1,
      tableInfo
        ? {
            label: tableInfo.name,
            tableId: tableInfo.id,
            tableName: tableInfo.name,
            guestCount: tableInfo.seats || 2,
          }
        : {}
    );
    setOrders((prev) => [...prev, fresh]);
    setActiveOrderId(fresh.id);
    setSelectedLineKey(null);
    setViewMode("counter");
    setMobileTab("catalog");
  };

  const handleCloseOrderTab = (orderId) => {
    if (orders.length <= 1) {
      setOrders([makeOrder(1)]);
      return;
    }
    const nextList = orders.filter((o) => o.id !== orderId);
    setOrders(nextList);
    if (activeOrderId === orderId) setActiveOrderId(nextList[0].id);
  };

  // Numpad handler
  const handleNumpadPress = (key) => {
    const targetKey = selectedLineKey || cart[cart.length - 1]?.line_key;
    if (!targetKey) return;
    let next = numpadBuffer;
    if (key === "BACK") next = next.slice(0, -1);
    else if (key === "CLR") next = "";
    else if (key === ".") {
      if (!next.includes(".")) next = `${next || "0"}.`;
    } else next = `${next}${key}`;
    setNumpadBuffer(next);
    if (next === "" || next === ".") return;
    const num = Number(next);
    if (Number.isNaN(num)) return;
    if (numpadMode === "qty") updateCartField(targetKey, "qty", num);
    if (numpadMode === "disc") updateCartField(targetKey, "discount_pct", num);
    if (numpadMode === "price") updateCartField(targetKey, "sale_price", num);
  };

  // Live totals
  const totals = useMemo(() => {
    const compState = (company?.state_code || "").trim().toUpperCase();
    const custState = (customerMap[activeOrder.customerId]?.state_code || "")
      .trim()
      .toUpperCase();
    const isInterState =
      tax.isGst && Boolean(compState) && Boolean(custState) && compState !== custState;

    const drafts = cart.map((item) => {
      const prodObj = { id: item.product_id };
      const unitWithPl =
        item.price_override !== null && item.price_override !== undefined
          ? item.price_override
          : resolvePricelistPrice(prodObj, item.base_price, activePricelist);
      const effectivePrice = Math.max(round2(unitWithPl + Number(item.variant_price_delta || 0)), 0);
      const qty = Number(item.qty) || 0;
      const gross = round2(qty * effectivePrice);
      const discPct = Math.max(0, Math.min(100, Number(item.discount_pct) || 0));
      const discAmt = round2((gross * discPct) / 100);
      const preOrderTaxable = Math.max(round2(gross - discAmt), 0);
      return { item, effectivePrice, qty, discAmt, preOrderTaxable };
    });

    const preOrderSum = round2(drafts.reduce((acc, d) => acc + d.preOrderTaxable, 0));
    const lineDiscountTotal = round2(drafts.reduce((acc, d) => acc + d.discAmt, 0));
    const rawOrderDisc = Math.max(0, Number(activeOrder.orderDiscountValue) || 0);
    const orderDiscountTotal = Math.min(
      preOrderSum,
      activeOrder.orderDiscountMode === "pct"
        ? round2((preOrderSum * Math.min(rawOrderDisc, 100)) / 100)
        : round2(rawOrderDisc)
    );
    const couponDiscount = Math.min(
      Number(activeOrder.couponDiscount || 0),
      Math.max(round2(preOrderSum - orderDiscountTotal), 0)
    );
    const orderLevelTotal = round2(orderDiscountTotal + couponDiscount);

    let allocated = 0;
    let subtotal = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;
    let grandTotal = 0;
    let itemCount = 0;
    const lineTotals = {};
    const unitPrices = {};

    drafts.forEach((d, idx) => {
      let share = 0;
      if (orderLevelTotal > 0 && preOrderSum > 0) {
        if (idx === drafts.length - 1) share = Math.max(round2(orderLevelTotal - allocated), 0);
        else share = Math.min(d.preOrderTaxable, round2((orderLevelTotal * d.preOrderTaxable) / preOrderSum));
      }
      allocated = round2(allocated + share);
      const taxable = Math.max(round2(d.preOrderTaxable - share), 0);
      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      if (!tax.isNone) {
        const lineTax = round2((taxable * (Number(d.item.gst_rate) || 0)) / 100);
        if (tax.regime === "vat" || tax.regime === "sales_tax" || isInterState) igst = lineTax;
        else {
          cgst = round2(lineTax / 2);
          sgst = round2(lineTax - cgst);
        }
      }
      const lt = round2(taxable + cgst + sgst + igst);
      lineTotals[d.item.line_key] = lt;
      unitPrices[d.item.line_key] = d.effectivePrice;
      subtotal += taxable;
      cgstTotal += cgst;
      sgstTotal += sgst;
      igstTotal += igst;
      grandTotal += lt;
      itemCount += d.qty;
    });

    subtotal = round2(subtotal);
    cgstTotal = round2(cgstTotal);
    sgstTotal = round2(sgstTotal);
    igstTotal = round2(igstTotal);
    grandTotal = round2(grandTotal);

    const loyaltyRedeem = Math.min(
      Math.max(0, Math.floor(Number(activeOrder.loyaltyPointsRedeem) || 0)),
      loyaltyInfo?.points_balance || 0,
      Math.floor(grandTotal)
    );
    const afterLoyalty = Math.max(round2(grandTotal - loyaltyRedeem), 0);
    const gcApplied = Math.min(Math.max(0, Number(activeOrder.giftCardAmount) || 0), afterLoyalty);
    const netPayable = Math.max(round2(afterLoyalty - gcApplied), 0);

    return {
      isInterState,
      preOrderSum,
      subtotal,
      lineDiscountTotal,
      orderDiscountTotal,
      couponDiscount,
      combinedDiscount: round2(lineDiscountTotal + orderDiscountTotal),
      cgstTotal,
      sgstTotal,
      igstTotal,
      taxTotal: round2(cgstTotal + sgstTotal + igstTotal),
      grandTotal,
      loyaltyRedeem,
      gcApplied,
      netPayable,
      itemCount: round2(itemCount),
      lineTotals,
      unitPrices,
    };
  }, [cart, activeOrder, activePricelist, company?.state_code, customerMap, tax, loyaltyInfo, resolvePricelistPrice]);

  // Apply coupon or gift card
  const handleValidateCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setValidatingPromo(true);
    try {
      const res = await api.validatePosPromotion({
        code,
        order_subtotal: totals.preOrderSum,
      });
      if (!res.valid || res.kind !== "coupon") {
        showToast(res.message || "Invalid coupon code", "error");
        return;
      }
      updateActiveOrder({ couponCode: res.code, couponDiscount: res.discount_amount });
      showToast(res.message, "success");
    } catch (err) {
      showToast(err.message || "Coupon check failed", "error");
    } finally {
      setValidatingPromo(false);
    }
  };

  const handleValidateGiftCard = async () => {
    const code = giftCardInput.trim().toUpperCase();
    if (!code) return;
    setValidatingPromo(true);
    try {
      const res = await api.validatePosPromotion({
        code,
        order_subtotal: totals.grandTotal,
      });
      if (!res.valid || res.kind !== "gift_card") {
        showToast(res.message || "Invalid gift card", "error");
        return;
      }
      updateActiveOrder({ giftCardCode: res.code, giftCardAmount: res.balance || 0 });
      showToast(res.message, "success");
    } catch (err) {
      showToast(err.message || "Gift card check failed", "error");
    } finally {
      setValidatingPromo(false);
    }
  };

  // Print KOT
  const handlePrintKot = () => {
    if (cart.length === 0) return;
    updateActiveOrder({ kotPrinted: true });
    setReceiptModal({
      mode: "kot",
      kot: {
        table_name: activeOrder.tableName,
        order_label: activeOrder.label,
        guest_count: activeOrder.guestCount,
        order_note: activeOrder.orderNote,
        items: cart,
        created_at: new Date().toISOString(),
      },
    });
  };

  // Session actions
  const handleOpenSession = async (e) => {
    e.preventDefault();
    if (openingSubmitting) return;
    setOpeningSubmitting(true);
    try {
      const opened = await api.openPosSession({
        register_id: activeRegisterId,
        opening_cash: Math.max(0, round2(Number(openingCash) || 0)),
        note: openingNote.trim() || null,
      });
      setActiveSession(opened);
      setOpeningNote("");
      showToast(`${activeRegister.name} opened`, "success");
      loadConfig();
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
    if (amt <= 0 || !cashMoveReason.trim()) return;
    setCashMoveSubmitting(true);
    try {
      const updated = await api.posCashMove({
        register_id: activeRegisterId,
        type: cashMoveType,
        amount: amt,
        reason: cashMoveReason.trim(),
      });
      setActiveSession(updated);
      setCashMoveOpen(false);
      setCashMoveAmount("");
      setCashMoveReason("");
      showToast(`Cash ${cashMoveType.toUpperCase()} recorded`, "success");
    } catch (err) {
      showToast(err.message || "Failed to record cash move", "error");
    } finally {
      setCashMoveSubmitting(false);
    }
  };

  const handleCloseSession = async (e) => {
    e.preventDefault();
    if (closingSubmitting) return;
    setClosingSubmitting(true);
    try {
      const summary = await api.closePosSession({
        register_id: activeRegisterId,
        counted_cash: Math.max(0, round2(Number(countedCash) || 0)),
        closing_note: closingNote.trim() || null,
      });
      setCloseOpen(false);
      setActiveSession(null);
      setReceiptModal({ mode: "zreport", zReport: summary, isReprint: false });
      showToast("Session closed — Z-Report ready", "success");
      loadConfig();
      loadRecent();
    } catch (err) {
      showToast(err.message || "Failed to close session", "error");
    } finally {
      setClosingSubmitting(false);
    }
  };

  // Checkout
  const openPaymentModal = () => {
    if (!canManageSales) return;
    if (!activeSession && isOnline) {
      showToast("Open the register session before checking out", "error");
      return;
    }
    if (cart.length === 0) return;
    setPayTab("cash");
    setCashTendered(totals.netPayable.toFixed(2));
    setDigitalMethod("digital");
    setPaymentRef("");
    setSplitRows([
      makeSplitRow("cash", round2(totals.netPayable / 2).toFixed(2)),
      makeSplitRow("card", round2(totals.netPayable - round2(totals.netPayable / 2)).toFixed(2)),
    ]);
    setPayOpen(true);
  };

  const quickCashOptions = useMemo(
    () => buildQuickCashAmounts(totals.netPayable, tax.currencyCode),
    [totals.netPayable, tax.currencyCode]
  );

  const splitSum = useMemo(
    () => round2(splitRows.reduce((acc, r) => acc + Math.max(0, Number(r.amount) || 0), 0)),
    [splitRows]
  );
  const tenderedTotal = useMemo(() => {
    if (payTab === "cash") return round2(Math.max(0, Number(cashTendered) || 0));
    if (payTab === "split") return splitSum;
    return totals.netPayable;
  }, [payTab, cashTendered, splitSum, totals.netPayable]);
  const changeDue = round2(Math.max(0, tenderedTotal - totals.netPayable));
  const balanceShort = round2(Math.max(0, totals.netPayable - tenderedTotal));

  const queueOfflineOrder = (payload, payments) => {
    const localNumber = `OFF-${Date.now().toString().slice(-6)}`;
    const localReceipt = {
      id: localNumber,
      invoice_number: localNumber,
      invoice_date: new Date().toISOString().slice(0, 10),
      created_at: new Date().toISOString(),
      register_name: activeRegister.name,
      customer_name: payload.customer_name,
      cashier_name: user?.full_name || user?.email,
      pricelist_name: activePricelist?.name,
      coupon_code: payload.coupon_code,
      coupon_discount: totals.couponDiscount,
      gift_card_code: payload.gift_card_code,
      gift_card_amount: totals.gcApplied,
      loyalty_points_redeemed: totals.loyaltyRedeem,
      loyalty_discount: totals.loyaltyRedeem,
      table_name: payload.table_name,
      guest_count: payload.guest_count,
      subtotal: totals.subtotal,
      discount_total: totals.lineDiscountTotal,
      order_discount_total: totals.orderDiscountTotal,
      cgst_total: totals.cgstTotal,
      sgst_total: totals.sgstTotal,
      igst_total: totals.igstTotal,
      tax_total: totals.taxTotal,
      grand_total: totals.grandTotal,
      amount_tendered: tenderedTotal,
      change_due: changeDue,
      order_note: payload.order_note,
      offline_pending: true,
      items: cart.map((i) => ({
        product_id: i.product_id,
        description: i.name,
        variant_label: i.variant_label,
        qty: i.qty,
        unit_price: totals.unitPrices[i.line_key],
        original_unit_price: totals.unitPrices[i.line_key],
        discount_pct: i.discount_pct,
        gst_rate: i.gst_rate,
        line_total: totals.lineTotals[i.line_key],
      })),
      payments,
    };
    setOfflineQueue((prev) => [...prev, { localNumber, payload, createdAt: localReceipt.created_at }]);
    setPayOpen(false);
    setReceiptModal({ mode: "sale", receipt: localReceipt, isReprint: false });
    clearCurrentCart();
    showToast(`Saved offline (${localNumber}) — will sync when online`, "info");
  };

  const handleCompleteSale = async () => {
    if (cart.length === 0 || checkingOut || balanceShort > 0) return;

    let payments = [];
    if (totals.netPayable > 0) {
      if (payTab === "cash") {
        payments = [{ method: "cash", amount: round2(Number(cashTendered) || totals.netPayable) }];
      } else if (payTab === "card") {
        payments = [{ method: "card", amount: totals.netPayable, reference: paymentRef.trim() || null }];
      } else if (payTab === "digital") {
        payments = [{ method: digitalMethod, amount: totals.netPayable, reference: paymentRef.trim() || null }];
      } else {
        payments = splitRows
          .filter((r) => Number(r.amount) > 0)
          .map((r) => ({ method: r.method, amount: round2(Number(r.amount)) }));
      }
    }

    const orderDiscRaw = Math.max(0, Number(activeOrder.orderDiscountValue) || 0);
    const payload = {
      register_id: activeRegisterId,
      customer_id: activeOrder.customerId || null,
      customer_name: activeOrder.customerId
        ? customerMap[activeOrder.customerId]?.name || "Walk-in Customer"
        : "Walk-in Customer",
      pricelist_id: activeOrder.pricelistId || "retail",
      coupon_code: activeOrder.couponCode || null,
      gift_card_code: activeOrder.giftCardCode || null,
      gift_card_amount: totals.gcApplied,
      loyalty_points_redeem: totals.loyaltyRedeem,
      table_id: activeOrder.tableId || null,
      table_name: activeOrder.tableName || null,
      guest_count: activeOrder.tableId ? activeOrder.guestCount : null,
      kot_printed: Boolean(activeOrder.kotPrinted),
      items: cart.map((item) => ({
        product_id: item.product_id,
        qty: Number(item.qty),
        unit_price:
          item.price_override !== null && item.price_override !== undefined
            ? Number(item.price_override)
            : undefined,
        discount_pct: Number(item.discount_pct) || 0,
        variant_label: item.variant_label || null,
        variant_price_delta: Number(item.variant_price_delta || 0),
      })),
      payments,
      order_discount_pct: activeOrder.orderDiscountMode === "pct" ? Math.min(orderDiscRaw, 100) : 0,
      order_discount_amount: activeOrder.orderDiscountMode === "flat" ? round2(orderDiscRaw) : 0,
      order_note: (activeOrder.orderNote || "").trim() || null,
    };

    if (!isOnline) {
      queueOfflineOrder(payload, payments);
      return;
    }

    setCheckingOut(true);
    try {
      const result = await api.posCheckout(payload);
      setPayOpen(false);
      setReceiptModal({ mode: "sale", receipt: result.receipt, isReprint: false });
      clearCurrentCart();
      showToast(`Sale ${result.receipt.invoice_number} completed`, "success");
      loadData();
      loadSession();
      loadRecent();
      loadConfig();
    } catch (err) {
      if (!err?.status || err.status === 0) {
        queueOfflineOrder(payload, payments);
      } else {
        showToast(err.message || "Checkout failed", "error");
      }
    } finally {
      setCheckingOut(false);
    }
  };

  // Refund
  const openRefundModal = (order) => {
    const init = {};
    (order.items || []).forEach((i) => {
      init[i.product_id] = 0;
    });
    setRefundOrder(order);
    setRefundQtys(init);
    setRefundMethod("cash");
    setRefundReason("");
  };

  const refundEstimate = useMemo(() => {
    if (!refundOrder) return 0;
    let sum = 0;
    (refundOrder.items || []).forEach((item) => {
      const q = Math.max(0, Number(refundQtys[item.product_id]) || 0);
      if (q > 0 && Number(item.qty) > 0) sum += (Number(item.line_total) * q) / Number(item.qty);
    });
    return round2(sum);
  }, [refundOrder, refundQtys]);

  const handleConfirmRefund = async (e) => {
    e.preventDefault();
    if (!refundOrder || refundSubmitting) return;
    const items = Object.entries(refundQtys)
      .filter(([, q]) => Number(q) > 0)
      .map(([product_id, q]) => ({ product_id, qty: round2(Number(q)) }));
    if (items.length === 0) return;
    setRefundSubmitting(true);
    try {
      const receipt = await api.posRefund({
        invoice_id: refundOrder.id,
        register_id: activeRegisterId,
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

  const showOpenRegisterGate =
    !sessionLoading &&
    !activeSession &&
    isOnline &&
    viewMode === "counter" &&
    mobileTab !== "recent" &&
    mobileTab !== "tables" &&
    canManageSales;
  const closeDiff = round2((Number(countedCash) || 0) - Number(activeSession?.expected_cash || 0));

  return (
    <div className="space-y-4">
      <PageHeader
        module="POS"
        title="Point of Sale"
        subtitle="Multi-register counter billing, offline queue, pricelists, loyalty, variants & table mode."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Online / Offline Status Pill */}
            <button
              type="button"
              onClick={offlineQueue.length > 0 && isOnline ? syncOfflineQueue : undefined}
              disabled={syncingQueue}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-medium ${
                !isOnline
                  ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                  : offlineQueue.length > 0
                    ? "bg-sky-500/10 text-sky-400 border-sky-500/30 hover:bg-sky-500/20"
                    : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
              }`}
              title={offlineQueue.length > 0 ? "Click to sync pending offline orders" : "Connection status"}
            >
              {!isOnline ? (
                <WifiOff className="w-3 h-3" strokeWidth={1.8} />
              ) : syncingQueue ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Wifi className="w-3 h-3" strokeWidth={1.8} />
              )}
              <span>
                {!isOnline
                  ? `Offline${offlineQueue.length ? ` · ${offlineQueue.length} pending` : ""}`
                  : offlineQueue.length > 0
                    ? `Sync ${offlineQueue.length} Pending`
                    : "Online"}
              </span>
            </button>

            <div className="hidden lg:inline-flex items-center rounded-md border border-[#27272a] bg-[#111113] p-0.5">
              {[
                { id: "counter", label: "Counter" },
                ...(isRestaurantMode ? [{ id: "tables", label: "Tables" }] : []),
                { id: "recent", label: `Orders (${recentOrders.length})` },
                { id: "sessions", label: `Sessions (${sessions.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setViewMode(t.id);
                    if (t.id === "recent" || t.id === "sessions") loadRecent();
                  }}
                  className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                    viewMode === t.id ? "bg-[#18181b] text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {canManageSales && (
              <button
                type="button"
                id="pos-config-btn"
                onClick={() => setConfigOpen(true)}
                className="btn-secondary px-2.5"
                title="Configure registers, pricelists, promos, variants & tables"
              >
                <Settings2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span className="hidden sm:inline text-xs">Configure</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                loadSession();
                loadData();
                loadConfig();
                loadRecent();
              }}
              className="btn-secondary px-2.5"
              title="Refresh POS"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading || recentLoading ? "animate-spin" : ""}`}
                strokeWidth={1.6}
              />
            </button>
          </div>
        }
      />

      {/* Register Switcher & Live Session Bar */}
      <div className="surface-panel px-3.5 py-2.5 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="inline-flex items-center gap-2">
            <select
              id="pos-register-select"
              value={activeRegisterId}
              onChange={(e) => setActiveRegisterId(e.target.value)}
              className="input-field py-1 px-2.5 min-h-[32px] text-xs font-medium w-auto"
            >
              {registers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.mode})
                </option>
              ))}
            </select>
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-zinc-400">
              {activeRegister.mode}
            </span>
          </div>

          {activeSession && (
            <>
              <span className="inline-flex items-center gap-1.5 text-zinc-300 font-mono tabular-nums">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                Cash: <strong className="text-zinc-100">{money(activeSession.expected_cash)}</strong>
              </span>
              <span className="text-zinc-400 font-mono tabular-nums">
                Orders: <strong className="text-zinc-100">{activeSession.order_count}</strong>
              </span>
              <span className="text-zinc-400 font-mono tabular-nums">
                Sales: <strong className="text-emerald-400">{money(activeSession.net_sales)}</strong>
              </span>
            </>
          )}
        </div>

        {activeSession && canManageSales && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              id="pos-cash-move-btn"
              onClick={() => setCashMoveOpen(true)}
              className="btn-secondary py-1.5 px-3 min-h-[34px] text-xs"
            >
              <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400" />
              <span>Cash In / Out</span>
            </button>
            <button
              type="button"
              id="pos-close-session-btn"
              onClick={() => {
                setCountedCash(String(round2(activeSession.expected_cash || 0).toFixed(2)));
                setClosingNote("");
                setCloseOpen(true);
              }}
              className="btn-secondary py-1.5 px-3 min-h-[34px] text-xs hover:border-amber-500/40 hover:text-amber-400"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Close Session</span>
            </button>
          </div>
        )}
      </div>

      {!canManageSales && (
        <div className="surface-panel px-4 py-2.5 text-xs text-amber-400 bg-amber-500/10 border-amber-500/20">
          Read-only access: your role can browse catalog and reprint receipts/Z-Reports, but cannot process sales or refunds.
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div
        className={`lg:hidden grid ${
          isRestaurantMode ? "grid-cols-4" : "grid-cols-3"
        } gap-1 p-1 rounded-md bg-[#111113] border border-[#27272a]`}
      >
        {[
          { id: "catalog", label: "Catalog" },
          ...(isRestaurantMode ? [{ id: "tables", label: "Tables" }] : []),
          { id: "cart", label: `Cart (${formatQty(totals.itemCount)})` },
          { id: "recent", label: "Orders" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setMobileTab(t.id);
              setViewMode(t.id === "recent" ? "recent" : t.id === "tables" ? "tables" : "counter");
              if (t.id === "recent") loadRecent();
            }}
            className={`min-h-[40px] rounded text-xs font-medium transition-colors ${
              mobileTab === t.id
                ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Restaurant Table Map View */}
      {viewMode === "tables" || mobileTab === "tables" ? (
        <div className="surface-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100 inline-flex items-center gap-2">
                <UtensilsCrossed className="w-4 h-4 text-zinc-400" strokeWidth={1.6} />
                <span>Floor & Table Map</span>
              </h2>
              <p className="text-[11px] text-zinc-500">
                Tap any table to start or resume its order and print KOT tickets.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {tables.map((tbl) => {
              const linkedOrder = orders.find((o) => o.tableId === tbl.id && (o.items || []).length > 0);
              const occupied = Boolean(linkedOrder);
              const count = linkedOrder
                ? linkedOrder.items.reduce((s, i) => s + Number(i.qty || 0), 0)
                : 0;
              return (
                <button
                  key={tbl.id}
                  type="button"
                  onClick={() => handleHoldNewOrder(tbl)}
                  className={`rounded-lg border p-4 text-left min-h-[110px] flex flex-col justify-between transition-colors ${
                    occupied
                      ? "bg-amber-500/10 border-amber-500/30 hover:border-amber-400"
                      : "bg-[#111113] border-[#27272a] hover:bg-[#18181b] hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-base font-bold text-zinc-100">{tbl.name}</span>
                    <span
                      className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                        occupied
                          ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                          : "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                      }`}
                    >
                      {occupied ? "Occupied" : "Free"}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {tbl.floor} • {tbl.seats} seats
                    {occupied && (
                      <div className="font-mono text-amber-400 font-semibold mt-0.5">
                        {formatQty(count)} items parked
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : viewMode === "sessions" ? (
        /* Sessions / Z-Reports */
        <div className="surface-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-[#27272a]">
            <h2 className="text-sm font-semibold text-zinc-100">
              Sessions & Z-Reports ({activeRegister.name})
            </h2>
          </div>
          {sessions.length === 0 ? (
            <div className="p-10 text-center text-xs text-zinc-500">No sessions yet on this register.</div>
          ) : (
            <div className="divide-y divide-[#27272a]/80">
              {sessions.map((s) => (
                <div key={s.session_id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-zinc-100">
                        {String(s.session_id).slice(0, 8).toUpperCase()}
                      </span>
                      <span className="text-[10px] uppercase px-1.5 py-0.5 rounded border border-[#27272a] text-zinc-400">
                        {s.status}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      {fmtDate(s.opened_at)} {formatTime(s.opened_at)} • {s.order_count} orders
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs font-semibold text-zinc-100 tabular-nums">
                      Net {money(s.net_sales)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setReceiptModal({ mode: "zreport", zReport: s, isReprint: true })}
                      className="btn-secondary py-1.5 px-3 text-xs"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Z-Report</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : viewMode === "recent" || mobileTab === "recent" ? (
        /* Recent Orders */
        <div className="surface-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-[#27272a]">
            <h2 className="text-sm font-semibold text-zinc-100">Recent POS Sales</h2>
          </div>
          {recentOrders.length === 0 ? (
            <div className="p-10 text-center text-xs text-zinc-500">No POS sales yet.</div>
          ) : (
            <div className="divide-y divide-[#27272a]/80">
              {recentOrders.map((order) => {
                const hasRefundable = (order.items || []).some(
                  (i) => Number(i.qty) - Number(i.refunded_qty || 0) > 0
                );
                return (
                  <div key={order.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-zinc-100">
                          {order.invoice_number}
                        </span>
                        {order.table_name && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-zinc-300">
                            Table {order.table_name}
                          </span>
                        )}
                        {Number(order.total_refunded) > 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                            Refunded {money(order.total_refunded)}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-400 mt-0.5 truncate">
                        {order.customer_name} • {fmtDate(order.invoice_date)}
                        {order.register_name ? ` • ${order.register_name}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                        {money(order.grand_total)}
                      </span>
                      {canManageSales && hasRefundable && (
                        <button
                          type="button"
                          onClick={() => openRefundModal(order)}
                          className="btn-secondary py-1.5 px-2.5 text-xs"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Refund</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setReceiptModal({ mode: "sale", receipt: order, isReprint: true })}
                        className="btn-secondary py-1.5 px-2.5 text-xs"
                      >
                        <Printer className="w-3.5 h-3.5" />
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
        /* Open Register Session Gate */
        <div className="max-w-md mx-auto py-8 sm:py-12">
          <form onSubmit={handleOpenSession} className="surface-panel p-6 space-y-5">
            <div className="text-center space-y-1.5">
              <div className="w-10 h-10 rounded-lg bg-[#18181b] border border-[#27272a] flex items-center justify-center mx-auto">
                <Unlock className="w-5 h-5 text-emerald-400" strokeWidth={1.6} />
              </div>
              <h2 className="text-lg font-semibold text-zinc-100">
                Open {activeRegister.name}
              </h2>
              <p className="text-xs text-zinc-400">
                Enter your starting cash float for this register shift.
              </p>
            </div>
            <div className="space-y-3">
              <div>
                <label className="label-text">Opening Cash Float ({sym})</label>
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
              <input
                type="text"
                placeholder="Shift note (optional)"
                value={openingNote}
                onChange={(e) => setOpeningNote(e.target.value)}
                className="input-field text-xs"
              />
            </div>
            <button
              type="submit"
              id="pos-open-session-btn"
              disabled={openingSubmitting}
              className="btn-primary w-full min-h-[44px] font-semibold"
            >
              {openingSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Open Register & Start Selling</span>
            </button>
          </form>
        </div>
      ) : (
        /* Split-screen Counter UI */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Panel: Catalog */}
          <div className={`lg:col-span-7 space-y-3 ${mobileTab === "cart" ? "hidden lg:block" : "block"}`}>
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.6} />
              <input
                ref={searchRef}
                id="pos-product-search"
                type="search"
                autoComplete="off"
                placeholder="Search name, SKU, or barcode (Enter to add)..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                className="input-field pl-9 pr-9 min-h-[42px] text-sm"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-500 hover:text-zinc-200"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {categoryOptions.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {categoryOptions.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`shrink-0 px-3 py-1.5 rounded-md border text-xs font-medium capitalize transition-colors ${
                      selectedCategory === cat
                        ? "bg-zinc-100 text-zinc-950 border-zinc-100"
                        : "bg-[#111113] text-zinc-400 border-[#27272a] hover:text-zinc-200"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {loading ? (
              <div className="surface-panel p-4"><ListSkeleton count={6} /></div>
            ) : filteredProducts.length === 0 ? (
              <div className="surface-panel p-10 text-center space-y-2">
                <Package className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
                <div className="text-sm font-medium text-zinc-200">No matching products</div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {filteredProducts.map((product) => {
                  const stock = Number(product.stock_qty) || 0;
                  const out = stock <= 0;
                  const low = stock > 0 && stock <= Number(product.low_stock_threshold || 5);
                  const displayPrice = resolvePricelistPrice(
                    product,
                    Number(product.sale_price) || 0,
                    activePricelist
                  );
                  const hasVars = (catalogMetaMap[product.id]?.variants || []).length > 0;
                  const inCartCount = cart
                    .filter((i) => i.product_id === product.id)
                    .reduce((s, i) => s + Number(i.qty || 0), 0);

                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => handleProductTileClick(product)}
                      disabled={out || !canManageSales}
                      className={`relative text-left rounded-lg border p-3 min-h-[114px] flex flex-col justify-between transition-colors ${
                        out
                          ? "bg-[#111113]/60 border-[#27272a]/70 opacity-60 cursor-not-allowed"
                          : inCartCount > 0
                            ? "bg-[#18181b] border-zinc-500"
                            : "bg-[#111113] border-[#27272a] hover:bg-[#18181b] hover:border-zinc-700"
                      }`}
                    >
                      {inCartCount > 0 && (
                        <span className="absolute -top-2 -right-2 min-w-[22px] h-[22px] px-1.5 rounded-full bg-zinc-100 text-zinc-950 text-[11px] font-bold font-mono flex items-center justify-center tabular-nums">
                          {formatQty(inCartCount)}
                        </span>
                      )}
                      <div className="space-y-1 min-w-0">
                        <div className="text-[13px] font-medium text-zinc-100 line-clamp-2 leading-snug">
                          {product.name}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-500">
                          {product.sku && <span className="truncate">{product.sku}</span>}
                          {hasVars && (
                            <span className="px-1 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20">
                              Options
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="pt-2.5 flex items-end justify-between gap-1.5">
                        <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                          {money(displayPrice)}
                        </div>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border tabular-nums ${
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

          {/* Right Panel: Cart + Hold Tabs + Pricelist + Promos + KOT */}
          <div className={`lg:col-span-5 lg:sticky lg:top-16 surface-panel flex flex-col ${mobileTab === "cart" ? "block" : "hidden lg:flex"}`}>
            {/* Hold Order Tabs */}
            <div className="flex items-center gap-1 px-2.5 pt-2.5 pb-2 border-b border-[#27272a] overflow-x-auto">
              {orders.map((ord) => {
                const isActive = ord.id === activeOrder.id;
                const count = (ord.items || []).reduce((s, i) => s + Number(i.qty || 0), 0);
                return (
                  <div
                    key={ord.id}
                    className={`inline-flex items-center rounded-md border shrink-0 ${
                      isActive
                        ? "bg-[#18181b] border-zinc-500 text-zinc-100"
                        : "bg-[#09090b] border-[#27272a] text-zinc-400"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveOrderId(ord.id)}
                      className="px-2.5 py-1 text-[11px] font-mono font-medium inline-flex items-center gap-1"
                    >
                      <span>{ord.label}</span>
                      {count > 0 && <span className="text-[10px] text-emerald-400">({formatQty(count)})</span>}
                    </button>
                    {orders.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleCloseOrderTab(ord.id)}
                        className="pr-1.5 py-1 text-zinc-500 hover:text-rose-400"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => handleHoldNewOrder()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-dashed border-[#27272a] text-[11px] text-zinc-400 hover:text-zinc-100 shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>Hold</span>
              </button>
            </div>

            {/* Customer & Pricelist Header */}
            <div className="p-3 border-b border-[#27272a] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <ShoppingCart className="w-3.5 h-3.5 text-zinc-400" />
                  <span>
                    {activeOrder.tableName ? `Table ${activeOrder.tableName}` : `Order ${activeOrder.label}`} ({formatQty(totals.itemCount)})
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {isRestaurantMode && cart.length > 0 && (
                    <button
                      type="button"
                      id="pos-print-kot-btn"
                      onClick={handlePrintKot}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                    >
                      <ChefHat className="w-3 h-3" />
                      <span>KOT</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setNumpadOpen((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border ${
                      numpadOpen ? "bg-[#18181b] border-zinc-500 text-zinc-100" : "border-[#27272a] text-zinc-400"
                    }`}
                  >
                    <Calculator className="w-3 h-3" />
                    <span>Pad</span>
                  </button>
                  {cart.length > 0 && (
                    <button type="button" onClick={clearCurrentCart} className="text-[11px] text-zinc-400 hover:text-rose-400">
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <div className="relative">
                  <User className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    id="pos-customer-select"
                    value={activeOrder.customerId}
                    onChange={(e) => updateActiveOrder({ customerId: e.target.value, loyaltyPointsRedeem: 0 })}
                    className="input-field pl-8 py-1.5 min-h-[34px] text-xs"
                  >
                    <option value="">Walk-in Customer</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <select
                  id="pos-pricelist-select"
                  value={activeOrder.pricelistId || "retail"}
                  onChange={(e) => updateActiveOrder({ pricelistId: e.target.value })}
                  className="input-field py-1.5 min-h-[34px] text-xs"
                >
                  {pricelists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name}{pl.discount_pct > 0 ? ` (-${pl.discount_pct}%)` : ""}
                    </option>
                  ))}
                </select>
              </div>
              {loyaltyInfo && (
                <div className="text-[11px] font-mono text-emerald-400 flex items-center justify-between px-1">
                  <span>Loyalty balance:</span>
                  <span>{loyaltyInfo.points_balance} pts</span>
                </div>
              )}
            </div>

            {/* Cart Items */}
            <div className="max-h-[34vh] overflow-y-auto divide-y divide-[#27272a]/80">
              {cart.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">Cart is empty</div>
              ) : (
                cart.map((item) => {
                  const isSel = item.line_key === selectedLineKey;
                  return (
                    <div
                      key={item.line_key}
                      onClick={() => { setSelectedLineKey(item.line_key); setNumpadBuffer(""); }}
                      className={`p-3 space-y-2 cursor-pointer ${isSel ? "bg-[#18181b]/80" : "hover:bg-[#18181b]/40"}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-zinc-100 truncate">
                            {item.name}
                            {item.variant_label && (
                              <span className="text-sky-400 font-normal"> ({item.variant_label})</span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
                            {money(totals.unitPrices[item.line_key])}
                            {!tax.isNone ? ` + ${item.gst_rate}% ${tax.taxName}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-xs font-semibold text-zinc-100 tabular-nums">
                            {money(totals.lineTotals[item.line_key] || 0)}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateActiveOrder((o) => ({
                                ...o,
                                items: o.items.filter((i) => i.line_key !== item.line_key),
                              }));
                            }}
                            className="p-1 text-zinc-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="inline-flex items-center rounded-md border border-[#27272a] bg-[#09090b]">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); updateCartField(item.line_key, "qty", item.qty - 1); }}
                            className="w-8 h-8 flex items-center justify-center text-zinc-300"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min="0.01"
                            value={item.qty}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateCartField(item.line_key, "qty", e.target.value)}
                            className="w-10 h-8 text-center bg-transparent text-xs font-mono font-semibold text-zinc-100 focus:outline-none tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); updateCartField(item.line_key, "qty", item.qty + 1); }}
                            className="w-8 h-8 flex items-center justify-center text-zinc-300"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <label className="inline-flex items-center gap-1 text-[11px] text-zinc-400" onClick={(e) => e.stopPropagation()}>
                          <span>Disc%</span>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            value={item.discount_pct || ""}
                            placeholder="0"
                            onChange={(e) => updateCartField(item.line_key, "discount_pct", e.target.value)}
                            className="w-12 h-7 px-1.5 rounded border border-[#27272a] bg-[#18181b] text-right font-mono text-xs text-zinc-100 tabular-nums"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Optional Numpad */}
            {numpadOpen && (
              <div className="p-2.5 border-t border-[#27272a] bg-[#09090b] space-y-1.5">
                <div className="grid grid-cols-3 gap-1">
                  {[{ id: "qty", label: "Qty" }, { id: "disc", label: "Disc %" }, { id: "price", label: "Price" }].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => { setNumpadMode(m.id); setNumpadBuffer(""); }}
                      className={`py-1 rounded text-[11px] font-medium border ${
                        numpadMode === m.id ? "bg-[#18181b] border-zinc-500 text-zinc-100" : "bg-[#111113] border-[#27272a] text-zinc-400"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {["7", "8", "9", "CLR", "4", "5", "6", "BACK", "1", "2", "3", ".", "0"].map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => handleNumpadPress(k)}
                      className={`min-h-[36px] rounded border border-[#27272a] bg-[#111113] hover:bg-[#18181b] text-xs font-mono font-semibold text-zinc-100 flex items-center justify-center ${
                        k === "0" ? "col-span-4" : ""
                      }`}
                    >
                      {k === "BACK" ? <Delete className="w-3.5 h-3.5" /> : k}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Promos, Order Discount, Totals & Pay */}
            <div className="p-3.5 border-t border-[#27272a] space-y-2.5">
              {cart.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPromosOpen((v) => !v)}
                      className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200"
                    >
                      <Tag className="w-3 h-3" />
                      <span>Coupon / Gift Card / Loyalty</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoteOpen((v) => !v)}
                      className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200"
                    >
                      <StickyNote className="w-3 h-3" />
                      <span>Note</span>
                    </button>
                  </div>

                  {promosOpen && (
                    <div className="rounded-md bg-[#09090b] border border-[#27272a] p-2.5 space-y-2">
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          placeholder="Coupon code (e.g. SAVE10)"
                          value={couponInput}
                          onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                          className="input-field py-1 min-h-[32px] text-xs font-mono flex-1"
                        />
                        <button type="button" onClick={handleValidateCoupon} disabled={validatingPromo} className="btn-secondary py-1 px-2.5 text-xs min-h-[32px]">
                          Apply
                        </button>
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          placeholder="Gift card code"
                          value={giftCardInput}
                          onChange={(e) => setGiftCardInput(e.target.value.toUpperCase())}
                          className="input-field py-1 min-h-[32px] text-xs font-mono flex-1"
                        />
                        <button type="button" onClick={handleValidateGiftCard} disabled={validatingPromo} className="btn-secondary py-1 px-2.5 text-xs min-h-[32px]">
                          <Gift className="w-3 h-3" />
                        </button>
                      </div>
                      {loyaltyInfo && loyaltyInfo.points_balance > 0 && (
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-zinc-400">Redeem Loyalty Pts ({loyaltyInfo.points_balance})</span>
                          <input
                            type="number"
                            min="0"
                            max={loyaltyInfo.points_balance}
                            value={activeOrder.loyaltyPointsRedeem || ""}
                            placeholder="0"
                            onChange={(e) => updateActiveOrder({ loyaltyPointsRedeem: Number(e.target.value) || 0 })}
                            className="w-20 input-field py-1 min-h-[30px] text-right font-mono text-xs"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {(noteOpen || activeOrder.orderNote) && (
                    <input
                      type="text"
                      placeholder="Order note / kitchen instructions..."
                      value={activeOrder.orderNote}
                      onChange={(e) => updateActiveOrder({ orderNote: e.target.value })}
                      className="input-field py-1.5 min-h-[34px] text-xs"
                    />
                  )}

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-zinc-400">Order Discount</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => updateActiveOrder({ orderDiscountMode: activeOrder.orderDiscountMode === "pct" ? "flat" : "pct" })}
                        className="px-2 py-0.5 rounded border border-[#27272a] bg-[#09090b] font-mono text-zinc-300"
                      >
                        {activeOrder.orderDiscountMode === "pct" ? "%" : sym}
                      </button>
                      <input
                        type="number"
                        min="0"
                        value={activeOrder.orderDiscountValue}
                        placeholder="0"
                        onChange={(e) => updateActiveOrder({ orderDiscountValue: e.target.value })}
                        className="w-16 h-7 px-1.5 rounded border border-[#27272a] bg-[#18181b] text-right font-mono text-xs text-zinc-100 tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-1 text-xs font-mono tabular-nums">
                <div className="flex justify-between text-zinc-400">
                  <span className="font-sans">Subtotal</span>
                  <span>{money(totals.subtotal)}</span>
                </div>
                {totals.combinedDiscount > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span className="font-sans">Discount</span>
                    <span>-{money(totals.combinedDiscount)}</span>
                  </div>
                )}
                {totals.couponDiscount > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span className="font-sans">Coupon ({activeOrder.couponCode})</span>
                    <span>-{money(totals.couponDiscount)}</span>
                  </div>
                )}
                {!tax.isNone && (
                  <div className="flex justify-between text-zinc-400">
                    <span className="font-sans">{tax.taxName}</span>
                    <span>{money(totals.taxTotal)}</span>
                  </div>
                )}
                {totals.loyaltyRedeem > 0 && (
                  <div className="flex justify-between text-sky-400">
                    <span className="font-sans">Loyalty ({totals.loyaltyRedeem} pts)</span>
                    <span>-{money(totals.loyaltyRedeem)}</span>
                  </div>
                )}
                {totals.gcApplied > 0 && (
                  <div className="flex justify-between text-violet-400">
                    <span className="font-sans">Gift Card ({activeOrder.giftCardCode})</span>
                    <span>-{money(totals.gcApplied)}</span>
                  </div>
                )}
                <div className="flex justify-between items-baseline pt-2 border-t border-[#27272a]">
                  <span className="font-sans text-sm font-semibold text-zinc-100">Net Payable</span>
                  <span className="text-lg font-bold text-zinc-100 tabular-nums">
                    {money(totals.netPayable)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                id="pos-pay-checkout-btn"
                onClick={openPaymentModal}
                disabled={cart.length === 0 || !canManageSales || (!activeSession && isOnline)}
                className="btn-primary w-full min-h-[44px] text-sm font-semibold"
              >
                <Banknote className="w-4 h-4" />
                <span>Pay {cart.length > 0 ? money(totals.netPayable) : ""}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Variant Picker Modal */}
      <Modal
        open={Boolean(variantProduct)}
        onClose={() => setVariantProduct(null)}
        title={variantProduct?.product?.name || "Select Option"}
        subtitle="Choose a variant before adding to cart."
      >
        {variantProduct && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {variantProduct.variants.map((v) => {
              const unit = resolvePricelistPrice(
                variantProduct.product,
                Number(variantProduct.product.sale_price) + Number(v.price_delta || 0),
                activePricelist
              );
              return (
                <button
                  key={v.label}
                  type="button"
                  onClick={() => {
                    addLineItem(variantProduct.product, v);
                    setVariantProduct(null);
                  }}
                  className="surface-panel p-3 text-left hover:border-zinc-500 transition-colors flex items-center justify-between"
                >
                  <span className="text-sm font-medium text-zinc-100">{v.label}</span>
                  <span className="font-mono text-xs text-emerald-400 tabular-nums">
                    {money(unit)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Modal>

      {/* Cash In / Out Modal */}
      <Modal
        open={cashMoveOpen}
        onClose={() => !cashMoveSubmitting && setCashMoveOpen(false)}
        title="Cash In / Out"
        subtitle={`Expected drawer cash: ${money(activeSession?.expected_cash || 0)}`}
      >
        <form onSubmit={handleCashMoveSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setCashMoveType("in")} className={`min-h-[40px] rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${cashMoveType === "in" ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-400" : "bg-[#111113] border-[#27272a] text-zinc-400"}`}>
              <ArrowDownLeft className="w-3.5 h-3.5" /> Cash In
            </button>
            <button type="button" onClick={() => setCashMoveType("out")} className={`min-h-[40px] rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${cashMoveType === "out" ? "bg-rose-500/10 border-rose-500/40 text-rose-400" : "bg-[#111113] border-[#27272a] text-zinc-400"}`}>
              <ArrowUpRight className="w-3.5 h-3.5" /> Cash Out
            </button>
          </div>
          <input type="number" step="0.01" min="0.01" required placeholder={`Amount (${sym})`} value={cashMoveAmount} onChange={(e) => setCashMoveAmount(e.target.value)} className="input-field font-mono tabular-nums" />
          <input type="text" required placeholder="Reason (e.g. Safe drop, float)" value={cashMoveReason} onChange={(e) => setCashMoveReason(e.target.value)} className="input-field text-xs" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCashMoveOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={cashMoveSubmitting} className="btn-primary">Save Move</button>
          </div>
        </form>
      </Modal>

      {/* Close Session Modal */}
      <Modal
        open={closeOpen}
        onClose={() => !closingSubmitting && setCloseOpen(false)}
        title={`Close ${activeRegister.name}`}
        subtitle={`Expected cash: ${money(activeSession?.expected_cash || 0)}`}
      >
        <form onSubmit={handleCloseSession} className="space-y-4">
          <input id="pos-counted-cash" type="number" step="0.01" min="0" required value={countedCash} onChange={(e) => setCountedCash(e.target.value)} className="input-field font-mono text-base font-semibold min-h-[44px] tabular-nums" />
          <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3 flex justify-between text-xs font-mono tabular-nums">
            <span className="font-sans text-zinc-400">Over / Short</span>
            <span className={closeDiff === 0 ? "text-emerald-400 font-bold" : closeDiff > 0 ? "text-sky-400 font-bold" : "text-rose-400 font-bold"}>
              {closeDiff > 0 ? "+" : ""}{money(closeDiff)}
            </span>
          </div>
          <input type="text" placeholder="Closing note (optional)" value={closingNote} onChange={(e) => setClosingNote(e.target.value)} className="input-field text-xs" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCloseOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={closingSubmitting} className="btn-primary">Close & Print Z-Report</button>
          </div>
        </form>
      </Modal>

      {/* Refund Modal */}
      <Modal
        open={Boolean(refundOrder)}
        onClose={() => !refundSubmitting && setRefundOrder(null)}
        title="Process Refund / Return"
        subtitle={refundOrder ? `${refundOrder.invoice_number} • ${refundOrder.customer_name}` : ""}
      >
        {refundOrder && (
          <form onSubmit={handleConfirmRefund} className="space-y-4">
            <div className="divide-y divide-[#27272a] border border-[#27272a] rounded-md">
              {(refundOrder.items || []).map((item) => {
                const maxRem = round2(Math.max(0, Number(item.qty) - Number(item.refunded_qty || 0)));
                return (
                  <div key={item.product_id} className="p-3 flex items-center justify-between gap-2">
                    <div className="text-xs text-zinc-100 truncate">{item.description} (max {formatQty(maxRem)})</div>
                    <input
                      type="number"
                      min="0"
                      max={maxRem}
                      disabled={maxRem <= 0}
                      value={refundQtys[item.product_id] ?? 0}
                      onChange={(e) => setRefundQtys((prev) => ({ ...prev, [item.product_id]: Math.max(0, Math.min(maxRem, Number(e.target.value) || 0)) }))}
                      className="input-field w-20 text-right font-mono text-xs"
                    />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)} className="input-field text-xs">
                {SPLIT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
              <input type="text" placeholder="Reason" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} className="input-field text-xs" />
            </div>
            <div className="flex justify-between text-xs font-mono">
              <span className="font-sans text-zinc-400">Refund Total</span>
              <span className="text-amber-400 font-bold">{money(refundEstimate)}</span>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRefundOrder(null)} className="btn-secondary">Cancel</button>
              <button type="submit" disabled={refundSubmitting || refundEstimate <= 0} className="btn-primary">Confirm Refund</button>
            </div>
          </form>
        )}
      </Modal>

      {/* Payment Modal */}
      <Modal
        open={payOpen}
        onClose={() => !checkingOut && setPayOpen(false)}
        title="Complete Payment"
        subtitle={`Net Payable: ${money(totals.netPayable)}`}
      >
        <div className="space-y-4">
          {totals.netPayable > 0 ? (
            <>
              <div className="grid grid-cols-4 gap-1.5 p-1 rounded-md bg-[#09090b] border border-[#27272a]">
                {PAY_TABS.map(({ id, label, icon: Icon }) => (
                  <button key={id} type="button" onClick={() => setPayTab(id)} className={`min-h-[38px] rounded text-xs font-medium flex flex-col sm:flex-row items-center justify-center gap-1 ${payTab === id ? "bg-[#18181b] text-zinc-100 border border-[#27272a]" : "text-zinc-400"}`}>
                    <Icon className="w-3.5 h-3.5" />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>
              {payTab === "cash" && (
                <div className="space-y-2.5">
                  <input id="pos-cash-tendered" type="number" step="0.01" min="0" value={cashTendered} onChange={(e) => setCashTendered(e.target.value)} className="input-field font-mono text-base font-semibold min-h-[44px] tabular-nums" />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {quickCashOptions.map((amt) => (
                      <button key={amt} type="button" onClick={() => setCashTendered(amt.toFixed(2))} className="btn-secondary py-1.5 text-xs font-mono tabular-nums">
                        {amt === totals.netPayable ? "Exact" : money(amt)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {payTab === "card" && (
                <input type="text" placeholder="Auth / Last 4 digits (optional)" value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} className="input-field font-mono text-xs" />
              )}
              {payTab === "digital" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setDigitalMethod("digital")} className={`min-h-[38px] rounded border text-xs ${digitalMethod === "digital" ? "bg-[#18181b] border-zinc-500 text-zinc-100" : "border-[#27272a] text-zinc-400"}`}>Digital / UPI</button>
                    <button type="button" onClick={() => setDigitalMethod("bank")} className={`min-h-[38px] rounded border text-xs ${digitalMethod === "bank" ? "bg-[#18181b] border-zinc-500 text-zinc-100" : "border-[#27272a] text-zinc-400"}`}>Bank Transfer</button>
                  </div>
                  <input type="text" placeholder="Reference / UTR (optional)" value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} className="input-field font-mono text-xs" />
                </div>
              )}
              {payTab === "split" && (
                <div className="space-y-2">
                  {splitRows.map((row) => (
                    <div key={row.key} className="flex gap-2">
                      <select value={row.method} onChange={(e) => setSplitRows((prev) => prev.map((r) => r.key === row.key ? { ...r, method: e.target.value } : r))} className="input-field text-xs flex-1">
                        {SPLIT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                      </select>
                      <input type="number" step="0.01" min="0" value={row.amount} onChange={(e) => setSplitRows((prev) => prev.map((r) => r.key === row.key ? { ...r, amount: e.target.value } : r))} className="input-field font-mono text-xs w-28 text-right tabular-nums" />
                    </div>
                  ))}
                  <button type="button" onClick={() => setSplitRows((prev) => [...prev, makeSplitRow("digital", balanceShort > 0 ? balanceShort.toFixed(2) : "")])} className="btn-secondary w-full text-xs py-1.5">
                    + Add Split
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-md bg-emerald-500/10 border border-emerald-500/20 p-3 text-xs text-emerald-400">
              Total fully covered by Loyalty Points / Gift Card.
            </div>
          )}

          <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3 flex justify-between text-xs font-mono tabular-nums">
            <span className="font-sans text-zinc-400">{balanceShort > 0 ? "Remaining" : "Change Due"}</span>
            <span className={`font-bold text-base ${balanceShort > 0 ? "text-amber-400" : "text-emerald-400"}`}>
              {balanceShort > 0 ? money(balanceShort) : money(changeDue)}
            </span>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPayOpen(false)} className="btn-secondary">Cancel</button>
            <button type="button" id="pos-complete-sale-btn" onClick={handleCompleteSale} disabled={checkingOut || balanceShort > 0} className="btn-primary">
              {checkingOut && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{!isOnline ? "Save Offline Sale" : "Complete Sale"}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* POS Config Modal */}
      <PosConfigModal
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        currencyCode={tax.currencyCode}
        registers={registers}
        pricelists={pricelists}
        promotions={promotions}
        products={products}
        catalogMeta={catalogMeta}
        tables={tables}
        onSaved={() => {
          loadConfig();
          loadSession();
        }}
      />

      {/* Unified Thermal Receipt / KOT / Refund / Z-Report */}
      <ThermalReceipt
        mode={receiptModal?.mode || "sale"}
        receipt={receiptModal?.receipt || null}
        zReport={receiptModal?.zReport || null}
        kot={receiptModal?.kot || null}
        company={company}
        isReprint={Boolean(receiptModal?.isReprint)}
        onClose={() => setReceiptModal(null)}
        onNewSale={() => {
          setReceiptModal(null);
          setMobileTab("catalog");
          setViewMode("counter");
          setTimeout(() => searchRef.current?.focus(), 80);
        }}
      />
      {/* Sticky Mobile / Tablet Cart Bar when browsing Catalog */}
      {mobileTab === "catalog" && viewMode === "counter" && cart.length > 0 && (
        <div className="no-print lg:hidden fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4 z-30">
          <button
            type="button"
            onClick={() => setMobileTab("cart")}
            className="btn-primary w-full min-h-[48px] px-4 py-2.5 rounded-lg shadow-overlay justify-between gap-3 text-sm font-semibold active:scale-[0.99] transition-transform"
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 shrink-0" strokeWidth={1.8} />
              <span className="tabular-nums">
                {formatQty(totals.itemCount)} item{totals.itemCount === 1 ? "" : "s"}
              </span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="font-mono tabular-nums">{money(totals.grandTotal)}</span>
              <span className="text-xs font-medium opacity-75">View Cart →</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
