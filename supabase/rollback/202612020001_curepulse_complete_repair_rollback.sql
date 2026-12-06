-- ============================================================================
-- CUREPULSE COMPLETE REPAIR ROLLBACK (REVIEW ONLY)
-- Reverts ONLY policies, helper functions, and table/column/sequence grants
-- introduced by 202612020001_curepulse_complete_repair_review_only.sql.
--
-- Non-destructive / preserved structures:
--   - Does NOT drop existing patient/clinical rows or public.notifications data.
--   - Does NOT drop additive nullable columns (`users.department_id`,
--     `prescription_items.medicine_name`, `audit_logs.resource`/`resource_id`/
--     `metadata`) or restore NOT NULL on `prescription_items.medicine_id`
--     (which could fail if free-text prescriptions were created).
--   - Preserves pre-existing `SELECT` privileges on legacy `public.users`
--     columns and pre-existing `users_select_own_profile` policy if present.
-- ============================================================================

BEGIN;

-- Manual authorization required before running against a target database:
-- SET LOCAL curepulse.allow_repair_rollback = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_repair_rollback', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Rollback halted: uncomment SET LOCAL curepulse.allow_repair_rollback = ''true'' inside BEGIN after verifying staging target.';
    END IF;
END
$$;

-- Drop policies added by 202612020001 (preserves users_select_own_profile)
DROP POLICY IF EXISTS curepulse_users_admin_all ON public.users;
DROP POLICY IF EXISTS curepulse_users_own_select ON public.users;
DROP POLICY IF EXISTS curepulse_users_own_update ON public.users;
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
DROP POLICY IF EXISTS notifications_own_select ON public.notifications;
DROP POLICY IF EXISTS notifications_own_update ON public.notifications;
DROP POLICY IF EXISTS notifications_admin_insert ON public.notifications;
DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;

-- Revoke ONLY specific privileges introduced by 202612020001
-- (preserves pre-existing legacy SELECT on public.users and avoids schema-wide sequence revokes)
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

-- Pre-existing manual service_role grants on users, patients, and audit_logs
-- are preserved intentionally so server registration & audit logging do not break.
-- Only new policies and authenticated privileges introduced by 202612020001 are reverted.

DO $$
DECLARE
    seq_name text;
    svc_tables text[][] := ARRAY[
        ['public.users', 'user_id'],
        ['public.patients', 'patient_id'],
        ['public.notifications', 'notification_id'],
        ['public.audit_logs', 'log_id']
    ];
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
        ['public.notifications', 'notification_id']
    ];
    pair text[];
BEGIN
    IF to_regclass('public.notifications') IS NOT NULL THEN
        EXECUTE 'REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.notifications FROM authenticated, service_role';
    END IF;

    FOREACH pair SLICE 1 IN ARRAY svc_tables LOOP
        IF to_regclass(pair[1]) IS NOT NULL THEN
            seq_name := pg_get_serial_sequence(pair[1], pair[2]);
            IF seq_name IS NOT NULL THEN
                EXECUTE format('REVOKE USAGE, SELECT ON SEQUENCE %s FROM service_role', seq_name::regclass);
            END IF;
        END IF;
    END LOOP;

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

DROP FUNCTION IF EXISTS curepulse_private.current_app_patient_id();
DROP FUNCTION IF EXISTS curepulse_private.current_app_doctor_id();
DROP FUNCTION IF EXISTS curepulse_private.current_app_department_id();
DROP FUNCTION IF EXISTS curepulse_private.current_app_user_id();
DROP FUNCTION IF EXISTS curepulse_private.current_app_role();

COMMIT;
