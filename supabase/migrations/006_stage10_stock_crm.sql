-- =========================================================
-- Stage 10: Stock History / Audit Log & CRM Leads Pipeline
-- =========================================================

-- 1) STOCK MOVEMENTS (Audit trail scoped by company_id)
CREATE TABLE IF NOT EXISTS public.stock_movements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    movement_type text NOT NULL CHECK (
        movement_type IN ('sale', 'purchase', 'adjustment_in', 'adjustment_out', 'return', 'initial')
    ),
    qty_change numeric(12,2) NOT NULL,
    balance_after numeric(12,2) NOT NULL,
    reference_type text,
    reference_id uuid,
    reason text,
    created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_company_product_created
    ON public.stock_movements(company_id, product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product_id
    ON public.stock_movements(product_id);

CREATE INDEX IF NOT EXISTS idx_stock_movements_created_by
    ON public.stock_movements(created_by)
    WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stock_movements_company_type
    ON public.stock_movements(company_id, movement_type);

-- 2) CRM LEADS (Sales pipeline scoped by company_id)
CREATE TABLE IF NOT EXISTS public.leads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    name text NOT NULL,
    contact_name text,
    phone text,
    email text,
    company_name text,
    source text NOT NULL DEFAULT 'walk_in',
    expected_value numeric(12,2) NOT NULL DEFAULT 0 CHECK (expected_value >= 0),
    stage text NOT NULL DEFAULT 'new' CHECK (
        stage IN ('new', 'contacted', 'qualified', 'won', 'lost')
    ),
    notes text,
    converted_customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
    assigned_to uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_leads_company_stage
    ON public.leads(company_id, stage);

CREATE INDEX IF NOT EXISTS idx_leads_converted_customer_id
    ON public.leads(converted_customer_id)
    WHERE converted_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_leads_assigned_to
    ON public.leads(assigned_to)
    WHERE assigned_to IS NOT NULL;

DROP TRIGGER IF EXISTS trg_leads_updated_at ON public.leads;
CREATE TRIGGER trg_leads_updated_at
    BEFORE UPDATE ON public.leads
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- 3) ROW LEVEL SECURITY (Multi-Tenant Isolation)
-- =========================================================
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

-- STOCK MOVEMENTS
DROP POLICY IF EXISTS stock_movements_select_same_company ON public.stock_movements;
CREATE POLICY stock_movements_select_same_company
    ON public.stock_movements FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS stock_movements_insert_admin ON public.stock_movements;
CREATE POLICY stock_movements_insert_admin
    ON public.stock_movements FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS stock_movements_update_admin ON public.stock_movements;
CREATE POLICY stock_movements_update_admin
    ON public.stock_movements FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS stock_movements_delete_admin ON public.stock_movements;
CREATE POLICY stock_movements_delete_admin
    ON public.stock_movements FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- LEADS
DROP POLICY IF EXISTS leads_select_same_company ON public.leads;
CREATE POLICY leads_select_same_company
    ON public.leads FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS leads_insert_admin ON public.leads;
CREATE POLICY leads_insert_admin
    ON public.leads FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS leads_update_admin ON public.leads;
CREATE POLICY leads_update_admin
    ON public.leads FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS leads_delete_admin ON public.leads;
CREATE POLICY leads_delete_admin
    ON public.leads FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());
