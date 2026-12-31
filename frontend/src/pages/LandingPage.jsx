import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Check,
  FileSpreadsheet,
  FileText,
  Moon,
  Package,
  ShieldCheck,
  ShoppingBag,
  Sun,
  Wallet,
} from "lucide-react";
import { useTheme } from "../context/ThemeContext";

const FEATURES = [
  {
    title: "Global Tax Invoicing & A4 PDF",
    description:
      "Support GST, VAT, Sales Tax, or tax-free invoicing across 8 currencies with branded A4 PDF prints, bank details, and IBAN/SWIFT headers.",
    icon: FileText,
  },
  {
    title: "Inventory & Tax Slabs",
    description:
      "Track stock levels with unique SKUs, product/tax codes, audit-logged stock movements, and low-stock thresholds.",
    icon: Package,
  },
  {
    title: "Purchase Bills & Auto Stock-In",
    description:
      "Record supplier bills with input tax credit calculations and automatically increment stock when goods are received.",
    icon: ShoppingBag,
  },
  {
    title: "Quotations to 1-Tap Invoice",
    description:
      "Create estimates with validity dates and convert approved quotes straight into sales invoices without re-typing.",
    icon: FileSpreadsheet,
  },
  {
    title: "Payments, Expenses & Reports",
    description:
      "Log bank transfers, IBAN/SWIFT wires, cards, cash, or digital payments, record overheads, monitor net profit, and export tax-compliant reports.",
    icon: Wallet,
  },
  {
    title: "Multi-Tenant Team Roles",
    description:
      "Strict row-level tenant isolation per workspace. Assign owner, admin, accountant, sales, inventory, or viewer roles with full audit logs.",
    icon: ShieldCheck,
  },
];

const PLANS = [
  {
    name: "Free Trial",
    priceINR: "₹0",
    priceUSD: "$0",
    period: "/mo",
    tagline: "Everything required to start billing globally with GST, VAT, or Sales Tax.",
    cta: "Start Free Trial",
    highlighted: false,
    perks: [
      "Up to 5 team members",
      "Unlimited products, customers & suppliers",
      "GST, VAT & Sales Tax invoicing + A4 PDF",
      "Purchase bills & auto stock-in",
      "Quotations & payment ledger",
    ],
  },
  {
    name: "Pro",
    priceINR: "₹499",
    priceUSD: "$9",
    period: "/mo",
    tagline: "Built for growing wholesalers, retail shops & global SMEs.",
    cta: "Start Free, Upgrade Anytime",
    highlighted: true,
    badge: "Popular",
    perks: [
      "Up to 15 team members",
      "Tax-compliant sales CSV exports",
      "Output vs Input tax credit tracking",
      "Expense & net profit reporting",
      "Priority email & support",
    ],
  },
  {
    name: "Business",
    priceINR: "₹999",
    priceUSD: "$19",
    period: "/mo",
    tagline: "For multi-branch teams scaling operations worldwide.",
    cta: "Launch Business Workspace",
    highlighted: false,
    perks: [
      "Up to 50 team members",
      "Granular RBAC, API keys & audit logs",
      "Branded invoices, bank & IBAN/SWIFT details",
      "Full stock, payment & JSON backup history",
      "Multi-currency & tax regime controls",
    ],
  },
];

export function LandingPage() {
  const [billingCurrency, setBillingCurrency] = useState("INR");
  const { isLight, toggleTheme } = useTheme();
  return (
    <div className="min-h-screen flex flex-col bg-[#09090b] text-zinc-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-[#09090b]/95 border-b border-[#27272a]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <div className="w-7 h-7 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center font-semibold text-xs">
              Z
            </div>
            <span className="text-sm font-semibold tracking-tight text-zinc-100">
              ZOVA ERP
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-zinc-400">
            <a href="#features" className="hover:text-zinc-100 transition-colors">
              Features
            </a>
            <a href="#pricing" className="hover:text-zinc-100 transition-colors">
              Pricing
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              id="landing-theme-toggle-btn"
              onClick={toggleTheme}
              title={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
              aria-label={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
              className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] hover:border-zinc-700 text-zinc-400 hover:text-zinc-100 transition-colors"
            >
              {isLight ? (
                <Moon className="w-4 h-4" strokeWidth={1.6} />
              ) : (
                <Sun className="w-4 h-4" strokeWidth={1.6} />
              )}
            </button>
            <Link to="/login" className="btn-secondary py-1.5 px-3 min-h-[36px] text-xs">
              Sign In
            </Link>
            <Link to="/signup" className="btn-primary py-1.5 px-3 min-h-[36px] text-xs">
              <span className="hidden sm:inline">Start Free Trial</span>
              <span className="sm:hidden">Start Free</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-14 sm:pt-20 pb-14 sm:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#111113] border border-[#27272a] text-[11px] font-medium text-zinc-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                <span>Global ERP · Billing, Inventory &amp; Accounting</span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-zinc-50 leading-[1.1]">
                Financial operations software built for global businesses.
              </h1>

              <p className="text-sm sm:text-base text-zinc-400 leading-relaxed max-w-xl">
                Generate compliant GST, VAT, and sales tax invoices in any currency,
                automate stock-in from purchase bills, track payments, monitor net profit,
                and export audit-ready reports from one fast, isolated workspace.
              </p>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
                <Link
                  to="/signup"
                  id="hero-start-trial-btn"
                  className="btn-primary px-5 min-h-[42px]"
                >
                  <span>Start Free Trial</span>
                  <ArrowRight className="w-4 h-4" strokeWidth={1.6} />
                </Link>
                <Link
                  to="/login"
                  id="hero-sign-in-btn"
                  className="btn-secondary px-5 min-h-[42px]"
                >
                  Sign In to Workspace
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs text-zinc-500">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.6} />
                  No credit card required
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.6} />
                  Multi-currency &amp; tax ready
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.6} />
                  Row-level tenant isolation
                </span>
              </div>
            </div>

            {/* Clean Enterprise Invoice Preview */}
            <div className="lg:col-span-5">
              <div className="surface-panel overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3.5 bg-[#141417] border-b border-[#27272a]">
                  <div>
                    <div className="text-[11px] text-zinc-500 font-medium">
                      Multi-Currency Tax Invoice
                    </div>
                    <div className="font-mono text-sm font-medium text-zinc-100 tabular-nums mt-0.5">
                      INV-20261231-0042
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    Paid
                  </span>
                </div>

                <div className="p-5 space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3">
                      <div className="text-[11px] text-zinc-500">Net Profit</div>
                      <div className="font-mono text-base font-semibold text-zinc-100 mt-1 tabular-nums">
                        $14,820
                      </div>
                    </div>
                    <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3">
                      <div className="text-[11px] text-zinc-500">Tax Payable</div>
                      <div className="font-mono text-base font-semibold text-zinc-100 mt-1 tabular-nums">
                        $2,220
                      </div>
                    </div>
                  </div>

                  <div className="rounded-md border border-[#27272a] divide-y divide-[#27272a]/70 text-xs">
                    <div className="flex justify-between px-3 py-2 text-zinc-300">
                      <span>Taxable Subtotal</span>
                      <span className="font-mono tabular-nums">$10,000.00</span>
                    </div>
                    <div className="flex justify-between px-3 py-2 text-zinc-400">
                      <span>GST / VAT / Sales Tax (18%)</span>
                      <span className="font-mono tabular-nums">$1,800.00</span>
                    </div>
                    <div className="flex justify-between px-3 py-2 text-zinc-400">
                      <span>Settlement</span>
                      <span className="font-mono text-zinc-300">Bank / IBAN / SWIFT</span>
                    </div>
                    <div className="flex justify-between px-3 py-2.5 bg-[#141417] text-zinc-100 font-medium">
                      <span>Grand Total (USD)</span>
                      <span className="font-mono tabular-nums">$11,800.00</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <span>US · UK · EU · UAE · IN · SG</span>
                    <span className="font-mono text-zinc-400">A4 PDF Ready</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section
          id="features"
          className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-20 border-t border-[#27272a]"
        >
          <div className="max-w-xl mb-10">
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
              Everything your business runs on
            </h2>
            <p className="text-sm text-zinc-400 mt-1.5">
              Connect sales, purchases, stock movements, multi-regime taxes, and team roles
              inside one structured system.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {FEATURES.map(({ title, description, icon: Icon }) => (
              <div
                key={title}
                className="surface-panel p-5 flex flex-col gap-3 hover:border-zinc-700 transition-colors"
              >
                <div className="w-8 h-8 rounded-md bg-[#18181b] border border-[#27272a] flex items-center justify-center text-zinc-300">
                  <Icon className="w-4 h-4" strokeWidth={1.6} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
                  <p className="text-xs sm:text-[13px] text-zinc-400 mt-1 leading-relaxed">
                    {description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Pricing Section */}
        <section
          id="pricing"
          className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-20 border-t border-[#27272a]"
        >
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-10">
            <div className="max-w-xl">
              <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
                Simple, transparent pricing
              </h2>
              <p className="text-sm text-zinc-400 mt-1.5">
                Start on the free trial today and scale seats as your business grows.
              </p>
            </div>

            <div
              className="inline-grid grid-cols-2 gap-1 p-1 rounded-md bg-[#111113] border border-[#27272a] self-start"
              role="group"
              aria-label="Pricing currency"
            >
              <button
                type="button"
                id="pricing-currency-inr"
                onClick={() => setBillingCurrency("INR")}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  billingCurrency === "INR"
                    ? "bg-[#27272a] text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                INR ₹
              </button>
              <button
                type="button"
                id="pricing-currency-usd"
                onClick={() => setBillingCurrency("USD")}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  billingCurrency === "USD"
                    ? "bg-[#27272a] text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                USD $
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
            {PLANS.map((plan) => (
              <div
                key={plan.name}
                className={`surface-panel p-5 sm:p-6 flex flex-col justify-between gap-6 ${
                  plan.highlighted ? "border-zinc-500 bg-[#141417]" : ""
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-zinc-100">{plan.name}</h3>
                    {plan.badge && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        {plan.badge}
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline gap-1">
                    <span className="font-mono text-3xl font-semibold text-zinc-50 tabular-nums tracking-tight">
                      {billingCurrency === "USD" ? plan.priceUSD : plan.priceINR}
                    </span>
                    <span className="text-xs text-zinc-500">{plan.period}</span>
                  </div>

                  <p className="text-xs text-zinc-400 leading-relaxed">{plan.tagline}</p>

                  <ul className="space-y-2 pt-2 border-t border-[#27272a] text-xs sm:text-[13px] text-zinc-300">
                    {plan.perks.map((perk) => (
                      <li key={perk} className="flex items-start gap-2">
                        <Check
                          className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5"
                          strokeWidth={1.6}
                        />
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link
                  to="/signup"
                  className={
                    plan.highlighted
                      ? "btn-primary w-full min-h-[42px]"
                      : "btn-secondary w-full min-h-[42px]"
                  }
                >
                  {plan.cta}
                </Link>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#27272a] bg-[#09090b]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-zinc-300">ZOVA ERP</span>
            <span>• Global Billing, Inventory &amp; Accounting</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <Link to="/privacy" className="hover:text-zinc-200 transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-zinc-200 transition-colors">
              Terms
            </Link>
            <Link to="/refund" className="hover:text-zinc-200 transition-colors">
              Refund Policy
            </Link>
            <Link to="/login" className="hover:text-zinc-200 transition-colors">
              Sign In
            </Link>
            <Link to="/signup" className="hover:text-zinc-200 transition-colors">
              Create Workspace
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
