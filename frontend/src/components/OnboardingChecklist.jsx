import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, Circle, Sparkles, X } from "lucide-react";

export function OnboardingChecklist({
  company,
  productsCount = 0,
  customersCount = 0,
  invoicesCount = 0,
}) {
  const storageKey = `zova_onboarding_dismissed_${company?.id || "default"}`;
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(storageKey) === "1");
    } catch {
      setDismissed(false);
    }
  }, [storageKey]);

  const step1Done = Boolean(
    company?.gstin ||
      company?.bank_name ||
      company?.bank_iban ||
      company?.logo_url
  );
  const step2Done = productsCount > 0 && customersCount > 0;
  const step3Done = invoicesCount > 0;

  const steps = [
    {
      id: "setup-company",
      done: step1Done,
      title: "Configure Company Tax & Branding",
      description:
        "Add your Tax ID, invoice logo, footer terms, or bank / IBAN-SWIFT details.",
      actions: [{ label: "Open Settings", to: "/settings" }],
    },
    {
      id: "setup-catalog",
      done: step2Done,
      title: "Add Your First Product & Customer",
      description: `Products: ${productsCount} • Customers: ${customersCount}`,
      actions: [
        ...(productsCount === 0
          ? [{ label: "Add Product", to: "/products?new=1" }]
          : []),
        ...(customersCount === 0
          ? [{ label: "Add Customer", to: "/customers?new=1" }]
          : []),
      ],
    },
    {
      id: "setup-invoice",
      done: step3Done,
      title: "Create Your First Tax Invoice",
      description:
        "Issue a GST, VAT, or Sales Tax invoice and export a clean A4 PDF.",
      actions: [{ label: "New Invoice", to: "/invoices?new=1" }],
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const allDone = completedCount === steps.length;

  if (dismissed || allDone) return null;

  const progressPct = Math.round((completedCount / steps.length) * 100);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // ignore storage errors
    }
  };

  return (
    <section
      aria-label="Workspace setup checklist"
      className="surface-panel p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
            <Sparkles className="w-4 h-4" strokeWidth={1.6} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">
                Get started with ZOVA ERP
              </h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#18181b] border border-[#27272a] font-mono text-[11px] font-medium text-zinc-300 tabular-nums">
                {completedCount}/{steps.length} complete
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Complete these three quick steps to start issuing tax-compliant invoices.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          id="dismiss-onboarding-btn"
          aria-label="Dismiss setup checklist"
          title="Dismiss checklist"
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-[#18181b] transition-colors shrink-0"
        >
          <X className="w-4 h-4" strokeWidth={1.6} />
        </button>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-1.5 rounded-md bg-[#18181b] border border-[#27272a] overflow-hidden">
        <div
          className="h-full bg-emerald-500 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Steps */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {steps.map((step, idx) => (
          <div
            key={step.id}
            className={`rounded-md border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
              step.done
                ? "bg-[#141417] border-[#27272a] opacity-75"
                : "bg-[#18181b] border-[#27272a]"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {step.done ? (
                <CheckCircle2
                  className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                  strokeWidth={1.8}
                />
              ) : (
                <Circle
                  className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5"
                  strokeWidth={1.6}
                />
              )}
              <div className="min-w-0">
                <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                  Step {idx + 1}
                </div>
                <div
                  className={`text-xs font-semibold mt-0.5 ${
                    step.done ? "line-through text-zinc-400" : "text-zinc-100"
                  }`}
                >
                  {step.title}
                </div>
                <p className="text-[11px] text-zinc-400 mt-1 leading-snug">
                  {step.description}
                </p>
              </div>
            </div>

            {!step.done && step.actions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {step.actions.map((act) => (
                  <Link
                    key={act.to}
                    to={act.to}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#111113] hover:bg-[#27272a] border border-[#27272a] text-[11px] font-medium text-zinc-200 transition-colors min-h-[32px]"
                  >
                    <span>{act.label}</span>
                    <ArrowRight className="w-3 h-3 text-zinc-400" strokeWidth={1.6} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
