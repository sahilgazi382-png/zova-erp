import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CornerDownLeft, Moon, Search, Sun } from "lucide-react";
import { useTheme } from "../context/ThemeContext";
import {
  ALL_MODULES,
  COMMAND_QUICK_ACTIONS,
  MODULE_GROUPS,
  canPerformAccess,
  getModuleAccessBadge,
} from "../constants/modules";

const GROUP_ORDER = [
  "Quick Actions",
  ...MODULE_GROUPS.map((group) => group.label),
];

export function CommandPalette({
  open,
  onClose,
  isAdmin = true,
  canManageSettings,
  canManageSales,
  canManageInventory,
  canManagePurchases,
  canManageExpenses,
  canManageAccounting,
  canManageHr,
  canManageMrp,
  isViewer = false,
}) {
  const navigate = useNavigate();
  const { isLight, toggleTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const itemRefs = useRef([]);

  const perms = useMemo(
    () => ({
      isAdmin,
      canManageSettings: canManageSettings ?? isAdmin,
      canManageSales: canManageSales ?? isAdmin,
      canManageInventory: canManageInventory ?? isAdmin,
      canManagePurchases: canManagePurchases ?? isAdmin,
      canManageExpenses: canManageExpenses ?? isAdmin,
      canManageAccounting: canManageAccounting ?? isAdmin,
      canManageHr: canManageHr ?? isAdmin,
      canManageMrp: canManageMrp ?? isAdmin,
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

  const allItems = useMemo(() => {
    const themeAction = {
      id: "act-toggle-theme",
      group: "Quick Actions",
      label: isLight ? "Switch to Dark Mode" : "Switch to Light Mode",
      hint: isLight ? "Use the dark enterprise theme" : "Use the light enterprise theme",
      icon: isLight ? Moon : Sun,
      keywords: "theme appearance color light dark mode toggle",
      action: toggleTheme,
    };

    const allowedQuickActions = COMMAND_QUICK_ACTIONS.filter((item) =>
      canPerformAccess(item.access, perms)
    );

    const moduleNavItems = ALL_MODULES.map((mod) => ({
      id: `nav-${mod.id}`,
      group: mod.groupLabel,
      label: mod.label,
      hint: mod.description,
      to: mod.to,
      icon: mod.icon,
      keywords: mod.keywords,
      badge: getModuleAccessBadge(mod.access, perms),
    }));

    return [...allowedQuickActions, themeAction, ...moduleNavItems];
  }, [perms, isLight, toggleTheme]);

  const executeItem = (item) => {
    if (!item) return;
    if (typeof item.action === "function") {
      item.action();
    } else if (item.to) {
      navigate(item.to);
    }
    onClose();
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter((item) => {
      const haystack = `${item.label} ${item.hint} ${item.keywords} ${item.group}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [allItems, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(0);
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const node = itemRefs.current[activeIndex];
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((idx) => (filtered.length ? (idx + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((idx) =>
          filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === "Enter" && filtered[activeIndex]) {
        e.preventDefault();
        executeItem(filtered[activeIndex]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  let runningIndex = -1;
  const groups = GROUP_ORDER.map((groupName) => ({
    name: groupName,
    items: filtered.filter((i) => i.group === groupName),
  })).filter((g) => g.items.length > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] sm:pt-[15vh] px-3 sm:px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="fixed inset-0 bg-black/75"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-lg rounded-lg bg-[#111113] border border-[#27272a] shadow-overlay overflow-hidden">
        {/* Search Input */}
        <div className="flex items-center gap-2.5 px-3.5 py-3 border-b border-[#27272a]">
          <Search className="w-4 h-4 text-zinc-500 shrink-0" strokeWidth={1.6} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Search modules or quick actions..."
            aria-label="Search modules or quick actions"
            className="flex-1 bg-transparent text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] font-mono text-[10px] text-zinc-400">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div className="max-h-[55vh] overflow-y-auto p-1.5 space-y-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              No matching modules or actions for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.name} className="space-y-0.5">
                <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                  {group.name}
                </div>
                {group.items.map((item) => {
                  runningIndex += 1;
                  const idx = runningIndex;
                  const active = idx === activeIndex;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => executeItem(item)}
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 min-h-[42px] rounded-md text-left transition-colors ${
                        active
                          ? "bg-[#18181b] text-zinc-100"
                          : "text-zinc-300 hover:bg-[#18181b]/70"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-7 h-7 rounded-md border flex items-center justify-center shrink-0 ${
                            active
                              ? "bg-[#27272a] border-zinc-600 text-zinc-100"
                              : "bg-[#141417] border-[#27272a] text-zinc-400"
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" strokeWidth={1.6} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-medium leading-tight truncate">
                              {item.label}
                            </span>
                            {item.badge && (
                              <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-zinc-500 shrink-0">
                                {item.badge}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                            {item.hint}
                          </div>
                        </div>
                      </div>
                      {active && (
                        <CornerDownLeft
                          className="w-3.5 h-3.5 text-zinc-500 shrink-0"
                          strokeWidth={1.6}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div className="hidden sm:flex items-center justify-between gap-4 px-3.5 py-2 border-t border-[#27272a] bg-[#0e0e11] text-[11px] text-zinc-500">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded bg-[#18181b] border border-[#27272a] font-mono text-[10px]">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded bg-[#18181b] border border-[#27272a] font-mono text-[10px]">
                ↵
              </kbd>
              Open
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <kbd className="px-1 py-0.5 rounded bg-[#18181b] border border-[#27272a] font-mono text-[10px]">
              ⌘K
            </kbd>
            Toggle
          </span>
        </div>
      </div>
    </div>
  );
}
