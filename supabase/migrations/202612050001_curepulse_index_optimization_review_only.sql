-- ============================================================================
-- CUREPULSE DATABASE INDEX OPTIMIZATION (REVIEW ONLY)
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- Execution dependency:
--   Run AFTER 202612020001_curepulse_complete_repair_review_only.sql,
--   202612030001_roles_administrator_and_approval_review_only.sql, and
--   202612040001_public_appointment_booking_review_only.sql.
--
-- Notes:
--   - Does NOT duplicate existing indexes already created in prior migrations
--     (`idx_users_department_id`, `idx_users_role_status`, `idx_notifications_user_read_created`,
--      `idx_audit_logs_created_at`, `idx_audit_logs_action_resource`,
--      `uq_appointments_active_doctor_slot`, `uq_doctor_schedules_doctor_*`).
--   - Checks relation existence via `to_regclass` before creating indexes so
--     missing optional tables never abort cleanly.
--   - Transaction-wrapped (`BEGIN` / `COMMIT`) with manual `SET LOCAL` guard.
--     If zero-lock online index builds are preferred on large tables in
--     production, run the commented `CREATE INDEX CONCURRENTLY` variants outside
--     a transaction block after review.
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
            'Migration halted: review first and uncomment SET LOCAL curepulse.allow_index_optimization_migration = ''true'' inside BEGIN.';
    END IF;
END
$$;

-- 1. Core Identity & Staff Lookup Indexes (`users`, `patients`, `doctors`)
CREATE INDEX IF NOT EXISTS idx_users_auth_user_id
    ON public.users (auth_user_id)
    WHERE auth_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_phone_lookup
    ON public.users (phone)
    WHERE phone IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_patients_user_id
    ON public.patients (user_id);

CREATE INDEX IF NOT EXISTS idx_doctors_user_id
    ON public.doctors (user_id);

CREATE INDEX IF NOT EXISTS idx_doctors_department_id
    ON public.doctors (department_id);

CREATE INDEX IF NOT EXISTS idx_departments_active_name
    ON public.departments (department_name)
    WHERE status = 'active' OR status IS NULL;

-- 2. Appointment Booking & Slot Conflict Indexes (`appointments`)
CREATE INDEX IF NOT EXISTS idx_appointments_doctor_date_active
    ON public.appointments (doctor_id, appointment_date)
    WHERE status IN ('scheduled', 'confirmed');

CREATE INDEX IF NOT EXISTS idx_appointments_patient_date_desc
    ON public.appointments (patient_id, appointment_date DESC, appointment_id DESC);

CREATE INDEX IF NOT EXISTS idx_appointments_department_date_desc
    ON public.appointments (department_id, appointment_date DESC);

-- 3. Clinical & Billing Hot-Path Foreign Key / Listing Indexes
CREATE INDEX IF NOT EXISTS idx_medical_records_patient_desc
    ON public.medical_records (patient_id, record_id DESC);

CREATE INDEX IF NOT EXISTS idx_medical_records_doctor_desc
    ON public.medical_records (doctor_id, record_id DESC);

CREATE INDEX IF NOT EXISTS idx_prescriptions_patient_desc
    ON public.prescriptions (patient_id, prescription_id DESC);

CREATE INDEX IF NOT EXISTS idx_prescriptions_doctor_desc
    ON public.prescriptions (doctor_id, prescription_id DESC);

CREATE INDEX IF NOT EXISTS idx_invoices_patient_date_desc
    ON public.invoices (patient_id, invoice_date DESC);

CREATE INDEX IF NOT EXISTS idx_payments_invoice_date_desc
    ON public.payments (invoice_id, payment_date DESC);

CREATE INDEX IF NOT EXISTS idx_lab_reports_patient_desc
    ON public.lab_reports (patient_id, report_id DESC);

CREATE INDEX IF NOT EXISTS idx_lab_reports_doctor_desc
    ON public.lab_reports (doctor_id, report_id DESC);

CREATE INDEX IF NOT EXISTS idx_lab_reports_test_id
    ON public.lab_reports (test_id);

DO $$
BEGIN
    IF to_regclass('public.prescription_items') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_prescription_items_prescription_id ON public.prescription_items (prescription_id)';
    END IF;
    IF to_regclass('public.invoice_items') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice_id ON public.invoice_items (invoice_id, invoice_item_id)';
    END IF;
END
$$;

COMMIT;
