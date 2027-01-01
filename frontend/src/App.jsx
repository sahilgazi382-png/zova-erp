import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { ToastProvider } from "./components/Toast";
import { ConfirmProvider } from "./components/ConfirmModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";
import { LandingPage } from "./pages/LandingPage";
import { AuthPage } from "./pages/AuthPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ProductsPage } from "./pages/ProductsPage";
import { CustomersPage } from "./pages/CustomersPage";
import { InvoicesPage } from "./pages/InvoicesPage";
import { PurchasesPage } from "./pages/PurchasesPage";
import { ExpensesPage } from "./pages/ExpensesPage";
import { LeadsPage } from "./pages/LeadsPage";
import { LedgerPage } from "./pages/LedgerPage";
import { HrPage } from "./pages/HrPage";
import { PosPage } from "./pages/PosPage";
import { BillingPage } from "./pages/BillingPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AppsPage } from "./pages/AppsPage";
import { LegalPage } from "./pages/LegalPage";

function LoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center">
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
              <Routes>
                <Route path="/login" element={<AuthPage />} />
                <Route path="/signup" element={<AuthPage />} />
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
              </BrowserRouter>
            </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </ErrorBoundary>
    </ThemeProvider>
  );
}
