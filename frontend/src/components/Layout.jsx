import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Building2,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Package,
  Settings,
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
  { to: "/leads", label: "Leads", icon: Target },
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
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#09090b] text-zinc-100">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 border-r border-[#27272a] bg-[#09090b] px-3 py-4 z-20">
        <div className="flex items-center justify-between gap-2 px-1.5 mb-6">
          <div className="flex items-center gap-2 min-w-0">
            <NavLink
              to="/apps"
              id="desktop-apps-grid-btn"
              title="All Apps"
              aria-label="Open Apps launcher"
              className={({ isActive }) =>
                `inline-flex items-center justify-center w-8 h-8 rounded-md border transition-colors shrink-0 ${
                  isActive
                    ? "bg-[#18181b] text-zinc-100 border-zinc-600"
                    : "bg-[#111113] text-zinc-400 border-[#27272a] hover:bg-[#18181b] hover:text-zinc-100 hover:border-zinc-700"
                }`
              }
            >
              <LayoutGrid className="w-4 h-4" strokeWidth={1.6} />
            </NavLink>
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight text-zinc-100 leading-none">
                ZOVA ERP
              </div>
              <div className="text-[11px] text-zinc-500 mt-1 truncate">
                {company?.name || "Workspace"}
              </div>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-0.5" aria-label="Main navigation">
          {SIDEBAR_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium transition-colors ${
                  isActive
                    ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-[#141417] border border-transparent"
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto pt-3 border-t border-[#27272a] space-y-2.5">
          <div className="rounded-md bg-[#111113] border border-[#27272a] p-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-200 truncate">
              <Building2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" strokeWidth={1.6} />
              <span className="truncate">{company?.name || "Workspace"}</span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-1.5">
              <span className="text-[11px] text-zinc-500 capitalize">
                {subscription?.plan || "free"} plan
              </span>
              <span className="inline-flex items-center text-[10px] uppercase tracking-wider font-medium text-zinc-300 bg-[#18181b] border border-[#27272a] px-1.5 py-0.5 rounded">
                {isAdmin ? "admin" : user?.role || "staff"}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 px-1.5">
            <div className="min-w-0">
              <div className="text-xs font-medium text-zinc-200 truncate">
                {user?.full_name || user?.email}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">{user?.email}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              id="desktop-logout-btn"
              className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-[#18181b] transition-colors shrink-0"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="no-print lg:hidden sticky top-0 z-20 flex items-center justify-between px-3 h-14 bg-[#09090b] border-b border-[#27272a]">
        <div className="flex items-center gap-2.5 min-w-0">
          <NavLink
            to="/apps"
            id="mobile-apps-grid-btn"
            title="All Apps"
            aria-label="Open Apps launcher"
            className={({ isActive }) =>
              `inline-flex items-center justify-center w-9 h-9 rounded-md border transition-colors shrink-0 ${
                isActive
                  ? "bg-[#18181b] text-zinc-100 border-zinc-600"
                  : "bg-[#111113] text-zinc-300 border-[#27272a] hover:bg-[#18181b] hover:text-zinc-100"
              }`
            }
          >
            <LayoutGrid className="w-4 h-4" strokeWidth={1.6} />
          </NavLink>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold tracking-tight text-zinc-100 leading-none">
              ZOVA ERP
            </div>
            <div className="text-[11px] text-zinc-500 truncate mt-0.5">
              {company?.name || "Workspace"}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {[
            { to: "/leads", label: "Leads", icon: Target },
            { to: "/expenses", label: "Expenses", icon: Wallet },
            { to: "/settings", label: "Settings", icon: Settings },
          ].map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              aria-label={label}
              title={label}
              className={({ isActive }) =>
                `inline-flex items-center justify-center w-9 h-9 rounded-md border transition-colors ${
                  isActive
                    ? "bg-[#18181b] text-zinc-100 border-zinc-700"
                    : "bg-transparent text-zinc-400 border-transparent hover:bg-[#18181b] hover:text-zinc-200"
                }`
              }
            >
              <Icon className="w-4 h-4" strokeWidth={1.6} />
            </NavLink>
          ))}
          <button
            type="button"
            onClick={handleLogout}
            id="mobile-logout-btn"
            aria-label="Sign out"
            className="inline-flex items-center justify-center w-9 h-9 rounded-md text-zinc-400 hover:bg-[#18181b] hover:text-rose-400 transition-colors"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 lg:pl-60 pb-20 lg:pb-10 print:p-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 print:max-w-none print:p-0">
          <Outlet />
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-20 bg-[#09090b] border-t border-[#27272a] pb-safe"
      >
        <div className="grid grid-cols-5 px-1 pt-1.5">
          {MOBILE_NAV_ITEMS.map(({ to, shortLabel, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-md text-[10px] font-medium transition-colors min-h-[48px] ${
                  isActive ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <div
                    className={`p-1 rounded-md transition-colors ${
                      isActive ? "bg-[#18181b] text-zinc-100" : ""
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" strokeWidth={1.6} />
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
