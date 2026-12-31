import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Download,
  FileText,
  IndianRupee,
  Package,
  Plus,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Users,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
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
    },
    {
      label: "Low Stock Items",
      value: lowStockCount,
      sub: lowStockCount > 0 ? "Needs restocking" : "All levels healthy",
      icon: AlertTriangle,
      accent:
        lowStockCount > 0
          ? "text-amber-300 bg-amber-500/15 border-amber-500/30"
          : "text-slate-300 bg-slate-500/15 border-slate-500/25",
    },
    {
      label: "Total Customers",
      value: customers.length,
      sub: `${customers.filter((c) => c.gstin).length} GST registered`,
      icon: Users,
      accent: "text-sky-300 bg-sky-500/12 border-sky-500/25",
    },
    {
      label: "Invoices & Revenue",
      value: formatINR(totalRevenue),
      sub: `${invoices.length} invoices • ${formatINR(paidRevenue)} paid`,
      icon: IndianRupee,
      accent: "text-emerald-300 bg-emerald-500/12 border-emerald-500/25",
      mono: true,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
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
            className="btn-secondary px-3 py-2"
            disabled={loading}
            aria-label="Refresh dashboard"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {isAdmin && (
            <Link to="/invoices?new=1" className="btn-primary py-2">
              <Plus className="w-4 h-4" />
              <span>New Invoice</span>
            </Link>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-500/35 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {isAdmin && (!company?.gstin || !company?.state_code) && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs text-amber-200">
          <span>
            Complete your <strong>GSTIN &amp; home state code</strong> in Settings for automatic
            CGST/SGST vs IGST invoice calculation and compliant PDF tax invoices.
          </span>
          <Link
            to="/settings"
            className="inline-flex items-center gap-1 font-semibold text-amber-300 hover:text-amber-100 whitespace-nowrap"
          >
            <span>Open Settings</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* KPI Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
        {kpis.map(({ label, value, sub, icon: Icon, accent, mono }) => (
          <div key={label} className="glass-panel p-4 sm:p-5 flex flex-col justify-between gap-3">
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
                {loading ? "—" : value}
              </div>
              <div className="text-xs text-slate-400 mt-1">{sub}</div>
            </div>
          </div>
        ))}
      </section>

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
            className="btn-secondary py-2 text-xs border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/15 self-start sm:self-auto"
          >
            <Download className="w-4 h-4" />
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

          <div className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Total Purchases
            </div>
            <div className="font-mono text-lg font-extrabold text-slate-100 tabular-nums mt-1.5">
              {loading ? "—" : formatINR(totalPurchases)}
            </div>
            <div className="text-[10px] text-slate-400 font-mono mt-1">
              {summary?.total_purchase_bills ?? 0} bills • ITC {formatINR(inputGst)}
            </div>
          </div>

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

          <div className="rounded-xl bg-obsidian-950/70 border border-slate-800/80 p-4">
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
          </div>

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

      {/* Quick Actions */}
      <section className="glass-panel p-4 sm:p-5">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-3.5">
          Quick Actions
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <Link
            to="/invoices?new=1"
            className="glass-card p-3.5 flex items-center justify-between hover:border-emerald-500/40 hover:bg-emerald-500/5"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                <FileText className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-100">Create Invoice</div>
                <div className="text-xs text-slate-400">CGST/SGST or IGST</div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-500" />
          </Link>

          <Link
            to="/purchases"
            className="glass-card p-3.5 flex items-center justify-between hover:border-emerald-500/40 hover:bg-emerald-500/5"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-teal-500/15 text-teal-300 flex items-center justify-center">
                <ShoppingBag className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-100">Purchase Bills</div>
                <div className="text-xs text-slate-400">Auto stock-in &amp; ITC</div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-500" />
          </Link>

          <Link
            to="/products?new=1"
            className="glass-card p-3.5 flex items-center justify-between hover:border-emerald-500/40 hover:bg-emerald-500/5"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-300 flex items-center justify-center">
                <Package className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-100">Add Product</div>
                <div className="text-xs text-slate-400">HSN &amp; GST slab</div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-500" />
          </Link>

          <Link
            to="/customers?new=1"
            className="glass-card p-3.5 flex items-center justify-between hover:border-emerald-500/40 hover:bg-emerald-500/5"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-300 flex items-center justify-center">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-100">Add Customer</div>
                <div className="text-xs text-slate-400">GSTIN &amp; state</div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-500" />
          </Link>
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
          <div className="p-8 text-center text-sm text-slate-400">Loading workspace data...</div>
        ) : recentInvoices.length === 0 ? (
          <div className="p-8 text-center">
            <FileText className="w-8 h-8 text-slate-600 mx-auto mb-2" />
            <p className="text-sm text-slate-300 font-medium">No invoices yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Add a product and customer, then issue your first GST invoice.
            </p>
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
