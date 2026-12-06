-- REVIEW DRAFT ONLY — DO NOT APPLY UNTIL THE LIVE SCHEMA AND PRIVILEGES ARE VERIFIED.
-- Purpose: grant service_role only the database privileges used by the existing
-- patient registration and cleanup flow in backend/src/controllers/authController.js.
-- This file was not executed. It does not alter schema or RLS policies.
--
-- Basis: controller queries reference public.users(user_id, auth_user_id,
-- full_name, email, phone, role, status) and public.patients(patient_id, user_id).
-- The supplied metadata audit reports public schema USAGE already exists and
-- service_role has no effective table/sequence CRUD. Live column/sequence
-- metadata has not been independently accessed in this task. The preflight
-- below refuses to proceed if the referenced tables, columns or sequences are
-- absent. Sequence names are resolved from the actual ID columns at execution;
-- none are guessed or hardcoded.

BEGIN;

DO $registration_preflight$
DECLARE
    users_id_sequence text;
    patients_id_sequence text;
BEGIN
    IF to_regrole('service_role') IS NULL THEN
        RAISE EXCEPTION 'Required role service_role does not exist';
    END IF;

    IF to_regclass('public.users') IS NULL OR to_regclass('public.patients') IS NULL THEN
        RAISE EXCEPTION 'Expected public.users and public.patients tables were not found';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'
          AND column_name = 'user_id'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'
          AND column_name = 'auth_user_id'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'
          AND column_name = 'full_name'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'
          AND column_name = 'email'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'
          AND column_name = 'phone'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'
          AND column_name = 'role'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'
          AND column_name = 'status'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'patients'
          AND column_name = 'patient_id'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'patients'
          AND column_name = 'user_id'
    ) THEN
        RAISE EXCEPTION 'One or more registration columns do not match the inspected application code';
    END IF;

    users_id_sequence := pg_get_serial_sequence('public.users', 'user_id');
    patients_id_sequence := pg_get_serial_sequence('public.patients', 'patient_id');

    IF users_id_sequence IS NULL OR patients_id_sequence IS NULL THEN
        RAISE EXCEPTION 'Could not resolve both generated ID sequences; inspect actual identity/default definitions before preparing grants';
    END IF;

    -- INSERT ... RETURNING and cleanup lookups use these specific columns.
    GRANT SELECT (user_id, auth_user_id) ON TABLE public.users TO service_role;
    GRANT INSERT (auth_user_id, full_name, email, phone, role, status)
        ON TABLE public.users TO service_role;
    GRANT DELETE ON TABLE public.users TO service_role;

    GRANT SELECT (patient_id, user_id) ON TABLE public.patients TO service_role;
    GRANT INSERT (user_id) ON TABLE public.patients TO service_role;
    GRANT DELETE ON TABLE public.patients TO service_role;

    -- nextval() requires USAGE or UPDATE; USAGE is the narrower privilege.
    -- The controller does not call currval() or setval().
    EXECUTE format(
        'GRANT USAGE ON SEQUENCE %s TO service_role',
        users_id_sequence::regclass
    );
    EXECUTE format(
        'GRANT USAGE ON SEQUENCE %s TO service_role',
        patients_id_sequence::regclass
    );
END;
$registration_preflight$;

COMMIT;
