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
};
