import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpen,
  CreditCard,
  FileText,
  LayoutDashboard,
  Package,
  Receipt,
  Search,
  Settings,
  ShoppingBag,
  Target,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";

const ERP_APPS = [
  {
    id: "dashboard",
    name: "Dashboard",
    description: "Revenue, tax summary & monthly charts",
    to: "/dashboard",
    icon: LayoutDashboard,
    category: "Overview",
  },
  {
    id: "pos",
    name: "Point of Sale",
    description: "Counter billing, split payments & receipts",
    to: "/pos",
    icon: CreditCard,
    category: "Revenue",
  },
  {
    id: "sales",
    name: "Sales",
    description: "Quotations, tax invoices & payments",
    to: "/invoices",
    icon: FileText,
    category: "Revenue",
  },
  {
    id: "crm",
    name: "CRM",
    description: "Leads pipeline & customer conversion",
    to: "/leads",
    icon: Target,
    category: "Revenue",
  },
  {
    id: "customers",
    name: "Customers",
    description: "Client directory & tax details",
    to: "/customers",
    icon: Users,
    category: "Revenue",
  },
  {
    id: "purchase",
    name: "Purchase",
    description: "Purchase bills & suppliers",
    to: "/purchases",
    icon: ShoppingBag,
    category: "Operations",
  },
  {
    id: "inventory",
    name: "Inventory",
    description: "Products, stock levels & audit trail",
    to: "/products",
    icon: Package,
    category: "Operations",
  },
  {
    id: "ledger",
    name: "Ledger",
    description: "Partner statements, balances & ageing",
    to: "/ledger",
    icon: BookOpen,
    category: "Finance",
  },
  {
    id: "expenses",
    name: "Expenses",
    description: "Business expenses & categories",
    to: "/expenses",
    icon: Wallet,
    category: "Finance",
  },
  {
    id: "hr",
    name: "HR & Payroll",
    description: "Employees, attendance, leaves & payslips",
    to: "/hr",
    icon: Users,
    category: "People",
  },
  {
    id: "billing",
    name: "Billing",
    description: "Plans, usage quotas, Razorpay/Stripe & invoices",
    to: "/billing",
    icon: Receipt,
    category: "System",
  },
  {
    id: "settings",
    name: "Settings",
    description: "Localization, tax regime, team & access",
    to: "/settings",
    icon: Settings,
    category: "System",
  },
];

export function AppsPage() {
  const { company, subscription, planId, isViewer } = useAuth();
  const [query, setQuery] = useState("");

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ERP_APPS;
    return ERP_APPS.filter(
      (app) =>
        app.name.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.category.toLowerCase().includes(q)
    );
  }, [query]);

  return (
    <div className="max-w-5xl mx-auto space-y-6 py-2 sm:py-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pb-4 border-b border-[#27272a]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
              Apps
            </h1>
            {isViewer && (
              <span className="text-[10px] uppercase tracking-wider font-medium px-2 py-0.5 rounded-md bg-[#18181b] text-zinc-400 border border-[#27272a]">
                Read-only
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            {company?.name || "Workspace"}
            {(planId || subscription?.plan) && (
              <span className="text-zinc-500 capitalize">
                {" "}
                • {planId || subscription.plan} plan
              </span>
            )}
          </p>
        </div>

        <div className="text-xs font-mono tabular-nums text-zinc-500">
          {filteredApps.length} of {ERP_APPS.length} modules
        </div>
      </div>

      {/* Instant Search */}
      <div className="relative max-w-md">
        <Search
          className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          strokeWidth={1.6}
        />
        <input
          type="search"
          id="apps-search-input"
          autoComplete="off"
          placeholder="Search apps, modules, or actions..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="input-field pl-9 pr-9 rounded-md"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear app search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-zinc-500 hover:text-zinc-200 transition-colors"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
        )}
      </div>

      {/* App Grid */}
      {filteredApps.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <Search className="w-6 h-6 text-zinc-600 mx-auto" strokeWidth={1.6} />
          <div>
            <p className="text-sm font-medium text-zinc-200">No matching apps</p>
            <p className="text-xs text-zinc-500 mt-1">
              Try searching for Sales, Inventory, CRM, or Settings.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setQuery("")}
            className="btn-secondary min-h-[40px] text-xs mx-auto"
          >
            Clear search
          </button>
        </div>
      ) : (
        <div
          className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-3.5"
          role="list"
          aria-label="ERP Applications"
        >
          {filteredApps.map(({ id, name, description, to, icon: Icon }) => (
            <Link
              key={id}
              to={to}
              id={`app-card-${id}`}
              role="listitem"
              className="group relative flex flex-col justify-between min-h-[116px] sm:min-h-[128px] p-4 rounded-lg bg-[#111113] border border-[#27272a] hover:border-zinc-700 hover:bg-[#18181b] transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="w-9 h-9 rounded-md bg-[#18181b] group-hover:bg-[#111113] border border-[#27272a] flex items-center justify-center text-zinc-200 transition-colors shrink-0">
                  <Icon className="w-[18px] h-[18px]" strokeWidth={1.6} />
                </div>
                <ArrowUpRight
                  className="w-3.5 h-3.5 text-zinc-600 group-hover:text-zinc-300 transition-colors shrink-0 mt-0.5"
                  strokeWidth={1.6}
                />
              </div>

              <div className="mt-3.5 min-w-0">
                <h2 className="text-sm font-semibold text-zinc-100 tracking-tight truncate">
                  {name}
                </h2>
                <p className="text-[11px] sm:text-xs text-zinc-400 mt-1 line-clamp-2 leading-snug">
                  {description}
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
