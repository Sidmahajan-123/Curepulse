-- ============================================================================
-- CUREPULSE 8 ROLES & APPROVAL MIGRATION ROLLBACK
-- STATUS: REVIEW ONLY — DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- IRREVERSIBLE EFFECTS & NON-DESTRUCTIVE DATA PRESERVATION:
--   Does NOT drop approval metadata columns (`approved_by`, `approved_at`,
--   `rejected_by`, `rejected_at`, `rejection_reason`), so stored approval/
--   rejection audit history is preserved. Lossily converts `'administrator'` ->
--   `'admin'` while keeping `'nurse'` untouched.
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_role_approval_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_role_approval_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Rollback halted: review irreversible effects first and uncomment SET LOCAL curepulse.allow_role_approval_migration = ''true'' inside BEGIN.';
    END IF;
    RAISE NOTICE 'Executing 202612030001 rollback: dropping approval metadata columns and converting administrator -> admin.';
END
$$;

ALTER TABLE public.users
    DROP CONSTRAINT IF EXISTS users_status_check;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.table_constraints
        WHERE table_schema = 'public'
          AND table_name = 'users'
          AND constraint_name = 'users_role_check'
    ) THEN
        ALTER TABLE public.users DROP CONSTRAINT users_role_check;
    END IF;
END
$$;

UPDATE public.users
SET role = 'admin'
WHERE role = 'administrator';

ALTER TABLE public.users
    ADD CONSTRAINT users_role_check
    CHECK (role IN (
        'admin',
        'doctor',
        'patient',
        'receptionist',
        'pharmacist',
        'laboratory_staff',
        'billing_staff',
        'department_head',
        'nurse'
    ));

-- Approval metadata columns (`approved_by`, `approved_at`, `rejected_by`,
-- `rejected_at`, `rejection_reason`) and `idx_users_role_status` are preserved
-- intentionally so audit/approval history is never destroyed during rollback.

-- Restore 202612020001 users self-update policy & helper semantics
DROP POLICY IF EXISTS curepulse_users_self_update ON public.users;
DROP POLICY IF EXISTS curepulse_users_own_update ON public.users;
CREATE POLICY curepulse_users_own_update ON public.users
    FOR UPDATE TO authenticated
    USING (auth_user_id = auth.uid() AND lower(trim(status)) = 'active')
    WITH CHECK (auth_user_id = auth.uid() AND lower(trim(status)) = 'active');

DROP FUNCTION IF EXISTS curepulse_private.current_app_raw_role();
DROP FUNCTION IF EXISTS curepulse_private.current_app_raw_status();

CREATE OR REPLACE FUNCTION curepulse_private.current_app_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
    SELECT CASE lower(replace(replace(trim(u.role), ' ', '_'), '-', '_'))
        WHEN 'billing' THEN 'billing_staff'
        WHEN 'billing_person' THEN 'billing_staff'
        WHEN 'lab_staff' THEN 'laboratory_staff'
        WHEN 'laboratory' THEN 'laboratory_staff'
        WHEN 'departmenthead' THEN 'department_head'
        ELSE lower(replace(replace(trim(u.role), ' ', '_'), '-', '_'))
    END
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND lower(trim(u.status)) = 'active'
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION curepulse_private.current_app_user_id()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
    SELECT u.user_id
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND lower(trim(u.status)) = 'active'
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION curepulse_private.current_app_department_id()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
    SELECT u.department_id
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND lower(trim(u.status)) = 'active'
    LIMIT 1;
$$;

ALTER FUNCTION curepulse_private.current_app_role() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_user_id() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_department_id() OWNER TO postgres;
REVOKE ALL ON FUNCTION curepulse_private.current_app_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_department_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_department_id() TO authenticated;

-- Restore 202612020001 'admin' policies across all 23 tables
DROP POLICY IF EXISTS curepulse_users_admin_all ON public.users;
CREATE POLICY curepulse_users_admin_all ON public.users
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_patients_admin_all ON public.patients;
CREATE POLICY curepulse_patients_admin_all ON public.patients
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_doctors_admin_all ON public.doctors;
CREATE POLICY curepulse_doctors_admin_all ON public.doctors
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_departments_admin_all ON public.departments;
CREATE POLICY curepulse_departments_admin_all ON public.departments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_appointments_admin_all ON public.appointments;
CREATE POLICY curepulse_appointments_admin_all ON public.appointments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_admissions_admin_all ON public.admissions;
CREATE POLICY curepulse_admissions_admin_all ON public.admissions
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_discharges_admin_all ON public.discharges;
CREATE POLICY curepulse_discharges_admin_all ON public.discharges
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_wards_ops_select ON public.wards;
CREATE POLICY curepulse_wards_ops_select ON public.wards
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'receptionist'));

DROP POLICY IF EXISTS curepulse_beds_ops_select ON public.beds;
CREATE POLICY curepulse_beds_ops_select ON public.beds
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'receptionist', 'doctor'));

DROP POLICY IF EXISTS curepulse_beds_ops_update ON public.beds;
CREATE POLICY curepulse_beds_ops_update ON public.beds
    FOR UPDATE TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'receptionist', 'doctor'))
    WITH CHECK (curepulse_private.current_app_role() IN ('admin', 'receptionist', 'doctor'));

DROP POLICY IF EXISTS curepulse_medical_records_admin_all ON public.medical_records;
CREATE POLICY curepulse_medical_records_admin_all ON public.medical_records
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_prescriptions_admin_all ON public.prescriptions;
CREATE POLICY curepulse_prescriptions_admin_all ON public.prescriptions
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_prescription_items_admin_all ON public.prescription_items;
CREATE POLICY curepulse_prescription_items_admin_all ON public.prescription_items
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS curepulse_lab_tests_select ON public.lab_tests;
CREATE POLICY curepulse_lab_tests_select ON public.lab_tests
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'doctor', 'laboratory_staff', 'patient'));

DROP POLICY IF EXISTS curepulse_lab_reports_admin_lab_select ON public.lab_reports;
CREATE POLICY curepulse_lab_reports_admin_lab_select ON public.lab_reports
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'laboratory_staff'));

DROP POLICY IF EXISTS curepulse_medicines_admin_all ON public.medicines;
CREATE POLICY curepulse_medicines_admin_all ON public.medicines
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS medicine_batches_pharmacy_all ON public.medicine_batches;
CREATE POLICY medicine_batches_pharmacy_all ON public.medicine_batches
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'pharmacist'))
    WITH CHECK (curepulse_private.current_app_role() IN ('admin', 'pharmacist'));

DROP POLICY IF EXISTS stock_movements_pharmacy_rw ON public.stock_movements;
CREATE POLICY stock_movements_pharmacy_rw ON public.stock_movements
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'pharmacist'))
    WITH CHECK (curepulse_private.current_app_role() IN ('admin', 'pharmacist'));

DROP POLICY IF EXISTS curepulse_invoices_admin_billing_all ON public.invoices;
CREATE POLICY curepulse_invoices_admin_billing_all ON public.invoices
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('admin', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_invoice_items_admin_billing_all ON public.invoice_items;
CREATE POLICY curepulse_invoice_items_admin_billing_all ON public.invoice_items
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('admin', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_payments_admin_billing_all ON public.payments;
CREATE POLICY curepulse_payments_admin_billing_all ON public.payments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('admin', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('admin', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_settings_admin_all ON public.hospital_settings;
CREATE POLICY curepulse_settings_admin_all ON public.hospital_settings
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'admin')
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS notifications_admin_insert ON public.notifications;
CREATE POLICY notifications_admin_insert ON public.notifications
    FOR INSERT TO authenticated
    WITH CHECK (curepulse_private.current_app_role() = 'admin');

DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
CREATE POLICY audit_logs_admin_select ON public.audit_logs
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'admin');

COMMIT;
