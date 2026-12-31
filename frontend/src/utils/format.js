const CURRENCY_LOCALES = {
  INR: "en-IN",
  USD: "en-US",
  EUR: "de-DE",
  GBP: "en-GB",
  AED: "en-AE",
  SGD: "en-SG",
  AUD: "en-AU",
  CAD: "en-CA",
};

const CURRENCY_SYMBOLS = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
  AED: "AED",
  SGD: "S$",
  AUD: "A$",
  CAD: "C$",
};

export function round2(value) {
  const num = Number(value) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function getCurrencySymbol(currencyCode = "INR") {
  const code = String(currencyCode || "INR").toUpperCase();
  return CURRENCY_SYMBOLS[code] || code;
}

export function formatCurrency(value, currencyCode = "INR") {
  const num = Number(value) || 0;
  const code = String(currencyCode || "INR").toUpperCase();
  const locale = CURRENCY_LOCALES[code] || "en-US";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${code} ${num.toFixed(2)}`;
  }
}

export function formatCurrencyCompact(value, currencyCode = "INR") {
  const num = Number(value) || 0;
  const code = String(currencyCode || "INR").toUpperCase();
  const sym = getCurrencySymbol(code);
  if (code === "INR") {
    if (num >= 10000000) return `${sym}${(num / 10000000).toFixed(1)}Cr`;
    if (num >= 100000) return `${sym}${(num / 100000).toFixed(1)}L`;
    if (num >= 1000) return `${sym}${(num / 1000).toFixed(num >= 10000 ? 0 : 1)}k`;
    return `${sym}${Math.round(num)}`;
  }
  if (num >= 1000000) return `${sym}${(num / 1000000).toFixed(1)}M`;
  if (num >= 1000) return `${sym}${(num / 1000).toFixed(num >= 10000 ? 0 : 1)}k`;
  return `${sym}${Math.round(num)}`;
}

// Backward-compatible helper defaulting to INR.
export function formatINR(value) {
  return formatCurrency(value, "INR");
}

export function formatQty(value) {
  const num = Number(value) || 0;
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}

export function formatDate(value, dateFormat = "DD/MM/YYYY") {
  if (!value) return "—";
  const raw = String(value);
  let y;
  let m;
  let d;
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    y = isoMatch[1];
    m = isoMatch[2];
    d = isoMatch[3];
  } else {
    const dt = new Date(value);
    if (Number.isNaN(dt.getTime())) return raw;
    y = String(dt.getFullYear());
    m = String(dt.getMonth() + 1).padStart(2, "0");
    d = String(dt.getDate()).padStart(2, "0");
  }

  if (dateFormat === "MM/DD/YYYY") return `${m}/${d}/${y}`;
  if (dateFormat === "YYYY-MM-DD") return `${y}-${m}-${d}`;
  return `${d}/${m}/${y}`;
}

export function getTaxLabels(company) {
  const regime = String(company?.tax_regime || "gst").toLowerCase();
  const taxIdLabel = company?.tax_id_label || (regime === "gst" ? "GSTIN" : "Tax ID");
  const currencyCode = String(company?.currency_code || "INR").toUpperCase();
  const dateFormat = company?.date_format || "DD/MM/YYYY";

  if (regime === "vat") {
    return {
      regime,
      currencyCode,
      dateFormat,
      isGst: false,
      isNone: false,
      usesSplitTax: false,
      taxName: "VAT",
      taxIdLabel,
      taxCodeLabel: "HSN / Tax Code",
      invoiceTitle: "VAT Invoice",
      invoiceTitleUpper: "VAT TAX INVOICE",
      exportLabel: "Export Sales CSV",
      singleTaxLabel: "VAT",
    };
  }
  if (regime === "sales_tax") {
    return {
      regime,
      currencyCode,
      dateFormat,
      isGst: false,
      isNone: false,
      usesSplitTax: false,
      taxName: "Sales Tax",
      taxIdLabel,
      taxCodeLabel: "Tax Code",
      invoiceTitle: "Tax Invoice",
      invoiceTitleUpper: "TAX INVOICE",
      exportLabel: "Export Sales CSV",
      singleTaxLabel: "Sales Tax",
    };
  }
  if (regime === "none") {
    return {
      regime,
      currencyCode,
      dateFormat,
      isGst: false,
      isNone: true,
      usesSplitTax: false,
      taxName: "Tax",
      taxIdLabel,
      taxCodeLabel: "Item Code",
      invoiceTitle: "Invoice",
      invoiceTitleUpper: "INVOICE",
      exportLabel: "Export Sales CSV",
      singleTaxLabel: "Tax",
    };
  }
  return {
    regime: "gst",
    currencyCode,
    dateFormat,
    isGst: true,
    isNone: false,
    usesSplitTax: true,
    taxName: "GST",
    taxIdLabel,
    taxCodeLabel: "HSN Code",
    invoiceTitle: "GST Tax Invoice",
    invoiceTitleUpper: "TAX INVOICE",
    exportLabel: "Export Sales CSV (GSTR-1)",
    singleTaxLabel: "IGST",
  };
}

/**
 * Mirrors backend multi-regime exact calculation for live invoice/quote/purchase previews.
 */
export function calculateInvoicePreview({
  items,
  companyStateCode,
  supplyStateCode,
  taxRegime = "gst",
}) {
  const regime = String(taxRegime || "gst").toLowerCase();
  const cState = (companyStateCode || "").trim().toUpperCase();
  const sState = (supplyStateCode || "").trim().toUpperCase();
  const isInterState =
    regime === "gst" && Boolean(cState && sState && cState !== sState);
  const isSingleTax = regime === "vat" || regime === "sales_tax";
  const isNoTax = regime === "none";

  let subtotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;
  let grandTotal = 0;

  const lines = items.map((item) => {
    const qty = Number(item.qty) || 0;
    const unitPrice = Number(item.unit_price) || 0;
    const gstRate = Number(item.gst_rate) || 0;
    const taxable = round2(qty * unitPrice);

    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    if (!isNoTax) {
      const totalTax = round2((taxable * gstRate) / 100);
      if (isSingleTax || isInterState) {
        igst = totalTax;
      } else {
        cgst = round2(totalTax / 2);
        sgst = round2(totalTax - cgst);
      }
    }
    const lineTotal = round2(taxable + cgst + sgst + igst);

    subtotal = round2(subtotal + taxable);
    cgstTotal = round2(cgstTotal + cgst);
    sgstTotal = round2(sgstTotal + sgst);
    igstTotal = round2(igstTotal + igst);
    grandTotal = round2(grandTotal + lineTotal);

    return {
      taxable_amount: taxable,
      cgst_amount: cgst,
      sgst_amount: sgst,
      igst_amount: igst,
      line_total: lineTotal,
    };
  });

  return {
    regime,
    isInterState,
    isSingleTax,
    isNoTax,
    subtotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    grandTotal,
    lines,
  };
}
