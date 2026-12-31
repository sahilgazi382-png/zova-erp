import { createContext, useCallback, useContext, useState } from "react";
import { AlertTriangle, HelpCircle } from "lucide-react";

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [dialog, setDialog] = useState(null);

  const confirm = useCallback((options) => {
    return new Promise((resolve) => {
      setDialog({
        title: options.title || "Are you sure?",
        message: options.message || "",
        confirmLabel: options.confirmLabel || "Confirm",
        cancelLabel: options.cancelLabel || "Cancel",
        variant: options.variant || "danger",
        resolve,
      });
    });
  }, []);

  const handleClose = (result) => {
    if (dialog?.resolve) dialog.resolve(result);
    setDialog(null);
  };

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}
      {dialog && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
        >
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => handleClose(false)}
          />
          <div className="relative z-10 w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-obsidian-900/95 backdrop-blur-xl border border-slate-700/60 shadow-glass p-5 pb-safe space-y-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                  dialog.variant === "danger"
                    ? "bg-rose-500/15 border-rose-500/35 text-rose-300"
                    : "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
                }`}
              >
                {dialog.variant === "danger" ? (
                  <AlertTriangle className="w-5 h-5" />
                ) : (
                  <HelpCircle className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0">
                <h3
                  id="confirm-dialog-title"
                  className="text-base font-bold text-slate-50 leading-snug"
                >
                  {dialog.title}
                </h3>
                {dialog.message && (
                  <p className="text-sm text-slate-400 mt-1 leading-relaxed">
                    {dialog.message}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => handleClose(false)}
                className="btn-secondary min-h-[42px]"
              >
                {dialog.cancelLabel}
              </button>
              <button
                type="button"
                onClick={() => handleClose(true)}
                className={
                  dialog.variant === "danger"
                    ? "inline-flex items-center justify-center gap-2 rounded-xl bg-rose-500 hover:bg-rose-400 active:scale-[0.99] px-4 py-2.5 min-h-[42px] text-sm font-semibold text-obsidian-950 transition-all"
                    : "btn-primary min-h-[42px]"
                }
              >
                {dialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used inside ConfirmProvider");
  }
  return ctx.confirm;
}
