-- ============================================================================
-- CUREPULSE — NON-DESTRUCTIVE DATABASE REPAIR ROLLBACK (REVIEW ONLY)
-- Pairs cleanly with CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql.
--
-- NON-DESTRUCTIVE GUARANTEES (Requirement 10 & Requirement 12):
--   1. NEVER drops `public.notifications`, `public.doctor_schedules`, or
--      `public.contact_messages` tables or deletes patient/clinical rows.
--   2. NEVER drops `public.users` approval metadata columns (`approved_by`,
--      `approved_at`, `rejected_by`, `rejected_at`, `rejection_reason`) or
--      `users.department_id` or `prescription_items.medicine_name`.
--   3. NEVER revokes pre-existing manually-applied `service_role` table
--      grants on `users`, `patients`, `doctors`, `departments`,
--      `appointments`, `audit_logs`, or `hospital_settings`.
--   4. NEVER disables RLS and NEVER drops pre-existing
--      `users_select_own_profile` or `patients_select_own_profile` policies.
--   5. Keeps `'nurse'` rows untouched in `public.users`.
--
-- Manual Authorization Required Inside SQL Editor Transaction:
--   SET LOCAL curepulse.allow_database_rollback_review_only = 'true';
-- ============================================================================

BEGIN;

-- SET LOCAL curepulse.allow_database_rollback_review_only = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_database_rollback_review_only', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Rollback halted: uncomment SET LOCAL curepulse.allow_database_rollback_review_only = ''true'' inside BEGIN after backup.';
    END IF;
END
$$;

-- 1. Drop RLS policies introduced by CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql
--    (Preserves users_select_own_profile and patients_select_own_profile)
DROP POLICY IF EXISTS curepulse_users_admin_all ON public.users;
DROP POLICY IF EXISTS curepulse_users_own_select ON public.users;
DROP POLICY IF EXISTS curepulse_users_own_update ON public.users;
DROP POLICY IF EXISTS curepulse_users_self_update ON public.users;
DROP POLICY IF EXISTS curepulse_users_directory_select ON public.users;

DROP POLICY IF EXISTS curepulse_patients_admin_all ON public.patients;
DROP POLICY IF EXISTS curepulse_patients_own_select ON public.patients;
DROP POLICY IF EXISTS curepulse_patients_receptionist_rw ON public.patients;
DROP POLICY IF EXISTS curepulse_patients_receptionist_insert ON public.patients;
DROP POLICY IF EXISTS curepulse_patients_receptionist_update ON public.patients;
DROP POLICY IF EXISTS curepulse_patients_doctor_select ON public.patients;

DROP POLICY IF EXISTS curepulse_doctors_admin_all ON public.doctors;
DROP POLICY IF EXISTS curepulse_doctors_directory_select ON public.doctors;

DROP POLICY IF EXISTS curepulse_departments_admin_all ON public.departments;
DROP POLICY IF EXISTS curepulse_departments_directory_select ON public.departments;

DROP POLICY IF EXISTS curepulse_appointments_admin_all ON public.appointments;
DROP POLICY IF EXISTS curepulse_appointments_receptionist_all ON public.appointments;
DROP POLICY IF EXISTS curepulse_appointments_doctor_all ON public.appointments;
DROP POLICY IF EXISTS curepulse_appointments_patient_select ON public.appointments;
DROP POLICY IF EXISTS curepulse_appointments_patient_insert ON public.appointments;
DROP POLICY IF EXISTS curepulse_appointments_patient_update ON public.appointments;
DROP POLICY IF EXISTS curepulse_appointments_dept_head_select ON public.appointments;
DROP POLICY IF EXISTS curepulse_appointments_billing_select ON public.appointments;

DROP POLICY IF EXISTS curepulse_admissions_admin_all ON public.admissions;
DROP POLICY IF EXISTS curepulse_admissions_receptionist_rw ON public.admissions;
DROP POLICY IF EXISTS curepulse_admissions_receptionist_insert ON public.admissions;
DROP POLICY IF EXISTS curepulse_admissions_receptionist_update ON public.admissions;
DROP POLICY IF EXISTS curepulse_admissions_doctor_select ON public.admissions;
DROP POLICY IF EXISTS curepulse_admissions_doctor_insert ON public.admissions;
DROP POLICY IF EXISTS curepulse_admissions_doctor_update ON public.admissions;
DROP POLICY IF EXISTS curepulse_admissions_billing_select ON public.admissions;
DROP POLICY IF EXISTS curepulse_admissions_dept_head_select ON public.admissions;

DROP POLICY IF EXISTS curepulse_discharges_admin_all ON public.discharges;
DROP POLICY IF EXISTS curepulse_discharges_receptionist_select ON public.discharges;
DROP POLICY IF EXISTS curepulse_discharges_receptionist_insert ON public.discharges;
DROP POLICY IF EXISTS curepulse_discharges_receptionist_update ON public.discharges;
DROP POLICY IF EXISTS curepulse_discharges_doctor_rw ON public.discharges;
DROP POLICY IF EXISTS curepulse_discharges_doctor_insert ON public.discharges;
DROP POLICY IF EXISTS curepulse_discharges_doctor_update ON public.discharges;

DROP POLICY IF EXISTS curepulse_wards_ops_select ON public.wards;
DROP POLICY IF EXISTS curepulse_beds_ops_select ON public.beds;
DROP POLICY IF EXISTS curepulse_beds_ops_update ON public.beds;

DROP POLICY IF EXISTS curepulse_medical_records_admin_all ON public.medical_records;
DROP POLICY IF EXISTS curepulse_medical_records_patient_select ON public.medical_records;
DROP POLICY IF EXISTS curepulse_medical_records_doctor_select ON public.medical_records;
DROP POLICY IF EXISTS curepulse_medical_records_doctor_insert ON public.medical_records;
DROP POLICY IF EXISTS curepulse_medical_records_doctor_update ON public.medical_records;

DROP POLICY IF EXISTS curepulse_prescriptions_admin_all ON public.prescriptions;
DROP POLICY IF EXISTS curepulse_prescriptions_pharmacist_select ON public.prescriptions;
DROP POLICY IF EXISTS curepulse_prescriptions_patient_select ON public.prescriptions;
DROP POLICY IF EXISTS curepulse_prescriptions_doctor_rw ON public.prescriptions;

DROP POLICY IF EXISTS curepulse_prescription_items_admin_all ON public.prescription_items;
DROP POLICY IF EXISTS curepulse_prescription_items_pharmacist_select ON public.prescription_items;
DROP POLICY IF EXISTS curepulse_prescription_items_patient_select ON public.prescription_items;
DROP POLICY IF EXISTS curepulse_prescription_items_doctor_all ON public.prescription_items;

DROP POLICY IF EXISTS curepulse_lab_tests_select ON public.lab_tests;
DROP POLICY IF EXISTS curepulse_lab_reports_admin_lab_select ON public.lab_reports;
DROP POLICY IF EXISTS curepulse_lab_reports_patient_select ON public.lab_reports;
DROP POLICY IF EXISTS curepulse_lab_reports_doctor_select ON public.lab_reports;

DROP POLICY IF EXISTS curepulse_medicines_admin_all ON public.medicines;
DROP POLICY IF EXISTS curepulse_medicines_pharmacist_rw ON public.medicines;
DROP POLICY IF EXISTS curepulse_medicines_pharmacist_insert ON public.medicines;
DROP POLICY IF EXISTS curepulse_medicines_pharmacist_update ON public.medicines;
DROP POLICY IF EXISTS medicine_batches_pharmacy_all ON public.medicine_batches;
DROP POLICY IF EXISTS stock_movements_pharmacy_rw ON public.stock_movements;

DROP POLICY IF EXISTS curepulse_invoices_admin_billing_all ON public.invoices;
DROP POLICY IF EXISTS curepulse_invoices_patient_select ON public.invoices;
DROP POLICY IF EXISTS curepulse_invoices_dept_head_select ON public.invoices;
DROP POLICY IF EXISTS curepulse_invoice_items_admin_billing_all ON public.invoice_items;
DROP POLICY IF EXISTS curepulse_invoice_items_patient_select ON public.invoice_items;
DROP POLICY IF EXISTS curepulse_payments_admin_billing_all ON public.payments;
DROP POLICY IF EXISTS curepulse_payments_patient_select ON public.payments;
DROP POLICY IF EXISTS curepulse_payments_dept_head_select ON public.payments;

DROP POLICY IF EXISTS curepulse_settings_admin_all ON public.hospital_settings;
DROP POLICY IF EXISTS curepulse_settings_schedule_staff_select ON public.hospital_settings;
DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_write ON public.hospital_settings;
DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_insert ON public.hospital_settings;
DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_update ON public.hospital_settings;

DROP POLICY IF EXISTS notifications_own_select ON public.notifications;
DROP POLICY IF EXISTS notifications_own_update ON public.notifications;
DROP POLICY IF EXISTS notifications_admin_insert ON public.notifications;
DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
DROP POLICY IF EXISTS doctor_schedules_read_authenticated ON public.doctor_schedules;
DROP POLICY IF EXISTS doctor_schedules_manage_staff ON public.doctor_schedules;
DROP POLICY IF EXISTS contact_messages_admin_read ON public.contact_messages;

-- 2. Revoke ONLY newly added authenticated privileges
--    (Preserves pre-existing legacy SELECT on users/patients and pre-existing manual service_role grants)
REVOKE SELECT, INSERT, UPDATE ON TABLE public.doctors FROM authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.departments, public.appointments, public.admissions,
    public.discharges, public.medical_records,
    public.prescriptions, public.prescription_items,
    public.medicines, public.medicine_batches,
    public.invoices, public.invoice_items,
    public.hospital_settings
FROM authenticated;
REVOKE SELECT ON TABLE public.wards, public.lab_tests, public.lab_reports, public.audit_logs FROM authenticated;
REVOKE SELECT, UPDATE ON TABLE public.beds FROM authenticated;
REVOKE SELECT, INSERT ON TABLE public.stock_movements FROM authenticated;
REVOKE SELECT, INSERT, DELETE ON TABLE public.payments FROM authenticated;
REVOKE SELECT (department_id), UPDATE (full_name, phone) ON TABLE public.users FROM authenticated;

DO $$
DECLARE
    seq_name text;
    auth_tables text[][] := ARRAY[
        ['public.patients', 'patient_id'],
        ['public.doctors', 'doctor_id'],
        ['public.departments', 'department_id'],
        ['public.appointments', 'appointment_id'],
        ['public.admissions', 'admission_id'],
        ['public.discharges', 'discharge_id'],
        ['public.medical_records', 'record_id'],
        ['public.prescriptions', 'prescription_id'],
        ['public.prescription_items', 'prescription_item_id'],
        ['public.medicines', 'medicine_id'],
        ['public.medicine_batches', 'batch_id'],
        ['public.stock_movements', 'movement_id'],
        ['public.invoices', 'invoice_id'],
        ['public.invoice_items', 'invoice_item_id'],
        ['public.payments', 'payment_id'],
        ['public.hospital_settings', 'setting_id'],
        ['public.notifications', 'notification_id'],
        ['public.doctor_schedules', 'schedule_id']
    ];
    pair text[];
BEGIN
    IF to_regclass('public.notifications') IS NOT NULL THEN
        REVOKE SELECT, INSERT, UPDATE ON TABLE public.notifications FROM authenticated;
    END IF;
    IF to_regclass('public.doctor_schedules') IS NOT NULL THEN
        REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.doctor_schedules FROM authenticated;
    END IF;
    IF to_regclass('public.contact_messages') IS NOT NULL THEN
        REVOKE SELECT ON TABLE public.contact_messages FROM authenticated;
    END IF;

    FOREACH pair SLICE 1 IN ARRAY auth_tables LOOP
        IF to_regclass(pair[1]) IS NOT NULL THEN
            seq_name := pg_get_serial_sequence(pair[1], pair[2]);
            IF seq_name IS NOT NULL THEN
                EXECUTE format('REVOKE USAGE, SELECT ON SEQUENCE %s FROM authenticated', seq_name::regclass);
            END IF;
        END IF;
    END LOOP;
END
$$;

-- 3. Drop private helper functions (safe now that dependent policies were dropped)
DROP FUNCTION IF EXISTS curepulse_private.current_app_raw_status();
DROP FUNCTION IF EXISTS curepulse_private.current_app_raw_role();
DROP FUNCTION IF EXISTS curepulse_private.current_app_patient_id();
DROP FUNCTION IF EXISTS curepulse_private.current_app_doctor_id();
DROP FUNCTION IF EXISTS curepulse_private.current_app_department_id();
DROP FUNCTION IF EXISTS curepulse_private.current_app_user_id();
DROP FUNCTION IF EXISTS curepulse_private.current_app_role();

DO $$
BEGIN
    RAISE NOTICE 'Non-destructive CurePulse rollback completed: policies/helpers reverted, approval columns & tables preserved, existing service_role grants intact.';
END
$$;

COMMIT;
