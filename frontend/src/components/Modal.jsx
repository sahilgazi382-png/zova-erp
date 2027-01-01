import { useEffect } from "react";
import { X } from "lucide-react";

export function Modal({ open, onClose, title, subtitle, size = "md", children }) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    document.addEventListener("keydown", handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const widthClass =
    size === "xl"
      ? "sm:max-w-3xl"
      : size === "lg"
      ? "sm:max-w-2xl"
      : "sm:max-w-lg";

  return (
    <div
      className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="fixed inset-0 bg-black/75 transition-opacity"
        onClick={onClose}
      />
      <div
        className={`relative z-10 w-full ${widthClass} max-h-[92dvh] flex flex-col rounded-t-xl sm:rounded-lg bg-[#111113] border border-[#27272a] shadow-overlay overflow-hidden`}
      >
        {/* Subtle mobile sheet grab indicator */}
        <div className="sm:hidden flex justify-center pt-2 bg-[#141417] shrink-0" aria-hidden="true">
          <div className="w-9 h-1 rounded-full bg-zinc-700/80" />
        </div>
        <div className="flex items-start justify-between gap-4 px-4 sm:px-5 py-3 sm:py-3.5 bg-[#141417] border-b border-[#27272a] shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-zinc-100 tracking-tight truncate">{title}</h2>
            {subtitle && <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-[#27272a] transition-colors shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 pb-safe">{children}</div>
      </div>
    </div>
  );
}
