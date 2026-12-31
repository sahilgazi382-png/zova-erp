-- =========================================================
-- Stage 8: Quotations, Payment Recording & Business Expenses
-- =========================================================

-- 1) QUOTATIONS (Scoped by company_id)
CREATE TABLE IF NOT EXISTS public.quotations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    quote_number text NOT NULL,
    quote_date date NOT NULL DEFAULT CURRENT_DATE,
    valid_until date,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'converted', 'rejected')),
    place_of_supply text,
    subtotal numeric(12,2) NOT NULL DEFAULT 0,
    cgst_total numeric(12,2) NOT NULL DEFAULT 0,
    sgst_total numeric(12,2) NOT NULL DEFAULT 0,
    igst_total numeric(12,2) NOT NULL DEFAULT 0,
    grand_total numeric(12,2) NOT NULL DEFAULT 0,
    notes text,
    converted_invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quotations_company_number_unique
    ON public.quotations(company_id, quote_number);

CREATE INDEX IF NOT EXISTS idx_quotations_company_status
    ON public.quotations(company_id, status);

CREATE INDEX IF NOT EXISTS idx_quotations_customer_id
    ON public.quotations(customer_id);

CREATE INDEX IF NOT EXISTS idx_quotations_converted_invoice_id
    ON public.quotations(converted_invoice_id)
    WHERE converted_invoice_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_quotations_updated_at ON public.quotations;
CREATE TRIGGER trg_quotations_updated_at
    BEFORE UPDATE ON public.quotations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2) QUOTATION ITEMS (Line-level GST breakdown)
CREATE TABLE IF NOT EXISTS public.quotation_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    quotation_id uuid NOT NULL REFERENCES public.quotations(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_quotation_items_company_id
    ON public.quotation_items(company_id);

CREATE INDEX IF NOT EXISTS idx_quotation_items_quotation_id
    ON public.quotation_items(quotation_id);

CREATE INDEX IF NOT EXISTS idx_quotation_items_product_id
    ON public.quotation_items(product_id);

-- 3) PAYMENTS (Scoped by company_id, linked to invoices)
CREATE TABLE IF NOT EXISTS public.payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    amount numeric(12,2) NOT NULL CHECK (amount > 0),
    payment_date date NOT NULL DEFAULT CURRENT_DATE,
    mode text NOT NULL CHECK (mode IN ('cash', 'upi', 'bank_transfer', 'card', 'cheque')),
    reference text,
    notes text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_company_id
    ON public.payments(company_id);

CREATE INDEX IF NOT EXISTS idx_payments_invoice_id
    ON public.payments(invoice_id);

-- 4) EXPENSES (Scoped by company_id)
CREATE TABLE IF NOT EXISTS public.expenses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    category text NOT NULL,
    title text NOT NULL,
    amount numeric(12,2) NOT NULL CHECK (amount > 0),
    expense_date date NOT NULL DEFAULT CURRENT_DATE,
    payment_mode text NOT NULL DEFAULT 'cash',
    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_company_category
    ON public.expenses(company_id, category);

CREATE INDEX IF NOT EXISTS idx_expenses_company_date
    ON public.expenses(company_id, expense_date DESC);

DROP TRIGGER IF EXISTS trg_expenses_updated_at ON public.expenses;
CREATE TRIGGER trg_expenses_updated_at
    BEFORE UPDATE ON public.expenses
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- 5) ROW LEVEL SECURITY (Multi-Tenant Isolation)
-- =========================================================
ALTER TABLE public.quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotation_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

-- QUOTATIONS
DROP POLICY IF EXISTS quotations_select_same_company ON public.quotations;
CREATE POLICY quotations_select_same_company
    ON public.quotations FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS quotations_insert_admin ON public.quotations;
CREATE POLICY quotations_insert_admin
    ON public.quotations FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS quotations_update_admin ON public.quotations;
CREATE POLICY quotations_update_admin
    ON public.quotations FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS quotations_delete_admin ON public.quotations;
CREATE POLICY quotations_delete_admin
    ON public.quotations FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- QUOTATION ITEMS
DROP POLICY IF EXISTS quotation_items_select_same_company ON public.quotation_items;
CREATE POLICY quotation_items_select_same_company
    ON public.quotation_items FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS quotation_items_insert_admin ON public.quotation_items;
CREATE POLICY quotation_items_insert_admin
    ON public.quotation_items FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS quotation_items_update_admin ON public.quotation_items;
CREATE POLICY quotation_items_update_admin
    ON public.quotation_items FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS quotation_items_delete_admin ON public.quotation_items;
CREATE POLICY quotation_items_delete_admin
    ON public.quotation_items FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- PAYMENTS
DROP POLICY IF EXISTS payments_select_same_company ON public.payments;
CREATE POLICY payments_select_same_company
    ON public.payments FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS payments_insert_admin ON public.payments;
CREATE POLICY payments_insert_admin
    ON public.payments FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS payments_update_admin ON public.payments;
CREATE POLICY payments_update_admin
    ON public.payments FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS payments_delete_admin ON public.payments;
CREATE POLICY payments_delete_admin
    ON public.payments FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- EXPENSES
DROP POLICY IF EXISTS expenses_select_same_company ON public.expenses;
CREATE POLICY expenses_select_same_company
    ON public.expenses FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS expenses_insert_admin ON public.expenses;
CREATE POLICY expenses_insert_admin
    ON public.expenses FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS expenses_update_admin ON public.expenses;
CREATE POLICY expenses_update_admin
    ON public.expenses FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS expenses_delete_admin ON public.expenses;
CREATE POLICY expenses_delete_admin
    ON public.expenses FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());
