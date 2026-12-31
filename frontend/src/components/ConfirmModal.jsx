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
            className="fixed inset-0 bg-black/75"
            onClick={() => handleClose(false)}
          />
          <div className="relative z-10 w-full sm:max-w-md rounded-t-lg sm:rounded-lg bg-[#111113] border border-[#27272a] shadow-overlay p-5 pb-safe space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-md border flex items-center justify-center shrink-0 ${
                  dialog.variant === "danger"
                    ? "bg-rose-500/10 border-rose-500/20 text-rose-400"
                    : "bg-[#18181b] border-[#27272a] text-zinc-200"
                }`}
              >
                {dialog.variant === "danger" ? (
                  <AlertTriangle className="w-4 h-4" strokeWidth={1.6} />
                ) : (
                  <HelpCircle className="w-4 h-4" strokeWidth={1.6} />
                )}
              </div>
              <div className="min-w-0">
                <h3
                  id="confirm-dialog-title"
                  className="text-sm font-semibold text-zinc-100 leading-snug"
                >
                  {dialog.title}
                </h3>
                {dialog.message && (
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    {dialog.message}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-[#27272a]">
              <button
                type="button"
                onClick={() => handleClose(false)}
                className="btn-secondary min-h-[40px]"
              >
                {dialog.cancelLabel}
              </button>
              <button
                type="button"
                onClick={() => handleClose(true)}
                className={
                  dialog.variant === "danger"
                    ? "inline-flex items-center justify-center gap-2 rounded-md bg-rose-500 hover:bg-rose-400 px-3.5 py-2 min-h-[40px] text-sm font-medium text-white transition-colors"
                    : "btn-primary min-h-[40px]"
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
