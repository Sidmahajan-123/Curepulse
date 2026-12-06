-- ============================================================================
-- ROLLBACK: 202612080001_lab_reports_release_grants_and_rls_review_only.sql
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_lab_reports_write_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_lab_reports_write_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Rollback halted: review first and uncomment SET LOCAL curepulse.allow_lab_reports_write_migration = ''true'' inside BEGIN.';
    END IF;
END
$$;

DROP POLICY IF EXISTS curepulse_lab_reports_staff_insert ON public.lab_reports;
DROP POLICY IF EXISTS curepulse_lab_reports_staff_update ON public.lab_reports;
REVOKE INSERT, UPDATE ON TABLE public.lab_reports FROM authenticated;

COMMIT;
