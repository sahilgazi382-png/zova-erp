import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Download,
  FileText,
  IndianRupee,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Target,
  Users,
  Wallet,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { RevenueChart } from "../components/RevenueChart";
import { ChartSkeleton, KpiGridSkeleton, ListSkeleton } from "../components/Skeleton";
import { InvoiceStatusBadge, PlanBadge } from "../components/StatusBadge";
import { PageHeader } from "../components/PageHeader";
import { OnboardingChecklist } from "../components/OnboardingChecklist";
import { useRetryListener } from "../hooks/useRetryListener";
import { formatCurrency, formatDate, getTaxLabels } from "../utils/format";

export function DashboardPage() {
  const { user, company, subscription, isAdmin, canManageSales } = useAuth();
  const { showToast } = useToast();
  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const [products, setProducts] = useState(() => {
    const c = api.peekCache("/products");
    return Array.isArray(c) ? c : [];
  });
  const [customers, setCustomers] = useState(() => {
    const c = api.peekCache("/customers");
    return Array.isArray(c) ? c : [];
  });
  const [invoices, setInvoices] = useState(() => {
    const c = api.peekCache("/invoices");
    return Array.isArray(c) ? c : [];
  });
  const [summary, setSummary] = useState(() => api.peekCache("/reports/summary") || null);
  const [loading, setLoading] = useState(
    () =>
      api.peekCache("/reports/summary") === undefined &&
      api.peekCache("/products") === undefined
  );
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  const loadSummary = useCallback(async () => {
    const hasCache =
      api.peekCache("/reports/summary") !== undefined ||
      api.peekCache("/products") !== undefined;
    if (!hasCache) {
      setLoading(true);
    }
    setError("");
    try {
      const [prods, custs, invs, report] = await Promise.all([
        api.listProducts(),
        api.listCustomers(),
        api.listInvoices(),
        api.reportsSummary(),
      ]);
      setProducts(Array.isArray(prods) ? prods : []);
      setCustomers(Array.isArray(custs) ? custs : []);
      setInvoices(Array.isArray(invs) ? invs : []);
      setSummary(report || null);
    } catch (err) {
      if (!hasCache) {
        setError(err.message || "Failed to load dashboard summary.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useRetryListener(loadSummary);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const filename = await api.downloadSalesCsv();
      showToast(`Downloaded ${filename}`, "success");
    } catch (err) {
      showToast(err.message || "Failed to export sales CSV", "error");
    } finally {
      setExporting(false);
    }
  };

  const lowStockCount =
    summary?.low_stock_count ??
    products.filter((p) => Number(p.stock_qty) <= Number(p.low_stock_threshold)).length;

  const unpaidInvoicesCount =
    summary?.sales_by_status?.issued ??
    invoices.filter((i) => i.status === "issued").length;

  const totalRevenue = summary?.total_sales ?? 0;
  const paidRevenue = summary?.paid_sales ?? 0;
  const totalPurchases = summary?.total_purchases ?? 0;
  const totalExpenses = summary?.total_expenses ?? 0;
  const totalReceived = summary?.total_received ?? 0;
  const totalReceivables = summary?.total_receivables ?? 0;
  const outputGst = summary?.output_gst ?? 0;
  const inputGst = summary?.input_gst ?? 0;
  const netGstPayable = summary?.net_gst_payable ?? 0;
  const netProfit = summary?.net_profit ?? 0;

  const recentInvoices = invoices.slice(0, 6);
  const customerMap = Object.fromEntries(customers.map((c) => [c.id, c.name]));

  const kpis = [
    {
      label: "Products",
      value: products.length,
      sub: `${products.filter((p) => Number(p.stock_qty) > 0).length} in stock`,
      icon: Package,
      to: "/products",
    },
    {
      label: "Low Stock",
      value: lowStockCount,
      sub: lowStockCount > 0 ? "Needs restocking" : "All levels healthy",
      icon: AlertTriangle,
      warn: lowStockCount > 0,
      to: lowStockCount > 0 ? "/products?low_stock=1" : "/products",
    },
    {
      label: "Customers",
      value: customers.length,
      sub: `${customers.filter((c) => c.gstin).length} ${tax.taxName} registered`,
      icon: Users,
      to: "/customers",
    },
    {
      label: "Total Revenue",
      value: money(totalRevenue),
      sub: `${invoices.length} invoices • ${money(paidRevenue)} paid`,
      icon: IndianRupee,
      mono: true,
      to: "/invoices",
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        module="Dashboard"
        title={company?.name || "Dashboard"}
        badge={<PlanBadge plan={subscription?.plan} status={subscription?.status} />}
        subtitle={
          <>
            {user?.full_name || user?.email}
            {company?.state_code && (
              <span className="font-mono text-zinc-500"> • State {company.state_code}</span>
            )}
          </>
        }
        actions={
          <>
            <button
              type="button"
              onClick={loadSummary}
              className="btn-secondary px-3"
              disabled={loading}
              aria-label="Refresh dashboard"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                strokeWidth={1.6}
              />
              <span className="hidden sm:inline text-xs">Refresh</span>
            </button>
            {canManageSales && (
              <Link to="/invoices?new=1" className="btn-primary text-xs">
                <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
                <span>New Invoice</span>
              </Link>
            )}
          </>
        }
      />

      {!loading && isAdmin && (
        <OnboardingChecklist
          company={company}
          productsCount={products.length}
          customersCount={customers.length}
          invoicesCount={invoices.length}
        />
      )}

      {error && (
        <div className="rounded-md bg-rose-500/10 border border-rose-500/20 px-4 py-3 text-xs text-rose-400 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadSummary}
            className="font-medium text-rose-300 underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Actionable Alerts */}
      {!loading &&
        (lowStockCount > 0 ||
          unpaidInvoicesCount > 0 ||
          (isAdmin && (!company?.gstin || !company?.state_code))) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {lowStockCount > 0 && (
              <Link
                to="/products?low_stock=1"
                className="rounded-lg bg-[#111113] border border-[#27272a] hover:border-amber-500/30 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-zinc-300 transition-colors min-h-[42px]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <AlertTriangle
                    className="w-3.5 h-3.5 text-amber-400 shrink-0"
                    strokeWidth={1.6}
                  />
                  <span>
                    <strong className="text-zinc-100 font-medium">
                      {lowStockCount} low-stock {lowStockCount === 1 ? "item" : "items"}
                    </strong>{" "}
                    need restocking.
                  </span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" strokeWidth={1.6} />
              </Link>
            )}

            {unpaidInvoicesCount > 0 && (
              <Link
                to="/invoices?status=issued"
                className="rounded-lg bg-[#111113] border border-[#27272a] hover:border-zinc-600 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-zinc-300 transition-colors min-h-[42px]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <IndianRupee
                    className="w-3.5 h-3.5 text-zinc-400 shrink-0"
                    strokeWidth={1.6}
                  />
                  <span>
                    <strong className="text-zinc-100 font-medium">
                      {unpaidInvoicesCount} unpaid{" "}
                      {unpaidInvoicesCount === 1 ? "invoice" : "invoices"}
                    </strong>{" "}
                    • <span className="font-mono tabular-nums">{money(totalReceivables)}</span>{" "}
                    receivable.
                  </span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" strokeWidth={1.6} />
              </Link>
            )}

            {isAdmin && tax.isGst && (!company?.gstin || !company?.state_code) && (
              <Link
                to="/settings"
                className="md:col-span-2 rounded-lg bg-[#111113] border border-[#27272a] hover:border-zinc-600 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-zinc-300 transition-colors min-h-[42px]"
              >
                <span>
                  Complete your <strong className="text-zinc-100 font-medium">{tax.taxIdLabel} &amp; home state code</strong> in Settings for automatic CGST/SGST vs IGST calculation.
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-zinc-100 whitespace-nowrap shrink-0">
                  <span>Settings</span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.6} />
                </span>
              </Link>
            )}
          </div>
        )}

      {/* KPI Grid */}
      {loading ? (
        <KpiGridSkeleton count={4} />
      ) : (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {kpis.map(({ label, value, sub, icon: Icon, warn, mono, to }) => (
            <Link
              key={label}
              to={to}
              className="surface-panel p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 sm:gap-3 hover:border-zinc-700 hover:bg-[#141417] transition-colors min-w-0"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] sm:text-xs font-medium text-zinc-400 truncate">{label}</span>
                <Icon
                  className={`w-4 h-4 shrink-0 ${warn ? "text-amber-400" : "text-zinc-500"}`}
                  strokeWidth={1.6}
                />
              </div>
              <div className="min-w-0">
                <div
                  className={`font-semibold tracking-tight tabular-nums truncate ${
                    warn ? "text-amber-400" : "text-zinc-100"
                  } ${mono ? "font-mono text-lg sm:text-2xl" : "text-xl sm:text-2xl"}`}
                >
                  {value}
                </div>
                <div className="text-xs text-zinc-500 mt-1 tabular-nums">{sub}</div>
              </div>
            </Link>
          ))}
        </section>
      )}

      {/* Quick Actions */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
        {[
          { to: "/invoices?new=1", label: "New Invoice", sub: tax.invoiceTitle, icon: FileText },
          { to: "/products?new=1", label: "Add Product", sub: `${tax.taxCodeLabel} & rate`, icon: Package },
          { to: "/expenses?new=1", label: "Record Expense", sub: "Daily overheads", icon: Wallet },
          { to: "/leads?new=1", label: "Add Lead", sub: "CRM pipeline", icon: Target },
        ].map(({ to, label, sub, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="surface-panel px-3.5 py-3 flex items-center gap-3 hover:bg-[#18181b] hover:border-zinc-700 transition-colors min-h-[54px]"
          >
            <div className="w-8 h-8 rounded-md bg-[#18181b] border border-[#27272a] text-zinc-300 flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4" strokeWidth={1.6} />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-[13px] font-medium text-zinc-100 truncate">
                {label}
              </div>
              <div className="text-[11px] text-zinc-500 truncate hidden sm:block">{sub}</div>
            </div>
          </Link>
        ))}
      </section>

      {/* Cashflow Chart */}
      {loading ? (
        <ChartSkeleton />
      ) : (
        <RevenueChart monthly={summary?.monthly || []} currencyCode={tax.currencyCode} />
      )}

      {/* Tax & Profit Summary Strip */}
      <section className="surface-panel overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 sm:px-5 py-3.5 bg-[#141417] border-b border-[#27272a]">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 tracking-tight">
              {tax.taxName}, Profit &amp; Receivables
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Output vs input tax credit, expenses, net profit, and CSV export ({tax.currencyCode}).
            </p>
          </div>
          <button
            type="button"
            id="export-sales-csv-btn"
            onClick={handleExportCsv}
            disabled={exporting}
            className="btn-secondary py-1.5 px-3 min-h-[36px] text-xs self-start sm:self-auto"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
            )}
            <span>{exporting ? "Exporting..." : tax.exportLabel}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#27272a]">
          <div className="p-4">
            <div className="text-[11px] font-medium text-zinc-500">
              Net {tax.taxName} Payable
            </div>
            <div
              className={`font-mono text-base font-semibold tabular-nums mt-1 ${
                netGstPayable > 0 ? "text-amber-400" : "text-emerald-400"
              }`}
            >
              {loading ? "—" : money(Math.abs(netGstPayable))}
            </div>
            <div className="text-[11px] text-zinc-500 font-mono tabular-nums mt-1">
              {netGstPayable < 0 ? "Credit • " : ""}
              Out {money(outputGst)} − In {money(inputGst)}
            </div>
          </div>

          <Link
            to="/purchases"
            className="p-4 hover:bg-[#18181b]/70 transition-colors block"
          >
            <div className="text-[11px] font-medium text-zinc-500">Total Purchases</div>
            <div className="font-mono text-base font-semibold text-zinc-100 tabular-nums mt-1">
              {loading ? "—" : money(totalPurchases)}
            </div>
            <div className="text-[11px] text-zinc-500 font-mono tabular-nums mt-1">
              {summary?.total_purchase_bills ?? 0} bills • Tax {money(inputGst)}
            </div>
          </Link>

          <Link
            to="/expenses"
            className="p-4 hover:bg-[#18181b]/70 transition-colors block"
          >
            <div className="text-[11px] font-medium text-zinc-500">Total Expenses</div>
            <div className="font-mono text-base font-semibold text-zinc-100 tabular-nums mt-1">
              {loading ? "—" : money(totalExpenses)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-1">Operating overheads</div>
          </Link>

          <Link
            to="/invoices?status=issued"
            className="p-4 hover:bg-[#18181b]/70 transition-colors block"
          >
            <div className="text-[11px] font-medium text-zinc-500">Receivables</div>
            <div className="font-mono text-base font-semibold text-zinc-100 tabular-nums mt-1">
              {loading ? "—" : money(totalReceivables)}
            </div>
            <div className="text-[11px] text-zinc-500 font-mono tabular-nums mt-1">
              Collected {money(totalReceived)}
            </div>
          </Link>

          <div className="p-4">
            <div className="text-[11px] font-medium text-zinc-500">Net Profit</div>
            <div
              className={`font-mono text-base font-semibold tabular-nums mt-1 ${
                netProfit >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {loading ? "—" : money(netProfit)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-1">Sales − Purchases − Exp</div>
          </div>
        </div>
      </section>

      {/* Recent Invoices Table / List */}
      <section className="table-shell">
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 bg-[#141417] border-b border-[#27272a]">
          <h2 className="text-sm font-semibold text-zinc-100 tracking-tight">
            Recent Invoices
          </h2>
          <Link
            to="/invoices"
            className="text-xs font-medium text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors"
          >
            <span>View all</span>
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.6} />
          </Link>
        </div>

        {loading ? (
          <div className="p-4">
            <ListSkeleton count={3} />
          </div>
        ) : recentInvoices.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <FileText className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.6} />
            <div>
              <p className="text-sm font-medium text-zinc-200">No invoices yet</p>
              <p className="text-xs text-zinc-500 mt-1">
                Create your first {tax.invoiceTitle} to start tracking revenue.
              </p>
            </div>
            {isAdmin && (
              <Link to="/invoices?new=1" className="btn-primary text-xs">
                <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
                <span>Create First Invoice</span>
              </Link>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Enterprise Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="table-head">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Invoice</th>
                    <th className="px-4 py-2.5 font-medium">Customer</th>
                    <th className="px-4 py-2.5 font-medium">Date</th>
                    <th className="px-4 py-2.5 font-medium">Tax Type</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-5 py-2.5 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="text-xs">
                  {recentInvoices.map((inv) => (
                    <tr key={inv.id} className="table-row">
                      <td className="px-5 py-3 font-mono font-medium text-zinc-100 tabular-nums whitespace-nowrap">
                        <Link to="/invoices" className="hover:underline">
                          {inv.invoice_number}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-zinc-300 truncate max-w-[200px]">
                        {customerMap[inv.customer_id] || "Customer"}
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                        {fmtDate(inv.invoice_date)}
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-500 whitespace-nowrap">
                        {tax.isNone
                          ? "No Tax"
                          : tax.isGst
                          ? Number(inv.igst_total) > 0
                            ? "IGST"
                            : "CGST+SGST"
                          : tax.taxName}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <InvoiceStatusBadge status={inv.status} />
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-medium text-zinc-100 tabular-nums whitespace-nowrap">
                        {money(inv.grand_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked List */}
            <div className="md:hidden divide-y divide-[#27272a]/70">
              {recentInvoices.map((inv) => (
                <Link
                  key={inv.id}
                  to="/invoices"
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#18181b]/70 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-medium text-zinc-100 tabular-nums">
                        {inv.invoice_number}
                      </span>
                      <InvoiceStatusBadge status={inv.status} />
                    </div>
                    <div className="text-xs text-zinc-400 mt-1 truncate">
                      {customerMap[inv.customer_id] || "Customer"} •{" "}
                      <span className="font-mono tabular-nums">
                        {fmtDate(inv.invoice_date)}
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-xs font-semibold text-zinc-100 tabular-nums">
                      {money(inv.grand_total)}
                    </div>
                    <div className="text-[10px] text-zinc-500 font-mono">
                      {tax.isNone
                        ? "No Tax"
                        : tax.isGst
                        ? Number(inv.igst_total) > 0
                          ? "IGST"
                          : "CGST+SGST"
                        : tax.taxName}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
