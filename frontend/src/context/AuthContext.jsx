import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  api,
  clearAuthStorage,
  getStoredProfile,
  getStoredToken,
  setStoredProfile,
  setStoredToken,
  setUnauthorizedHandler,
} from "../api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => getStoredToken());
  const [profile, setProfile] = useState(() => getStoredProfile());
  const [loading, setLoading] = useState(() => Boolean(getStoredToken()));
  const [entitlements, setEntitlements] = useState(null);

  const logout = useCallback(() => {
    clearAuthStorage();
    setToken("");
    setProfile(null);
    setEntitlements(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  const refreshSubscription = useCallback(async () => {
    if (!getStoredToken()) return null;
    try {
      const data = await api.getBillingEntitlements();
      setEntitlements(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!getStoredToken()) {
      setLoading(false);
      return null;
    }
    try {
      const data = await api.me();
      setProfile(data);
      setStoredProfile(data);
      return data;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      refreshProfile();
      refreshSubscription();
    } else {
      setLoading(false);
    }
  }, [token, refreshProfile, refreshSubscription]);

  const handleAuthSuccess = useCallback((data) => {
    const nextToken = data.access_token;
    const nextProfile = {
      user: data.user,
      company: data.company,
      subscription: data.subscription || null,
    };
    setStoredToken(nextToken);
    setStoredProfile(nextProfile);
    setToken(nextToken);
    setProfile(nextProfile);
    setLoading(false);
    return nextProfile;
  }, []);

  const login = useCallback(
    async (credentials) => {
      const data = await api.login(credentials);
      return handleAuthSuccess(data);
    },
    [handleAuthSuccess]
  );

  const signup = useCallback(
    async (payload) => {
      const data = await api.signup(payload);
      return handleAuthSuccess(data);
    },
    [handleAuthSuccess]
  );

  const updateCompany = useCallback(async (payload) => {
    const updatedCompany = await api.updateCompany(payload);
    setProfile((prev) => {
      const next = { ...(prev || {}), company: updatedCompany };
      setStoredProfile(next);
      return next;
    });
    return updatedCompany;
  }, []);

  const user = profile?.user || null;
  const company = profile?.company || null;
  const subscription = profile?.subscription || null;
  const planId = entitlements?.plan_id || subscription?.plan || "free";
  const isAuthenticated = Boolean(token && user);
  const role = user?.role || "staff";
  const isAdmin = role === "admin" || role === "owner";
  const canManageSettings = role === "owner" || role === "admin";
  const canManageSales =
    role === "owner" || role === "admin" || role === "sales" || role === "accountant";
  const canManageInventory =
    role === "owner" || role === "admin" || role === "inventory_manager";
  const canManagePurchases =
    role === "owner" ||
    role === "admin" ||
    role === "inventory_manager" ||
    role === "accountant";
  const canManageExpenses =
    role === "owner" || role === "admin" || role === "accountant";
  const canManageAccounting =
    role === "owner" || role === "admin" || role === "accountant";
  const canManageHr =
    role === "owner" || role === "admin" || role === "hr" || role === "manager";
  const canManageMrp =
    role === "owner" ||
    role === "admin" ||
    role === "inventory_manager" ||
    role === "inventory" ||
    role === "manager";
  const isViewer = role === "viewer";

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        company,
        subscription,
        entitlements,
        planId,
        isAuthenticated,
        isAdmin,
        canManageSettings,
        canManageSales,
        canManageInventory,
        canManagePurchases,
        canManageExpenses,
        canManageAccounting,
        canManageHr,
        canManageMrp,
        isViewer,
        loading,
        login,
        signup,
        logout,
        refreshProfile,
        refreshSubscription,
        updateCompany,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
