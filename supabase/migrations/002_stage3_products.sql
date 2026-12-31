-- =========================================================
-- Stage 3: Products, Inventory & Indian GST Module
-- =========================================================

CREATE TABLE IF NOT EXISTS public.products (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    name text NOT NULL,
    sku text,
    hsn_code text,
    unit text NOT NULL DEFAULT 'pcs',
    sale_price numeric(12,2) NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
    purchase_price numeric(12,2) NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
    gst_rate numeric(5,2) NOT NULL DEFAULT 18.00 CHECK (gst_rate IN (0, 5, 12, 18, 28)),
    stock_qty numeric(12,2) NOT NULL DEFAULT 0,
    low_stock_threshold numeric(12,2) NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Tenant lookup and partial unique SKU per company
CREATE INDEX IF NOT EXISTS idx_products_company_id_active
    ON public.products(company_id, is_active);

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_company_sku_unique
    ON public.products(company_id, sku)
    WHERE sku IS NOT NULL;

-- Auto-update updated_at trigger (reuses Stage 1 function)
DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
    BEFORE UPDATE ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- ROW LEVEL SECURITY (Multi-Tenant Isolation)
-- =========================================================
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS products_select_same_company ON public.products;
CREATE POLICY products_select_same_company
    ON public.products FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS products_insert_admin ON public.products;
CREATE POLICY products_insert_admin
    ON public.products FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS products_update_admin ON public.products;
CREATE POLICY products_update_admin
    ON public.products FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS products_delete_admin ON public.products;
CREATE POLICY products_delete_admin
    ON public.products FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());
