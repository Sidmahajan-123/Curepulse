-- ============================================================================
-- CUREPULSE NON-RECURSIVE USERS / PATIENTS RLS REPAIR (REVIEW ONLY)
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- Root cause resolved:
--   `public.users` policy `curepulse_users_directory_select` queried
--   `public.patients`, while pre-existing legacy `public.patients` policy
--   `patients_select_own_profile` queried `public.users`, causing PostgreSQL
--   `42P17 infinite recursion detected in policy for relation "users"` on every
--   authenticated profile lookup (`GET /api/auth/profile` & `POST /api/auth/login`).
--
-- Execution guard:
--   Uncomment SET LOCAL inside BEGIN only after reviewing:
--     SET LOCAL curepulse.allow_rls_recursion_fix = 'true';
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_rls_recursion_fix = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_rls_recursion_fix', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Migration halted: review first and uncomment SET LOCAL curepulse.allow_rls_recursion_fix = ''true'' inside BEGIN.';
    END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS curepulse_private;
REVOKE ALL ON SCHEMA curepulse_private FROM PUBLIC;
GRANT USAGE ON SCHEMA curepulse_private TO authenticated;

-- 1. Drop legacy recursive patients policy (superseded by non-recursive `curepulse_patients_own_select`)
DROP POLICY IF EXISTS patients_select_own_profile ON public.patients;

-- 2. Encapsulate directory visibility checks inside SECURITY DEFINER (SET row_security = off)
--    so `public.users` RLS never triggers nested RLS checks on `doctors`, `patients`, or `appointments`.
CREATE OR REPLACE FUNCTION curepulse_private.can_view_directory_user(
    target_user_id bigint,
    target_role text,
    target_department_id bigint
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
DECLARE
    actor_role text;
    actor_doctor_id bigint;
    actor_department_id bigint;
BEGIN
    IF target_user_id IS NULL THEN
        RETURN false;
    END IF;

    -- Any active authenticated user can view linked doctor display details for directory/booking
    IF EXISTS (SELECT 1 FROM public.doctors d WHERE d.user_id = target_user_id) THEN
        RETURN curepulse_private.current_app_role() IS NOT NULL;
    END IF;

    actor_role := curepulse_private.current_app_role();
    IF actor_role IS NULL THEN
        RETURN false;
    END IF;

    IF actor_role = 'receptionist' AND lower(trim(COALESCE(target_role, ''))) = 'patient' THEN
        RETURN true;
    END IF;

    IF actor_role = 'doctor' THEN
        actor_doctor_id := curepulse_private.current_app_doctor_id();
        IF actor_doctor_id IS NOT NULL AND EXISTS (
            SELECT 1
            FROM public.patients p
            JOIN public.appointments a ON a.patient_id = p.patient_id
            WHERE p.user_id = target_user_id
              AND a.doctor_id = actor_doctor_id
              AND a.status IN ('scheduled', 'confirmed', 'completed')
        ) THEN
            RETURN true;
        END IF;
    END IF;

    IF actor_role = 'department_head' THEN
        actor_department_id := curepulse_private.current_app_department_id();
        IF actor_department_id IS NOT NULL
           AND lower(trim(COALESCE(target_role, ''))) <> 'patient'
           AND target_department_id = actor_department_id THEN
            RETURN true;
        END IF;
    END IF;

    RETURN false;
END;
$$;

ALTER FUNCTION curepulse_private.can_view_directory_user(bigint, text, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION curepulse_private.can_view_directory_user(bigint, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION curepulse_private.can_view_directory_user(bigint, text, bigint) TO authenticated;

-- 3. Replace `curepulse_users_directory_select` with non-recursive SECURITY DEFINER predicate
DROP POLICY IF EXISTS curepulse_users_directory_select ON public.users;
CREATE POLICY curepulse_users_directory_select ON public.users
    FOR SELECT TO authenticated
    USING (
        curepulse_private.can_view_directory_user(user_id, role, department_id)
    );

COMMIT;
