-- =========================================================
-- Stage 7: Suppliers, Purchase Bills & GST Reports
-- =========================================================

-- 1) SUPPLIERS (Scoped by company_id)
CREATE TABLE IF NOT EXISTS public.suppliers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    name text NOT NULL,
    phone text,
    email text,
    gstin text,
    state_code text,
    address text,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_suppliers_company_id_active
    ON public.suppliers(company_id, is_active);

DROP TRIGGER IF EXISTS trg_suppliers_updated_at ON public.suppliers;
CREATE TRIGGER trg_suppliers_updated_at
    BEFORE UPDATE ON public.suppliers
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2) PURCHASE BILLS (Scoped by company_id)
CREATE TABLE IF NOT EXISTS public.purchase_bills (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
    bill_number text NOT NULL,
    bill_date date NOT NULL DEFAULT CURRENT_DATE,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'received', 'paid', 'cancelled')),
    subtotal numeric(12,2) NOT NULL DEFAULT 0,
    cgst_total numeric(12,2) NOT NULL DEFAULT 0,
    sgst_total numeric(12,2) NOT NULL DEFAULT 0,
    igst_total numeric(12,2) NOT NULL DEFAULT 0,
    grand_total numeric(12,2) NOT NULL DEFAULT 0,
    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_bills_company_number_unique
    ON public.purchase_bills(company_id, bill_number);

CREATE INDEX IF NOT EXISTS idx_purchase_bills_company_status
    ON public.purchase_bills(company_id, status);

CREATE INDEX IF NOT EXISTS idx_purchase_bills_supplier_id
    ON public.purchase_bills(supplier_id);

DROP TRIGGER IF EXISTS trg_purchase_bills_updated_at ON public.purchase_bills;
CREATE TRIGGER trg_purchase_bills_updated_at
    BEFORE UPDATE ON public.purchase_bills
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3) PURCHASE BILL ITEMS (Line-level input GST breakdown)
CREATE TABLE IF NOT EXISTS public.purchase_bill_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    bill_id uuid NOT NULL REFERENCES public.purchase_bills(id) ON DELETE CASCADE,
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    description text NOT NULL,
    hsn_code text,
    qty numeric(12,2) NOT NULL CHECK (qty > 0),
    unit_cost numeric(12,2) NOT NULL CHECK (unit_cost >= 0),
    gst_rate numeric(5,2) NOT NULL CHECK (gst_rate IN (0, 5, 12, 18, 28)),
    taxable_amount numeric(12,2) NOT NULL,
    cgst_amount numeric(12,2) NOT NULL DEFAULT 0,
    sgst_amount numeric(12,2) NOT NULL DEFAULT 0,
    igst_amount numeric(12,2) NOT NULL DEFAULT 0,
    line_total numeric(12,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchase_bill_items_company_id
    ON public.purchase_bill_items(company_id);

CREATE INDEX IF NOT EXISTS idx_purchase_bill_items_bill_id
    ON public.purchase_bill_items(bill_id);

CREATE INDEX IF NOT EXISTS idx_purchase_bill_items_product_id
    ON public.purchase_bill_items(product_id);

-- =========================================================
-- 4) ROW LEVEL SECURITY (Multi-Tenant Isolation)
-- =========================================================
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_bill_items ENABLE ROW LEVEL SECURITY;

-- SUPPLIERS
DROP POLICY IF EXISTS suppliers_select_same_company ON public.suppliers;
CREATE POLICY suppliers_select_same_company
    ON public.suppliers FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS suppliers_insert_admin ON public.suppliers;
CREATE POLICY suppliers_insert_admin
    ON public.suppliers FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS suppliers_update_admin ON public.suppliers;
CREATE POLICY suppliers_update_admin
    ON public.suppliers FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS suppliers_delete_admin ON public.suppliers;
CREATE POLICY suppliers_delete_admin
    ON public.suppliers FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- PURCHASE BILLS
DROP POLICY IF EXISTS purchase_bills_select_same_company ON public.purchase_bills;
CREATE POLICY purchase_bills_select_same_company
    ON public.purchase_bills FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS purchase_bills_insert_admin ON public.purchase_bills;
CREATE POLICY purchase_bills_insert_admin
    ON public.purchase_bills FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS purchase_bills_update_admin ON public.purchase_bills;
CREATE POLICY purchase_bills_update_admin
    ON public.purchase_bills FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS purchase_bills_delete_admin ON public.purchase_bills;
CREATE POLICY purchase_bills_delete_admin
    ON public.purchase_bills FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- PURCHASE BILL ITEMS
DROP POLICY IF EXISTS purchase_bill_items_select_same_company ON public.purchase_bill_items;
CREATE POLICY purchase_bill_items_select_same_company
    ON public.purchase_bill_items FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS purchase_bill_items_insert_admin ON public.purchase_bill_items;
CREATE POLICY purchase_bill_items_insert_admin
    ON public.purchase_bill_items FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS purchase_bill_items_update_admin ON public.purchase_bill_items;
CREATE POLICY purchase_bill_items_update_admin
    ON public.purchase_bill_items FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS purchase_bill_items_delete_admin ON public.purchase_bill_items;
CREATE POLICY purchase_bill_items_delete_admin
    ON public.purchase_bill_items FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());
