import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { ToastProvider } from "./components/Toast";
import { ConfirmProvider } from "./components/ConfirmModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";
import { AuthPage } from "./pages/AuthPage";

function lazyNamed(factory, exportName) {
  return lazy(() => factory().then((mod) => ({ default: mod[exportName] })));
}

const LandingPage = lazyNamed(() => import("./pages/LandingPage"), "LandingPage");
const ResetPasswordPage = lazyNamed(() => import("./pages/ResetPasswordPage"), "ResetPasswordPage");
const LegalPage = lazyNamed(() => import("./pages/LegalPage"), "LegalPage");
const AppsPage = lazyNamed(() => import("./pages/AppsPage"), "AppsPage");
const DashboardPage = lazyNamed(() => import("./pages/DashboardPage"), "DashboardPage");
const ProductsPage = lazyNamed(() => import("./pages/ProductsPage"), "ProductsPage");
const MrpPage = lazyNamed(() => import("./pages/MrpPage"), "MrpPage");
const CustomersPage = lazyNamed(() => import("./pages/CustomersPage"), "CustomersPage");
const InvoicesPage = lazyNamed(() => import("./pages/InvoicesPage"), "InvoicesPage");
const PurchasesPage = lazyNamed(() => import("./pages/PurchasesPage"), "PurchasesPage");
const ExpensesPage = lazyNamed(() => import("./pages/ExpensesPage"), "ExpensesPage");
const LeadsPage = lazyNamed(() => import("./pages/LeadsPage"), "LeadsPage");
const LedgerPage = lazyNamed(() => import("./pages/LedgerPage"), "LedgerPage");
const HrPage = lazyNamed(() => import("./pages/HrPage"), "HrPage");
const PosPage = lazyNamed(() => import("./pages/PosPage"), "PosPage");
const BillingPage = lazyNamed(() => import("./pages/BillingPage"), "BillingPage");
const SettingsPage = lazyNamed(() => import("./pages/SettingsPage"), "SettingsPage");

function LoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#09090b] text-zinc-100">
      <div className="text-center space-y-3">
        <div className="w-9 h-9 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center font-semibold mx-auto animate-pulse">
          Z
        </div>
        <p className="text-xs text-zinc-400 font-medium">Loading ZOVA ERP...</p>
      </div>
    </div>
  );
}

function RequireAuth({ children }) {
  const { isAuthenticated, loading } = useAuth();

  if (loading) return <LoadingScreen />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return children;
}

function HomeGate() {
  const { isAuthenticated, loading } = useAuth();

  if (loading) return <LoadingScreen />;
  if (!isAuthenticated) return <LandingPage />;

  return <Layout />;
}

export default function App() {
  return (
    <ThemeProvider>
      <ErrorBoundary>
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>
              <BrowserRouter>
                <Suspense fallback={<LoadingScreen />}>
                  <Routes>
                    <Route path="/login" element={<AuthPage />} />
                    <Route path="/signup" element={<AuthPage />} />
                    <Route path="/forgot-password" element={<AuthPage />} />
                    <Route path="/reset-password" element={<ResetPasswordPage />} />
                    <Route path="/privacy" element={<LegalPage page="privacy" />} />
                    <Route path="/terms" element={<LegalPage page="terms" />} />
                    <Route path="/refund" element={<LegalPage page="refund" />} />

                    {/* Public Landing Page when logged out, Dashboard inside Layout when logged in */}
                    <Route path="/" element={<HomeGate />}>
                      <Route index element={<DashboardPage />} />
                    </Route>

                    <Route
                      element={
                        <RequireAuth>
                          <Layout />
                        </RequireAuth>
                      }
                    >
                      <Route path="/apps" element={<AppsPage />} />
                      <Route path="/dashboard" element={<DashboardPage />} />
                      <Route path="/products" element={<ProductsPage />} />
                      <Route path="/mrp" element={<MrpPage />} />
                      <Route path="/customers" element={<CustomersPage />} />
                      <Route path="/leads" element={<LeadsPage />} />
                      <Route path="/pos" element={<PosPage />} />
                      <Route path="/invoices" element={<InvoicesPage />} />
                      <Route path="/purchases" element={<PurchasesPage />} />
                      <Route path="/ledger" element={<LedgerPage />} />
                      <Route path="/hr" element={<HrPage />} />
                      <Route path="/expenses" element={<ExpensesPage />} />
                      <Route path="/billing" element={<BillingPage />} />
                      <Route path="/settings" element={<SettingsPage />} />
                    </Route>

                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </BrowserRouter>
            </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </ErrorBoundary>
    </ThemeProvider>
  );
}
