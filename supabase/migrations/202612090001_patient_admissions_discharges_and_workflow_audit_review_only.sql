-- ============================================================================
-- CUREPULSE WORKFLOW COMPLETION: PATIENT ADMISSION/DISCHARGE READ RLS,
-- PRESCRIPTION DISPENSING METADATA, LAB VERIFICATION & PAYMENT REFUNDS
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- Execution dependency:
--   Run AFTER 202612020001 through 202612080001.
--
-- Execution guard:
--   Uncomment SET LOCAL inside BEGIN only after verifying target database:
--     SET LOCAL curepulse.allow_workflow_completion_migration = 'true';
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_workflow_completion_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_workflow_completion_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Migration halted: review first and uncomment SET LOCAL curepulse.allow_workflow_completion_migration = ''true'' inside BEGIN.';
    END IF;
END
$$;

-- 1. Patient read-only RLS policies for own admissions and discharges
DROP POLICY IF EXISTS curepulse_admissions_patient_select ON public.admissions;
CREATE POLICY curepulse_admissions_patient_select ON public.admissions
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    );

DROP POLICY IF EXISTS curepulse_discharges_patient_select ON public.discharges;
CREATE POLICY curepulse_discharges_patient_select ON public.discharges
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND EXISTS (
            SELECT 1 FROM public.admissions adm
            WHERE adm.admission_id = discharges.admission_id
              AND adm.patient_id = curepulse_private.current_app_patient_id()
        )
    );

-- 2. Prescription dispensing metadata and pharmacist update policy
ALTER TABLE public.prescriptions
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'issued'
        CHECK (status IN ('issued', 'partially_dispensed', 'dispensed', 'cancelled')),
    ADD COLUMN IF NOT EXISTS dispensed_at timestamptz,
    ADD COLUMN IF NOT EXISTS dispensed_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL;

DROP POLICY IF EXISTS curepulse_prescriptions_pharmacist_update ON public.prescriptions;
CREATE POLICY curepulse_prescriptions_pharmacist_update ON public.prescriptions
    FOR UPDATE TO authenticated
    USING (curepulse_private.current_app_role() = 'pharmacist')
    WITH CHECK (curepulse_private.current_app_role() = 'pharmacist');

-- 3. Laboratory verification metadata
ALTER TABLE public.lab_reports
    ADD COLUMN IF NOT EXISTS verified_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS verified_at timestamptz;

-- 4. Allow billing_staff and administrator to record payment refunds/adjustments safely
GRANT UPDATE (payment_status) ON TABLE public.payments TO authenticated;

COMMIT;
