import { Link } from "react-router-dom";
import { ArrowUpRight, ShieldAlert } from "lucide-react";

export function UpgradePromptBanner({ title, message, ctaLabel = "View Plans" }) {
  return (
    <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
      <div className="flex items-start gap-2.5 min-w-0">
        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" strokeWidth={1.6} />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-zinc-100">{title || "Plan limit reached"}</div>
          <p className="text-xs text-zinc-300 mt-0.5">
            {message || "Upgrade your workspace plan to unlock higher quotas and enterprise automation."}
          </p>
        </div>
      </div>
      <Link
        to="/billing"
        className="btn-primary text-xs py-1.5 px-3 shrink-0 inline-flex items-center justify-center gap-1"
      >
        <span>{ctaLabel}</span>
        <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.6} />
      </Link>
    </div>
  );
}
