-- ============================================================================
-- CurePulse staging migration preflight - REVIEW ONLY
-- ============================================================================
--
-- Target: a separately configured and independently verified CurePulse-Staging
-- project only.
--
-- This file MUST NOT be run against the existing potentially production
-- project. It intentionally performs no privilege, RLS, schema, data, or
-- migration mutations.
--
-- Before execution, set this at the transaction/session level:
--   SET LOCAL curepulse.allow_staging_migration = 'true';
--
-- This guard is a safety convention, not proof of project identity.
-- Project identity must be independently confirmed in the Supabase dashboard
-- and migration history.

BEGIN;

DO $curepulse_staging_preflight$
DECLARE
    staging_guard text;
BEGIN
    staging_guard := COALESCE(
        current_setting('curepulse.allow_staging_migration', true),
        ''
    );

    IF staging_guard <> 'true' THEN
        RAISE EXCEPTION
            'Refusing to execute: set curepulse.allow_staging_migration=true only in an independently verified CurePulse-Staging transaction';
    END IF;

    IF to_regrole('anon') IS NULL
       OR to_regrole('authenticated') IS NULL
       OR to_regrole('service_role') IS NULL THEN
        RAISE EXCEPTION 'Required Supabase roles are missing';
    END IF;

    IF to_regclass('public.users') IS NULL
       OR to_regclass('public.patients') IS NULL THEN
        RAISE EXCEPTION 'Registration tables public.users/public.patients are missing';
    END IF;

    RAISE NOTICE 'CurePulse staging guard passed';
    RAISE NOTICE 'No database mutation was performed';
END;
$curepulse_staging_preflight$;

-- Live metadata must be reviewed before any of these sections are approved:
-- 1. Full public column/default/identity catalog.
-- 2. Effective table, column, schema, sequence, role-membership and default ACLs.
-- 3. Complete primary/foreign/unique/check constraint catalog.
-- 4. Complete policy catalog and permissive-policy interactions.
-- 5. Auth trigger and function owner/search-path metadata.
-- 6. Canonical database role constraint and stored legacy-role values.
-- 7. Department Head-to-department mapping.
-- 8. Laboratory assignment model.
-- 9. Direct PostgREST field-mutation boundary.
-- 10. Service-role registration and staff-provisioning sequence/column mapping.

COMMIT;
-- This file is a no-op safety preflight. It may be added to migration history
-- only after the staging project is verified, but it does not enable or change
-- any CurePulse database privileges or RLS policies.
