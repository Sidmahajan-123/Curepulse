-- REVIEW ONLY — DO NOT APPLY WITHOUT EXPLICIT APPROVAL.
-- Purpose:
--   1. Add department_head read-only RLS policies scoped to public.users.department_id
--      (depends on 202611300001_department_head_scoping_review_only.sql).
--   2. Ensure public.audit_logs has required columns/indexes, RLS enabled, and
--      immutable read-only access for admins (no authenticated INSERT/UPDATE/DELETE).
--   3. Keep RLS enabled on all tables; never disable RLS or grant blanket access.

-- 1. Helper to resolve the active user's assigned department_id.
CREATE OR REPLACE FUNCTION curepulse_private.current_app_department_id()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
SET row_security = off
AS $function$
    SELECT CASE
        WHEN count(*) = 1 AND bool_and(lower(status) = 'active') THEN min(department_id)
        ELSE NULL
    END
    FROM public.users
    WHERE auth_user_id = auth.uid()
$function$;

ALTER FUNCTION curepulse_private.current_app_department_id() OWNER TO postgres;
REVOKE ALL ON FUNCTION curepulse_private.current_app_department_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_department_id() TO authenticated;

-- 2. Scoped department_head SELECT policies (no cross-department access, no writes).
CREATE POLICY curepulse_doctors_department_head_select
ON public.doctors FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'department_head'
    AND department_id IS NOT NULL
    AND department_id = curepulse_private.current_app_department_id()
);

CREATE POLICY curepulse_appointments_department_head_select
ON public.appointments FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'department_head'
    AND department_id IS NOT NULL
    AND department_id = curepulse_private.current_app_department_id()
);

CREATE POLICY curepulse_users_department_head_staff_select
ON public.users FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'department_head'
    AND role <> 'patient'
    AND department_id IS NOT NULL
    AND department_id = curepulse_private.current_app_department_id()
);

-- 3. Immutable audit_logs hardening (read-only for admins; service_role insert only).
ALTER TABLE public.audit_logs
    ADD COLUMN IF NOT EXISTS user_id bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS action text,
    ADD COLUMN IF NOT EXISTS resource text,
    ADD COLUMN IF NOT EXISTS resource_id text,
    ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS audit_logs_created_at_idx ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON public.audit_logs(action);
CREATE INDEX IF NOT EXISTS audit_logs_resource_idx ON public.audit_logs(resource);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM anon, authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;
GRANT INSERT, SELECT ON public.audit_logs TO service_role;
