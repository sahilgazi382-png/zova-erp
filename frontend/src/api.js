const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "https://zova-erp-api.onrender.com"
).replace(/\/+$/, "");

const TOKEN_KEY = "zova_erp_token";
const PROFILE_KEY = "zova_erp_profile";

let unauthorizedHandler = null;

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

function extractErrorMessage(data, fallback) {
  if (!data) return fallback;
  if (typeof data === "string") return data;
  if (typeof data.detail === "string") return data.detail;
  if (Array.isArray(data.detail)) {
    return data.detail
      .map((err) => {
        const loc = Array.isArray(err.loc) ? err.loc.slice(1).join(".") : "";
        return loc ? `${loc}: ${err.msg}` : err.msg;
      })
      .join(" • ");
  }
  return fallback;
}

export async function apiRequest(path, options = {}) {
  const { method = "GET", body, params, auth = true, headers = {} } = options;

  let url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  if (params) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        searchParams.set(key, String(value));
      }
    });
    const qs = searchParams.toString();
    if (qs) url += `?${qs}`;
  }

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

  const response = await fetch(url, {
    method,
    headers: finalHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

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
    }
    throw new ApiError(message, response.status, data);
  }

  return data;
}

export const api = {
  baseUrl: API_BASE_URL,

  // Auth
  signup: (payload) =>
    apiRequest("/auth/signup", { method: "POST", body: payload, auth: false }),
  login: (payload) =>
    apiRequest("/auth/login", { method: "POST", body: payload, auth: false }),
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
    const response = await fetch(`${API_BASE_URL}/reports/sales-csv`, {
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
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
    const response = await fetch(`${API_BASE_URL}/enterprise/export`, {
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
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
  },

  // Partner Ledger (Stage 13)
  getLedgerSummary: () => apiRequest("/ledger/summary"),
  getCustomerLedger: (customerId, params) =>
    apiRequest(`/ledger/customers/${customerId}`, { params }),
  getSupplierLedger: (supplierId, params) =>
    apiRequest(`/ledger/suppliers/${supplierId}`, { params }),
};
