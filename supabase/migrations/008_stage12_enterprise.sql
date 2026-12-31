-- Stage 12: Global Enterprise Pack
-- Adds audit_logs, api_keys, document layout & bank fields on companies,
-- and expands users.role to support Odoo-style granular RBAC.

-- 1. Extend public.companies with branding, document footer & banking fields
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS invoice_footer text,
  ADD COLUMN IF NOT EXISTS bank_name text,
  ADD COLUMN IF NOT EXISTS bank_account_no text,
  ADD COLUMN IF NOT EXISTS bank_ifsc_swift text,
  ADD COLUMN IF NOT EXISTS bank_iban text;

-- 2. Expand public.users role check constraint for granular RBAC (keep 'staff' for compatibility)
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_role_check
  CHECK (
    role IN (
      'owner',
      'admin',
      'accountant',
      'sales',
      'inventory_manager',
      'viewer',
      'staff'
    )
  );

-- Update RLS admin helper so both 'owner' and 'admin' satisfy admin checks
CREATE OR REPLACE FUNCTION public.is_company_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.users
        WHERE id = auth.uid()
          AND role IN ('owner', 'admin')
          AND is_active = true
    );
$function$;

-- 3. Create public.audit_logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  summary text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_company_created
  ON public.audit_logs (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_company_entity
  ON public.audit_logs (company_id, entity_type);

-- 4. Create public.api_keys
CREATE TABLE IF NOT EXISTS public.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_prefix text NOT NULL,
  key_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  last_used_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_api_keys_company_created
  ON public.api_keys (company_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_api_keys_key_hash
  ON public.api_keys (key_hash);

-- 5. Enable Row Level Security and add scoped policies
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin"
  ON public.audit_logs
  FOR SELECT
  USING (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS "audit_logs_insert_member" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_member"
  ON public.audit_logs
  FOR INSERT
  WITH CHECK (company_id = public.get_my_company_id());

DROP POLICY IF EXISTS "api_keys_select_admin" ON public.api_keys;
CREATE POLICY "api_keys_select_admin"
  ON public.api_keys
  FOR SELECT
  USING (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS "api_keys_insert_admin" ON public.api_keys;
CREATE POLICY "api_keys_insert_admin"
  ON public.api_keys
  FOR INSERT
  WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS "api_keys_update_admin" ON public.api_keys;
CREATE POLICY "api_keys_update_admin"
  ON public.api_keys
  FOR UPDATE
  USING (company_id = public.get_my_company_id() AND public.is_company_admin())
  WITH CHECK (company_id = public.get_my_company_id() AND public.is_company_admin());

DROP POLICY IF EXISTS "api_keys_delete_admin" ON public.api_keys;
CREATE POLICY "api_keys_delete_admin"
  ON public.api_keys
  FOR DELETE
  USING (company_id = public.get_my_company_id() AND public.is_company_admin());
