-- ============================================================================
-- CUREPULSE LABORATORY REPORT WRITE GRANTS & RLS (REVIEW ONLY)
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- Execution dependency:
--   Run AFTER 202612020001_curepulse_complete_repair_review_only.sql and
--   202612030001_roles_administrator_and_approval_review_only.sql.
--
-- Purpose:
--   Enables authorized laboratory_staff, doctors (insert only for assigned
--   patients), and administrators to create/release laboratory reports through
--   `req.supabase` while keeping RLS enabled and keeping patient/cross-doctor
--   isolation strictly enforced.
--
-- Execution guard:
--   Uncomment SET LOCAL inside BEGIN only after verifying target database:
--     SET LOCAL curepulse.allow_lab_reports_write_migration = 'true';
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_lab_reports_write_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_lab_reports_write_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Migration halted: review first and uncomment SET LOCAL curepulse.allow_lab_reports_write_migration = ''true'' inside BEGIN.';
    END IF;
END
$$;

GRANT INSERT, UPDATE ON TABLE public.lab_reports TO authenticated;

DO $$
DECLARE
    lab_seq text;
BEGIN
    lab_seq := pg_get_serial_sequence('public.lab_reports', 'report_id');
    IF lab_seq IS NULL THEN
        RAISE EXCEPTION 'Expected identity sequence missing for public.lab_reports(report_id)';
    END IF;
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO authenticated', lab_seq::regclass);
END
$$;

DROP POLICY IF EXISTS curepulse_lab_reports_staff_insert ON public.lab_reports;
CREATE POLICY curepulse_lab_reports_staff_insert ON public.lab_reports
    FOR INSERT TO authenticated
    WITH CHECK (
        curepulse_private.current_app_role() IN ('administrator', 'laboratory_staff')
        OR (
            curepulse_private.current_app_role() = 'doctor'
            AND doctor_id = curepulse_private.current_app_doctor_id()
            AND EXISTS (
                SELECT 1 FROM public.appointments a
                WHERE a.patient_id = lab_reports.patient_id
                  AND a.doctor_id = curepulse_private.current_app_doctor_id()
                  AND a.status IN ('scheduled', 'confirmed', 'completed')
            )
        )
    );

DROP POLICY IF EXISTS curepulse_lab_reports_staff_update ON public.lab_reports;
CREATE POLICY curepulse_lab_reports_staff_update ON public.lab_reports
    FOR UPDATE TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'laboratory_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'laboratory_staff'));

COMMIT;
