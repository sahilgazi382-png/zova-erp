export const CURRENCIES = [
  { code: "INR", label: "INR (₹) — Indian Rupee", symbol: "₹", locale: "en-IN" },
  { code: "USD", label: "USD ($) — US Dollar", symbol: "$", locale: "en-US" },
  { code: "EUR", label: "EUR (€) — Euro", symbol: "€", locale: "de-DE" },
  { code: "GBP", label: "GBP (£) — British Pound", symbol: "£", locale: "en-GB" },
  { code: "AED", label: "AED — UAE Dirham", symbol: "AED ", locale: "en-AE" },
  { code: "SGD", label: "SGD (S$) — Singapore Dollar", symbol: "S$", locale: "en-SG" },
  { code: "AUD", label: "AUD (A$) — Australian Dollar", symbol: "A$", locale: "en-AU" },
  { code: "CAD", label: "CAD (C$) — Canadian Dollar", symbol: "C$", locale: "en-CA" },
];

export const TAX_REGIMES = [
  { value: "gst", label: "GST (India / Split CGST+SGST or IGST)" },
  { value: "vat", label: "VAT (UK / EU / UAE / Global)" },
  { value: "sales_tax", label: "Sales Tax (US / Canada)" },
  { value: "none", label: "No Tax" },
];

export const DATE_FORMATS = [
  { value: "DD/MM/YYYY", label: "DD/MM/YYYY (31/12/2026)" },
  { value: "MM/DD/YYYY", label: "MM/DD/YYYY (12/31/2026)" },
  { value: "YYYY-MM-DD", label: "YYYY-MM-DD (2026-12-31)" },
];

export const TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "America/Toronto",
  "Australia/Sydney",
  "UTC",
];

export const COUNTRIES = [
  {
    code: "IN",
    name: "India",
    currency_code: "INR",
    tax_regime: "gst",
    tax_id_label: "GSTIN",
    date_format: "DD/MM/YYYY",
    timezone: "Asia/Kolkata",
  },
  {
    code: "US",
    name: "United States",
    currency_code: "USD",
    tax_regime: "sales_tax",
    tax_id_label: "EIN / Tax ID",
    date_format: "MM/DD/YYYY",
    timezone: "America/New_York",
  },
  {
    code: "GB",
    name: "United Kingdom",
    currency_code: "GBP",
    tax_regime: "vat",
    tax_id_label: "VAT Number",
    date_format: "DD/MM/YYYY",
    timezone: "Europe/London",
  },
  {
    code: "AE",
    name: "United Arab Emirates",
    currency_code: "AED",
    tax_regime: "vat",
    tax_id_label: "VAT TRN",
    date_format: "DD/MM/YYYY",
    timezone: "Asia/Dubai",
  },
  {
    code: "SG",
    name: "Singapore",
    currency_code: "SGD",
    tax_regime: "vat",
    tax_id_label: "GST Reg No.",
    date_format: "DD/MM/YYYY",
    timezone: "Asia/Singapore",
  },
  {
    code: "AU",
    name: "Australia",
    currency_code: "AUD",
    tax_regime: "vat",
    tax_id_label: "ABN",
    date_format: "DD/MM/YYYY",
    timezone: "Australia/Sydney",
  },
  {
    code: "CA",
    name: "Canada",
    currency_code: "CAD",
    tax_regime: "sales_tax",
    tax_id_label: "Business No.",
    date_format: "YYYY-MM-DD",
    timezone: "America/Toronto",
  },
  {
    code: "DE",
    name: "Germany",
    currency_code: "EUR",
    tax_regime: "vat",
    tax_id_label: "USt-IdNr.",
    date_format: "DD/MM/YYYY",
    timezone: "Europe/Berlin",
  },
  {
    code: "FR",
    name: "France",
    currency_code: "EUR",
    tax_regime: "vat",
    tax_id_label: "TVA Number",
    date_format: "DD/MM/YYYY",
    timezone: "Europe/Paris",
  },
  {
    code: "NL",
    name: "Netherlands",
    currency_code: "EUR",
    tax_regime: "vat",
    tax_id_label: "BTW Number",
    date_format: "DD/MM/YYYY",
    timezone: "Europe/Berlin",
  },
];

export function getCountryPreset(code) {
  return COUNTRIES.find((c) => c.code === code) || null;
}
