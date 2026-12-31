-- Stage 11: Global Readiness (Multi-Country, Multi-Currency & Multi-Regime Tax Engine)
-- Backward-compatible defaults preserve Indian GST behavior for all existing companies.

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS country_code text NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS currency_code text NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS tax_regime text NOT NULL DEFAULT 'gst',
  ADD COLUMN IF NOT EXISTS tax_id_label text NOT NULL DEFAULT 'GSTIN',
  ADD COLUMN IF NOT EXISTS date_format text NOT NULL DEFAULT 'DD/MM/YYYY',
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Asia/Kolkata';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'companies_tax_regime_check'
      AND conrelid = 'public.companies'::regclass
  ) THEN
    ALTER TABLE public.companies
      ADD CONSTRAINT companies_tax_regime_check
      CHECK (tax_regime IN ('gst', 'vat', 'sales_tax', 'none'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'companies_date_format_check'
      AND conrelid = 'public.companies'::regclass
  ) THEN
    ALTER TABLE public.companies
      ADD CONSTRAINT companies_date_format_check
      CHECK (date_format IN ('DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'));
  END IF;
END
$$;
