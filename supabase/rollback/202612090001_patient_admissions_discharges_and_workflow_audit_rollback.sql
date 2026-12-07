-- ============================================================================
-- ROLLBACK: 202612090001_patient_admissions_discharges_and_workflow_audit_review_only.sql
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_workflow_completion_rollback = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_workflow_completion_rollback', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Rollback halted: verify target database and uncomment SET LOCAL curepulse.allow_workflow_completion_rollback = ''true'' inside BEGIN.';
    END IF;
END
$$;

DROP POLICY IF EXISTS curepulse_admissions_patient_select ON public.admissions;
DROP POLICY IF EXISTS curepulse_discharges_patient_select ON public.discharges;
DROP POLICY IF EXISTS curepulse_prescriptions_pharmacist_update ON public.prescriptions;
REVOKE UPDATE (payment_status) ON TABLE public.payments FROM authenticated;

COMMIT;
