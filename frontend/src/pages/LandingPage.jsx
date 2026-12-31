import { Link } from "react-router-dom";
import {
  ArrowRight,
  Check,
  FileSpreadsheet,
  FileText,
  Package,
  ShieldCheck,
  ShoppingBag,
  Wallet,
} from "lucide-react";

const FEATURES = [
  {
    title: "GST Invoicing & A4 PDF",
    description:
      "Auto-split CGST/SGST vs IGST based on company and customer state codes, plus crisp white-background A4 tax invoice PDFs.",
    icon: FileText,
    tone: "text-emerald-300 bg-emerald-500/12 border-emerald-500/25",
  },
  {
    title: "Inventory & HSN Slabs",
    description:
      "Track stock levels across 0%, 5%, 12%, 18%, and 28% GST slabs with HSN codes, SKU uniqueness, and low-stock alerts.",
    icon: Package,
    tone: "text-sky-300 bg-sky-500/12 border-sky-500/25",
  },
  {
    title: "Purchase Bills & Auto Stock-In",
    description:
      "Record supplier bills with Input Tax Credit calculations and automatically increment stock the moment goods are received.",
    icon: ShoppingBag,
    tone: "text-teal-300 bg-teal-500/12 border-teal-500/25",
  },
  {
    title: "Quotations to 1-Tap Invoice",
    description:
      "Send polished GST estimates with validity dates and convert approved quotes straight into sales invoices without re-typing.",
    icon: FileSpreadsheet,
    tone: "text-amber-300 bg-amber-500/12 border-amber-500/25",
  },
  {
    title: "Payments, Expenses & GSTR-1",
    description:
      "Log UPI, cash, card, or bank transfers against invoices, track daily overheads, see real Net Profit, and export GSTR-1 CSVs.",
    icon: Wallet,
    tone: "text-emerald-300 bg-emerald-500/12 border-emerald-500/25",
  },
  {
    title: "Multi-Tenant Team Roles",
    description:
      "Every company runs in strict RLS isolation. Add staff or co-admins securely within your workspace seat limit.",
    icon: ShieldCheck,
    tone: "text-sky-300 bg-sky-500/12 border-sky-500/25",
  },
];

const PLANS = [
  {
    name: "Free Trial",
    price: "₹0",
    period: "/mo",
    tagline: "Everything you need to start billing with GST.",
    cta: "Start Free Trial",
    highlighted: false,
    perks: [
      "Up to 5 team members",
      "Unlimited products, customers & suppliers",
      "GST invoicing & A4 PDF print",
      "Purchase bills & auto stock-in",
      "Quotations & payment tracking",
    ],
  },
  {
    name: "Pro",
    price: "₹499",
    period: "/mo",
    tagline: "Built for growing wholesalers, shops & distributors.",
    cta: "Start Free, Upgrade Anytime",
    highlighted: true,
    badge: "Most Popular",
    perks: [
      "Up to 15 team members",
      "GSTR-1 ready CSV exports",
      "Output vs Input GST credit tracking",
      "Expense & net profit analytics",
      "Priority email & WhatsApp support",
    ],
  },
  {
    name: "Business",
    price: "₹999",
    period: "/mo",
    tagline: "For multi-counter teams scaling fast across India.",
    cta: "Launch Business Workspace",
    highlighted: false,
    perks: [
      "Up to 50 team members",
      "Dedicated GST onboarding support",
      "Custom invoice terms & series",
      "Full audit & payment ledger history",
      "Early access to WhatsApp billing",
    ],
  },
];

export function LandingPage() {
  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-obsidian-950/80 backdrop-blur-xl border-b border-slate-800/70">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400 font-extrabold text-sm">
              Z
            </div>
            <span className="text-base font-extrabold tracking-tight text-slate-50">
              ZOVA <span className="text-emerald-400">ERP</span>
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300">
            <a href="#features" className="hover:text-emerald-300 transition-colors">
              Features
            </a>
            <a href="#pricing" className="hover:text-emerald-300 transition-colors">
              Pricing
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <Link
              to="/login"
              className="btn-secondary py-2 px-3.5 text-xs sm:text-sm"
            >
              Sign In
            </Link>
            <Link
              to="/signup"
              className="btn-primary py-2 px-3.5 text-xs sm:text-sm"
            >
              <span className="hidden sm:inline">Start Free Trial</span>
              <span className="sm:hidden">Start Free</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-12 sm:pt-20 pb-14 sm:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-50 leading-[1.12]">
                India&apos;s Modern GST Billing, Inventory &amp; Accounting ERP
              </h1>
              <p className="text-base sm:text-lg text-slate-400 leading-relaxed max-w-2xl">
                Built for Indian businesses on mobile and desktop. Generate compliant
                CGST/SGST and IGST invoices, automate stock-in from purchase bills, track
                UPI payments, monitor net profit, and export GSTR-1 CSVs in one fast
                workspace.
              </p>

              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <Link
                  to="/signup"
                  id="hero-start-trial-btn"
                  className="btn-primary px-6 py-3 text-sm sm:text-base"
                >
                  <span>Start Free Trial</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  to="/login"
                  id="hero-sign-in-btn"
                  className="btn-secondary px-6 py-3 text-sm sm:text-base"
                >
                  Sign In to Workspace
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  No credit card required
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  Mobile &amp; Android ready
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  Row-level tenant isolation
                </span>
              </div>
            </div>

            {/* Product Preview Glass Panel */}
            <div className="lg:col-span-5">
              <div className="glass-panel p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-800/80">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                      Live Tax Invoice
                    </div>
                    <div className="font-mono text-base font-bold text-slate-100 mt-0.5">
                      INV-20261231-0042
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    Paid
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-obsidian-950/75 border border-slate-800/80 p-3">
                    <div className="text-slate-500 uppercase tracking-wider text-[10px]">
                      Net Profit
                    </div>
                    <div className="font-mono text-lg font-extrabold text-emerald-300 mt-1 tabular-nums">
                      ₹1,24,800
                    </div>
                  </div>
                  <div className="rounded-xl bg-obsidian-950/75 border border-slate-800/80 p-3">
                    <div className="text-slate-500 uppercase tracking-wider text-[10px]">
                      GST Payable
                    </div>
                    <div className="font-mono text-lg font-extrabold text-amber-300 mt-1 tabular-nums">
                      ₹18,450
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-3.5 space-y-2 text-xs font-mono">
                  <div className="flex justify-between text-slate-300">
                    <span className="font-sans">Taxable Subtotal</span>
                    <span>₹50,000.00</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span className="font-sans">CGST (9%)</span>
                    <span>₹4,500.00</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span className="font-sans">SGST (9%)</span>
                    <span>₹4,500.00</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-slate-50 pt-2 border-t border-slate-800">
                    <span className="font-sans">Grand Total</span>
                    <span className="text-emerald-300">₹59,000.00</span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                  <span>State 09 → State 09 (Intra-State)</span>
                  <span className="font-mono text-emerald-300">A4 PDF Ready</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section id="features" className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-20 border-t border-slate-800/60">
          <div className="max-w-2xl mb-10">
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50">
              Everything your business runs on, in one place
            </h2>
            <p className="text-sm sm:text-base text-slate-400 mt-2">
              Skip spreadsheets and clunky legacy software. ZOVA connects sales, purchases,
              stock, GST taxes, and team roles automatically.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {FEATURES.map(({ title, description, icon: Icon, tone }) => (
              <div
                key={title}
                className="glass-panel p-5 flex flex-col gap-3.5 hover:border-slate-600/60 transition-colors"
              >
                <div
                  className={`w-10 h-10 rounded-xl border flex items-center justify-center ${tone}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-100">{title}</h3>
                  <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
                    {description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Pricing Section */}
        <section id="pricing" className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-20 border-t border-slate-800/60">
          <div className="text-center max-w-xl mx-auto mb-10 sm:mb-12">
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50">
              Simple, transparent SaaS pricing
            </h2>
            <p className="text-sm sm:text-base text-slate-400 mt-2">
              Start free today and upgrade only as your team and transaction volume grow.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
            {PLANS.map((plan) => (
              <div
                key={plan.name}
                className={`glass-panel p-6 flex flex-col justify-between gap-6 ${
                  plan.highlighted
                    ? "bg-obsidian-850/85 border-emerald-500/45 shadow-glow"
                    : ""
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-extrabold text-slate-100">{plan.name}</h3>
                    {plan.badge && (
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        {plan.badge}
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline gap-1">
                    <span className="font-mono text-3xl sm:text-4xl font-extrabold text-slate-50 tabular-nums">
                      {plan.price}
                    </span>
                    <span className="text-sm text-slate-400">{plan.period}</span>
                  </div>

                  <p className="text-xs text-slate-400 leading-relaxed">{plan.tagline}</p>

                  <ul className="space-y-2.5 pt-2 text-sm text-slate-200">
                    {plan.perks.map((perk) => (
                      <li key={perk} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link
                  to="/signup"
                  className={plan.highlighted ? "btn-primary w-full py-3" : "btn-secondary w-full py-3"}
                >
                  {plan.cta}
                </Link>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-800/70 bg-obsidian-950/60">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="font-extrabold text-slate-200">
              ZOVA <span className="text-emerald-400">ERP</span>
            </span>
            <span>• GST Billing, Inventory &amp; Accounting</span>
          </div>
          <div className="flex items-center gap-5">
            <Link to="/login" className="hover:text-slate-200 transition-colors">
              Sign In
            </Link>
            <Link to="/signup" className="hover:text-slate-200 transition-colors">
              Create Workspace
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
