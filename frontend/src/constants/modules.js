import {
  BookOpen,
  Briefcase,
  CreditCard,
  Factory,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  Package,
  Plus,
  Receipt,
  Settings,
  ShoppingBag,
  Target,
  Users,
  Wallet,
} from "lucide-react";

/**
 * Single source of truth for ZOVA ERP module grouping, ordering, icons,
 * descriptions, search keywords, and RBAC visibility metadata.
 * Consumed by Layout.jsx, AppsPage.jsx, and CommandPalette.jsx.
 */
export const MODULE_GROUPS = [
  {
    id: "overview",
    label: "Overview",
    modules: [
      {
        id: "dashboard",
        label: "Dashboard",
        description: "Revenue KPIs, tax summary & monthly charts",
        to: "/dashboard",
        icon: LayoutDashboard,
        keywords: "overview analytics revenue kpi profit home summary charts",
        access: "all",
      },
      {
        id: "apps",
        label: "Apps",
        description: "Unified launcher for all ERP modules",
        to: "/apps",
        icon: LayoutGrid,
        keywords: "home launcher modules menu grid directory",
        access: "all",
      },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    modules: [
      {
        id: "sales",
        label: "Sales & Orders",
        description: "Quotations, sales orders, tax invoices & payments",
        to: "/invoices",
        icon: FileText,
        keywords: "sales orders invoices billing gst vat pdf quote quotation payment",
        access: "sales",
      },
      {
        id: "crm",
        label: "CRM Pipeline",
        description: "Leads pipeline, deal stages & conversions",
        to: "/leads",
        icon: Target,
        keywords: "crm deals prospects funnel pipeline leads opportunities",
        access: "sales",
      },
      {
        id: "pos",
        label: "Point of Sale",
        description: "Counter billing, split payments & thermal receipts",
        to: "/pos",
        icon: CreditCard,
        keywords: "pos counter register cashier receipt checkout thermal cash card",
        access: "sales",
      },
      {
        id: "purchases",
        label: "Purchases",
        description: "RFQs, purchase orders, GRN & vendor bills",
        to: "/purchases",
        icon: ShoppingBag,
        keywords: "vendor po buy rfq procurement supplier bill input tax grn",
        access: "purchases",
      },
      {
        id: "inventory",
        label: "Inventory & Products",
        description: "Catalog, warehouses, transfers & stock audit",
        to: "/products",
        icon: Package,
        keywords: "items stock sku hsn warehouse transfer low stock catalog lot serial",
        access: "inventory",
      },
      {
        id: "mrp",
        label: "Manufacturing (MRP)",
        description: "BOMs, work orders & production runs",
        to: "/mrp",
        icon: Factory,
        keywords: "mrp manufacturing bom production work center order unbuild assembly factory",
        access: "mrp",
      },
    ],
  },
  {
    id: "finance-people",
    label: "Finance & People",
    modules: [
      {
        id: "ledger",
        label: "Accounting & Ledger",
        description: "Partner statements, CoA, journals, bank & reports",
        to: "/ledger",
        icon: BookOpen,
        keywords: "accounting ledger statement coa journal bank reconciliation assets ageing",
        access: "accounting",
      },
      {
        id: "hr",
        label: "HR & Payroll",
        description: "Employees, attendance, time off & payslips",
        to: "/hr",
        icon: Briefcase,
        keywords: "hr payroll salary payslip employee attendance leave department claims",
        access: "hr",
      },
      {
        id: "expenses",
        label: "Expenses",
        description: "Operating expenses, categories & claims",
        to: "/expenses",
        icon: Wallet,
        keywords: "rent bills spend overheads profit operating costs expenses",
        access: "expenses",
      },
    ],
  },
  {
    id: "workspace",
    label: "Workspace",
    modules: [
      {
        id: "customers",
        label: "Customers",
        description: "Client directory, tax IDs & billing addresses",
        to: "/customers",
        icon: Users,
        keywords: "clients buyers gstin vat directory contacts customers",
        access: "sales",
      },
      {
        id: "settings",
        label: "Settings",
        description: "Localization, branding, RBAC, audit & API keys",
        to: "/settings",
        icon: Settings,
        keywords: "company currency tax bank logo rbac team audit api backup settings",
        access: "settings",
      },
      {
        id: "billing",
        label: "Subscription & Billing",
        description: "Plans, usage quotas, Razorpay/Stripe & invoices",
        to: "/billing",
        icon: Receipt,
        keywords: "billing subscription plan upgrade razorpay stripe invoice pricing quota",
        access: "settings",
      },
    ],
  },
];

export const ALL_MODULES = MODULE_GROUPS.flatMap((group) =>
  group.modules.map((mod) => ({ ...mod, groupId: group.id, groupLabel: group.label }))
);

export const COMMAND_QUICK_ACTIONS = [
  {
    id: "act-invoice",
    group: "Quick Actions",
    label: "New Invoice",
    hint: "Create a GST / VAT tax invoice",
    to: "/invoices?new=1",
    icon: Plus,
    keywords: "create add bill sale invoice",
    access: "sales",
  },
  {
    id: "act-quotation",
    group: "Quick Actions",
    label: "New Quotation",
    hint: "Draft a customer sales quote",
    to: "/invoices?tab=quotations",
    icon: FileText,
    keywords: "create add quote quotation estimate sales",
    access: "sales",
  },
  {
    id: "act-pos",
    group: "Quick Actions",
    label: "Open POS",
    hint: "Start counter billing & receipts",
    to: "/pos",
    icon: CreditCard,
    keywords: "open counter pos cashier checkout register",
    access: "sales",
  },
  {
    id: "act-rfq",
    group: "Quick Actions",
    label: "Create RFQ",
    hint: "Open procurement orders & RFQs",
    to: "/purchases",
    icon: ShoppingBag,
    keywords: "create rfq purchase order vendor procurement",
    access: "purchases",
  },
  {
    id: "act-mrp-order",
    group: "Quick Actions",
    label: "New Production Run",
    hint: "Create a Manufacturing Order (MO)",
    to: "/mrp?tab=orders",
    icon: Factory,
    keywords: "mrp manufacturing production run mo bom assemble",
    access: "mrp",
  },
  {
    id: "act-journal",
    group: "Quick Actions",
    label: "Journal Entry",
    hint: "Open double-entry accounting journals",
    to: "/ledger?tab=journals",
    icon: BookOpen,
    keywords: "journal entry accounting debit credit ledger post",
    access: "accounting",
  },
  {
    id: "act-payroll",
    group: "Quick Actions",
    label: "Run Payroll",
    hint: "Open payroll runs & payslips",
    to: "/hr?tab=payroll",
    icon: Briefcase,
    keywords: "run payroll salary payslip hr batch",
    access: "hr",
  },
  {
    id: "act-product",
    group: "Quick Actions",
    label: "Add Product",
    hint: "Create an inventory item",
    to: "/products?new=1",
    icon: Plus,
    keywords: "create new item sku stock product",
    access: "inventory",
  },
  {
    id: "act-customer",
    group: "Quick Actions",
    label: "Add Customer",
    hint: "Create a client record",
    to: "/customers?new=1",
    icon: Plus,
    keywords: "create new client buyer customer",
    access: "sales",
  },
  {
    id: "act-expense",
    group: "Quick Actions",
    label: "Record Expense",
    hint: "Log a business expense",
    to: "/expenses?new=1",
    icon: Plus,
    keywords: "create new cost spend expense",
    access: "expenses",
  },
  {
    id: "act-lead",
    group: "Quick Actions",
    label: "Add Lead",
    hint: "Add a prospect to CRM pipeline",
    to: "/leads?new=1",
    icon: Plus,
    keywords: "create new deal prospect crm lead",
    access: "sales",
  },
  {
    id: "act-billing",
    group: "Quick Actions",
    label: "Manage Billing",
    hint: "View plans, quotas & SaaS invoices",
    to: "/billing",
    icon: Receipt,
    keywords: "billing subscription upgrade plan quota invoice",
    access: "settings",
  },
];

/**
 * Returns a subtle RBAC badge label for a module card given the current user's permissions.
 * All authenticated members retain view access unless restricted by backend endpoints;
 * this communicates write/manage scope transparently.
 */
export function getModuleAccessBadge(access, perms = {}) {
  if (perms.isViewer) return "Read-only";
  if (access === "all") return null;
  if (access === "settings" && !perms.canManageSettings) return "Admin";
  if (access === "accounting" && perms.canManageAccounting === false) return "View";
  if (access === "hr" && perms.canManageHr === false) return "View";
  if (access === "mrp" && perms.canManageMrp === false) return "View";
  if (access === "purchases" && perms.canManagePurchases === false) return "View";
  if (access === "inventory" && perms.canManageInventory === false) return "View";
  if (access === "expenses" && perms.canManageExpenses === false) return "View";
  if (access === "sales" && perms.canManageSales === false) return "View";
  return null;
}

export function canPerformAccess(access, perms = {}) {
  if (access === "all") return true;
  if (perms.isAdmin) return true;
  switch (access) {
    case "settings":
      return Boolean(perms.canManageSettings);
    case "sales":
      return Boolean(perms.canManageSales);
    case "inventory":
      return Boolean(perms.canManageInventory);
    case "mrp":
      return Boolean(perms.canManageMrp);
    case "purchases":
      return Boolean(perms.canManagePurchases);
    case "expenses":
      return Boolean(perms.canManageExpenses);
    case "accounting":
      return Boolean(perms.canManageAccounting);
    case "hr":
      return Boolean(perms.canManageHr);
    default:
      return Boolean(perms.isAdmin);
  }
}
