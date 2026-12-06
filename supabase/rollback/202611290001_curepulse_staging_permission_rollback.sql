-- ============================================================================
-- CurePulse staging permission rollback - REVIEW ONLY
-- ============================================================================
--
-- Target: CurePulse-Staging only.
--
-- This rollback intentionally performs no database mutation.
-- Once an approved migration is defined, replace this file with exact rollback
-- statements for only the objects, grants, policies and functions that migration
-- actually added or changed.
--
-- Do not restore broad privileges. Do not disable RLS. Preserve
-- users_select_own_profile and every pre-existing policy.

BEGIN;

DO $curepulse_staging_rollback$
DECLARE
    staging_guard text;
BEGIN
    staging_guard := COALESCE(
        current_setting('curepulse.allow_staging_migration', true),
        ''
    );

    IF staging_guard <> 'true' THEN
        RAISE EXCEPTION
            'Refusing to prepare rollback: set curepulse.allow_staging_migration=true only in the independently verified CurePulse-Staging transaction';
    END IF;

    RAISE NOTICE 'CurePulse staging rollback guard passed';
    RAISE NOTICE 'No database mutation was performed';
END;
$curepulse_staging_rollback$;

COMMIT;
