import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Building2,
  FileText,
  LayoutDashboard,
  LogOut,
  Package,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Target,
  Users,
  Wallet,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";

const SIDEBAR_ITEMS = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/products", label: "Products", icon: Package },
  { to: "/customers", label: "Customers", icon: Users },
  { to: "/leads", label: "CRM Leads", icon: Target },
  { to: "/invoices", label: "Invoices", icon: FileText },
  { to: "/purchases", label: "Purchases", icon: ShoppingBag },
  { to: "/expenses", label: "Expenses", icon: Wallet },
  { to: "/settings", label: "Settings", icon: Settings },
];

const MOBILE_NAV_ITEMS = [
  { to: "/", shortLabel: "Home", icon: LayoutDashboard, end: true },
  { to: "/products", shortLabel: "Items", icon: Package },
  { to: "/invoices", shortLabel: "Bills", icon: FileText },
  { to: "/purchases", shortLabel: "Buy", icon: ShoppingBag },
  { to: "/customers", shortLabel: "Clients", icon: Users },
];

export function Layout() {
  const { user, company, subscription, isAdmin, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-800/70 bg-obsidian-950/75 backdrop-blur-xl px-4 py-5 z-20">
        <div className="flex items-center gap-3 px-2 mb-7">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400 font-extrabold text-base tracking-tight">
            Z
          </div>
          <div>
            <div className="text-base font-extrabold tracking-tight text-slate-50 leading-none">
              ZOVA <span className="text-emerald-400">ERP</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1">GST Billing Suite</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1.5" aria-label="Main navigation">
          {SIDEBAR_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  isActive
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent"
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto pt-4 border-t border-slate-800/80 space-y-3">
          <div className="rounded-xl bg-obsidian-900/75 border border-slate-800/80 p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 truncate">
              <Building2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">{company?.name || "My Company"}</span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-2">
              <span className="text-[11px] text-slate-400 capitalize">
                {subscription?.plan || "free"} plan
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded">
                <ShieldCheck className="w-2.5 h-2.5" />
                {isAdmin ? "admin" : user?.role || "staff"}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-200 truncate">
                {user?.full_name || user?.email}
              </div>
              <div className="text-[11px] text-slate-500 truncate">{user?.email}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              id="desktop-logout-btn"
              className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors shrink-0"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="no-print lg:hidden sticky top-0 z-20 flex items-center justify-between px-4 py-3 bg-obsidian-950/85 backdrop-blur-xl border-b border-slate-800/70">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400 font-extrabold text-sm shrink-0">
            Z
          </div>
          <div className="min-w-0">
            <div className="text-sm font-extrabold tracking-tight text-slate-50 leading-none">
              ZOVA <span className="text-emerald-400">ERP</span>
            </div>
            <div className="text-[11px] text-slate-400 truncate mt-0.5">
              {company?.name || "Workspace"}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <NavLink
            to="/leads"
            aria-label="CRM Leads"
            title="CRM Leads"
            className={({ isActive }) =>
              `p-2 rounded-lg border transition-colors ${
                isActive
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                  : "bg-slate-800/70 text-slate-300 border-slate-700/60 hover:text-white"
              }`
            }
          >
            <Target className="w-4 h-4" />
          </NavLink>
          <NavLink
            to="/expenses"
            aria-label="Expenses"
            title="Expenses"
            className={({ isActive }) =>
              `p-2 rounded-lg border transition-colors ${
                isActive
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                  : "bg-slate-800/70 text-slate-300 border-slate-700/60 hover:text-white"
              }`
            }
          >
            <Wallet className="w-4 h-4" />
          </NavLink>
          <NavLink
            to="/settings"
            aria-label="Company Settings"
            title="Settings"
            className={({ isActive }) =>
              `p-2 rounded-lg border transition-colors ${
                isActive
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                  : "bg-slate-800/70 text-slate-300 border-slate-700/60 hover:text-white"
              }`
            }
          >
            <Settings className="w-4 h-4" />
          </NavLink>
          <button
            type="button"
            onClick={handleLogout}
            id="mobile-logout-btn"
            aria-label="Sign out"
            className="p-2 rounded-lg text-slate-300 bg-slate-800/70 border border-slate-700/60 hover:text-rose-300 hover:border-rose-500/30 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 lg:pl-64 pb-24 lg:pb-10 print:p-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 print:max-w-none print:p-0">
          <Outlet />
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-20 bg-obsidian-950/90 backdrop-blur-xl border-t border-slate-800/80 pb-safe"
      >
        <div className="grid grid-cols-5 px-1 pt-2">
          {MOBILE_NAV_ITEMS.map(({ to, shortLabel, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl text-[10px] font-medium transition-colors ${
                  isActive ? "text-emerald-400" : "text-slate-400 hover:text-slate-200"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <div
                    className={`p-1.5 rounded-lg transition-colors ${
                      isActive ? "bg-emerald-500/15" : ""
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span>{shortLabel}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
