-- Enable UUID generator (usually already enabled on Supabase)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =========================================================
-- 1) COMPANIES (Tenants)
-- =========================================================
CREATE TABLE IF NOT EXISTS public.companies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    slug text NOT NULL UNIQUE,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- =========================================================
-- 2) USERS (Linked to Supabase Auth, scoped by company_id)
-- =========================================================
CREATE TABLE IF NOT EXISTS public.users (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    email text NOT NULL UNIQUE,
    full_name text,
    role text NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- =========================================================
-- 3) SUBSCRIPTIONS (One active plan row per company)
-- =========================================================
CREATE TABLE IF NOT EXISTS public.subscriptions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL UNIQUE REFERENCES public.companies(id) ON DELETE CASCADE,
    plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'starter', 'pro', 'enterprise')),
    status text NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing', 'active', 'past_due', 'canceled')),
    max_users integer NOT NULL DEFAULT 5 CHECK (max_users > 0),
    current_period_start timestamptz NOT NULL DEFAULT now(),
    current_period_end timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Index for tenant lookups (subscriptions.company_id is already indexed via UNIQUE)
CREATE INDEX IF NOT EXISTS idx_users_company_id ON public.users(company_id);

-- =========================================================
-- 4) AUTO-UPDATE updated_at TRIGGER
-- =========================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_companies_updated_at ON public.companies;
CREATE TRIGGER trg_companies_updated_at
    BEFORE UPDATE ON public.companies
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_subscriptions_updated_at ON public.subscriptions;
CREATE TRIGGER trg_subscriptions_updated_at
    BEFORE UPDATE ON public.subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- 5) ROW LEVEL SECURITY (Multi-Tenant Isolation)
-- =========================================================
-- SECURITY DEFINER helpers avoid infinite RLS recursion when querying public.users
CREATE OR REPLACE FUNCTION public.get_my_company_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT company_id FROM public.users WHERE id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_company_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.users
        WHERE id = auth.uid()
          AND role = 'admin'
          AND is_active = true
    );
$$;

REVOKE ALL ON FUNCTION public.get_my_company_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_company_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_company_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_company_admin() TO authenticated;

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

-- COMPANIES: members can read their own company; only admins can update it.
-- (Insert/delete handled by FastAPI using service_role key.)
DROP POLICY IF EXISTS companies_select_own ON public.companies;
CREATE POLICY companies_select_own
    ON public.companies FOR SELECT
    TO authenticated
    USING (id = public.get_my_company_id());

DROP POLICY IF EXISTS companies_update_admin ON public.companies;
CREATE POLICY companies_update_admin
    ON public.companies FOR UPDATE
    TO authenticated
    USING (id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (id = public.get_my_company_id());

-- USERS: members can read users in their company; only admins can add/edit/delete within their company.
DROP POLICY IF EXISTS users_select_same_company ON public.users;
CREATE POLICY users_select_same_company
    ON public.users FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS users_insert_admin ON public.users;
CREATE POLICY users_insert_admin
    ON public.users FOR INSERT
    TO authenticated
    WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS users_update_admin ON public.users;
CREATE POLICY users_update_admin
    ON public.users FOR UPDATE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin())
    WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS users_delete_admin ON public.users;
CREATE POLICY users_delete_admin
    ON public.users FOR DELETE
    TO authenticated
    USING (company_id = public.get_my_company_id() AND public.is_company_admin());

-- SUBSCRIPTIONS: members can read their company subscription.
-- (No client write policies: billing writes happen only via backend service_role key.)
DROP POLICY IF EXISTS subscriptions_select_own ON public.subscriptions;
CREATE POLICY subscriptions_select_own
    ON public.subscriptions FOR SELECT
    TO authenticated
    USING (company_id = public.get_my_company_id());
