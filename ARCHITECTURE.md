# ZOVA ERP — Architecture & Module Guide

ZOVA ERP (`v2.0.0`) is a multi-tenant, global cloud ERP supporting multi-currency operations and GST / VAT / Sales Tax regimes across India and international markets.

## Live Environments

| Service | Platform | URL |
| --- | --- | --- |
| Frontend (React + Vite) | Vercel | https://zova-erp.vercel.app |
| Backend API (FastAPI) | Render | https://zova-erp-api.onrender.com |
| Database & Auth | Supabase (PostgreSQL + RLS) | Project `vnnjowbqrapteeqschlc` (`ap-south-1`) |
| OpenAPI Spec | FastAPI | https://zova-erp-api.onrender.com/openapi.json |
| Health Check (DB) | FastAPI | https://zova-erp-api.onrender.com/health/db |

## Navigation & Module Map

A single registry ([`frontend/src/constants/modules.js`](frontend/src/constants/modules.js)) drives the desktop sidebar (`Layout.jsx`), Odoo-style app launcher (`AppsPage.jsx`), and Command Palette (`Ctrl/Cmd + K`, `CommandPalette.jsx`):

### Overview
| Module | Route | Frontend Entry | Backend Router(s) |
| --- | --- | --- | --- |
| Dashboard | `/dashboard` | `DashboardPage.jsx` | `reports.py`, `products.py`, `customers.py`, `invoices.py` |
| Apps | `/apps` | `AppsPage.jsx` | — |

### Operations
| Module | Route | Frontend Entry | Backend Router(s) |
| --- | --- | --- | --- |
| Sales & Orders | `/invoices` | `InvoicesPage.jsx` | `invoices.py`, `quotations.py`, `sales.py`, `payments.py` |
| CRM Pipeline | `/leads` | `LeadsPage.jsx` | `leads.py` |
| Point of Sale | `/pos` | `PosPage.jsx` | `pos.py` |
| Purchases | `/purchases` | `PurchasesPage.jsx` | `purchases.py`, `procurement.py`, `suppliers.py` |
| Inventory & Products | `/products` | `ProductsPage.jsx` | `products.py`, `inventory.py`, `stock.py` |

### Finance & People
| Module | Route | Frontend Entry | Backend Router(s) |
| --- | --- | --- | --- |
| Accounting & Ledger | `/ledger` | `LedgerPage.jsx` | `ledger.py`, `accounting.py` |
| HR & Payroll | `/hr` | `HrPage.jsx` | `hr.py` |
| Expenses | `/expenses` | `ExpensesPage.jsx` | `expenses.py` |

### Workspace
| Module | Route | Frontend Entry | Backend Router(s) |
| --- | --- | --- | --- |
| Customers | `/customers` | `CustomersPage.jsx` | `customers.py` |
| Settings | `/settings` | `SettingsPage.jsx` | `team.py`, `enterprise.py` |
| Subscription & Billing | `/billing` | `BillingPage.jsx` | `billing.py` |

### Public Routes (Unauthenticated)
- `/` — Global SaaS landing page (`LandingPage.jsx`) when signed out; Dashboard when signed in
- `/login`, `/signup` — Multi-tenant Auth & Company onboarding (`AuthPage.jsx`)
- `/privacy`, `/terms`, `/refund` — Legal policy pages (`LegalPage.jsx`)

## Repository Structure

```text
zova-erp/
├── ARCHITECTURE.md                  # This document
├── backend/
│   ├── main.py                      # FastAPI v2.0.0 entrypoint, CORS, /auth/*, router wiring
│   ├── auth.py                      # Supabase JWT verification, get_current_user, require_admin
│   ├── schemas.py                   # Pydantic v2 request/response models
│   ├── requirements.txt             # Python dependencies
│   └── routers/
│       ├── accounting.py            # CoA, journals, bank recon, fixed assets, lock dates (v1.8.0)
│       ├── billing.py               # SaaS plans, quotas, Razorpay/Stripe checkout & invoices (v2.0.0)
│       ├── customers.py             # Customer directory & tax IDs
│       ├── enterprise.py            # Audit logs, API keys, full data export (v1.1.0)
│       ├── expenses.py              # Operating expenses
│       ├── hr.py                    # Departments, employees, attendance, leaves, payroll (v1.9.0)
│       ├── inventory.py             # Warehouses, transfers, lots/serials, adjustments, scrap (v1.7.0)
│       ├── invoices.py              # Sales invoices & tax engine (GST / VAT / Sales Tax)
│       ├── leads.py                 # CRM pipeline & lead conversion
│       ├── ledger.py                # Customer & supplier partner ledgers + ageing (v1.2.0)
│       ├── payments.py              # Invoice payment recording
│       ├── pos.py                   # Multi-register POS, sessions, refunds, loyalty, KDS (v1.4.0)
│       ├── procurement.py           # RFQs, POs, GRN, agreements, approvals, chatter (v1.5.1)
│       ├── products.py              # Product catalog CRUD
│       ├── purchases.py             # Vendor bills & auto stock-in
│       ├── quotations.py            # Quotes & invoice conversion
│       ├── reports.py               # Summary analytics & CSV exports
│       ├── sales.py                 # Sales orders, delivery notes, credit notes, pricelists (v1.6.0)
│       ├── stock.py                 # Stock movement audit trail & manual adjustments
│       ├── suppliers.py             # Supplier directory
│       └── team.py                  # Team members & RBAC roles
├── frontend/
│   ├── vite.config.js               # Manual vendor chunks (react-vendor, icons, pdf, pdf-canvas)
│   ├── vercel.json                  # SPA rewrite rules
│   └── src/
│       ├── App.jsx                  # Route tree with React.lazy code splitting & Suspense
│       ├── api.js                   # Fetch wrapper, SWR local cache, wake-up emitter
│       ├── index.css                # Enterprise Dark/Light CSS variables & print styles
│       ├── constants/
│       │   ├── modules.js           # Single source of truth for nav groups, apps & palette
│       │   ├── localization.js      # Countries, currencies, tax regimes, date formats
│       │   └── indianStates.js      # Indian GST state codes
│       ├── context/
│       │   ├── AuthContext.jsx      # Auth session, company profile, RBAC flags, planId
│       │   └── ThemeContext.jsx     # Dark/Light theme persistence (zova-theme)
│       ├── hooks/                   # Shared hooks (debounce, retry listener)
│       ├── utils/                   # Currency/date formatting & client-side PDF export
│       ├── components/              # Shared UI primitives, tab modules & A4/80mm print sheets
│       └── pages/                   # Route-level page components (lazy-loaded except AuthPage)
└── supabase/migrations/             # Additive SQL migrations (001 through 008)
```

## Core Design & Engineering Conventions

- **Multi-Tenant Isolation**: Every backend route scopes queries strictly to `current_user.company_id`, backed by Supabase Row-Level Security (RLS).
- **Additive Data Persistence**: Stages 14–20 persist advanced workflow state (POS sessions, procurement RFQs, sales orders, warehouses, double-entry journals, HR payroll, and SaaS billing invoices) cleanly in `public.audit_logs` JSON metadata with zero destructive schema migrations.
- **Enterprise Theme System**: Linear / Vercel / Stripe-inspired flat surfaces (`#09090b` / `#111113` / `#18181b` / `#27272a` in dark mode; clean `#fafafa` / `#ffffff` / `#e4e4e7` in light mode), `1px` hairline borders, `tabular-nums` on every financial value, zero neon glows, and pure-white A4/80mm print sheets.
- **Consistent Page Shell**: Every ERP module page uses `PageHeader.jsx` (`Apps / <Module>` breadcrumb, title, subtitle, right-aligned CTAs), unified tab bars, `Skeleton.jsx` loading states, and `Modal.jsx` dialogs.
- **Performance & Bundle Splitting**: Only `AuthPage`, `Layout`, and core providers load eagerly. All 15 other pages are `React.lazy`-loaded, `vite/preload-helper` is pinned to `react-vendor`, and `jspdf` / `html2canvas` load only on PDF export. `ErrorBoundary.jsx` handles stale-tab chunk errors after deploys with a guarded one-time reload.
- **SWR API Cache & Cold-Start UX**: Read-only `GET` responses cache per tenant token namespace and clear on logout; `ServerWakeupBanner.jsx` displays automatically when requests take longer than 4 seconds.
- **RBAC Guards**: `AuthContext.jsx` exposes `isAdmin`, `canManageSettings`, `canManageSales`, `canManageInventory`, `canManagePurchases`, `canManageExpenses`, `canManageAccounting`, `canManageHr`, and `isViewer`, enforced in UI badges, actions, and Command Palette shortcuts.
