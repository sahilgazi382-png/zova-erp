import { Link } from "react-router-dom";
import { ArrowLeft, Moon, Sun } from "lucide-react";
import { useTheme } from "../context/ThemeContext";

const LEGAL_CONTENT = {
  privacy: {
    title: "Privacy Policy",
    updated: "December 31, 2026",
    intro:
      "ZOVA ERP respects your privacy and is committed to protecting the business and personal information processed within your isolated workspace.",
    sections: [
      {
        heading: "1. Information We Collect",
        body: "We collect account details you provide during signup (name, email, company name), workspace configuration (country, currency, tax identifiers, branding, banking fields), and operational ERP records you create (products, customers, suppliers, invoices, quotations, purchase bills, payments, expenses, leads, and stock movements).",
      },
      {
        heading: "2. Multi-Tenant Isolation & Security",
        body: "Every company workspace is logically isolated using strict PostgreSQL Row-Level Security (RLS) policies scoped to your company identifier. API keys are stored solely as SHA-256 cryptographic hashes, and all network traffic is encrypted in transit over HTTPS/TLS.",
      },
      {
        heading: "3. How We Use Information",
        body: "Your data is used exclusively to operate ZOVA ERP features—such as tax calculation, A4 PDF generation, ledger statements, audit logging, account authentication, and customer support. We do not sell, rent, or monetize your workspace data.",
      },
      {
        heading: "4. Cookies & Local Storage",
        body: "We use browser local storage to persist your authentication session token, cached workspace profile, UI theme preference (light/dark), and dismissed onboarding prompts. We do not run invasive cross-site advertising trackers.",
      },
      {
        heading: "5. Data Export, Retention & Deletion",
        body: "Workspace owners and admins can export a full JSON backup of their company data and sales CSV reports at any time from Settings. Upon workspace closure or a verified deletion request, operational records are permanently removed from active systems subject to legally mandated retention requirements.",
      },
      {
        heading: "6. Contact",
        body: "For privacy inquiries, data access requests, or security concerns, contact our team at support@zovaerp.com.",
      },
    ],
  },
  terms: {
    title: "Terms of Service",
    updated: "December 31, 2026",
    intro:
      "These Terms of Service govern your access to and use of the ZOVA ERP web application, APIs, and related cloud services.",
    sections: [
      {
        heading: "1. Accounts & Role-Based Access",
        body: "You are responsible for maintaining the confidentiality of your login credentials, API keys, and team role assignments (owner, admin, accountant, sales, inventory manager, viewer, staff). Actions performed under your workspace credentials are recorded in your workspace audit log.",
      },
      {
        heading: "2. Acceptable Use",
        body: "You agree not to misuse ZOVA ERP, attempt unauthorized access to another tenant's data, reverse-engineer platform infrastructure, upload malicious payloads, or use the service to violate applicable tax, trade, or financial regulations.",
      },
      {
        heading: "3. Subscriptions & Billing",
        body: "Paid plans are billed monthly according to the pricing tier and currency selected at checkout (e.g., INR via Razorpay or USD via Stripe, once activated). Seat limits apply per subscription plan. Free trials require no credit card to begin.",
      },
      {
        heading: "4. Tax & Accounting Disclaimer",
        body: "ZOVA ERP provides software tools for GST, VAT, Sales Tax, invoicing, ledgers, and reporting. You remain responsible for verifying tax rates, registration IDs, statutory filings, and financial statements with a qualified accountant or tax advisor in your jurisdiction.",
      },
      {
        heading: "5. Data Ownership",
        body: "You retain 100% ownership of all business records, customer directories, invoices, and files stored in your workspace. You grant ZOVA ERP a limited license solely to host, process, and back up your data to deliver the service.",
      },
      {
        heading: "6. Availability & Liability",
        body: "We strive for high availability and reliable cloud infrastructure, but the service is provided on an 'as is' basis without warranties of uninterrupted uptime. To the maximum extent permitted by law, ZOVA ERP's aggregate liability shall not exceed the subscription fees paid in the preceding three months.",
      },
    ],
  },
  refund: {
    title: "Refund & Cancellation Policy",
    updated: "December 31, 2026",
    intro:
      "ZOVA ERP aims to offer clear, fair, and transparent cancellation and refund terms for all global SaaS plans.",
    sections: [
      {
        heading: "1. Free Trial",
        body: "Every new workspace begins with access to our Free Trial plan ($0 / ₹0) with no credit card required, allowing you to evaluate billing, inventory, ledgers, and reporting before purchasing a paid subscription.",
      },
      {
        heading: "2. Monthly Subscription Cancellation",
        body: "You may cancel your paid subscription at any time prior to your next billing renewal date. Cancellation stops future recurring charges while keeping paid workspace features active until the end of the current billing cycle.",
      },
      {
        heading: "3. 7-Day First-Purchase Refund Guarantee",
        body: "If you upgrade to a paid plan for the first time and are not satisfied, you may request a full refund within 7 calendar days of your initial charge by emailing support@zovaerp.com with your workspace email and invoice reference.",
      },
      {
        heading: "4. Partial Periods & Renewals",
        body: "Outside the 7-day first-purchase window, monthly renewal charges and unused partial months are non-refundable, except where required by applicable consumer protection law or in the case of a verified duplicate billing error.",
      },
      {
        heading: "5. Refund Processing Timeline",
        body: "Approved refunds are returned to the original payment method within 5–10 business days via our payment processor (e.g., Stripe or Razorpay), depending on your bank or card issuer.",
      },
      {
        heading: "6. Data Access After Cancellation",
        body: "Even after cancelling a paid plan, we encourage workspace owners to download a complete JSON backup and sales CSV export from Settings. Workspaces downgraded to the free tier retain their core data subject to active seat limits.",
      },
    ],
  },
};

export function LegalPage({ page = "privacy" }) {
  const { isLight, toggleTheme } = useTheme();
  const doc = LEGAL_CONTENT[page] || LEGAL_CONTENT.privacy;

  return (
    <div className="min-h-screen flex flex-col bg-[#09090b] text-zinc-100">
      <header className="sticky top-0 z-30 bg-[#09090b]/95 border-b border-[#27272a]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <div className="w-7 h-7 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center font-semibold text-xs">
              Z
            </div>
            <span className="text-sm font-semibold tracking-tight text-zinc-100">
              ZOVA ERP
            </span>
          </Link>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              title={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
              aria-label={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
              className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-[#111113] hover:bg-[#18181b] border border-[#27272a] text-zinc-400 hover:text-zinc-100 transition-colors"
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
              Start Free
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-8">
        <div className="space-y-3 pb-6 border-b border-[#27272a]">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-100 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>Back to Home</span>
          </Link>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
            {doc.title}
          </h1>
          <p className="text-xs font-mono text-zinc-500">Last updated: {doc.updated}</p>
          <p className="text-sm text-zinc-400 leading-relaxed max-w-2xl">{doc.intro}</p>
        </div>

        <div className="space-y-6">
          {doc.sections.map((section) => (
            <section
              key={section.heading}
              className="surface-panel p-5 sm:p-6 space-y-2"
            >
              <h2 className="text-sm sm:text-base font-semibold text-zinc-100">
                {section.heading}
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                {section.body}
              </p>
            </section>
          ))}
        </div>
      </main>

      <footer className="border-t border-[#27272a] bg-[#09090b]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
          <div>
            <span className="font-semibold text-zinc-300">ZOVA ERP</span>
            <span> • Global Billing, Inventory &amp; Accounting</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Link
              to="/privacy"
              className={`hover:text-zinc-200 transition-colors ${
                page === "privacy" ? "text-zinc-200 font-medium" : ""
              }`}
            >
              Privacy
            </Link>
            <Link
              to="/terms"
              className={`hover:text-zinc-200 transition-colors ${
                page === "terms" ? "text-zinc-200 font-medium" : ""
              }`}
            >
              Terms
            </Link>
            <Link
              to="/refund"
              className={`hover:text-zinc-200 transition-colors ${
                page === "refund" ? "text-zinc-200 font-medium" : ""
              }`}
            >
              Refund Policy
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
