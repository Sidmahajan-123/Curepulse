-- ============================================================================
-- CUREPULSE 8 ROLES (ADMINISTRATOR) & STAFF REGISTRATION APPROVAL MIGRATION
-- STATUS: REVIEW ONLY — DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- Execution dependency:
--   Run AFTER 202612020001_curepulse_complete_repair_review_only.sql.
--
-- Purpose:
--   1. Aligns `public.users` `users_role_check` with the 8 canonical roles:
--      patient, doctor, administrator, receptionist, pharmacist,
--      laboratory_staff, department_head, billing_staff (migrating legacy
--      `admin` rows to `administrator`).
--   2. Ensures `public.users.status` explicitly permits `pending`, `active`,
--      `approved`, `rejected`, and `inactive`.
--   3. Adds nullable approval/rejection audit metadata columns on `public.users`
--      (`approved_by`, `approved_at`, `rejected_by`, `rejected_at`,
--      `rejection_reason`).
--   4. Updates `curepulse_private.current_app_role()`, `current_app_user_id()`,
--      and `current_app_department_id()` so pending/rejected/inactive users are
--      denied by RLS and `admin` aliases cleanly to `administrator`.
--   5. Replaces `curepulse_users_own_update` with non-recursive
--      `curepulse_users_self_update` backed by SECURITY DEFINER helpers so users
--      cannot modify their own `role` or `status` (preventing 42P17 recursion),
--      and ensures `curepulse_users_own_select` exists.
--   6. Updates all 23 administrator-scoped RLS policies from 202612020001 to
--      match `curepulse_private.current_app_role() = 'administrator'`.
--
-- Execution guard:
--   Verify target database first, then uncomment the SET LOCAL line inside
--   BEGIN below (or pass it in the same explicit transaction) before running:
--     SET LOCAL curepulse.allow_role_approval_migration = 'true';
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_role_approval_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_role_approval_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Migration halted: review first and uncomment SET LOCAL curepulse.allow_role_approval_migration = ''true'' inside BEGIN.';
    END IF;

    IF to_regclass('public.users') IS NULL THEN
        RAISE EXCEPTION 'Required table public.users does not exist.';
    END IF;
END
$$;

-- 1. Drop legacy constraint BEFORE migrating legacy role values (avoids 23514 check violation)
DO $$
DECLARE
    migrate_nurse boolean := COALESCE(current_setting('curepulse.migrate_nurse_to_receptionist', true), '') = 'true';
    nurse_count integer;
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

    UPDATE public.users
    SET role = 'administrator'
    WHERE lower(trim(role)) = 'admin';

    UPDATE public.users
    SET role = 'laboratory_staff'
    WHERE lower(replace(replace(trim(role), ' ', '_'), '-', '_')) IN ('lab_technician', 'lab_staff', 'laboratory');

    SELECT count(*) INTO nurse_count
    FROM public.users
    WHERE lower(trim(role)) = 'nurse';

    IF nurse_count > 0 AND migrate_nurse THEN
        UPDATE public.users
        SET role = 'receptionist'
        WHERE lower(trim(role)) = 'nurse';
        RAISE NOTICE 'Migrated % legacy nurse row(s) to receptionist per explicit operator setting.', nurse_count;
    END IF;

    -- 2. Re-add role check constraint (preserves 'nurse' untouched unless explicitly migrated)
    IF migrate_nurse THEN
        ALTER TABLE public.users
            ADD CONSTRAINT users_role_check
            CHECK (role IN (
                'patient',
                'doctor',
                'administrator',
                'receptionist',
                'pharmacist',
                'laboratory_staff',
                'department_head',
                'billing_staff'
            ));
    ELSE
        ALTER TABLE public.users
            ADD CONSTRAINT users_role_check
            CHECK (role IN (
                'patient',
                'doctor',
                'administrator',
                'receptionist',
                'pharmacist',
                'laboratory_staff',
                'department_head',
                'billing_staff',
                'nurse'
            ));
    END IF;
END
$$;

-- 3. Ensure status constraint explicitly allows pending/approved/active/rejected/inactive
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.table_constraints
        WHERE table_schema = 'public'
          AND table_name = 'users'
          AND constraint_name = 'users_status_check'
    ) THEN
        ALTER TABLE public.users DROP CONSTRAINT users_status_check;
    END IF;

    ALTER TABLE public.users
        ADD CONSTRAINT users_status_check
        CHECK (lower(trim(status)) IN ('pending', 'active', 'approved', 'rejected', 'inactive'));
END
$$;

-- 4. Optional approval/rejection tracking columns
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS approved_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS approved_at timestamptz,
    ADD COLUMN IF NOT EXISTS rejected_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
    ADD COLUMN IF NOT EXISTS rejection_reason text;

CREATE INDEX IF NOT EXISTS idx_users_role_status
    ON public.users (role, status);

-- 5. Keep non-recursive SECURITY DEFINER helpers synchronized with administrator + active/approved status
CREATE SCHEMA IF NOT EXISTS curepulse_private;
REVOKE ALL ON SCHEMA curepulse_private FROM PUBLIC;
GRANT USAGE ON SCHEMA curepulse_private TO authenticated;

CREATE OR REPLACE FUNCTION curepulse_private.current_app_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
    SELECT CASE lower(replace(replace(trim(u.role), ' ', '_'), '-', '_'))
        WHEN 'admin' THEN 'administrator'
        WHEN 'billing' THEN 'billing_staff'
        WHEN 'billing_person' THEN 'billing_staff'
        WHEN 'lab_technician' THEN 'laboratory_staff'
        WHEN 'lab_staff' THEN 'laboratory_staff'
        WHEN 'laboratory' THEN 'laboratory_staff'
        WHEN 'departmenthead' THEN 'department_head'
        ELSE lower(replace(replace(trim(u.role), ' ', '_'), '-', '_'))
    END
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND lower(trim(u.status)) IN ('active', 'approved')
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
      AND lower(trim(u.status)) IN ('active', 'approved')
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
      AND lower(trim(u.status)) IN ('active', 'approved')
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION curepulse_private.current_app_raw_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
    SELECT u.role
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION curepulse_private.current_app_raw_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
    SELECT u.status
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
    LIMIT 1;
$$;

ALTER FUNCTION curepulse_private.current_app_role() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_user_id() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_department_id() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_raw_role() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_raw_status() OWNER TO postgres;

REVOKE ALL ON FUNCTION curepulse_private.current_app_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_department_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_raw_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_raw_status() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION curepulse_private.current_app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_department_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_raw_role() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_raw_status() TO authenticated;

-- 6. Users own-row select + non-recursive self-update policy (lock own role and status)
DROP POLICY IF EXISTS curepulse_users_own_select ON public.users;
CREATE POLICY curepulse_users_own_select
ON public.users
FOR SELECT TO authenticated
USING (auth_user_id = auth.uid());

DROP POLICY IF EXISTS curepulse_users_own_update ON public.users;
DROP POLICY IF EXISTS curepulse_users_self_update ON public.users;
CREATE POLICY curepulse_users_self_update
ON public.users
FOR UPDATE TO authenticated
USING (
    auth_user_id = auth.uid()
    AND lower(trim(status)) IN ('active', 'approved')
)
WITH CHECK (
    auth_user_id = auth.uid()
    AND role = curepulse_private.current_app_raw_role()
    AND status = curepulse_private.current_app_raw_status()
);

-- 7. Synchronize all 23 administrator RLS policies from 202612020001 with canonical 'administrator'
DROP POLICY IF EXISTS curepulse_users_admin_all ON public.users;
CREATE POLICY curepulse_users_admin_all ON public.users
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_patients_admin_all ON public.patients;
CREATE POLICY curepulse_patients_admin_all ON public.patients
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_doctors_admin_all ON public.doctors;
CREATE POLICY curepulse_doctors_admin_all ON public.doctors
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_departments_admin_all ON public.departments;
CREATE POLICY curepulse_departments_admin_all ON public.departments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_appointments_admin_all ON public.appointments;
CREATE POLICY curepulse_appointments_admin_all ON public.appointments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_admissions_admin_all ON public.admissions;
CREATE POLICY curepulse_admissions_admin_all ON public.admissions
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_discharges_admin_all ON public.discharges;
CREATE POLICY curepulse_discharges_admin_all ON public.discharges
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_wards_ops_select ON public.wards;
CREATE POLICY curepulse_wards_ops_select ON public.wards
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'receptionist'));

DROP POLICY IF EXISTS curepulse_beds_ops_select ON public.beds;
CREATE POLICY curepulse_beds_ops_select ON public.beds
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'receptionist', 'doctor'));

DROP POLICY IF EXISTS curepulse_beds_ops_update ON public.beds;
CREATE POLICY curepulse_beds_ops_update ON public.beds
    FOR UPDATE TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'receptionist', 'doctor'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'receptionist', 'doctor'));

DROP POLICY IF EXISTS curepulse_medical_records_admin_all ON public.medical_records;
CREATE POLICY curepulse_medical_records_admin_all ON public.medical_records
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_prescriptions_admin_all ON public.prescriptions;
CREATE POLICY curepulse_prescriptions_admin_all ON public.prescriptions
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_prescription_items_admin_all ON public.prescription_items;
CREATE POLICY curepulse_prescription_items_admin_all ON public.prescription_items
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_lab_tests_select ON public.lab_tests;
CREATE POLICY curepulse_lab_tests_select ON public.lab_tests
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'doctor', 'laboratory_staff', 'patient'));

DROP POLICY IF EXISTS curepulse_lab_reports_admin_lab_select ON public.lab_reports;
CREATE POLICY curepulse_lab_reports_admin_lab_select ON public.lab_reports
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'laboratory_staff'));

DROP POLICY IF EXISTS curepulse_medicines_admin_all ON public.medicines;
CREATE POLICY curepulse_medicines_admin_all ON public.medicines
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS medicine_batches_pharmacy_all ON public.medicine_batches;
CREATE POLICY medicine_batches_pharmacy_all ON public.medicine_batches
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'pharmacist'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'pharmacist'));

DROP POLICY IF EXISTS stock_movements_pharmacy_rw ON public.stock_movements;
CREATE POLICY stock_movements_pharmacy_rw ON public.stock_movements
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'pharmacist'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'pharmacist'));

DROP POLICY IF EXISTS curepulse_invoices_admin_billing_all ON public.invoices;
CREATE POLICY curepulse_invoices_admin_billing_all ON public.invoices
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_invoice_items_admin_billing_all ON public.invoice_items;
CREATE POLICY curepulse_invoice_items_admin_billing_all ON public.invoice_items
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_payments_admin_billing_all ON public.payments;
CREATE POLICY curepulse_payments_admin_billing_all ON public.payments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_settings_admin_all ON public.hospital_settings;
CREATE POLICY curepulse_settings_admin_all ON public.hospital_settings
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS notifications_admin_insert ON public.notifications;
CREATE POLICY notifications_admin_insert ON public.notifications
    FOR INSERT TO authenticated
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
CREATE POLICY audit_logs_admin_select ON public.audit_logs
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator');

COMMIT;
