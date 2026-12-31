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
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { RevenueChart } from "../components/RevenueChart";
import { ChartSkeleton, KpiGridSkeleton, ListSkeleton } from "../components/Skeleton";
import { InvoiceStatusBadge, PlanBadge } from "../components/StatusBadge";
import { formatDate, formatINR } from "../utils/format";

export function DashboardPage() {
  const { user, company, subscription, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  const loadSummary = useCallback(async () => {
    setLoading(true);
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
      setError(err.message || "Failed to load dashboard summary.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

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

  const recentInvoices = invoices.slice(0, 5);
  const customerMap = Object.fromEntries(customers.map((c) => [c.id, c.name]));

  const kpis = [
    {
      label: "Total Products",
      value: products.length,
      sub: `${products.filter((p) => Number(p.stock_qty) > 0).length} in stock`,
      icon: Package,
      accent: "text-emerald-400 bg-emerald-500/12 border-emerald-500/25",
      to: "/products",
    },
    {
      label: "Low Stock Items",
      value: lowStockCount,
      sub: lowStockCount > 0 ? "Tap to restock now" : "All levels healthy",
      icon: AlertTriangle,
      accent:
        lowStockCount > 0
          ? "text-amber-300 bg-amber-500/15 border-amber-500/30"
          : "text-slate-300 bg-slate-500/15 border-slate-500/25",
      to: lowStockCount > 0 ? "/products?low_stock=1" : "/products",
    },
    {
      label: "Total Customers",
      value: customers.length,
      sub: `${customers.filter((c) => c.gstin).length} GST registered`,
      icon: Users,
      accent: "text-sky-300 bg-sky-500/12 border-sky-500/25",
      to: "/customers",
    },
    {
      label: "Invoices & Revenue",
      value: formatINR(totalRevenue),
      sub: `${invoices.length} invoices • ${formatINR(paidRevenue)} paid`,
      icon: IndianRupee,
      accent: "text-emerald-300 bg-emerald-500/12 border-emerald-500/25",
      mono: true,
      to: "/invoices",
    },
  ];

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5 mb-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50">
              {company?.name || "Dashboard"}
            </h1>
            <PlanBadge plan={subscription?.plan} status={subscription?.status} />
          </div>
          <p className="text-sm text-slate-400">
            Welcome back,{" "}
            <span className="text-slate-200 font-medium">
              {user?.full_name || user?.email}
            </span>
            {company?.state_code && (
              <span className="ml-2 text-xs font-mono text-slate-400">
                • State {company.state_code}
              </span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadSummary}
            className="btn-secondary px-3 py-2 min-h-[42px]"
            disabled={loading}
            aria-label="Refresh dashboard"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {isAdmin && (
            <Link to="/invoices?new=1" className="btn-primary py-2 min-h-[42px]">
              <Plus className="w-4 h-4" />
              <span>New Invoice</span>
            </Link>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-500/35 px-4 py-3 text-sm text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadSummary}
            className="text-xs font-semibold text-rose-200 underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Actionable Clickable Alerts */}
      {!loading && (lowStockCount > 0 || unpaidInvoicesCount > 0 || (isAdmin && (!company?.gstin || !company?.state_code))) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {lowStockCount > 0 && (
            <Link
              to="/products?low_stock=1"
              className="rounded-xl bg-amber-500/10 border border-amber-500/30 hover:border-amber-400/50 px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-200 transition-colors min-h-[48px]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  <strong>{lowStockCount} low-stock {lowStockCount === 1 ? "item" : "items"}</strong>{" "}
                  need restocking.
                </span>
              </div>
              <ArrowRight className="w-4 h-4 text-amber-300 shrink-0" />
            </Link>
          )}

          {unpaidInvoicesCount > 0 && (
            <Link
              to="/invoices?status=issued"
              className="rounded-xl bg-sky-500/10 border border-sky-500/30 hover:border-sky-400/50 px-4 py-3 flex items-center justify-between gap-3 text-xs text-sky-200 transition-colors min-h-[48px]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <IndianRupee className="w-4 h-4 text-sky-400 shrink-0" />
                <span>
                  <strong>
                    {unpaidInvoicesCount} unpaid {unpaidInvoicesCount === 1 ? "invoice" : "invoices"}
                  </strong>{" "}
                  • {formatINR(totalReceivables)} receivable.
                </span>
              </div>
              <ArrowRight className="w-4 h-4 text-sky-300 shrink-0" />
            </Link>
          )}

          {isAdmin && (!company?.gstin || !company?.state_code) && (
            <Link
              to="/settings"
              className="md:col-span-2 rounded-xl bg-emerald-500/8 border border-emerald-500/25 hover:border-emerald-400/45 px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-200 transition-colors min-h-[48px]"
            >
              <span>
                Complete your <strong>GSTIN &amp; home state code</strong> in Settings for
                automatic CGST/SGST vs IGST invoice calculation.
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-300 whitespace-nowrap shrink-0">
                <span>Settings</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </Link>
          )}
        </div>
      )}

      {/* KPI Grid */}
      {loading ? (
        <KpiGridSkeleton count={4} />
      ) : (
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
          {kpis.map(({ label, value, sub, icon: Icon, accent, mono, to }) => (
            <Link
              key={label}
              to={to}
              className="glass-panel p-4 sm:p-5 flex flex-col justify-between gap-3 hover:border-slate-600/60 transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {label}
                </span>
                <span
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center ${accent}`}
                >
                  <Icon className="w-4 h-4" />
                </span>
              </div>
              <div>
                <div
                  className={`text-2xl font-extrabold text-slate-50 tracking-tight tabular-nums ${
                    mono ? "font-mono text-xl sm:text-2xl" : ""
                  }`}
                >
                  {value}
                </div>
                <div className="text-xs text-slate-400 mt-1">{sub}</div>
              </div>
            </Link>
          ))}
        </section>
      )}

      {/* Quick Actions */}
      <section className="glass-panel p-4 sm:p-5">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-3.5">
          Quick Actions
        </h2>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3">
          <Link
            to="/invoices?new=1"
            className="glass-card p-3.5 flex items-center gap-3 hover:border-emerald-500/40 hover:bg-emerald-500/5 min-h-[60px]"
          >
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                + New Invoice
              </div>
              <div className="text-[11px] text-slate-400 truncate hidden sm:block">
                GST tax invoice
              </div>
            </div>
          </Link>

          <Link
            to="/products?new=1"
            className="glass-card p-3.5 flex items-center gap-3 hover:border-sky-500/40 hover:bg-sky-500/5 min-h-[60px]"
          >
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-300 flex items-center justify-center shrink-0">
              <Package className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                + Add Product
              </div>
              <div className="text-[11px] text-slate-400 truncate hidden sm:block">
                HSN &amp; GST slab
              </div>
            </div>
          </Link>

          <Link
            to="/expenses?new=1"
            className="glass-card p-3.5 flex items-center gap-3 hover:border-rose-500/40 hover:bg-rose-500/5 min-h-[60px]"
          >
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 text-rose-300 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                + Record Expense
              </div>
              <div className="text-[11px] text-slate-400 truncate hidden sm:block">
                Daily overheads
              </div>
            </div>
          </Link>

          <Link
            to="/leads?new=1"
            className="glass-card p-3.5 flex items-center gap-3 hover:border-amber-500/40 hover:bg-amber-500/5 min-h-[60px]"
          >
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-300 flex items-center justify-center shrink-0">
              <Target className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                + Add Lead
              </div>
              <div className="text-[11px] text-slate-400 truncate hidden sm:block">
                CRM pipeline
              </div>
            </div>
          </Link>
        </div>
      </section>

      {/* Sales vs Purchases vs Expenses Chart */}
      {loading ? <ChartSkeleton /> : <RevenueChart monthly={summary?.monthly || []} />}

      {/* GST & Profit Reports */}
      <section className="glass-panel p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <span>GST, Profit &amp; Receivables</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Live output vs input tax credit, expenses, net profit, and GSTR-1 CSV export.
            </p>
          </div>
          <button
            type="button"
            id="export-sales-csv-btn"
            onClick={handleExportCsv}
            disabled={exporting}
            className="btn-secondary py-2 min-h-[42px] text-xs border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/15 self-start sm:self-auto"
          >
            {exporting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>{exporting ? "Exporting..." : "Export Sales CSV (GSTR-1)"}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
          <div className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Net GST Payable
            </div>
            <div
              className={`font-mono text-lg font-extrabold tabular-nums mt-1.5 ${
                netGstPayable > 0 ? "text-amber-300" : "text-emerald-300"
              }`}
            >
              {loading ? "—" : formatINR(Math.abs(netGstPayable))}
            </div>
            <div className="text-[10px] text-slate-400 font-mono mt-1">
              {netGstPayable < 0 ? "ITC Credit • " : ""}
              Out {formatINR(outputGst)} − In {formatINR(inputGst)}
            </div>
          </div>

          <Link
            to="/purchases"
            className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 hover:border-amber-500/40 p-4 transition-colors"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Total Purchases
            </div>
            <div className="font-mono text-lg font-extrabold text-slate-100 tabular-nums mt-1.5">
              {loading ? "—" : formatINR(totalPurchases)}
            </div>
            <div className="text-[10px] text-slate-400 font-mono mt-1">
              {summary?.total_purchase_bills ?? 0} bills • ITC {formatINR(inputGst)}
            </div>
          </Link>

          <Link
            to="/expenses"
            className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 hover:border-rose-500/40 p-4 transition-colors"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Total Expenses
            </div>
            <div className="font-mono text-lg font-extrabold text-rose-300 tabular-nums mt-1.5">
              {loading ? "—" : formatINR(totalExpenses)}
            </div>
            <div className="text-[10px] text-slate-400 mt-1">
              Operating overheads →
            </div>
          </Link>

          <Link
            to="/invoices?status=issued"
            className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 hover:border-sky-500/40 p-4 transition-colors"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Pending Receivables
            </div>
            <div
              className={`font-mono text-lg font-extrabold tabular-nums mt-1.5 ${
                totalReceivables > 0 ? "text-sky-300" : "text-slate-200"
              }`}
            >
              {loading ? "—" : formatINR(totalReceivables)}
            </div>
            <div className="text-[10px] text-slate-400 font-mono mt-1">
              Collected: {formatINR(totalReceived)}
            </div>
          </Link>

          <div className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Net Profit
            </div>
            <div
              className={`font-mono text-lg font-extrabold tabular-nums mt-1.5 ${
                netProfit >= 0 ? "text-emerald-300" : "text-rose-300"
              }`}
            >
              {loading ? "—" : formatINR(netProfit)}
            </div>
            <div className="text-[10px] text-slate-400 mt-1">
              Sales − Purchases − Expenses
            </div>
          </div>
        </div>
      </section>

      {/* Recent Invoices */}
      <section className="glass-panel overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800/80">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
            Recent Invoices
          </h2>
          <Link
            to="/invoices"
            className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1"
          >
            <span>View all</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {loading ? (
          <div className="p-4">
            <ListSkeleton count={3} />
          </div>
        ) : recentInvoices.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <FileText className="w-8 h-8 text-slate-600 mx-auto" />
            <div>
              <p className="text-sm text-slate-200 font-semibold">No invoices yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Create your first GST sales invoice to start tracking revenue.
              </p>
            </div>
            {isAdmin && (
              <Link to="/invoices?new=1" className="btn-primary py-2 text-xs">
                <Plus className="w-4 h-4" />
                <span>Create First Invoice</span>
              </Link>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {recentInvoices.map((inv) => (
              <Link
                key={inv.id}
                to="/invoices"
                className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-slate-800/35 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-sm font-semibold text-slate-100">
                      {inv.invoice_number}
                    </span>
                    <InvoiceStatusBadge status={inv.status} />
                  </div>
                  <div className="text-xs text-slate-400 mt-1 truncate">
                    {customerMap[inv.customer_id] || "Customer"} • {formatDate(inv.invoice_date)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-sm font-bold text-slate-100 tabular-nums">
                    {formatINR(inv.grand_total)}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    {Number(inv.igst_total) > 0 ? "IGST" : "CGST+SGST"}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
