import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Search, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import {
  ALL_MODULES,
  MODULE_GROUPS,
  getModuleAccessBadge,
} from "../constants/modules";

export function AppsPage() {
  const {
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
  } = useAuth();
  const [query, setQuery] = useState("");

  const perms = useMemo(
    () => ({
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
    }),
    [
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
    ]
  );

  const groupedApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MODULE_GROUPS.map((group) => {
      const items = group.modules.filter((mod) => {
        if (!q) return true;
        return (
          mod.label.toLowerCase().includes(q) ||
          mod.description.toLowerCase().includes(q) ||
          mod.keywords.toLowerCase().includes(q) ||
          group.label.toLowerCase().includes(q)
        );
      });
      return { ...group, modules: items };
    }).filter((group) => group.modules.length > 0);
  }, [query]);

  const visibleCount = useMemo(
    () => groupedApps.reduce((acc, group) => acc + group.modules.length, 0),
    [groupedApps]
  );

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
          {visibleCount} of {ALL_MODULES.length} modules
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
          placeholder="Search apps, modules, or workflows..."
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

      {/* Grouped App Grids */}
      {groupedApps.length === 0 ? (
        <div className="surface-panel p-10 text-center space-y-3">
          <Search className="w-6 h-6 text-zinc-600 mx-auto" strokeWidth={1.6} />
          <div>
            <p className="text-sm font-medium text-zinc-200">No matching apps</p>
            <p className="text-xs text-zinc-500 mt-1">
              Try searching for Sales, Inventory, CRM, Payroll, or Billing.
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
        <div className="space-y-6">
          {groupedApps.map((group) => (
            <section key={group.id} className="space-y-2.5" aria-label={group.label}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  {group.label}
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-zinc-600">
                  {group.modules.length}
                </span>
              </div>

              <div
                className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-3.5"
                role="list"
                aria-label={`${group.label} modules`}
              >
                {group.modules.map(({ id, label, description, to, icon: Icon, access }) => {
                  const accessBadge = getModuleAccessBadge(access, perms);
                  return (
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
                        <div className="flex items-center gap-1.5 shrink-0">
                          {accessBadge && (
                            <span className="text-[9px] uppercase tracking-wider font-medium px-1.5 py-0.5 rounded bg-[#18181b] text-zinc-400 border border-[#27272a]">
                              {accessBadge}
                            </span>
                          )}
                          <ArrowUpRight
                            className="w-3.5 h-3.5 text-zinc-600 group-hover:text-zinc-300 transition-colors mt-0.5"
                            strokeWidth={1.6}
                          />
                        </div>
                      </div>

                      <div className="mt-3.5 min-w-0">
                        <h3 className="text-sm font-semibold text-zinc-100 tracking-tight truncate">
                          {label}
                        </h3>
                        <p className="text-[11px] sm:text-xs text-zinc-400 mt-1 line-clamp-2 leading-snug">
                          {description}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
