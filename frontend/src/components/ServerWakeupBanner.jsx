import { useEffect, useState } from "react";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import { clearServerError, subscribeServerError, subscribeServerWakeup } from "../api";

export function ServerWakeupBanner() {
  const [isSlow, setIsSlow] = useState(false);
  const [serverError, setServerError] = useState("");

  useEffect(() => {
    const unsubSlow = subscribeServerWakeup(setIsSlow);
    const unsubErr = subscribeServerError(setServerError);
    return () => {
      unsubSlow();
      unsubErr();
    };
  }, []);

  if (!isSlow && !serverError) return null;

  const handleRetry = () => {
    clearServerError();
    window.dispatchEvent(new CustomEvent("zova:retry"));
  };

  if (isSlow) {
    return (
      <div
        role="status"
        aria-live="polite"
        id="server-wakeup-banner"
        className="no-print border-b border-amber-500/25 bg-amber-500/10"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-300 min-w-0">
            <Loader2
              className="w-3.5 h-3.5 animate-spin shrink-0 text-amber-400"
              strokeWidth={1.8}
            />
            <span className="leading-snug">
              Server is waking up (usually 20–40s on first load). Cached data stays visible
              while we sync.
            </span>
          </div>

          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center justify-center gap-1.5 self-start sm:self-auto px-2.5 py-1 min-h-[28px] rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] text-[11px] font-medium text-zinc-200 transition-colors shrink-0"
          >
            <RefreshCw className="w-3 h-3" strokeWidth={1.6} />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      id="server-error-banner"
      className="no-print border-b border-rose-500/25 bg-rose-500/10"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-rose-300 min-w-0">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-400" strokeWidth={1.8} />
          <span className="leading-snug truncate">{serverError}</span>
        </div>

        <button
          type="button"
          onClick={handleRetry}
          className="inline-flex items-center justify-center gap-1.5 self-start sm:self-auto px-2.5 py-1 min-h-[28px] rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] text-[11px] font-medium text-zinc-200 transition-colors shrink-0"
        >
          <RefreshCw className="w-3 h-3" strokeWidth={1.6} />
          <span>Retry</span>
        </button>
      </div>
    </div>
  );
}
