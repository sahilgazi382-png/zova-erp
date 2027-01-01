import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

export function PageHeader({
  module,
  title,
  subtitle,
  badge = null,
  actions = null,
}) {
  return (
    <div className="space-y-2 pb-4 border-b border-[#27272a]">
      <nav
        aria-label="Breadcrumb"
        className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-500"
      >
        <Link
          to="/apps"
          className="hover:text-zinc-200 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-500 rounded px-0.5"
        >
          Apps
        </Link>
        <ChevronRight className="w-3 h-3 text-zinc-600 shrink-0" strokeWidth={1.6} />
        <span className="text-zinc-300 truncate">{module || title}</span>
      </nav>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
              {title}
            </h1>
            {badge}
          </div>
          {subtitle && (
            <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">{subtitle}</p>
          )}
        </div>

        {actions && (
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
