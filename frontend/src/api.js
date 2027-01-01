const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "https://zova-erp-api.onrender.com"
).replace(/\/+$/, "");

const TOKEN_KEY = "zova_erp_token";
const PROFILE_KEY = "zova_erp_profile";
const CACHE_PREFIX = "zova_swr_";
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes SWR window
const SLOW_THRESHOLD_MS = 4000; // Trigger cold-start wake-up banner after 4s
const REQUEST_TIMEOUT_MS = 65000;

let unauthorizedHandler = null;
const memoryCache = new Map();
const slowListeners = new Set();
const errorListeners = new Set();
let inFlightCount = 0;
let slowTimer = null;
let serverIsSlow = false;
let lastServerError = "";

function hashString(input) {
  let h = 5381;
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 33) ^ input.charCodeAt(i);
  }
  return (h >>> 0).toString(36);
}

function getCacheNamespace() {
  const token = getStoredToken();
  const profile = getStoredProfile();
  const companyId = profile?.company?.id || profile?.user?.company_id || "anon";
  if (!token) return "";
  return `${CACHE_PREFIX}${hashString(`${companyId}:${token.slice(-16)}`)}:`;
}

function buildUrlAndKey(path, params) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  let relKey = normalizedPath;
  let url = `${API_BASE_URL}${normalizedPath}`;
  if (params) {
    const searchParams = new URLSearchParams();
    Object.entries(params)
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") {
          searchParams.set(key, String(value));
        }
      });
    const qs = searchParams.toString();
    if (qs) {
      relKey += `?${qs}`;
      url += `?${qs}`;
    }
  }
  return { url, relKey };
}

function readCacheEntry(relKey) {
  const ns = getCacheNamespace();
  if (!ns) return undefined;
  const fullKey = `${ns}${relKey}`;

  const mem = memoryCache.get(fullKey);
  if (mem) {
    if (Date.now() - mem.ts <= CACHE_TTL_MS) {
      return mem.data;
    }
    memoryCache.delete(fullKey);
  }

  try {
    const raw = localStorage.getItem(fullKey);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.ts !== "number") return undefined;
    if (Date.now() - parsed.ts > CACHE_TTL_MS) {
      localStorage.removeItem(fullKey);
      return undefined;
    }
    memoryCache.set(fullKey, parsed);
    return parsed.data;
  } catch {
    return undefined;
  }
}

function writeCacheEntry(relKey, data) {
  const ns = getCacheNamespace();
  if (!ns) return;
  const fullKey = `${ns}${relKey}`;
  const entry = { ts: Date.now(), data };
  memoryCache.set(fullKey, entry);
  try {
    localStorage.setItem(fullKey, JSON.stringify(entry));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function clearApiCache() {
  memoryCache.clear();
  try {
    const keysToDelete = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
}

export function invalidateCachePrefixes(prefixes) {
  if (!Array.isArray(prefixes) || prefixes.length === 0) return;
  const ns = getCacheNamespace();
  if (!ns) return;

  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(ns)) {
      const rel = key.slice(ns.length);
      if (prefixes.some((p) => rel.startsWith(p))) {
        memoryCache.delete(key);
      }
    }
  }

  try {
    const keysToDelete = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(ns)) {
        const rel = key.slice(ns.length);
        if (prefixes.some((p) => rel.startsWith(p))) {
          keysToDelete.push(key);
        }
      }
    }
    keysToDelete.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
}

const INVALIDATION_MAP = {
  "/pos": ["/pos", "/invoices", "/dashboard", "/products", "/stock", "/inventory", "/accounting", "/ledger", "/reports"],
  "/invoices": ["/invoices", "/sales", "/quotations", "/payments", "/reports", "/ledger", "/accounting", "/products", "/stock", "/dashboard"],
  "/sales": ["/sales", "/invoices", "/leads", "/products", "/stock", "/ledger", "/accounting", "/reports", "/dashboard"],
  "/quotations": ["/quotations", "/invoices", "/sales", "/reports", "/ledger", "/products", "/stock", "/dashboard"],
  "/payments": ["/payments", "/invoices", "/reports", "/ledger", "/accounting", "/dashboard"],
  "/purchases": ["/purchases", "/procurement", "/reports", "/ledger", "/accounting", "/products", "/stock", "/inventory", "/dashboard"],
  "/procurement": ["/procurement", "/purchases", "/products", "/stock", "/inventory", "/ledger", "/accounting", "/dashboard", "/reports"],
  "/products": ["/products", "/stock", "/inventory", "/reports", "/procurement", "/sales", "/mrp", "/dashboard"],
  "/inventory": ["/inventory", "/products", "/stock", "/dashboard", "/procurement", "/mrp"],
  "/mrp": ["/mrp", "/inventory", "/products", "/stock", "/dashboard"],
  "/stock": ["/stock", "/products", "/inventory", "/reports", "/mrp", "/dashboard"],
  "/customers": ["/customers", "/ledger", "/reports", "/sales", "/dashboard"],
  "/suppliers": ["/suppliers", "/ledger", "/reports", "/purchases"],
  "/leads": ["/leads", "/sales", "/customers", "/ledger", "/reports", "/dashboard"],
  "/expenses": ["/expenses", "/reports", "/accounting", "/ledger", "/dashboard"],
  "/accounting": ["/accounting", "/ledger", "/reports", "/dashboard"],
  "/hr": ["/hr", "/accounting", "/ledger", "/dashboard"],
  "/billing": ["/billing", "/auth/me", "/dashboard"],
  "/auth": ["/auth/me"],
  "/team": ["/team"],
  "/enterprise": ["/enterprise"],
};

function invalidateForMutation(path) {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const firstSegment = `/${normalized.split("/")[1] || ""}`;
  const prefixes = INVALIDATION_MAP[firstSegment] || [firstSegment];
  invalidateCachePrefixes(prefixes);
}

export function getCachedResponse(path, params) {
  const { relKey } = buildUrlAndKey(path, params);
  return readCacheEntry(relKey);
}

function notifySlowListeners() {
  slowListeners.forEach((listener) => {
    try {
      listener(serverIsSlow);
    } catch {
      // ignore subscriber errors
    }
  });
}

function notifyErrorListeners() {
  errorListeners.forEach((listener) => {
    try {
      listener(lastServerError);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function clearServerError() {
  if (lastServerError) {
    lastServerError = "";
    notifyErrorListeners();
  }
}

function setServerError(msg) {
  if (lastServerError !== msg) {
    lastServerError = msg;
    notifyErrorListeners();
  }
}

function markRequestStart() {
  inFlightCount += 1;
  if (inFlightCount === 1 && !slowTimer && !serverIsSlow) {
    slowTimer = window.setTimeout(() => {
      slowTimer = null;
      if (inFlightCount > 0) {
        serverIsSlow = true;
        notifySlowListeners();
      }
    }, SLOW_THRESHOLD_MS);
  }
}

function markServerAwake() {
  if (slowTimer) {
    window.clearTimeout(slowTimer);
    slowTimer = null;
  }
  if (serverIsSlow) {
    serverIsSlow = false;
    notifySlowListeners();
  }
}

function markRequestEnd(receivedResponse) {
  inFlightCount = Math.max(0, inFlightCount - 1);
  if (receivedResponse || inFlightCount === 0) {
    markServerAwake();
  }
}

export function subscribeServerWakeup(listener) {
  if (typeof listener !== "function") return () => {};
  slowListeners.add(listener);
  listener(serverIsSlow);
  return () => {
    slowListeners.delete(listener);
  };
}

export function subscribeServerError(listener) {
  if (typeof listener !== "function") return () => {};
  errorListeners.add(listener);
  listener(lastServerError);
  return () => {
    errorListeners.delete(listener);
  };
}

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getStoredProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredProfile(profile) {
  try {
    if (profile) {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    } else {
      localStorage.removeItem(PROFILE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearAuthStorage() {
  clearApiCache();
  clearServerError();
  setStoredToken("");
  setStoredProfile(null);
}

export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

function formatValidationLoc(loc) {
  if (!Array.isArray(loc)) return "";
  const parts = loc.filter((seg) => seg !== "body" && seg !== "query" && seg !== "path");
  if (!parts.length) return "";
  return parts
    .map((seg) => String(seg).replace(/_/g, " "))
    .join(".")
    .replace(/\.(\d+)/g, " #$1");
}

export function extractErrorMessage(data, fallback) {
  if (!data) return fallback;
  if (typeof data === "string") {
    const trimmed = data.trim();
    if (!trimmed || trimmed.startsWith("<!DOCTYPE") || trimmed.startsWith("<html")) {
      return fallback;
    }
    return trimmed.length > 260 ? `${trimmed.slice(0, 260)}...` : trimmed;
  }
  if (typeof data.detail === "string" && data.detail.trim()) {
    return data.detail.trim();
  }
  if (Array.isArray(data.detail) && data.detail.length > 0) {
    const messages = data.detail
      .map((err) => {
        if (typeof err === "string") return err.trim();
        const field = formatValidationLoc(err?.loc);
        const rawMsg = String(err?.msg || "Invalid value").replace(/^Value error,\s*/i, "");
        return field ? `${field}: ${rawMsg}` : rawMsg;
      })
      .filter(Boolean);
    if (messages.length > 0) return messages.join(" • ");
  }
  if (data.detail && typeof data.detail === "object") {
    const nested = data.detail.message || data.detail.error;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  if (typeof data.message === "string" && data.message.trim()) return data.message.trim();
  if (typeof data.error === "string" && data.error.trim()) return data.error.trim();
  return fallback;
}

export async function apiRequest(path, options = {}) {
  const { method = "GET", body, params, auth = true, headers = {}, cache = method === "GET" } = options;
  const upperMethod = method.toUpperCase();
  const { url, relKey } = buildUrlAndKey(path, params);

  const finalHeaders = {
    Accept: "application/json",
    ...headers,
  };

  if (body !== undefined) {
    finalHeaders["Content-Type"] = "application/json";
  }

  if (auth) {
    const token = getStoredToken();
    if (token) {
      finalHeaders.Authorization = `Bearer ${token}`;
    }
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let receivedResponse = false;

  markRequestStart();
  try {
    const response = await fetch(url, {
      method: upperMethod,
      headers: finalHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    receivedResponse = true;

    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json().catch(() => null)
      : await response.text().catch(() => null);

    if (!response.ok) {
      const message = extractErrorMessage(
        data,
        `Request failed with status ${response.status}`
      );
      if (response.status === 401 && auth && typeof unauthorizedHandler === "function") {
        unauthorizedHandler();
      } else if (response.status >= 500 && upperMethod === "GET" && auth) {
        setServerError(message);
      }
      throw new ApiError(message, response.status, data);
    }

    clearServerError();

    if (upperMethod === "GET" && cache && auth) {
      writeCacheEntry(relKey, data);
    } else if (upperMethod !== "GET" && auth) {
      invalidateForMutation(path);
    }

    return data;
  } catch (err) {
    if (err?.name === "AbortError") {
      const msg = "Server took too long to respond. It may still be waking up — please retry.";
      if (upperMethod === "GET" && auth) {
        setServerError(msg);
      }
      throw new ApiError(msg, 504);
    }
    if (!(err instanceof ApiError) && upperMethod === "GET" && auth) {
      setServerError("Unable to reach the server. Check your connection and retry.");
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
    markRequestEnd(receivedResponse);
  }
}

export const api = {
  baseUrl: API_BASE_URL,
  peekCache: getCachedResponse,
  clearCache: clearApiCache,
  invalidateCache: invalidateCachePrefixes,

  // Auth
  signup: (payload) =>
    apiRequest("/auth/signup", { method: "POST", body: payload, auth: false }),
  login: (payload) =>
    apiRequest("/auth/login", { method: "POST", body: payload, auth: false }),
  forgotPassword: (payload) =>
    apiRequest("/auth/forgot-password", { method: "POST", body: payload, auth: false }),
  resetPassword: (payload) =>
    apiRequest("/auth/reset-password", { method: "POST", body: payload, auth: false }),
  me: () => apiRequest("/auth/me"),
  updateCompany: (payload) =>
    apiRequest("/auth/company", { method: "PATCH", body: payload }),

  // Products
  listProducts: (params) => apiRequest("/products", { params }),
  getProduct: (id) => apiRequest(`/products/${id}`),
  createProduct: (payload) =>
    apiRequest("/products", { method: "POST", body: payload }),
  updateProduct: (id, payload) =>
    apiRequest(`/products/${id}`, { method: "PATCH", body: payload }),
  deleteProduct: (id) => apiRequest(`/products/${id}`, { method: "DELETE" }),

  // Customers
  listCustomers: (params) => apiRequest("/customers", { params }),
  getCustomer: (id) => apiRequest(`/customers/${id}`),
  createCustomer: (payload) =>
    apiRequest("/customers", { method: "POST", body: payload }),
  updateCustomer: (id, payload) =>
    apiRequest(`/customers/${id}`, { method: "PATCH", body: payload }),
  deleteCustomer: (id) => apiRequest(`/customers/${id}`, { method: "DELETE" }),

  // Invoices
  listInvoices: (params) => apiRequest("/invoices", { params }),
  getInvoice: (id) => apiRequest(`/invoices/${id}`),
  createInvoice: (payload) =>
    apiRequest("/invoices", { method: "POST", body: payload }),
  updateInvoiceStatus: (id, status) =>
    apiRequest(`/invoices/${id}/status`, {
      method: "PATCH",
      body: { status },
    }),

  // Suppliers
  listSuppliers: (params) => apiRequest("/suppliers", { params }),
  getSupplier: (id) => apiRequest(`/suppliers/${id}`),
  createSupplier: (payload) =>
    apiRequest("/suppliers", { method: "POST", body: payload }),
  updateSupplier: (id, payload) =>
    apiRequest(`/suppliers/${id}`, { method: "PATCH", body: payload }),
  deleteSupplier: (id) => apiRequest(`/suppliers/${id}`, { method: "DELETE" }),

  // Purchase Bills
  listPurchases: (params) => apiRequest("/purchases", { params }),
  getPurchase: (id) => apiRequest(`/purchases/${id}`),
  createPurchase: (payload) =>
    apiRequest("/purchases", { method: "POST", body: payload }),
  updatePurchaseStatus: (id, status) =>
    apiRequest(`/purchases/${id}/status`, {
      method: "PATCH",
      body: { status },
    }),

  // Reports
  reportsSummary: () => apiRequest("/reports/summary"),
  downloadSalesCsv: async () => {
    const token = getStoredToken();
    markRequestStart();
    let receivedResponse = false;
    try {
      const response = await fetch(`${API_BASE_URL}/reports/sales-csv`, {
        method: "GET",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      receivedResponse = true;
      if (!response.ok) {
        if (response.status === 401 && typeof unauthorizedHandler === "function") {
          unauthorizedHandler();
        }
        const text = await response.text().catch(() => "");
        throw new ApiError(text || `Export failed (${response.status})`, response.status);
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const filename =
        match?.[1] || `zova-sales-gstr1-${new Date().toISOString().slice(0, 10)}.csv`;

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      return filename;
    } finally {
      markRequestEnd(receivedResponse);
    }
  },

  // Quotations
  listQuotations: (params) => apiRequest("/quotations", { params }),
  getQuotation: (id) => apiRequest(`/quotations/${id}`),
  createQuotation: (payload) =>
    apiRequest("/quotations", { method: "POST", body: payload }),
  updateQuotationStatus: (id, status) =>
    apiRequest(`/quotations/${id}/status`, {
      method: "PATCH",
      body: { status },
    }),
  convertQuotation: (id, status = "draft") =>
    apiRequest(`/quotations/${id}/convert`, {
      method: "POST",
      params: { status },
      body: { status },
    }),

  // Payments
  listPayments: (params) => apiRequest("/payments", { params }),
  recordPayment: (payload) =>
    apiRequest("/payments", { method: "POST", body: payload }),

  // Expenses
  listExpenses: (params) => apiRequest("/expenses", { params }),
  createExpense: (payload) =>
    apiRequest("/expenses", { method: "POST", body: payload }),
  deleteExpense: (id) => apiRequest(`/expenses/${id}`, { method: "DELETE" }),

  // Team
  listTeam: () => apiRequest("/team"),
  createTeamMember: (payload) =>
    apiRequest("/team", { method: "POST", body: payload }),
  updateTeamMember: (id, payload) =>
    apiRequest(`/team/${id}`, { method: "PATCH", body: payload }),

  // Stock Movements
  listStockMovements: (params) => apiRequest("/stock/movements", { params }),
  adjustStock: (payload) =>
    apiRequest("/stock/adjust", { method: "POST", body: payload }),

  // CRM Leads
  listLeads: (params) => apiRequest("/leads", { params }),
  createLead: (payload) =>
    apiRequest("/leads", { method: "POST", body: payload }),
  updateLead: (id, payload) =>
    apiRequest(`/leads/${id}`, { method: "PATCH", body: payload }),
  deleteLead: (id) => apiRequest(`/leads/${id}`, { method: "DELETE" }),
  convertLead: (id) =>
    apiRequest(`/leads/${id}/convert`, { method: "POST" }),

  // Enterprise (Stage 12)
  listAuditLogs: (params) => apiRequest("/enterprise/audit-logs", { params }),
  listApiKeys: () => apiRequest("/enterprise/api-keys"),
  createApiKey: (payload) =>
    apiRequest("/enterprise/api-keys", { method: "POST", body: payload }),
  revokeApiKey: (id) =>
    apiRequest(`/enterprise/api-keys/${id}`, { method: "DELETE" }),
  downloadCompanyBackup: async () => {
    const token = getStoredToken();
    markRequestStart();
    let receivedResponse = false;
    try {
      const response = await fetch(`${API_BASE_URL}/enterprise/export`, {
        method: "GET",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      receivedResponse = true;
      if (!response.ok) {
        if (response.status === 401 && typeof unauthorizedHandler === "function") {
          unauthorizedHandler();
        }
        const text = await response.text().catch(() => "");
        throw new ApiError(text || `Backup export failed (${response.status})`, response.status);
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const filename =
        match?.[1] || `zova-erp-backup-${new Date().toISOString().slice(0, 10)}.json`;

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      return filename;
    } finally {
      markRequestEnd(receivedResponse);
    }
  },

  // Partner Ledger (Stage 13)
  getLedgerSummary: () => apiRequest("/ledger/summary"),
  getCustomerLedger: (customerId, params) =>
    apiRequest(`/ledger/customers/${customerId}`, { params }),
  getSupplierLedger: (supplierId, params) =>
    apiRequest(`/ledger/suppliers/${supplierId}`, { params }),

  // Point of Sale (Stage 14, 14.1 & 14.2)
  posCheckout: (payload) =>
    apiRequest("/pos/checkout", { method: "POST", body: payload }),
  getRecentPosOrders: (limit = 20) =>
    apiRequest("/pos/recent", { params: { limit } }),
  getActivePosSession: (registerId = "main") =>
    apiRequest("/pos/session/active", { params: { register_id: registerId } }),
  openPosSession: (payload) =>
    apiRequest("/pos/session/open", { method: "POST", body: payload }),
  posCashMove: (payload) =>
    apiRequest("/pos/session/cash-move", { method: "POST", body: payload }),
  closePosSession: (payload) =>
    apiRequest("/pos/session/close", { method: "POST", body: payload }),
  getPosSessions: (registerId = null, limit = 20) =>
    apiRequest("/pos/sessions", {
      params: registerId ? { register_id: registerId, limit } : { limit },
    }),
  posRefund: (payload) =>
    apiRequest("/pos/refund", { method: "POST", body: payload }),

  // Stage 14.2 Enterprise POS Config
  getPosRegisters: () => apiRequest("/pos/registers"),
  savePosRegister: (payload) =>
    apiRequest("/pos/registers", { method: "POST", body: payload }),
  getPosPricelists: () => apiRequest("/pos/pricelists"),
  savePosPricelist: (payload) =>
    apiRequest("/pos/pricelists", { method: "POST", body: payload }),
  getPosPromotions: () => apiRequest("/pos/promotions"),
  savePosPromotion: (payload) =>
    apiRequest("/pos/promotions", { method: "POST", body: payload }),
  validatePosPromotion: (payload) =>
    apiRequest("/pos/promotions/validate", { method: "POST", body: payload }),
  getCustomerLoyalty: (customerId) => apiRequest(`/pos/loyalty/${customerId}`),
  getPosCatalogMeta: () => apiRequest("/pos/catalog-meta"),
  savePosCatalogMeta: (payload) =>
    apiRequest("/pos/catalog-meta", { method: "POST", body: payload }),
  getPosTables: () => apiRequest("/pos/tables"),
  savePosTable: (payload) =>
    apiRequest("/pos/tables", { method: "POST", body: payload }),

  // Stage 15: Procurement (RFQ -> PO, GRN, 3-Way Match, Returns, Landed Costs)
  listProcurementOrders: (params) =>
    apiRequest("/procurement/orders", { params }),
  createProcurementOrder: (payload) =>
    apiRequest("/procurement/orders", { method: "POST", body: payload }),
  updateProcurementState: (orderId, payload) =>
    apiRequest(`/procurement/orders/${orderId}/state`, {
      method: "PATCH",
      body: payload,
    }),
  approveProcurementOrder: (orderId) =>
    apiRequest(`/procurement/orders/${orderId}/approve`, { method: "POST" }),
  receiveProcurementGoods: (orderId, payload) =>
    apiRequest(`/procurement/orders/${orderId}/receive`, {
      method: "POST",
      body: payload,
    }),
  createProcurementBill: (orderId, payload = {}) =>
    apiRequest(`/procurement/orders/${orderId}/create-bill`, {
      method: "POST",
      body: payload,
    }),
  returnProcurementGoods: (orderId, payload) =>
    apiRequest(`/procurement/orders/${orderId}/return`, {
      method: "POST",
      body: payload,
    }),
  allocateProcurementLandedCosts: (orderId, payload) =>
    apiRequest(`/procurement/orders/${orderId}/landed-costs`, {
      method: "POST",
      body: payload,
    }),
  listVendorPricelists: () => apiRequest("/procurement/vendor-pricelists"),
  saveVendorPricelist: (payload) =>
    apiRequest("/procurement/vendor-pricelists", { method: "POST", body: payload }),
  getReorderSuggestions: () => apiRequest("/procurement/reorder-suggestions"),

  // Stage 15.1: Enterprise Purchases Pack
  listPurchaseAgreements: () => apiRequest("/procurement/agreements"),
  createPurchaseAgreement: (payload) =>
    apiRequest("/procurement/agreements", { method: "POST", body: payload }),
  compareAgreementQuotes: (agreementId) =>
    apiRequest(`/procurement/agreements/${agreementId}/compare`),
  createPoFromAgreement: (agreementId, payload) =>
    apiRequest(`/procurement/agreements/${agreementId}/create-po`, {
      method: "POST",
      body: payload,
    }),
  getApprovalRules: () => apiRequest("/procurement/approval-rules"),
  saveApprovalRules: (payload) =>
    apiRequest("/procurement/approval-rules", { method: "POST", body: payload }),
  getOrderChatter: (orderId) =>
    apiRequest(`/procurement/orders/${orderId}/chatter`),
  postOrderChatter: (orderId, payload) =>
    apiRequest(`/procurement/orders/${orderId}/chatter`, {
      method: "POST",
      body: payload,
    }),
  getPurchaseAnalytics: () => apiRequest("/procurement/analytics"),
  listRecurringPos: () => apiRequest("/procurement/recurring"),
  saveRecurringPo: (payload) =>
    apiRequest("/procurement/recurring", { method: "POST", body: payload }),
  runDueRecurringPos: () =>
    apiRequest("/procurement/recurring/run-due", { method: "POST" }),

  // Stage 16: Enterprise Odoo Sales & CRM Pack
  listSalesOrders: (params) => apiRequest("/sales/orders", { params }),
  createSalesOrder: (payload) =>
    apiRequest("/sales/orders", { method: "POST", body: payload }),
  updateSalesOrderState: (orderId, payload) =>
    apiRequest(`/sales/orders/${orderId}/state`, { method: "PATCH", body: payload }),
  approveSalesOrder: (orderId) =>
    apiRequest(`/sales/orders/${orderId}/approve`, { method: "POST" }),
  deliverSalesOrder: (orderId, payload) =>
    apiRequest(`/sales/orders/${orderId}/deliver`, { method: "POST", body: payload }),
  createInvoiceFromSalesOrder: (orderId, payload = {}) =>
    apiRequest(`/sales/orders/${orderId}/create-invoice`, { method: "POST", body: payload }),
  createSalesCreditNote: (orderId, payload) =>
    apiRequest(`/sales/orders/${orderId}/credit-note`, { method: "POST", body: payload }),
  listSalesPricelists: () => apiRequest("/sales/pricelists"),
  saveSalesPricelist: (payload) =>
    apiRequest("/sales/pricelists", { method: "POST", body: payload }),
  getSalesApprovalRules: () => apiRequest("/sales/approval-rules"),
  saveSalesApprovalRules: (payload) =>
    apiRequest("/sales/approval-rules", { method: "POST", body: payload }),
  listSalesTeams: () => apiRequest("/sales/teams"),
  saveSalesTeam: (payload) =>
    apiRequest("/sales/teams", { method: "POST", body: payload }),
  getSalesChatter: (entityType, entityId) =>
    apiRequest(`/sales/chatter/${entityType}/${entityId}`),
  postSalesChatter: (entityType, entityId, payload) =>
    apiRequest(`/sales/chatter/${entityType}/${entityId}`, {
      method: "POST",
      body: payload,
    }),
  listEnrichedLeads: () => apiRequest("/sales/leads"),
  updateLeadStage: (leadId, payload) =>
    apiRequest(`/sales/leads/${leadId}/stage`, { method: "PATCH", body: payload }),
  convertLeadToQuote: (leadId, payload = {}) =>
    apiRequest(`/sales/leads/${leadId}/convert-to-quote`, {
      method: "POST",
      body: payload,
    }),
  listRecurringSales: () => apiRequest("/sales/recurring"),
  saveRecurringSales: (payload) =>
    apiRequest("/sales/recurring", { method: "POST", body: payload }),
  runDueRecurringSales: () =>
    apiRequest("/sales/recurring/run-due", { method: "POST" }),
  getSalesAnalytics: () => apiRequest("/sales/analytics"),

  // Stage 17: Enterprise Odoo Inventory & Products Pack
  listWarehouses: () => apiRequest("/inventory/warehouses"),
  saveWarehouse: (payload) =>
    apiRequest("/inventory/warehouses", { method: "POST", body: payload }),
  getProductMeta: (productId) => apiRequest(`/inventory/product-meta/${productId}`),
  saveProductMeta: (productId, payload) =>
    apiRequest(`/inventory/product-meta/${productId}`, { method: "POST", body: payload }),
  listTransfers: (params) => apiRequest("/inventory/transfers", { params }),
  createTransfer: (payload) =>
    apiRequest("/inventory/transfers", { method: "POST", body: payload }),
  validateTransfer: (transferId, payload) =>
    apiRequest(`/inventory/transfers/${transferId}/validate`, { method: "PATCH", body: payload }),
  listInventoryAdjustments: () => apiRequest("/inventory/adjustments"),
  createInventoryAdjustment: (payload) =>
    apiRequest("/inventory/adjustments", { method: "POST", body: payload }),
  listScrapOrders: () => apiRequest("/inventory/scrap"),
  createScrapOrder: (payload) =>
    apiRequest("/inventory/scrap", { method: "POST", body: payload }),
  listInventoryLots: (params) => apiRequest("/inventory/lots", { params }),
  saveInventoryLot: (payload) =>
    apiRequest("/inventory/lots", { method: "POST", body: payload }),
  listReorderRules: () => apiRequest("/inventory/reorder-rules"),
  saveReorderRule: (payload) =>
    apiRequest("/inventory/reorder-rules", { method: "POST", body: payload }),
  runReorderCheck: (payload = { create_rfqs: false }) =>
    apiRequest("/inventory/reorder-rules/run-check", { method: "POST", body: payload }),
  getInventoryAnalytics: () => apiRequest("/inventory/analytics"),
  getInventoryChatter: (entityType, entityId) =>
    apiRequest(`/inventory/chatter/${entityType}/${entityId}`),
  postInventoryChatter: (entityType, entityId, payload) =>
    apiRequest(`/inventory/chatter/${entityType}/${entityId}`, {
      method: "POST",
      body: payload,
    }),

  // Stage 18: Enterprise Odoo Accounting & Finance Pack
  listAccounts: () => apiRequest("/accounting/accounts"),
  saveAccount: (payload) =>
    apiRequest("/accounting/accounts", { method: "POST", body: payload }),
  listJournals: () => apiRequest("/accounting/journals"),
  listJournalEntries: (params) => apiRequest("/accounting/entries", { params }),
  createJournalEntry: (payload) =>
    apiRequest("/accounting/entries", { method: "POST", body: payload }),
  postJournalEntry: (entryId) =>
    apiRequest(`/accounting/entries/${entryId}/post`, { method: "PATCH" }),
  reverseJournalEntry: (entryId) =>
    apiRequest(`/accounting/entries/${entryId}/reverse`, { method: "POST" }),
  listBankAccounts: () => apiRequest("/accounting/bank-accounts"),
  saveBankAccount: (payload) =>
    apiRequest("/accounting/bank-accounts", { method: "POST", body: payload }),
  listBankStatements: (params) => apiRequest("/accounting/bank-statements", { params }),
  addBankStatements: (payload) =>
    apiRequest("/accounting/bank-statements", { method: "POST", body: payload }),
  reconcileBankStatement: (lineId, payload) =>
    apiRequest(`/accounting/bank-statements/${lineId}/reconcile`, { method: "POST", body: payload }),
  getTrialBalance: (params) => apiRequest("/accounting/reports/trial-balance", { params }),
  getProfitLoss: (params) => apiRequest("/accounting/reports/profit-loss", { params }),
  getBalanceSheet: (params) => apiRequest("/accounting/reports/balance-sheet", { params }),
  getCashFlow: (params) => apiRequest("/accounting/reports/cash-flow", { params }),
  getAgedPartners: (params) => apiRequest("/accounting/reports/aged-partners", { params }),
  getTaxSummary: (params) => apiRequest("/accounting/reports/tax-summary", { params }),
  listFixedAssets: () => apiRequest("/accounting/assets"),
  createFixedAsset: (payload) =>
    apiRequest("/accounting/assets", { method: "POST", body: payload }),
  postAssetDepreciation: (assetId) =>
    apiRequest(`/accounting/assets/${assetId}/post-depreciation`, { method: "POST" }),
  listRecurringJournals: () => apiRequest("/accounting/recurring"),
  saveRecurringJournal: (payload) =>
    apiRequest("/accounting/recurring", { method: "POST", body: payload }),
  runDueRecurringJournals: () =>
    apiRequest("/accounting/recurring/run-due", { method: "POST" }),
  getFiscalLock: () => apiRequest("/accounting/fiscal-lock"),
  setFiscalLock: (payload) =>
    apiRequest("/accounting/fiscal-lock", { method: "POST", body: payload }),
  getAccountingChatter: (entityId) => apiRequest(`/accounting/chatter/${entityId}`),
  postAccountingChatter: (entityId, payload) =>
    apiRequest(`/accounting/chatter/${entityId}`, { method: "POST", body: payload }),

  // Stage 19: Enterprise Odoo HR, Payroll & Attendance Pack
  listDepartments: () => apiRequest("/hr/departments"),
  saveDepartment: (payload) =>
    apiRequest("/hr/departments", { method: "POST", body: payload }),
  listEmployees: (params) => apiRequest("/hr/employees", { params }),
  createEmployee: (payload) =>
    apiRequest("/hr/employees", { method: "POST", body: payload }),
  updateEmployee: (employeeId, payload) =>
    apiRequest(`/hr/employees/${employeeId}`, { method: "PATCH", body: payload }),
  getAttendance: (params) => apiRequest("/hr/attendance", { params }),
  checkInAttendance: (payload) =>
    apiRequest("/hr/attendance/check-in", { method: "POST", body: payload }),
  checkOutAttendance: (payload) =>
    apiRequest("/hr/attendance/check-out", { method: "POST", body: payload }),
  markManualAttendance: (payload) =>
    apiRequest("/hr/attendance/manual", { method: "POST", body: payload }),
  listLeaveTypes: () => apiRequest("/hr/leave-types"),
  saveLeaveType: (payload) =>
    apiRequest("/hr/leave-types", { method: "POST", body: payload }),
  listLeaves: (params) => apiRequest("/hr/leaves", { params }),
  applyLeave: (payload) =>
    apiRequest("/hr/leaves", { method: "POST", body: payload }),
  actionLeave: (leaveId, payload) =>
    apiRequest(`/hr/leaves/${leaveId}/action`, { method: "PATCH", body: payload }),
  getLeaveBalances: (employeeId) => apiRequest(`/hr/leaves/balances/${employeeId}`),
  listPayrollRuns: () => apiRequest("/hr/payroll-runs"),
  createPayrollRun: (payload) =>
    apiRequest("/hr/payroll-runs", { method: "POST", body: payload }),
  updatePayrollRunState: (runId, status) =>
    apiRequest(`/hr/payroll-runs/${runId}/state`, { method: "PATCH", body: { status } }),
  listPayslips: (params) => apiRequest("/hr/payslips", { params }),
  listHrExpenses: (params) => apiRequest("/hr/expenses", { params }),
  submitHrExpense: (payload) =>
    apiRequest("/hr/expenses", { method: "POST", body: payload }),
  actionHrExpense: (claimId, payload) =>
    apiRequest(`/hr/expenses/${claimId}/action`, { method: "PATCH", body: payload }),
  getHrChatter: (entityId) => apiRequest(`/hr/chatter/${entityId}`),
  postHrChatter: (entityId, payload) =>
    apiRequest(`/hr/chatter/${entityId}`, { method: "POST", body: payload }),
  getHrAnalytics: (params) => apiRequest("/hr/analytics", { params }),

  // Stage 20: SaaS Subscriptions & Billing
  getBillingPlans: () => apiRequest("/billing/plans", { auth: false }),
  getBillingSubscription: () => apiRequest("/billing/subscription"),
  getBillingEntitlements: () => apiRequest("/billing/entitlements"),
  createBillingCheckout: (payload) =>
    apiRequest("/billing/checkout/create", { method: "POST", body: payload }),
  verifyBillingCheckout: (payload) =>
    apiRequest("/billing/checkout/verify", { method: "POST", body: payload }),
  cancelBillingSubscription: (payload = { immediate: false }) =>
    apiRequest("/billing/subscription/cancel", { method: "POST", body: payload }),
  resumeBillingSubscription: () =>
    apiRequest("/billing/subscription/resume", { method: "POST" }),
  getBillingInvoices: () => apiRequest("/billing/invoices"),

  // Stage 21: Complete Enterprise Odoo Manufacturing (MRP)
  listMrpWorkCenters: () => apiRequest("/mrp/work-centers"),
  upsertMrpWorkCenter: (payload) =>
    apiRequest("/mrp/work-centers", { method: "POST", body: payload }),
  listMrpBoms: (params) => apiRequest("/mrp/boms", { params }),
  createMrpBom: (payload) =>
    apiRequest("/mrp/boms", { method: "POST", body: payload }),
  updateMrpBom: (bomId, payload) =>
    apiRequest(`/mrp/boms/${bomId}`, { method: "PATCH", body: payload }),
  listMrpOrders: (params) => apiRequest("/mrp/orders", { params }),
  createMrpOrder: (payload) =>
    apiRequest("/mrp/orders", { method: "POST", body: payload }),
  updateMrpOrderState: (moId, payload) =>
    apiRequest(`/mrp/orders/${moId}/state`, { method: "PATCH", body: payload }),
  produceMrpOrder: (moId, payload) =>
    apiRequest(`/mrp/orders/${moId}/produce`, { method: "POST", body: payload }),
  listMrpWorkOrders: (params) => apiRequest("/mrp/work-orders", { params }),
  actionMrpWorkOrder: (woId, payload) =>
    apiRequest(`/mrp/work-orders/${woId}/action`, { method: "PATCH", body: payload }),
  listMrpUnbuilds: () => apiRequest("/mrp/unbuild"),
  createMrpUnbuild: (payload) =>
    apiRequest("/mrp/unbuild", { method: "POST", body: payload }),
  getMrpChatter: (entityId) => apiRequest(`/mrp/chatter/${entityId}`),
  postMrpChatter: (entityId, payload) =>
    apiRequest(`/mrp/chatter/${entityId}`, { method: "POST", body: payload }),
  getMrpAnalytics: () => apiRequest("/mrp/analytics"),
};
