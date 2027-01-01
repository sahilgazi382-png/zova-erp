import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Check,
  CreditCard,
  Download,
  FileText,
  Globe,
  Infinity as InfinityIcon,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { api, getCachedResponse } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmModal";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import { ListSkeleton } from "../components/Skeleton";
import { UpgradePromptBanner } from "../components/UpgradePromptBanner";
import { PrintableSubscriptionInvoice } from "../components/PrintableSubscriptionInvoice";
import { formatCurrency, formatDate } from "../utils/format";
import { downloadElementAsPdf, sanitizeFilename } from "../utils/pdfExport";

const USAGE_ITEMS = [
  { key: "users_used", limitKey: "max_users", label: "User Seats" },
  { key: "products_used", limitKey: "max_products", label: "Active Products" },
  { key: "invoices_this_month", limitKey: "max_invoices_per_month", label: "Invoices (This Month)" },
  { key: "warehouses_used", limitKey: "max_warehouses", label: "Warehouses" },
  { key: "pos_registers_used", limitKey: "max_pos_registers", label: "POS Registers" },
];

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(false);
      return;
    }
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(true), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function getStatusBadgeClass(status, cancelAtPeriodEnd) {
  if (cancelAtPeriodEnd) {
    return "bg-amber-500/10 text-amber-400 border-amber-500/20";
  }
  switch (status) {
    case "active":
      return "bg-emerald-500/10 text-emerald-400 border-emerald-500/20";
    case "trialing":
      return "bg-sky-500/10 text-sky-400 border-sky-500/20";
    case "past_due":
      return "bg-rose-500/10 text-rose-400 border-rose-500/20";
    default:
      return "bg-[#18181b] text-zinc-400 border-[#27272a]";
  }
}

export function BillingPage() {
  const { user, company, canManageSettings, refreshSubscription, refreshProfile } = useAuth();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();

  const cachedPlans = getCachedResponse("/billing/plans");
  const cachedSub = getCachedResponse("/billing/subscription");
  const cachedInvoices = getCachedResponse("/billing/invoices");

  const [plansData, setPlansData] = useState(cachedPlans || null);
  const [subscription, setSubscription] = useState(cachedSub || null);
  const [invoices, setInvoices] = useState(Array.isArray(cachedInvoices) ? cachedInvoices : []);
  const [loading, setLoading] = useState(!cachedSub && !cachedPlans);
  const [refreshing, setRefreshing] = useState(false);

  const defaultCurrency = company?.currency_code === "INR" ? "INR" : "USD";
  const [currency, setCurrency] = useState(defaultCurrency);
  const [cycle, setCycle] = useState("monthly");
  const [provider, setProvider] = useState(defaultCurrency === "INR" ? "razorpay" : "stripe");

  const [startingPlanId, setStartingPlanId] = useState("");
  const [pendingCheckout, setPendingCheckout] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [mutatingState, setMutatingState] = useState(false);

  const [printInvoice, setPrintInvoice] = useState(null);
  const [downloadingId, setDownloadingId] = useState("");
  const stripeReturnHandledRef = useRef(false);

  const dateFormat = company?.date_format || "DD/MM/YYYY";

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setRefreshing(true);
    } else if (!subscription && !plansData) {
      setLoading(true);
    }
    try {
      const [plansRes, subRes, invRes] = await Promise.all([
        api.getBillingPlans(),
        api.getBillingSubscription(),
        api.getBillingInvoices(),
      ]);
      if (plansRes) setPlansData(plansRes);
      if (subRes) setSubscription(subRes);
      setInvoices(Array.isArray(invRes) ? invRes : []);
    } catch (err) {
      showToast(err.message || "Could not load billing information", "error");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [plansData, showToast, subscription]);

  useEffect(() => {
    loadData({ silent: Boolean(cachedSub || cachedPlans) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync default gateway when user switches currency
  const handleCurrencyChange = (nextCurrency) => {
    setCurrency(nextCurrency);
    if (nextCurrency === "INR") {
      setProvider("razorpay");
    } else {
      setProvider("stripe");
    }
  };

  // Handle Stripe Checkout return URL (?session_id=...&plan=...)
  useEffect(() => {
    if (stripeReturnHandledRef.current) return;
    const sessionId = searchParams.get("session_id");
    const planParam = searchParams.get("plan");
    const cancelledParam = searchParams.get("cancelled");

    if (cancelledParam === "1") {
      stripeReturnHandledRef.current = true;
      showToast("Checkout was cancelled. Your current plan is unchanged.", "info");
      searchParams.delete("cancelled");
      setSearchParams(searchParams, { replace: true });
      return;
    }

    if (sessionId && planParam) {
      stripeReturnHandledRef.current = true;
      (async () => {
        setVerifying(true);
        try {
          await api.verifyBillingCheckout({
            checkout_id: sessionId,
            plan_id: planParam,
            billing_cycle: cycle,
            currency: "USD",
            provider: "stripe",
          });
          showToast(`Subscription upgraded to ${planParam.toUpperCase()}`, "success");
          await Promise.all([loadData({ silent: true }), refreshSubscription(), refreshProfile()]);
        } catch (err) {
          showToast(err.message || "Could not verify Stripe payment", "error");
        } finally {
          setVerifying(false);
          searchParams.delete("session_id");
          searchParams.delete("plan");
          setSearchParams(searchParams, { replace: true });
        }
      })();
    }
  }, [cycle, loadData, refreshProfile, refreshSubscription, searchParams, setSearchParams, showToast]);

  const plans = useMemo(() => (Array.isArray(plansData?.plans) ? plansData.plans : []), [plansData]);
  const gateways = plansData?.gateways || subscription?.gateways || {
    razorpay_configured: false,
    stripe_configured: false,
  };
  const activePlanId = subscription?.plan_id || "free";
  const activePlan = subscription?.plan || plans.find((p) => p.id === activePlanId) || null;
  const usage = subscription?.usage || {};
  const limits = activePlan?.limits || {};
  const anyLimitExceeded = subscription?.is_within_limits === false;

  const handleSelectPlan = async (plan) => {
    if (!canManageSettings) {
      showToast("Only workspace owners or admins can change the subscription plan.", "error");
      return;
    }
    if (plan.id === activePlanId && (plan.id === "free" || subscription?.billing_cycle === cycle)) {
      return;
    }
    setStartingPlanId(plan.id);
    try {
      const res = await api.createBillingCheckout({
        plan_id: plan.id,
        billing_cycle: cycle,
        currency,
        provider,
        success_url: `${window.location.origin}/billing?session_id={CHECKOUT_SESSION_ID}&plan=${plan.id}`,
        cancel_url: `${window.location.origin}/billing?cancelled=1`,
      });

      if (res.mode === "free") {
        showToast("Workspace switched to Free plan.", "success");
        await Promise.all([loadData({ silent: true }), refreshSubscription(), refreshProfile()]);
        return;
      }

      if (res.mode === "live" && res.provider === "stripe" && res.checkout_url) {
        window.location.href = res.checkout_url;
        return;
      }

      if (res.mode === "live" && res.provider === "razorpay" && res.razorpay_order) {
        const sdkLoaded = await loadRazorpayScript();
        if (sdkLoaded && window.Razorpay && res.razorpay_key_id) {
          const rzp = new window.Razorpay({
            key: res.razorpay_key_id,
            amount: res.amount_minor,
            currency: res.currency,
            name: "ZOVA ERP",
            description: `${plan.name} Plan (${cycle})`,
            order_id: res.razorpay_order.id,
            prefill: {
              name: user?.full_name || "",
              email: user?.email || "",
            },
            theme: { color: "#18181b" },
            handler: async (rzpResp) => {
              setVerifying(true);
              try {
                await api.verifyBillingCheckout({
                  checkout_id: rzpResp.razorpay_order_id || res.checkout_id,
                  payment_id: rzpResp.razorpay_payment_id,
                  signature: rzpResp.razorpay_signature,
                  plan_id: res.plan_id,
                  billing_cycle: res.billing_cycle,
                  currency: res.currency,
                  provider: "razorpay",
                });
                showToast(`Subscription upgraded to ${plan.name}`, "success");
                await Promise.all([loadData({ silent: true }), refreshSubscription(), refreshProfile()]);
              } catch (err) {
                showToast(err.message || "Payment verification failed", "error");
              } finally {
                setVerifying(false);
              }
            },
          });
          rzp.open();
          return;
        }
        showToast("Razorpay SDK could not be loaded. Check your network or try again.", "error");
        return;
      }

      // Sandbox demo mode confirmation modal
      setPendingCheckout({
        ...res,
        plan_name: plan.name,
      });
    } catch (err) {
      showToast(err.message || "Could not start checkout", "error");
    } finally {
      setStartingPlanId("");
    }
  };

  const handleConfirmSandboxCheckout = async () => {
    if (!pendingCheckout) return;
    setVerifying(true);
    try {
      await api.verifyBillingCheckout({
        checkout_id: pendingCheckout.checkout_id,
        plan_id: pendingCheckout.plan_id,
        billing_cycle: pendingCheckout.billing_cycle,
        currency: pendingCheckout.currency,
        provider: pendingCheckout.provider,
      });
      showToast(
        `${pendingCheckout.plan_name} (${pendingCheckout.billing_cycle}) activated in Sandbox mode.`,
        "success"
      );
      setPendingCheckout(null);
      await Promise.all([loadData({ silent: true }), refreshSubscription(), refreshProfile()]);
    } catch (err) {
      showToast(err.message || "Could not activate subscription", "error");
    } finally {
      setVerifying(false);
    }
  };

  const handleCancelSubscription = async (immediate) => {
    const ok = await confirm({
      title: immediate ? "Downgrade to Free immediately?" : "Cancel at period end?",
      message: immediate
        ? "Your workspace will switch to the Free plan right now. No data is deleted, but paid quotas will apply."
        : "Your current plan remains active until the end of the billing period, and auto-renewal will be disabled.",
      confirmLabel: immediate ? "Downgrade Now" : "Schedule Cancellation",
      danger: immediate,
    });
    if (!ok) return;

    setMutatingState(true);
    try {
      await api.cancelBillingSubscription({
        immediate,
        reason: immediate ? "Immediate downgrade requested by admin" : "Scheduled cancellation by admin",
      });
      showToast(
        immediate ? "Downgraded to Free plan." : "Auto-renewal paused until period end.",
        "success"
      );
      await Promise.all([loadData({ silent: true }), refreshSubscription(), refreshProfile()]);
    } catch (err) {
      showToast(err.message || "Could not cancel subscription", "error");
    } finally {
      setMutatingState(false);
    }
  };

  const handleResumeSubscription = async () => {
    setMutatingState(true);
    try {
      await api.resumeBillingSubscription();
      showToast("Auto-renewal resumed.", "success");
      await Promise.all([loadData({ silent: true }), refreshSubscription(), refreshProfile()]);
    } catch (err) {
      showToast(err.message || "Could not resume subscription", "error");
    } finally {
      setMutatingState(false);
    }
  };

  const handlePrintInvoice = (inv) => {
    setPrintInvoice(inv);
    window.setTimeout(() => {
      window.print();
    }, 120);
  };

  const handleDownloadPdf = async (inv) => {
    setPrintInvoice(inv);
    setDownloadingId(inv.id || inv.invoice_number);
    await new Promise((r) => window.setTimeout(r, 120));
    try {
      const sheet = document.getElementById("printable-sub-invoice-sheet");
      const filename = `${sanitizeFilename(inv.invoice_number, "subscription-invoice")}.pdf`;
      await downloadElementAsPdf(sheet, filename);
      showToast(`Downloaded ${filename}`, "success");
    } catch (err) {
      showToast(err.message || "PDF export failed", "error");
    } finally {
      setDownloadingId("");
    }
  };

  const moneySub = (amount, curr = currency) => formatCurrency(amount, curr);

  const anyGatewayLive = gateways.razorpay_configured || gateways.stripe_configured;

  return (
    <div className="space-y-6 pb-8">
      <PageHeader
        module="Billing"
        title="Subscription & Billing"
        subtitle="Manage your workspace plan, live usage quotas, payment gateways, and SaaS invoices."
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium uppercase tracking-wider bg-[#18181b] text-zinc-200 border border-[#27272a]">
              {activePlan?.name || activePlanId}
            </span>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium uppercase tracking-wider border ${
                anyGatewayLive
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                  : "bg-amber-500/10 text-amber-400 border-amber-500/20"
              }`}
            >
              {anyGatewayLive ? "Live Gateway" : "Sandbox Ready"}
            </span>
          </div>
        }
        actions={
          <button
            type="button"
            onClick={() => loadData({ silent: true })}
            disabled={refreshing}
            className="btn-secondary text-xs min-h-[40px] px-3 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} strokeWidth={1.6} />
            <span>Refresh</span>
          </button>
        }
      />

      {!canManageSettings && (
        <div className="surface-panel px-4 py-3 flex items-center gap-2.5 text-xs text-zinc-300">
          <ShieldCheck className="w-4 h-4 text-zinc-400 shrink-0" strokeWidth={1.6} />
          <span>
            You can view your workspace plan, usage, and invoices. Only Owners and Admins can upgrade, cancel, or manage billing.
          </span>
        </div>
      )}

      {anyLimitExceeded && (
        <UpgradePromptBanner
          title="One or more workspace quotas are above your current plan"
          message="Your existing data remains completely accessible. Upgrade below to restore full creation headroom."
          ctaLabel="Choose Plan"
        />
      )}

      {loading ? (
        <ListSkeleton count={4} />
      ) : (
        <>
          {/* Active Subscription Overview */}
          <section className="surface-panel p-5 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="space-y-1">
                <div className="text-[11px] uppercase tracking-wider font-medium text-zinc-500">
                  Current Subscription
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-semibold tracking-tight text-zinc-100">
                    {activePlan?.name || "Free"} Plan
                  </h2>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium uppercase tracking-wider border ${getStatusBadgeClass(
                      subscription?.status,
                      subscription?.cancel_at_period_end
                    )}`}
                  >
                    {subscription?.cancel_at_period_end
                      ? "Cancelling at period end"
                      : subscription?.status || "active"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  {activePlan?.tagline || "Core multi-tenant ERP access."}
                </p>
              </div>

              {canManageSettings && (
                <div className="flex flex-wrap items-center gap-2">
                  {subscription?.cancel_at_period_end ? (
                    <button
                      type="button"
                      onClick={handleResumeSubscription}
                      disabled={mutatingState}
                      className="btn-primary text-xs min-h-[40px] px-3 inline-flex items-center gap-1.5"
                    >
                      {mutatingState ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
                      )}
                      <span>Resume Auto-Renew</span>
                    </button>
                  ) : activePlanId !== "free" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCancelSubscription(false)}
                        disabled={mutatingState}
                        className="btn-secondary text-xs min-h-[40px] px-3 inline-flex items-center gap-1.5"
                      >
                        <XCircle className="w-3.5 h-3.5" strokeWidth={1.6} />
                        <span>Cancel at Period End</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCancelSubscription(true)}
                        disabled={mutatingState}
                        className="btn-secondary text-xs min-h-[40px] px-3 text-rose-400 hover:text-rose-300"
                      >
                        Downgrade to Free
                      </button>
                    </>
                  ) : null}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-[#27272a]">
              <div>
                <div className="text-[11px] text-zinc-500">Billing Cycle</div>
                <div className="text-sm font-medium text-zinc-200 capitalize mt-0.5">
                  {subscription?.billing_cycle || "monthly"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Currency</div>
                <div className="text-sm font-mono tabular-nums font-medium text-zinc-200 mt-0.5">
                  {subscription?.currency || "INR"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Provider</div>
                <div className="text-sm font-medium text-zinc-200 capitalize mt-0.5">
                  {subscription?.provider || "None (Free)"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Current Period</div>
                <div className="text-xs sm:text-sm font-mono tabular-nums font-medium text-zinc-200 mt-0.5">
                  {formatDate(subscription?.current_period_start, dateFormat)} –{" "}
                  {formatDate(subscription?.current_period_end, dateFormat)}
                </div>
              </div>
            </div>
          </section>

          {/* Live Usage Metering */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
                Live Usage & Quotas
              </h2>
              <span className="text-xs text-zinc-500">Updated in real time</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {USAGE_ITEMS.map(({ key, limitKey, label }) => {
                const used = Number(usage[key] || 0);
                const cap = Number(limits[limitKey] ?? -1);
                const unlimited = cap < 0;
                const pct = unlimited ? 0 : Math.min(100, Math.round((used / Math.max(1, cap)) * 100));
                const over = !unlimited && used > cap;
                const warn = !unlimited && !over && pct >= 80;

                return (
                  <div key={key} className="surface-panel p-4 space-y-2.5">
                    <div className="text-xs text-zinc-400 font-medium">{label}</div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xl font-semibold font-mono tabular-nums text-zinc-100">
                        {used}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-zinc-500 inline-flex items-center gap-1">
                        / {unlimited ? <InfinityIcon className="w-3.5 h-3.5" strokeWidth={1.6} /> : cap}
                      </span>
                    </div>
                    {unlimited ? (
                      <div className="text-[11px] text-emerald-400/90 font-medium">Unlimited</div>
                    ) : (
                      <div className="h-1.5 w-full rounded-full bg-[#18181b] overflow-hidden border border-[#27272a]">
                        <div
                          className={`h-full transition-all ${
                            over ? "bg-rose-500" : warn ? "bg-amber-400" : "bg-emerald-500"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Plans & Checkout */}
          <section className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
                  Choose a Plan
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Annual billing saves ~20%. INR plans include 18% GST; USD plans are 0% export.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Currency Toggle */}
                <div className="inline-flex rounded-md border border-[#27272a] bg-[#111113] p-0.5">
                  {["INR", "USD"].map((curr) => (
                    <button
                      key={curr}
                      type="button"
                      onClick={() => handleCurrencyChange(curr)}
                      className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-sm transition-colors ${
                        currency === curr
                          ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                          : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                      }`}
                    >
                      {curr === "INR" ? "INR ₹" : "USD $"}
                    </button>
                  ))}
                </div>

                {/* Cycle Toggle */}
                <div className="inline-flex rounded-md border border-[#27272a] bg-[#111113] p-0.5">
                  <button
                    type="button"
                    onClick={() => setCycle("monthly")}
                    className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-sm transition-colors ${
                      cycle === "monthly"
                        ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                        : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setCycle("annual")}
                    className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-sm transition-colors inline-flex items-center gap-1.5 ${
                      cycle === "annual"
                        ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                        : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    <span>Annual</span>
                    <span className="text-[10px] font-medium text-emerald-400">-20%</span>
                  </button>
                </div>

                {/* Gateway Toggle */}
                <div className="inline-flex rounded-md border border-[#27272a] bg-[#111113] p-0.5">
                  <button
                    type="button"
                    onClick={() => setProvider("razorpay")}
                    className={`px-2.5 py-1.5 min-h-[34px] text-xs font-medium rounded-sm transition-colors inline-flex items-center gap-1.5 ${
                      provider === "razorpay"
                        ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                        : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    <CreditCard className="w-3.5 h-3.5" strokeWidth={1.6} />
                    <span>Razorpay</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setProvider("stripe")}
                    className={`px-2.5 py-1.5 min-h-[34px] text-xs font-medium rounded-sm transition-colors inline-flex items-center gap-1.5 ${
                      provider === "stripe"
                        ? "bg-[#18181b] text-zinc-100 border border-[#27272a]"
                        : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" strokeWidth={1.6} />
                    <span>Stripe</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Gateway readiness indicator */}
            <div className="surface-panel px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      gateways.razorpay_configured ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                  <span>
                    Razorpay (INR/India):{" "}
                    <strong className="text-zinc-200 font-medium">
                      {gateways.razorpay_configured ? "Live" : "Sandbox Ready"}
                    </strong>
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      gateways.stripe_configured ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                  <span>
                    Stripe (Global):{" "}
                    <strong className="text-zinc-200 font-medium">
                      {gateways.stripe_configured ? "Live" : "Sandbox Ready"}
                    </strong>
                  </span>
                </span>
              </div>
              {!anyGatewayLive && (
                <span className="text-[11px] text-amber-400">
                  Demo activations issue real invoices in Sandbox mode without charging a card.
                </span>
              )}
            </div>

            {/* Plan Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {plans.map((plan) => {
                const price = Number(plan.pricing?.[currency]?.[cycle] || 0);
                const isCurrent =
                  plan.id === activePlanId &&
                  (plan.id === "free" || subscription?.billing_cycle === cycle);
                const isPopular = Boolean(plan.popular);
                const isBusy = startingPlanId === plan.id;

                return (
                  <div
                    key={plan.id}
                    className={`surface-panel p-5 flex flex-col justify-between gap-5 ${
                      isPopular ? "border-zinc-600" : ""
                    }`}
                  >
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold tracking-tight text-zinc-100">
                            {plan.name}
                          </h3>
                          <p className="text-xs text-zinc-400 mt-1">{plan.tagline}</p>
                        </div>
                        {isCurrent ? (
                          <span className="text-[10px] font-medium uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
                            Current
                          </span>
                        ) : isPopular ? (
                          <span className="text-[10px] font-medium uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#18181b] text-zinc-200 border border-zinc-600 shrink-0">
                            Recommended
                          </span>
                        ) : null}
                      </div>

                      <div className="pb-4 border-b border-[#27272a]">
                        <div className="flex items-baseline gap-1">
                          <span className="text-3xl font-semibold tracking-tight font-mono tabular-nums text-zinc-100">
                            {moneySub(price, currency)}
                          </span>
                          <span className="text-xs text-zinc-500">
                            / {cycle === "annual" ? "year" : "month"}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500 mt-1">
                          {price === 0
                            ? "Free forever, no card required"
                            : currency === "INR"
                            ? "+ 18% GST at checkout"
                            : "0% export tax for international billing"}
                        </p>
                      </div>

                      <ul className="space-y-2.5 text-xs text-zinc-300">
                        {(plan.highlights || []).map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <Check
                              className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5"
                              strokeWidth={1.8}
                            />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      disabled={isCurrent || !canManageSettings || isBusy || verifying}
                      onClick={() => handleSelectPlan(plan)}
                      className={`w-full min-h-[40px] text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                        isCurrent
                          ? "btn-secondary opacity-60 cursor-default"
                          : isPopular
                          ? "btn-primary"
                          : "btn-secondary"
                      }`}
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
                          <span>Preparing...</span>
                        </>
                      ) : isCurrent ? (
                        <span>Current Plan</span>
                      ) : plan.id === "free" ? (
                        <span>Switch to Free</span>
                      ) : (
                        <span>
                          {activePlanId === "business" && plan.id === "pro"
                            ? "Switch to Pro"
                            : `Upgrade to ${plan.name}`}
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Billing History & Printable Invoices */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
                Billing History & SaaS Invoices
              </h2>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {invoices.length} invoice{invoices.length === 1 ? "" : "s"}
              </span>
            </div>

            {invoices.length === 0 ? (
              <div className="surface-panel p-8 text-center space-y-2">
                <FileText className="w-6 h-6 text-zinc-600 mx-auto" strokeWidth={1.6} />
                <p className="text-sm font-medium text-zinc-200">No subscription invoices yet</p>
                <p className="text-xs text-zinc-500">
                  Invoices are generated automatically whenever you activate or renew a plan.
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block table-shell overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <thead className="table-head">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Invoice #</th>
                        <th className="py-2.5 px-4 font-medium">Plan</th>
                        <th className="py-2.5 px-4 font-medium">Cycle</th>
                        <th className="py-2.5 px-4 font-medium">Period</th>
                        <th className="py-2.5 px-4 font-medium">Gateway</th>
                        <th className="py-2.5 px-4 font-medium text-right">Total</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
                        <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#27272a]">
                      {invoices.map((inv) => {
                        const rowKey = inv.id || inv.invoice_number;
                        const isDownloading = downloadingId === rowKey;
                        return (
                          <tr key={rowKey} className="table-row">
                            <td className="py-3 px-4 font-mono tabular-nums font-medium text-zinc-100">
                              {inv.invoice_number}
                            </td>
                            <td className="py-3 px-4 text-zinc-200 font-medium">
                              {inv.plan_name || String(inv.plan_id || "").toUpperCase()}
                            </td>
                            <td className="py-3 px-4 capitalize text-zinc-400">
                              {inv.billing_cycle}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                              {formatDate(inv.period_start, dateFormat)} →{" "}
                              {formatDate(inv.period_end, dateFormat)}
                            </td>
                            <td className="py-3 px-4 text-zinc-400 capitalize">
                              {inv.provider || "—"}{" "}
                              <span className="text-[10px] text-zinc-500">
                                ({inv.mode === "sandbox_demo" ? "Sandbox" : inv.mode === "free" ? "Free" : "Live"})
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-zinc-100 whitespace-nowrap">
                              {formatCurrency(inv.grand_total, inv.currency || "INR")}
                            </td>
                            <td className="py-3 px-4">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                {inv.status || "paid"}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handlePrintInvoice(inv)}
                                  className="btn-secondary text-[11px] px-2.5 py-1.5 inline-flex items-center gap-1"
                                  title="Print A4 invoice"
                                >
                                  <Printer className="w-3.5 h-3.5" strokeWidth={1.6} />
                                  <span>Print</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadPdf(inv)}
                                  disabled={isDownloading}
                                  className="btn-secondary text-[11px] px-2.5 py-1.5 inline-flex items-center gap-1"
                                  title="Download PDF"
                                >
                                  {isDownloading ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                                  )}
                                  <span>PDF</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden space-y-2.5">
                  {invoices.map((inv) => {
                    const rowKey = inv.id || inv.invoice_number;
                    const isDownloading = downloadingId === rowKey;
                    return (
                      <div key={rowKey} className="surface-panel p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono tabular-nums text-xs font-semibold text-zinc-100">
                              {inv.invoice_number}
                            </div>
                            <div className="text-xs text-zinc-400 mt-0.5 capitalize">
                              {inv.plan_name || inv.plan_id} · {inv.billing_cycle}
                            </div>
                          </div>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            {inv.status || "paid"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-xs text-zinc-400">
                          <span className="font-mono tabular-nums">
                            {formatDate(inv.period_start, dateFormat)} →{" "}
                            {formatDate(inv.period_end, dateFormat)}
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-zinc-100">
                            {formatCurrency(inv.grand_total, inv.currency || "INR")}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 pt-2 border-t border-[#27272a]">
                          <button
                            type="button"
                            onClick={() => handlePrintInvoice(inv)}
                            className="btn-secondary flex-1 min-h-[40px] text-xs inline-flex items-center justify-center gap-1.5"
                          >
                            <Printer className="w-3.5 h-3.5" strokeWidth={1.6} />
                            <span>Print</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadPdf(inv)}
                            disabled={isDownloading}
                            className="btn-secondary flex-1 min-h-[40px] text-xs inline-flex items-center justify-center gap-1.5"
                          >
                            {isDownloading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
                            ) : (
                              <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                            )}
                            <span>Download PDF</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* Sandbox Checkout Confirm Modal */}
      <Modal
        open={Boolean(pendingCheckout)}
        onClose={() => !verifying && setPendingCheckout(null)}
        title={`Confirm ${pendingCheckout?.plan_name || ""} Plan`}
        subtitle="Sandbox Demo Checkout — no real card or bank account will be charged."
        size="sm"
      >
        {pendingCheckout && (
          <div className="space-y-4">
            <div className="rounded-md bg-amber-500/10 border border-amber-500/20 px-3 py-2.5 text-xs text-amber-300">
              Gateway keys for <span className="capitalize font-medium">{pendingCheckout.provider}</span> are not configured in this environment. Confirming activates the plan in <strong>Sandbox mode</strong> and generates a valid SaaS invoice.
            </div>

            <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3.5 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-zinc-400">Plan & Cycle</span>
                <span className="text-zinc-100 font-medium capitalize">
                  {pendingCheckout.plan_name} ({pendingCheckout.billing_cycle})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Gateway</span>
                <span className="text-zinc-200 capitalize">{pendingCheckout.provider}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-[#27272a]">
                <span className="text-zinc-400">Subtotal</span>
                <span className="font-mono tabular-nums text-zinc-200">
                  {formatCurrency(pendingCheckout.subtotal, pendingCheckout.currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">
                  Tax ({pendingCheckout.tax_rate || 0}%{pendingCheckout.currency === "INR" ? " GST" : ""})
                </span>
                <span className="font-mono tabular-nums text-zinc-200">
                  {formatCurrency(pendingCheckout.tax_amount, pendingCheckout.currency)}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-[#27272a] text-sm font-semibold">
                <span className="text-zinc-100">Total Due</span>
                <span className="font-mono tabular-nums text-zinc-100">
                  {formatCurrency(pendingCheckout.grand_total, pendingCheckout.currency)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingCheckout(null)}
                disabled={verifying}
                className="btn-secondary min-h-[40px] text-xs px-4"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSandboxCheckout}
                disabled={verifying}
                className="btn-primary min-h-[40px] text-xs px-4 inline-flex items-center gap-1.5"
              >
                {verifying ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
                    <span>Activating...</span>
                  </>
                ) : (
                  <span>Confirm & Activate Plan</span>
                )}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Pure-white A4 Printable Invoice Portal */}
      <PrintableSubscriptionInvoice invoice={printInvoice} company={company} />
    </div>
  );
}
