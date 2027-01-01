import { Suspense, useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Building2,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShoppingBag,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { ALL_MODULES, MODULE_GROUPS } from "../constants/modules";
import { CommandPalette } from "./CommandPalette";
import { ServerWakeupBanner } from "./ServerWakeupBanner";
import { KpiGridSkeleton, ListSkeleton } from "./Skeleton";

const MOBILE_NAV_ITEMS = [
  { to: "/dashboard", shortLabel: "Home", icon: LayoutDashboard },
  { to: "/products", shortLabel: "Items", icon: Package },
  { to: "/invoices", shortLabel: "Bills", icon: FileText },
  { to: "/purchases", shortLabel: "Buy", icon: ShoppingBag },
  { to: "/customers", shortLabel: "Clients", icon: Users },
];

const SIDEBAR_STORAGE_KEY = "zova-sidebar-collapsed";

export function Layout() {
  const {
    user,
    company,
    subscription,
    planId,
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
    logout,
  } = useAuth();
  const { isLight, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });

  const activeModuleLabel = useMemo(() => {
    const match = ALL_MODULES.find((m) =>
      m.to === "/" ? location.pathname === "/" : location.pathname.startsWith(m.to)
    );
    return match?.label || "ZOVA ERP";
  }, [location.pathname]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (e.key === "Escape" && drawerOpen) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [drawerOpen]);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleLogout = () => {
    setDrawerOpen(false);
    logout();
    navigate("/login", { replace: true });
  };

  const renderGroupedNav = (collapsed = false, onNavigate = undefined) => (
    <nav
      className="flex-1 overflow-y-auto space-y-4 pr-0.5 no-scrollbar"
      aria-label="Main navigation"
    >
      {MODULE_GROUPS.map((group) => (
        <div key={group.id} className="space-y-0.5">
          {!collapsed ? (
            <div className="px-2.5 pb-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              {group.label}
            </div>
          ) : (
            <div className="mx-2 my-1.5 border-t border-[#27272a]" aria-hidden="true" />
          )}
          {group.modules.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={onNavigate}
              title={collapsed ? label : undefined}
              aria-label={collapsed ? label : undefined}
              className={({ isActive }) =>
                `flex items-center ${
                  collapsed ? "justify-center px-2" : "gap-2.5 px-2.5"
                } py-2 md:py-1.5 min-h-[40px] md:min-h-[34px] rounded-md text-[13px] font-medium transition-colors ${
                  isActive
                    ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-[#141417] border border-transparent"
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              {!collapsed && <span className="truncate">{label}</span>}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#09090b] text-zinc-100 overflow-x-hidden">
      {/* Tablet / Laptop / Desktop Fixed Collapsible Sidebar (>= md) */}
      <aside
        className={`no-print hidden md:flex md:flex-col md:fixed md:inset-y-0 border-r border-[#27272a] bg-[#09090b] px-2.5 py-4 z-20 transition-[width] duration-200 ${
          sidebarCollapsed ? "md:w-[68px]" : "md:w-60"
        }`}
      >
        <div
          className={`flex items-center ${
            sidebarCollapsed ? "justify-center" : "justify-between"
          } gap-2 px-1 mb-3.5 shrink-0`}
        >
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
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-semibold tracking-tight text-zinc-100 leading-none">
                  ZOVA ERP
                </div>
                <div className="text-[11px] text-zinc-500 mt-1 truncate">
                  {company?.name || "Workspace"}
                </div>
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <button
              type="button"
              id="sidebar-collapse-btn"
              onClick={toggleSidebar}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-[#18181b] transition-colors shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" strokeWidth={1.6} />
            </button>
          )}
        </div>

        {/* Sidebar Command Trigger / Expand button when collapsed */}
        {sidebarCollapsed ? (
          <button
            type="button"
            id="sidebar-expand-btn"
            onClick={toggleSidebar}
            title="Expand sidebar"
            aria-label="Expand sidebar"
            className="mb-3 mx-auto inline-flex items-center justify-center w-9 h-9 rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] hover:border-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors shrink-0"
          >
            <PanelLeftOpen className="w-4 h-4" strokeWidth={1.6} />
          </button>
        ) : (
          <button
            type="button"
            id="sidebar-command-btn"
            onClick={() => setPaletteOpen(true)}
            className="mb-3 w-full flex items-center justify-between gap-2 px-2.5 py-2 min-h-[36px] rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] hover:border-zinc-700 text-xs text-zinc-400 hover:text-zinc-200 transition-colors shrink-0"
          >
            <span className="inline-flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" strokeWidth={1.6} />
              <span>Quick search...</span>
            </span>
            <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-zinc-500 shrink-0">
              ⌘K
            </kbd>
          </button>
        )}

        {renderGroupedNav(sidebarCollapsed)}

        <div className="mt-auto pt-3 border-t border-[#27272a] space-y-2.5 shrink-0">
          {!sidebarCollapsed && (
            <div className="rounded-md bg-[#111113] border border-[#27272a] p-2.5">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-200 truncate">
                <Building2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" strokeWidth={1.6} />
                <span className="truncate">{company?.name || "Workspace"}</span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-1.5">
                <NavLink
                  to="/billing"
                  className="text-[11px] text-zinc-400 hover:text-zinc-100 capitalize underline-offset-2 hover:underline transition-colors"
                  title="Manage subscription & billing"
                >
                  {planId || subscription?.plan || "free"} plan
                </NavLink>
                <span className="inline-flex items-center text-[10px] uppercase tracking-wider font-medium text-zinc-300 bg-[#18181b] border border-[#27272a] px-1.5 py-0.5 rounded">
                  {isViewer ? "viewer · read-only" : user?.role || (isAdmin ? "admin" : "staff")}
                </span>
              </div>
            </div>
          )}

          <div
            className={`flex items-center ${
              sidebarCollapsed ? "justify-center" : "justify-between"
            } gap-2 px-1`}
          >
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-200 truncate">
                  {user?.full_name || user?.email}
                </div>
                <div className="text-[11px] text-zinc-500 truncate">{user?.email}</div>
              </div>
            )}
            <button
              type="button"
              onClick={handleLogout}
              id="desktop-logout-btn"
              className="p-2 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-[#18181b] transition-colors shrink-0"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Slide-Over Navigation Drawer (< md) */}
      {drawerOpen && (
        <div
          className="no-print md:hidden fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/75 transition-opacity"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[82vw] max-w-[300px] h-full bg-[#09090b] border-r border-[#27272a] flex flex-col px-3 py-4 shadow-overlay">
            <div className="flex items-center justify-between gap-2 px-1.5 mb-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-md bg-[#111113] border border-[#27272a] flex items-center justify-center text-zinc-100 font-semibold text-sm shrink-0">
                  Z
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold tracking-tight text-zinc-100 leading-none">
                    ZOVA ERP
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-1 truncate">
                    {company?.name || "Workspace"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex items-center justify-center w-9 h-9 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-[#18181b] transition-colors shrink-0"
              >
                <X className="w-4 h-4" strokeWidth={1.6} />
              </button>
            </div>

            {renderGroupedNav(false, () => setDrawerOpen(false))}

            <div className="mt-auto pt-3 border-t border-[#27272a] space-y-2.5 pb-safe shrink-0">
              <div className="rounded-md bg-[#111113] border border-[#27272a] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <NavLink
                    to="/billing"
                    onClick={() => setDrawerOpen(false)}
                    className="text-xs font-medium text-zinc-200 capitalize hover:underline"
                  >
                    {planId || subscription?.plan || "free"} plan
                  </NavLink>
                  <span className="inline-flex items-center text-[10px] uppercase tracking-wider font-medium text-zinc-300 bg-[#18181b] border border-[#27272a] px-1.5 py-0.5 rounded">
                    {isViewer ? "viewer" : user?.role || (isAdmin ? "admin" : "staff")}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-500 mt-1 truncate">{user?.email}</div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full min-h-[40px] flex items-center justify-center gap-2 rounded-md bg-[#111113] border border-[#27272a] hover:bg-[#18181b] text-xs font-medium text-rose-400 transition-colors"
              >
                <LogOut className="w-4 h-4" strokeWidth={1.6} />
                <span>Sign out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding] duration-200 ${
          sidebarCollapsed ? "md:pl-[68px]" : "md:pl-60"
        }`}
      >
        {/* Tablet / Laptop / Desktop Top Header Strip (>= md) */}
        <header className="no-print hidden md:flex sticky top-0 z-10 h-12 items-center justify-between px-5 lg:px-8 bg-[#09090b]/95 backdrop-blur-sm border-b border-[#27272a]">
          <div className="flex items-center gap-2.5 text-xs text-zinc-500 min-w-0">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
            <span className="text-zinc-200 font-medium truncate max-w-[200px] lg:max-w-[280px]">
              {activeModuleLabel}
            </span>
            <span className="text-zinc-600 hidden lg:inline">/</span>
            <span className="text-zinc-400 truncate max-w-[200px] hidden lg:inline">
              {company?.name || "Workspace"}
            </span>
            {company?.currency_code && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-zinc-400 shrink-0">
                {company.currency_code}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              id="desktop-command-btn"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex items-center gap-4 lg:gap-6 px-2.5 py-1.5 rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] hover:border-zinc-700 text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5 text-zinc-500" strokeWidth={1.6} />
                <span className="hidden lg:inline">Jump to module or action...</span>
                <span className="lg:hidden">Search...</span>
              </span>
              <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-zinc-500">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              id="desktop-theme-toggle-btn"
              onClick={toggleTheme}
              title={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
              aria-label={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
              className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] hover:border-zinc-700 text-zinc-400 hover:text-zinc-100 transition-colors"
            >
              {isLight ? (
                <Moon className="w-4 h-4" strokeWidth={1.6} />
              ) : (
                <Sun className="w-4 h-4" strokeWidth={1.6} />
              )}
            </button>
          </div>
        </header>

        {/* Mobile Top Header (< md) */}
        <header className="no-print md:hidden sticky top-0 z-20 flex items-center justify-between px-3 h-14 bg-[#09090b] border-b border-[#27272a]">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              id="mobile-drawer-btn"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-[#111113] border border-[#27272a] text-zinc-200 hover:bg-[#18181b] transition-colors shrink-0"
            >
              <Menu className="w-[18px] h-[18px]" strokeWidth={1.6} />
            </button>
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight text-zinc-100 leading-none truncate">
                {activeModuleLabel}
              </div>
              <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                {company?.name || "ZOVA ERP"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              id="mobile-command-btn"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command search"
              title="Search"
              className="inline-flex items-center justify-center w-10 h-10 rounded-md text-zinc-400 hover:bg-[#18181b] hover:text-zinc-100 transition-colors"
            >
              <Search className="w-[18px] h-[18px]" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              id="mobile-theme-toggle-btn"
              onClick={toggleTheme}
              aria-label={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
              title={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
              className="inline-flex items-center justify-center w-10 h-10 rounded-md text-zinc-400 hover:bg-[#18181b] hover:text-zinc-100 transition-colors"
            >
              {isLight ? (
                <Moon className="w-[18px] h-[18px]" strokeWidth={1.6} />
              ) : (
                <Sun className="w-[18px] h-[18px]" strokeWidth={1.6} />
              )}
            </button>
          </div>
        </header>

        {/* Cold-Start Wake-Up Banner */}
        <ServerWakeupBanner />

        {/* Main Workspace Content */}
        <main className="flex-1 pb-24 md:pb-10 print:p-0 min-w-0">
          <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 print:max-w-none print:p-0">
            <Suspense
              fallback={
                <div className="space-y-5" aria-busy="true" aria-label="Loading module">
                  <div className="space-y-2 pb-4 border-b border-[#27272a] animate-pulse">
                    <div className="h-3 w-24 rounded bg-zinc-800/70" />
                    <div className="h-7 w-48 rounded bg-zinc-800" />
                    <div className="h-3.5 w-72 max-w-full rounded bg-zinc-800/60" />
                  </div>
                  <KpiGridSkeleton count={4} />
                  <ListSkeleton count={4} />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      {/* Mobile Bottom 5-Tab Navigation Bar (< md) */}
      <nav
        aria-label="Mobile navigation"
        className="no-print md:hidden fixed bottom-0 inset-x-0 z-20 bg-[#09090b] border-t border-[#27272a] pb-safe"
      >
        <div className="grid grid-cols-5 px-1 pt-1">
          {MOBILE_NAV_ITEMS.map(({ to, shortLabel, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-md text-[10px] font-medium transition-colors min-h-[50px] ${
                  isActive ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <div
                    className={`px-2 py-1 rounded-md transition-colors ${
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

      {/* Global Command Palette */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        isAdmin={isAdmin}
        canManageSettings={canManageSettings}
        canManageSales={canManageSales}
        canManageInventory={canManageInventory}
        canManagePurchases={canManagePurchases}
        canManageExpenses={canManageExpenses}
        canManageAccounting={canManageAccounting}
        canManageHr={canManageHr}
        canManageMrp={canManageMrp}
        isViewer={isViewer}
      />
    </div>
  );
}
