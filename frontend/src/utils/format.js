export function round2(value) {
  const num = Number(value) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function formatINR(value) {
  const num = Number(value) || 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatQty(value) {
  const num = Number(value) || 0;
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}

export function formatDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

/**
 * Mirrors backend CGST/SGST vs IGST exact-paisa calculation for live invoice preview.
 */
export function calculateInvoicePreview({ items, companyStateCode, supplyStateCode }) {
  const cState = (companyStateCode || "").trim().toUpperCase();
  const sState = (supplyStateCode || "").trim().toUpperCase();
  const isInterState = Boolean(cState && sState && cState !== sState);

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
    const totalTax = round2((taxable * gstRate) / 100);

    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    if (isInterState) {
      igst = totalTax;
    } else {
      cgst = round2(totalTax / 2);
      sgst = round2(totalTax - cgst);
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
    isInterState,
    subtotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    grandTotal,
    lines,
  };
}
