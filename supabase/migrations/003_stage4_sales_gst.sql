-- =========================================================
-- Stage 4: Customers & Indian GST Sales Invoicing
-- =========================================================

-- 1) Add GST profile columns to existing companies table (nullable for compatibility)
ALTER TABLE public.companies
    ADD COLUMN IF NOT EXISTS gstin text,
    ADD COLUMN IF NOT EXISTS state_code text;

-- 2) CUSTOMERS (Scoped by company_id)
CREATE TABLE IF NOT EXISTS public.customers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    name text NOT NULL,
    phone text,
    email text,
    gstin text,
    state_code text,
    billing_address text,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_company_id_active
    ON public.customers(company_id, is_active);

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
    BEFORE UPDATE ON public.customers
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3) INVOICES (Scoped by company_id)
CREATE TABLE IF NOT EXISTS public.invoices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    invoice_number text NOT NULL,
    invoice_date date NOT NULL DEFAULT CURRENT_DATE,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid', 'cancelled')),
    place_of_supply text,
    subtotal numeric(12,2) NOT NULL DEFAULT 0,
    cgst_total numeric(12,2) NOT NULL DEFAULT 0,
    sgst_total numeric(12,2) NOT NULL DEFAULT 0,
    igst_total numeric(12,2) NOT NULL DEFAULT 0,
    grand_total numeric(12,2) NOT NULL DEFAULT 0,
    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_company_number_unique
    ON public.invoices(company_id, invoice_number);

CREATE INDEX IF NOT EXISTS idx_invoices_company_status
    ON public.invoices(company_id, status);

CREATE INDEX IF NOT EXISTS idx_invoices_customer_id
    ON public.invoices(customer_id);

DROP TRIGGER IF EXISTS trg_invoices_updated_at ON public.invoices;
CREATE TRIGGER trg_invoices_updated_at
    BEFORE UPDATE ON public.invoices
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4) INVOICE ITEMS (Line-level Indian GST breakdown)
CREATE TABLE IF NOT EXISTS public.invoice_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    description text NOT NULL,
    hsn_code text,
    qty numeric(12,2) NOT NULL CHECK (qty > 0),
    unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
    gst_rate numeric(5,2) NOT NULL CHECK (gst_rate IN (0, 5, 12, 18, 28)),
    taxable_amount numeric(12,2) NOT NULL,
    cgst_amount numeric(12,2) NOT NULL DEFAULT 0,
    sgst_amount numeric(12,2) NOT NULL DEFAULT 0,
    igst_amount numeric(12,2) NOT NULL DEFAULT 0,
    line_total numeric(12,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invoice_items_company_id
    ON public.invoice_items(company_id);

CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice_id
    ON public.invoice_items(invoice_id);

CREATE INDEX IF NOT EXISTS idx_invoice_items_product_id
    ON public.invoice_items(product_id);

-- =========================================================
-- 5) ROW LEVEL SECURITY (Multi-Tenant Isolation)
-- =========================================================
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;

-- CUSTOMERS
DROP POLICY IF EXISTS customers_select_same_company ON public.customers;
CREATE POLICY customers_select_same_company
    ON public.customers FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS customers_insert_admin ON public.customers;
CREATE POLICY customers_insert_admin
    ON public.customers FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS customers_update_admin ON public.customers;
CREATE POLICY customers_update_admin
    ON public.customers FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS customers_delete_admin ON public.customers;
CREATE POLICY customers_delete_admin
    ON public.customers FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- INVOICES
DROP POLICY IF EXISTS invoices_select_same_company ON public.invoices;
CREATE POLICY invoices_select_same_company
    ON public.invoices FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS invoices_insert_admin ON public.invoices;
CREATE POLICY invoices_insert_admin
    ON public.invoices FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS invoices_update_admin ON public.invoices;
CREATE POLICY invoices_update_admin
    ON public.invoices FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS invoices_delete_admin ON public.invoices;
CREATE POLICY invoices_delete_admin
    ON public.invoices FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- INVOICE ITEMS
DROP POLICY IF EXISTS invoice_items_select_same_company ON public.invoice_items;
CREATE POLICY invoice_items_select_same_company
    ON public.invoice_items FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS invoice_items_insert_admin ON public.invoice_items;
CREATE POLICY invoice_items_insert_admin
    ON public.invoice_items FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS invoice_items_update_admin ON public.invoice_items;
CREATE POLICY invoice_items_update_admin
    ON public.invoice_items FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS invoice_items_delete_admin ON public.invoice_items;
CREATE POLICY invoice_items_delete_admin
    ON public.invoice_items FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());
