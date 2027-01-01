import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Building2,
  Download,
  FileSpreadsheet,
  Landmark,
  Layers,
  Loader2,
  Mail,
  MessageCircle,
  Printer,
  RefreshCw,
  Search,
  Share2,
  Truck,
  Users,
} from "lucide-react";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import { PageHeader } from "../components/PageHeader";
import { PrintableStatement } from "../components/PrintableStatement";
import { AccountingCoaTab } from "../components/AccountingCoaTab";
import { AccountingJournalsTab } from "../components/AccountingJournalsTab";
import { AccountingBankTab } from "../components/AccountingBankTab";
import { AccountingReportsTab } from "../components/AccountingReportsTab";
import { AccountingAssetsTab } from "../components/AccountingAssetsTab";
import { KpiGridSkeleton, ListSkeleton } from "../components/Skeleton";
import { formatCurrency, formatDate, getTaxLabels } from "../utils/format";
import {
  buildMailtoUrl,
  buildWhatsAppShareUrl,
  canUseNativeShare,
  downloadElementAsPdf,
  sanitizeFilename,
} from "../utils/pdfExport";

const ENTRY_TYPE_STYLES = {
  opening: "bg-[#18181b] text-zinc-300 border-[#27272a]",
  invoice: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  payment: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  purchase_bill: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  payment_out: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
};

const ENTRY_TYPE_LABELS = {
  opening: "Opening",
  invoice: "Invoice",
  payment: "Payment",
  purchase_bill: "Purchase Bill",
  payment_out: "Paid",
};

function csvEscape(value) {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function LedgerPage() {
  const { company } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const tax = getTaxLabels(company);
  const money = (v) => formatCurrency(v, tax.currencyCode);
  const fmtDate = (v) => formatDate(v, tax.dateFormat);

  const initialType =
    searchParams.get("type") === "supplier" ? "supplier" : "customer";
  const initialId = searchParams.get("id") || "";

  const [sectionTab, setSectionTab] = useState(() => {
    const t = searchParams.get("tab");
    return ["partners", "coa", "journals", "bank", "reports", "assets"].includes(t) ? t : "partners";
  });
  const [partnerType, setPartnerType] = useState(initialType);
  const [selectedId, setSelectedId] = useState(initialId);
  const [partnerSearch, setPartnerSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [summary, setSummary] = useState(() => api.peekCache("/ledger/summary") || null);
  const [summaryLoading, setSummaryLoading] = useState(
    () => api.peekCache("/ledger/summary") === undefined
  );
  const [statement, setStatement] = useState(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const loadSummary = useCallback(async () => {
    const cached = api.peekCache("/ledger/summary");
    if (cached) {
      setSummary(cached);
    } else {
      setSummaryLoading(true);
    }
    try {
      const data = await api.getLedgerSummary();
      setSummary(data || null);
    } catch (err) {
      if (!cached) {
        showToast(err.message || "Failed to load ledger summary", "error");
      }
    } finally {
      setSummaryLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  // Sync URL query params when navigated directly from Customers / Purchases / CommandPalette
  useEffect(() => {
    const qTab = searchParams.get("tab");
    if (qTab && ["partners", "coa", "journals", "bank", "reports", "assets"].includes(qTab)) {
      setSectionTab(qTab);
    }
    const qType = searchParams.get("type");
    const qId = searchParams.get("id");
    if (qType === "customer" || qType === "supplier") {
      setPartnerType(qType);
    }
    if (qId) {
      setSelectedId(qId);
    }
  }, [searchParams]);

  const loadStatement = useCallback(async () => {
    if (!selectedId) {
      setStatement(null);
      return;
    }
    const params = {};
    if (fromDate) params.from_date = fromDate;
    if (toDate) params.to_date = toDate;
    const cachePath =
      partnerType === "supplier"
        ? `/ledger/suppliers/${selectedId}`
        : `/ledger/customers/${selectedId}`;
    const cachedStmt = api.peekCache(cachePath, params);
    if (cachedStmt) {
      setStatement(cachedStmt);
    } else {
      setStatementLoading(true);
    }
    try {
      const data =
        partnerType === "supplier"
          ? await api.getSupplierLedger(selectedId, params)
          : await api.getCustomerLedger(selectedId, params);
      setStatement(data || null);
    } catch (err) {
      if (!cachedStmt) {
        setStatement(null);
        showToast(err.message || "Failed to load statement of account", "error");
      }
    } finally {
      setStatementLoading(false);
    }
  }, [partnerType, selectedId, fromDate, toDate, showToast]);

  useEffect(() => {
    loadStatement();
  }, [loadStatement]);

  useEffect(() => {
    const onRetry = () => {
      loadSummary();
      if (selectedId) loadStatement();
    };
    window.addEventListener("zova:retry", onRetry);
    return () => window.removeEventListener("zova:retry", onRetry);
  }, [loadSummary, loadStatement, selectedId]);

  useEffect(() => {
    const clearPrintMode = () => {
      document.body.classList.remove("printing-invoice");
    };
    window.addEventListener("afterprint", clearPrintMode);
    return () => {
      window.removeEventListener("afterprint", clearPrintMode);
      clearPrintMode();
    };
  }, []);

  const partners = useMemo(() => {
    const list =
      partnerType === "supplier"
        ? summary?.suppliers || []
        : summary?.customers || [];
    const q = partnerSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (p) =>
        (p.name || "").toLowerCase().includes(q) ||
        (p.gstin || "").toLowerCase().includes(q) ||
        (p.email || "").toLowerCase().includes(q) ||
        (p.phone || "").toLowerCase().includes(q)
    );
  }, [summary, partnerType, partnerSearch]);

  const activeAgeing =
    partnerType === "supplier"
      ? summary?.payable_ageing || {}
      : summary?.receivable_ageing || {};

  const age61Plus =
    (Number(activeAgeing.days_61_90) || 0) + (Number(activeAgeing.days_90_plus) || 0);

  const handleSelectPartner = (type, id) => {
    setPartnerType(type);
    setSelectedId(id);
    setSearchParams({ type, id }, { replace: true });
  };

  const handleSwitchTab = (nextType) => {
    setPartnerType(nextType);
    setSelectedId("");
    setStatement(null);
    setPartnerSearch("");
    setSearchParams({ type: nextType }, { replace: true });
  };

  const handleExportCsv = () => {
    if (!statement) return;
    const isCustomer = statement.partner_type === "customer";
    const partnerName = (statement.partner?.name || "partner")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    const headers = [
      "Date",
      "Ref Number",
      "Type",
      "Description",
      "Debit",
      "Credit",
      "Running Balance",
    ];
    const rows = (statement.entries || []).map((row) => [
      row.date,
      row.ref_number,
      ENTRY_TYPE_LABELS[row.entry_type] || row.entry_type,
      row.description,
      Number(row.debit || 0).toFixed(2),
      Number(row.credit || 0).toFixed(2),
      Number(row.running_balance || 0).toFixed(2),
    ]);
    rows.push([
      "",
      "",
      "TOTAL",
      isCustomer ? "Closing Receivable Balance" : "Closing Payable Balance",
      Number(statement.period_debit || 0).toFixed(2),
      Number(statement.period_credit || 0).toFixed(2),
      Number(statement.closing_balance || 0).toFixed(2),
    ]);

    const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `zova-ledger-${partnerType}-${partnerName || "statement"}-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
    showToast("Statement CSV exported", "success");
  };

  const handlePrintStatement = () => {
    if (!statement) return;
    document.body.classList.add("printing-invoice");
    window.print();
  };

  const handleDownloadStatementPdf = async () => {
    if (!statement || exportingPdf) return;
    const sheetEl = document.getElementById("printable-statement-sheet");
    if (!sheetEl) {
      showToast("Statement layout is not ready yet. Please try again.", "error");
      return;
    }
    setExportingPdf(true);
    try {
      const partnerSlug = sanitizeFilename(statement.partner?.name, "Partner");
      const filename = `Statement-${partnerSlug}.pdf`;
      await downloadElementAsPdf(sheetEl, filename);
      showToast(`Downloaded ${filename}`, "success");
    } catch (err) {
      showToast(err.message || "Failed to generate statement PDF", "error");
    } finally {
      setExportingPdf(false);
    }
  };

  const getStatementShareData = () => {
    if (!statement) return null;
    const isCustomer = statement.partner_type === "customer";
    const partner = statement.partner || {};
    const companyName = company?.name || "ZOVA ERP";
    const periodLabel = `${
      statement.from_date ? fmtDate(statement.from_date) : "All time"
    } to ${statement.to_date ? fmtDate(statement.to_date) : "Today"}`;
    const netBalance = isCustomer ? statement.net_balance_due : statement.net_payable;
    const title = `Statement of Account - ${partner.name || "Partner"}`;
    const lines = [
      `Hello${partner.name ? ` ${partner.name}` : ""},`,
      "",
      `Here is your Statement of Account summary from ${companyName}:`,
      `• Period: ${periodLabel}`,
      `• ${isCustomer ? "Total Invoiced" : "Total Billed"}: ${money(
        isCustomer ? statement.total_invoiced : statement.total_billed
      )}`,
      `• Total Paid: ${money(statement.total_paid)}`,
      `• ${isCustomer ? "Net Balance Due" : "Net Payable"}: ${money(netBalance)}`,
      "",
      `Please let us know if you have any questions.`,
      companyName,
    ];
    const text = lines.join("\n");
    return {
      title: `${title} (${companyName})`,
      text,
      phone: partner.phone || "",
      email: partner.email || "",
      whatsAppUrl: buildWhatsAppShareUrl(partner.phone || "", text),
      mailtoUrl: buildMailtoUrl(partner.email || "", `${title} - ${companyName}`, text),
    };
  };

  const handleNativeShareStatement = async () => {
    const share = getStatementShareData();
    if (!share || !canUseNativeShare()) return;
    try {
      await navigator.share({ title: share.title, text: share.text });
    } catch (err) {
      if (err?.name !== "AbortError") {
        showToast("Unable to open share menu", "error");
      }
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        module="Accounting"
        title="Accounting & Partner Ledger"
        subtitle="Partner statements, Chart of Accounts, double-entry journals, bank reconciliation, financial reports, fixed assets, and fiscal lock."
        actions={
          sectionTab === "partners" && (
            <button
              type="button"
              onClick={() => {
                loadSummary();
                if (selectedId) loadStatement();
              }}
              disabled={summaryLoading || statementLoading}
              className="btn-secondary px-3"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  summaryLoading || statementLoading ? "animate-spin" : ""
                }`}
                strokeWidth={1.6}
              />
              <span className="text-xs">Refresh</span>
            </button>
          )
        }
      />

      {/* Section Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a] overflow-x-auto no-scrollbar -mx-1 px-1">
        {[
          { id: "partners", label: "Partner Ledger", icon: BookOpen },
          { id: "coa", label: "Chart of Accounts", icon: Layers },
          { id: "journals", label: "Journal Entries", icon: FileSpreadsheet },
          { id: "bank", label: "Bank & Recon", icon: Landmark },
          { id: "reports", label: "Reports & GST", icon: BarChart3 },
          { id: "assets", label: "Assets & Lock", icon: Building2 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = sectionTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSectionTab(tab.id);
                setSearchParams(tab.id === "partners" ? {} : { tab: tab.id }, { replace: true });
              }}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap min-h-[36px] ${
                active
                  ? "bg-[#27272a] text-zinc-100 border border-zinc-700"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {sectionTab === "coa" ? (
        <AccountingCoaTab />
      ) : sectionTab === "journals" ? (
        <AccountingJournalsTab />
      ) : sectionTab === "bank" ? (
        <AccountingBankTab />
      ) : sectionTab === "reports" ? (
        <AccountingReportsTab />
      ) : sectionTab === "assets" ? (
        <AccountingAssetsTab />
      ) : (
        <>
          {/* Summary KPIs */}
      {summaryLoading ? (
        <KpiGridSkeleton count={5} />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="surface-panel p-4">
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-400">
              <span>Total Receivable</span>
              <ArrowDownLeft className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.6} />
            </div>
            <div className="font-mono text-lg sm:text-xl font-semibold text-zinc-100 mt-1.5 tabular-nums">
              {money(summary?.total_receivable || 0)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5">
              {(summary?.overdue_count || 0) > 0
                ? `${summary.overdue_count} overdue (>30d)`
                : "No overdue invoices"}
            </div>
          </div>

          <div className="surface-panel p-4">
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-400">
              <span>Total Payable</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.6} />
            </div>
            <div className="font-mono text-lg sm:text-xl font-semibold text-zinc-100 mt-1.5 tabular-nums">
              {money(summary?.total_payable || 0)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5">
              {(summary?.suppliers || []).filter((s) => s.balance_payable > 0).length} open
              suppliers
            </div>
          </div>

          <div className="surface-panel p-4">
            <div className="text-[11px] font-medium text-zinc-400">0–30 Days</div>
            <div className="font-mono text-lg sm:text-xl font-semibold text-emerald-400 mt-1.5 tabular-nums">
              {money(activeAgeing.days_0_30 || 0)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5 capitalize">
              {partnerType} ageing
            </div>
          </div>

          <div className="surface-panel p-4">
            <div className="text-[11px] font-medium text-zinc-400">31–60 Days</div>
            <div className="font-mono text-lg sm:text-xl font-semibold text-amber-400 mt-1.5 tabular-nums">
              {money(activeAgeing.days_31_60 || 0)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5 capitalize">
              {partnerType} ageing
            </div>
          </div>

          <div className="surface-panel p-4 col-span-2 lg:col-span-1">
            <div className="text-[11px] font-medium text-zinc-400">61+ Days</div>
            <div className="font-mono text-lg sm:text-xl font-semibold text-rose-400 mt-1.5 tabular-nums">
              {money(age61Plus)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
              90+: {money(activeAgeing.days_90_plus || 0)}
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="grid grid-cols-2 sm:inline-grid gap-1 p-1 rounded-md bg-[#18181b] border border-[#27272a]">
        <button
          type="button"
          id="ledger-tab-customers"
          onClick={() => handleSwitchTab("customer")}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors min-h-[38px] ${
            partnerType === "customer"
              ? "bg-[#27272a] text-zinc-100 border border-zinc-700"
              : "text-zinc-400 hover:text-zinc-200 border border-transparent"
          }`}
        >
          <Users className="w-4 h-4" strokeWidth={1.6} />
          <span>Customers (Receivables)</span>
        </button>
        <button
          type="button"
          id="ledger-tab-suppliers"
          onClick={() => handleSwitchTab("supplier")}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors min-h-[38px] ${
            partnerType === "supplier"
              ? "bg-[#27272a] text-zinc-100 border border-zinc-700"
              : "text-zinc-400 hover:text-zinc-200 border border-transparent"
          }`}
        >
          <Truck className="w-4 h-4" strokeWidth={1.6} />
          <span>Suppliers (Payables)</span>
        </button>
      </div>

      {/* Main Split View: Partner List + Statement */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Partner Picker */}
        <div className="lg:col-span-4 surface-panel overflow-hidden">
          <div className="p-3 border-b border-[#27272a]">
            <div className="relative">
              <Search
                className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.6}
              />
              <input
                type="search"
                value={partnerSearch}
                onChange={(e) => setPartnerSearch(e.target.value)}
                placeholder={
                  partnerType === "supplier" ? "Search suppliers..." : "Search customers..."
                }
                className="input-field pl-9 min-h-[38px] text-xs"
              />
            </div>
          </div>

          {summaryLoading ? (
            <div className="p-3">
              <ListSkeleton count={4} />
            </div>
          ) : partners.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <BookOpen className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
              <div>
                <p className="text-sm font-medium text-zinc-300">
                  No {partnerType === "supplier" ? "suppliers" : "customers"} found
                </p>
                <p className="text-xs text-zinc-500 mt-1">
                  {partnerSearch
                    ? "Try a different search query."
                    : `Add your first ${partnerType} to track account statements.`}
                </p>
              </div>
              {!partnerSearch && (
                <Link
                  to={partnerType === "supplier" ? "/purchases" : "/customers?new=1"}
                  className="btn-primary text-xs py-1.5 min-h-[36px] inline-flex"
                >
                  {partnerType === "supplier" ? "Go to Suppliers" : "Add Customer"}
                </Link>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#27272a] max-h-[540px] overflow-y-auto">
              {partners.map((p) => {
                const isSelected = p.id === selectedId;
                const balance =
                  partnerType === "supplier" ? p.balance_payable : p.balance_due;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPartner(partnerType, p.id)}
                    className={`w-full text-left px-3.5 py-3 transition-colors flex items-center justify-between gap-3 ${
                      isSelected
                        ? "bg-[#18181b] border-l-2 border-zinc-100"
                        : "hover:bg-[#18181b]/60 border-l-2 border-transparent"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-zinc-100 truncate">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5 truncate">
                        {p.gstin ? (
                          <span className="font-mono">{p.gstin}</span>
                        ) : (
                          `${
                            partnerType === "supplier" ? p.bill_count : p.invoice_count
                          } docs`
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          balance > 0 ? "text-zinc-100" : "text-zinc-500"
                        }`}
                      >
                        {money(balance)}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {balance > 0
                          ? partnerType === "supplier"
                            ? "Payable"
                            : "Due"
                          : "Settled"}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Statement Viewer */}
        <div className="lg:col-span-8 space-y-4">
          {!selectedId ? (
            <div className="surface-panel p-12 text-center space-y-2">
              <BookOpen className="w-8 h-8 text-zinc-600 mx-auto" strokeWidth={1.5} />
              <h2 className="text-sm font-semibold text-zinc-200">
                Select a {partnerType === "supplier" ? "supplier" : "customer"} to view
                statement
              </h2>
              <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                Review chronological debits, credits, running balance, ageing buckets, and
                export or print an A4 Statement of Account.
              </p>
            </div>
          ) : statementLoading ? (
            <div className="surface-panel p-5">
              <ListSkeleton count={5} />
            </div>
          ) : !statement ? (
            <div className="surface-panel p-10 text-center text-sm text-zinc-400">
              Unable to load statement for this account.
            </div>
          ) : (
            <>
              {/* Statement Header & Controls */}
              <div className="surface-panel p-4 sm:p-5 space-y-4">
                <div className="flex flex-col gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                      Statement of Account
                    </div>
                    <h2 className="text-lg font-semibold text-zinc-100 truncate mt-0.5">
                      {statement.partner?.name}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400 mt-1">
                      {statement.partner?.gstin && (
                        <span className="font-mono">
                          {tax.taxIdLabel}: {statement.partner.gstin}
                        </span>
                      )}
                      {statement.partner?.email && <span>{statement.partner.email}</span>}
                      {statement.partner?.phone && (
                        <span className="font-mono">{statement.partner.phone}</span>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const share = getStatementShareData();
                    return (
                      <div className="flex flex-wrap items-center gap-2 print:hidden">
                        <button
                          type="button"
                          id="ledger-export-csv-btn"
                          onClick={handleExportCsv}
                          className="btn-secondary py-1.5 px-3 min-h-[38px] text-xs"
                        >
                          <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                          <span>Export CSV</span>
                        </button>
                        <button
                          type="button"
                          id="ledger-print-btn"
                          onClick={handlePrintStatement}
                          className="btn-secondary py-1.5 px-3 min-h-[38px] text-xs"
                        >
                          <Printer className="w-3.5 h-3.5" strokeWidth={1.6} />
                          <span>Print Statement</span>
                        </button>
                        <button
                          type="button"
                          id="ledger-download-pdf-btn"
                          onClick={handleDownloadStatementPdf}
                          disabled={exportingPdf}
                          className="btn-primary py-1.5 px-3 min-h-[38px] text-xs"
                        >
                          {exportingPdf ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                          )}
                          <span>{exportingPdf ? "Generating..." : "Download PDF"}</span>
                        </button>
                        {share && (
                          <>
                            <a
                              id="ledger-whatsapp-btn"
                              href={share.whatsAppUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-md border border-[#27272a] bg-[#18181b] hover:border-emerald-500/40 hover:bg-emerald-500/10 text-xs font-medium text-emerald-400 transition-colors"
                              title={
                                share.phone
                                  ? `Send on WhatsApp (${share.phone})`
                                  : "Share statement on WhatsApp"
                              }
                            >
                              <MessageCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                              <span>WhatsApp</span>
                            </a>
                            <a
                              id="ledger-email-btn"
                              href={share.mailtoUrl}
                              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-md border border-[#27272a] bg-[#18181b] hover:border-sky-500/40 hover:bg-sky-500/10 text-xs font-medium text-sky-400 transition-colors"
                              title={
                                share.email
                                  ? `Email statement to ${share.email}`
                                  : "Share statement via email"
                              }
                            >
                              <Mail className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                              <span>Email</span>
                            </a>
                            {canUseNativeShare() && (
                              <button
                                type="button"
                                id="ledger-native-share-btn"
                                onClick={handleNativeShareStatement}
                                className="btn-secondary py-1.5 px-2.5 min-h-[38px] text-xs"
                                title="Share via device menu"
                                aria-label="Share statement summary"
                              >
                                <Share2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Date Range Filter */}
                <div className="grid grid-cols-2 sm:flex sm:items-end gap-2.5 pt-3 border-t border-[#27272a]">
                  <div>
                    <label htmlFor="ledger-from-date" className="label-text mb-1">
                      From Date
                    </label>
                    <input
                      id="ledger-from-date"
                      type="date"
                      value={fromDate}
                      onChange={(e) => setFromDate(e.target.value)}
                      className="input-field py-1.5 min-h-[38px] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="ledger-to-date" className="label-text mb-1">
                      To Date
                    </label>
                    <input
                      id="ledger-to-date"
                      type="date"
                      value={toDate}
                      onChange={(e) => setToDate(e.target.value)}
                      className="input-field py-1.5 min-h-[38px] text-xs font-mono"
                    />
                  </div>
                  {(fromDate || toDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setFromDate("");
                        setToDate("");
                      }}
                      className="btn-secondary py-1.5 px-3 min-h-[38px] text-xs col-span-2 sm:col-span-1"
                    >
                      Clear Dates
                    </button>
                  )}
                </div>

                {/* Statement Totals */}
                <div className="grid grid-cols-3 gap-2.5 pt-1">
                  <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3">
                    <div className="text-[11px] text-zinc-500">
                      {partnerType === "supplier" ? "Total Billed" : "Total Invoiced"}
                    </div>
                    <div className="font-mono text-sm font-semibold text-zinc-100 mt-0.5 tabular-nums">
                      {money(
                        partnerType === "supplier"
                          ? statement.total_billed
                          : statement.total_invoiced
                      )}
                    </div>
                  </div>
                  <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3">
                    <div className="text-[11px] text-zinc-500">Total Paid</div>
                    <div className="font-mono text-sm font-semibold text-emerald-400 mt-0.5 tabular-nums">
                      {money(statement.total_paid)}
                    </div>
                  </div>
                  <div className="rounded-md bg-[#18181b] border border-[#27272a] p-3">
                    <div className="text-[11px] text-zinc-500">
                      {partnerType === "supplier" ? "Net Payable" : "Balance Due"}
                    </div>
                    <div className="font-mono text-sm font-semibold text-zinc-100 mt-0.5 tabular-nums">
                      {money(
                        partnerType === "supplier"
                          ? statement.net_payable
                          : statement.net_balance_due
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Statement Entries Table */}
              <div className="table-shell">
                <div className="hidden md:block overflow-x-auto max-h-[520px] overflow-y-auto">
                  <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                    <thead className="table-head">
                      <tr>
                        <th className="py-2.5 px-3.5 font-medium">Date</th>
                        <th className="py-2.5 px-3.5 font-medium">Ref #</th>
                        <th className="py-2.5 px-3.5 font-medium">Type</th>
                        <th className="py-2.5 px-3.5 font-medium">Description</th>
                        <th className="py-2.5 px-3.5 font-medium text-right">Debit</th>
                        <th className="py-2.5 px-3.5 font-medium text-right">Credit</th>
                        <th className="py-2.5 px-3.5 font-medium text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(statement.entries || []).length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="py-10 text-center text-xs text-zinc-500"
                          >
                            No transactions recorded in this date range.
                          </td>
                        </tr>
                      ) : (
                        statement.entries.map((row) => (
                          <tr key={row.id} className="table-row">
                            <td className="py-2.5 px-3.5 font-mono text-zinc-400 whitespace-nowrap tabular-nums">
                              {fmtDate(row.date)}
                            </td>
                            <td className="py-2.5 px-3.5 font-mono text-zinc-200 whitespace-nowrap tabular-nums">
                              {row.ref_number}
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                                  ENTRY_TYPE_STYLES[row.entry_type] ||
                                  ENTRY_TYPE_STYLES.opening
                                }`}
                              >
                                {ENTRY_TYPE_LABELS[row.entry_type] || row.entry_type}
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 text-zinc-300">{row.description}</td>
                            <td className="py-2.5 px-3.5 text-right font-mono text-zinc-200 tabular-nums whitespace-nowrap">
                              {row.debit > 0 ? money(row.debit) : "—"}
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-mono text-emerald-400 tabular-nums whitespace-nowrap">
                              {row.credit > 0 ? money(row.credit) : "—"}
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-zinc-100 tabular-nums whitespace-nowrap">
                              {money(row.running_balance)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Stacked Rows */}
                <div className="md:hidden divide-y divide-[#27272a]">
                  {(statement.entries || []).length === 0 ? (
                    <div className="p-8 text-center text-xs text-zinc-500">
                      No transactions recorded in this date range.
                    </div>
                  ) : (
                    statement.entries.map((row) => (
                      <div key={row.id} className="p-3.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                              ENTRY_TYPE_STYLES[row.entry_type] || ENTRY_TYPE_STYLES.opening
                            }`}
                          >
                            {ENTRY_TYPE_LABELS[row.entry_type] || row.entry_type}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                            {fmtDate(row.date)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-zinc-200 truncate">
                              {row.ref_number}
                            </div>
                            <div className="text-[11px] text-zinc-400">{row.description}</div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono text-xs font-semibold text-zinc-100 tabular-nums">
                              {money(row.running_balance)}
                            </div>
                            <div className="font-mono text-[10px] text-zinc-400 tabular-nums">
                              {row.debit > 0
                                ? `Dr ${money(row.debit)}`
                                : row.credit > 0
                                ? `Cr ${money(row.credit)}`
                                : "—"}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Account Ageing Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  ["0–30 Days", statement.ageing?.days_0_30],
                  ["31–60 Days", statement.ageing?.days_31_60],
                  ["61–90 Days", statement.ageing?.days_61_90],
                  ["90+ Days", statement.ageing?.days_90_plus],
                ].map(([label, val]) => (
                  <div key={label} className="surface-panel p-3">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                      {label}
                    </div>
                    <div className="font-mono text-sm font-semibold text-zinc-100 mt-0.5 tabular-nums">
                      {money(val || 0)}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Hidden A4 Printable Statement */}
      <PrintableStatement statement={statement} company={company} />
        </>
      )}
    </div>
  );
}
