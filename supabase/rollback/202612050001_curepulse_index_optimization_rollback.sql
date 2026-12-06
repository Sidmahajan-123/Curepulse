-- ============================================================================
-- CUREPULSE DATABASE INDEX OPTIMIZATION ROLLBACK (REVIEW ONLY)
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- Reverses ONLY the indexes added by
-- `202612050001_curepulse_index_optimization_review_only.sql`.
-- Preserves all schema tables, primary keys, unique slot guards, and data.
--
-- Execution guard:
--   Uncomment SET LOCAL inside BEGIN only after reviewing:
--     SET LOCAL curepulse.allow_index_optimization_migration = 'true';
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_index_optimization_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_index_optimization_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Rollback halted: review first and uncomment SET LOCAL curepulse.allow_index_optimization_migration = ''true'' inside BEGIN.';
    END IF;
END
$$;

DROP INDEX IF EXISTS public.idx_invoice_items_invoice_id;
DROP INDEX IF EXISTS public.idx_prescription_items_prescription_id;
DROP INDEX IF EXISTS public.idx_lab_reports_test_id;
DROP INDEX IF EXISTS public.idx_lab_reports_doctor_desc;
DROP INDEX IF EXISTS public.idx_lab_reports_patient_desc;
DROP INDEX IF EXISTS public.idx_payments_invoice_date_desc;
DROP INDEX IF EXISTS public.idx_invoices_patient_date_desc;
DROP INDEX IF EXISTS public.idx_prescriptions_doctor_desc;
DROP INDEX IF EXISTS public.idx_prescriptions_patient_desc;
DROP INDEX IF EXISTS public.idx_medical_records_doctor_desc;
DROP INDEX IF EXISTS public.idx_medical_records_patient_desc;
DROP INDEX IF EXISTS public.idx_appointments_department_date_desc;
DROP INDEX IF EXISTS public.idx_appointments_patient_date_desc;
DROP INDEX IF EXISTS public.idx_appointments_doctor_date_active;
DROP INDEX IF EXISTS public.idx_departments_active_name;
DROP INDEX IF EXISTS public.idx_doctors_department_id;
DROP INDEX IF EXISTS public.idx_doctors_user_id;
DROP INDEX IF EXISTS public.idx_patients_user_id;
DROP INDEX IF EXISTS public.idx_users_phone_lookup;
DROP INDEX IF EXISTS public.idx_users_auth_user_id;

COMMIT;
