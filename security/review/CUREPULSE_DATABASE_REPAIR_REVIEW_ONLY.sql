-- ============================================================================
-- CUREPULSE — CONSOLIDATED DATABASE PERMISSION, SCHEMA & RLS REPAIR
-- STATUS: REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY AGAINST PRODUCTION.
--
-- Reconciles and corrects all runtime SQL defects discovered in:
--   - 202612020001_curepulse_complete_repair_review_only.sql
--   - 202612030001_roles_administrator_and_approval_review_only.sql
--   - 202612040001_public_appointment_booking_review_only.sql
--
-- Key Fixes Included Here:
--   1. Drops `users_role_check` BEFORE migrating legacy role values (`23514` fix).
--   2. Safely maps `'admin' -> 'administrator'` and `'lab_technician' -> 'laboratory_staff'`
--      while preserving `'nurse'` untouched unless `curepulse.migrate_nurse_to_receptionist`
--      is explicitly enabled after owner approval.
--   3. Preflight validates no duplicate active appointment slots before creating
--      `uq_appointments_active_doctor_slot`.
--   4. Preserves existing `users_select_own_profile` & `patients_select_own_profile`
--      policies, keeps RLS enabled on all 25 tables, and never disables RLS.
--   5. Enforces `curepulse_users_self_update` (`WITH CHECK` locking `role`/`status`
--      with NULL-safe `IS NOT DISTINCT FROM`), adds `lab_technician` alias inside
--      `current_app_role()`, allows `receptionist` to view `role='patient'` rows
--      in `users` before `patients` creation, tightens `doctor_schedules_read_authenticated`
--      to active users only, removes unneeded receptionist `DELETE` on `hospital_settings`,
--      restricts `contact_messages_admin_read` strictly to `'administrator'`, and
--      reconciles already-applied manual `service_role` grants cleanly.
--
-- Manual Execution Opt-In (inside SQL Editor transaction ONLY after backup/preflight):
--   SET LOCAL curepulse.allow_database_repair_review_only = 'true';
-- Optional Owner-Confirmed Flag for Legacy 'nurse' Rows (keep commented unless approved):
--   SET LOCAL curepulse.migrate_nurse_to_receptionist = 'true';
-- ============================================================================

BEGIN;

-- SET LOCAL curepulse.allow_database_repair_review_only = 'true';
-- SET LOCAL curepulse.migrate_nurse_to_receptionist = 'true';

-- ----------------------------------------------------------------------------
-- 0. Strict Preflight Guard & Live Safety Validation
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    unknown_roles text;
    dup_slot_count integer;
BEGIN
    IF COALESCE(current_setting('curepulse.allow_database_repair_review_only', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'REVIEW-ONLY script halted: inspect preflight results first, then set SET LOCAL curepulse.allow_database_repair_review_only = ''true'' inside BEGIN.';
    END IF;

    IF to_regrole('anon') IS NULL
       OR to_regrole('authenticated') IS NULL
       OR to_regrole('service_role') IS NULL THEN
        RAISE EXCEPTION 'Required Supabase roles (anon, authenticated, service_role) are missing.';
    END IF;

    IF to_regclass('public.users') IS NULL
       OR to_regclass('public.patients') IS NULL
       OR to_regclass('public.doctors') IS NULL
       OR to_regclass('public.departments') IS NULL
       OR to_regclass('public.appointments') IS NULL
       OR to_regclass('public.audit_logs') IS NULL
       OR to_regclass('public.hospital_settings') IS NULL THEN
        RAISE EXCEPTION 'Required base CurePulse public tables are missing.';
    END IF;

    SELECT string_agg(DISTINCT role, ', ' ORDER BY role)
    INTO unknown_roles
    FROM public.users
    WHERE lower(replace(replace(trim(role), ' ', '_'), '-', '_')) NOT IN (
        'patient', 'doctor', 'administrator', 'admin',
        'receptionist', 'pharmacist', 'laboratory_staff',
        'lab_technician', 'lab_staff', 'laboratory',
        'department_head', 'departmenthead',
        'billing_staff', 'billing', 'billing_person',
        'nurse'
    );

    IF unknown_roles IS NOT NULL THEN
        RAISE EXCEPTION 'Unexpected public.users.role value(s) detected: %', unknown_roles;
    END IF;

    SELECT count(*) INTO dup_slot_count
    FROM (
        SELECT doctor_id, appointment_date, appointment_time
        FROM public.appointments
        WHERE lower(trim(status)) IN ('scheduled', 'confirmed')
        GROUP BY doctor_id, appointment_date, appointment_time
        HAVING count(*) > 1
    ) d;

    IF dup_slot_count > 0 THEN
        RAISE EXCEPTION
            'Found % duplicate active (doctor_id, appointment_date, appointment_time) slot group(s). Resolve duplicates before adding uq_appointments_active_doctor_slot.',
            dup_slot_count;
    END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. Safe Role Normalization & Additive Schema Alignment (Drop Constraint FIRST)
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS department_id bigint REFERENCES public.departments(department_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS approved_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS approved_at timestamptz,
    ADD COLUMN IF NOT EXISTS rejected_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
    ADD COLUMN IF NOT EXISTS rejection_reason text;

CREATE INDEX IF NOT EXISTS idx_users_department_id ON public.users (department_id);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON public.users (role, status);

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

    -- Safe canonical role renames (functionally equivalent in CurePulse backend)
    UPDATE public.users
    SET role = 'administrator'
    WHERE lower(trim(role)) = 'admin';

    UPDATE public.users
    SET role = 'laboratory_staff'
    WHERE lower(replace(replace(trim(role), ' ', '_'), '-', '_')) IN ('lab_technician', 'lab_staff', 'laboratory');

    UPDATE public.users
    SET role = 'billing_staff'
    WHERE lower(replace(replace(trim(role), ' ', '_'), '-', '_')) IN ('billing', 'billing_person');

    UPDATE public.users
    SET role = 'department_head'
    WHERE lower(replace(replace(trim(role), ' ', '_'), '-', '_')) = 'departmenthead';

    -- Legacy 'nurse' requires explicit confirmation flag; otherwise preserved untouched
    SELECT count(*) INTO nurse_count
    FROM public.users
    WHERE lower(trim(role)) = 'nurse';

    IF nurse_count > 0 AND migrate_nurse THEN
        UPDATE public.users
        SET role = 'receptionist'
        WHERE lower(trim(role)) = 'nurse';
        RAISE NOTICE 'Migrated % legacy nurse row(s) to receptionist per explicit operator setting.', nurse_count;
    ELSIF nurse_count > 0 THEN
        RAISE NOTICE 'Preserving % existing nurse row(s) in public.users pending explicit owner sign-off.', nurse_count;
    END IF;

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
        -- Retains 'nurse' in CHECK constraint so existing rows never fail validation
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

-- Additive column compatibility on prescription_items & audit_logs
ALTER TABLE public.prescription_items
    ADD COLUMN IF NOT EXISTS medicine_name text;

ALTER TABLE public.prescription_items
    ALTER COLUMN medicine_id DROP NOT NULL;

ALTER TABLE public.prescription_items
    ALTER COLUMN quantity SET DEFAULT 1;

ALTER TABLE public.audit_logs
    ADD COLUMN IF NOT EXISTS resource text,
    ADD COLUMN IF NOT EXISTS resource_id text,
    ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_resource ON public.audit_logs (action, resource);

-- Partial unique index for slot booking concurrency safety (case/trim-safe active states)
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_active_doctor_slot
    ON public.appointments (doctor_id, appointment_date, appointment_time)
    WHERE lower(trim(status)) IN ('scheduled', 'confirmed');

-- Missing operational tables
CREATE TABLE IF NOT EXISTS public.notifications (
    notification_id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
    title text,
    message text NOT NULL,
    type text NOT NULL DEFAULT 'general'
        CHECK (type IN ('appointment', 'prescription', 'laboratory', 'billing', 'pharmacy', 'announcement', 'general')),
    is_read boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created
    ON public.notifications (user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS public.doctor_schedules (
    schedule_id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    doctor_id bigint NOT NULL REFERENCES public.doctors(doctor_id) ON DELETE CASCADE,
    day_of_week smallint CHECK (day_of_week IS NULL OR (day_of_week BETWEEN 0 AND 6)),
    is_available boolean NOT NULL DEFAULT true,
    start_time time NOT NULL DEFAULT '09:00:00',
    end_time time NOT NULL DEFAULT '17:00:00',
    break_start time DEFAULT '13:00:00',
    break_end time DEFAULT '14:00:00',
    slot_minutes integer NOT NULL DEFAULT 30 CHECK (slot_minutes BETWEEN 10 AND 120),
    blocked_dates jsonb NOT NULL DEFAULT '[]'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_doctor_schedules_doctor_default
    ON public.doctor_schedules (doctor_id)
    WHERE day_of_week IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_doctor_schedules_doctor_weekday
    ON public.doctor_schedules (doctor_id, day_of_week)
    WHERE day_of_week IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.contact_messages (
    message_id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    full_name varchar(120) NOT NULL,
    email varchar(150) NOT NULL,
    phone varchar(30),
    subject varchar(180) NOT NULL,
    message text NOT NULL,
    status varchar(30) NOT NULL DEFAULT 'new',
    created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. Private Non-Recursive Identity/Role Resolvers (SECURITY DEFINER, row_security = off)
-- ----------------------------------------------------------------------------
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

CREATE OR REPLACE FUNCTION curepulse_private.current_app_doctor_id()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
    SELECT d.doctor_id
    FROM public.doctors d
    WHERE d.user_id = curepulse_private.current_app_user_id()
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION curepulse_private.current_app_patient_id()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
    SELECT p.patient_id
    FROM public.patients p
    WHERE p.user_id = curepulse_private.current_app_user_id()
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
ALTER FUNCTION curepulse_private.current_app_doctor_id() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_patient_id() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_raw_role() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_raw_status() OWNER TO postgres;

REVOKE ALL ON FUNCTION curepulse_private.current_app_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_department_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_doctor_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_patient_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_raw_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_raw_status() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION curepulse_private.current_app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_department_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_doctor_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_patient_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_raw_role() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_raw_status() TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Least-Privilege Schema, Table, Column & Sequence Privileges (All 25 Tables)
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

REVOKE ALL ON TABLE
    public.users, public.patients, public.doctors, public.departments,
    public.appointments, public.admissions, public.discharges,
    public.wards, public.beds, public.medical_records,
    public.prescriptions, public.prescription_items,
    public.lab_tests, public.lab_reports,
    public.medicines, public.medicine_batches, public.stock_movements,
    public.invoices, public.invoice_items, public.payments,
    public.notifications, public.audit_logs, public.hospital_settings,
    public.doctor_schedules, public.contact_messages
FROM PUBLIC, anon;

REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE
    public.users, public.patients, public.doctors, public.departments,
    public.appointments, public.admissions, public.discharges,
    public.wards, public.beds, public.medical_records,
    public.prescriptions, public.prescription_items,
    public.lab_tests, public.lab_reports,
    public.medicines, public.medicine_batches, public.stock_movements,
    public.invoices, public.invoice_items, public.payments,
    public.notifications, public.audit_logs, public.hospital_settings,
    public.doctor_schedules, public.contact_messages
FROM authenticated, service_role;

-- service_role: strictly backend-required tables (registration, staff, public booking/options/contact, notifications, audit)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.users, public.patients, public.appointments, public.notifications
TO service_role;
GRANT SELECT ON TABLE
    public.departments, public.doctors, public.doctor_schedules, public.hospital_settings
TO service_role;
GRANT SELECT, INSERT ON TABLE
    public.audit_logs, public.contact_messages
TO service_role;

-- authenticated: column-restricted public.users (excludes password_hash and approval audit columns)
REVOKE ALL ON TABLE public.users FROM authenticated;
GRANT SELECT (user_id, auth_user_id, full_name, email, phone, role, status, created_at, department_id)
    ON TABLE public.users TO authenticated;
GRANT UPDATE (full_name, phone) ON TABLE public.users TO authenticated;

-- authenticated: route-required operational CRUD governed by RLS
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.patients TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.doctors TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.departments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.appointments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.admissions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.discharges TO authenticated;
GRANT SELECT ON TABLE public.wards TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.beds TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.medical_records TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prescriptions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prescription_items TO authenticated;
GRANT SELECT ON TABLE public.lab_tests, public.lab_reports TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.medicines TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.medicine_batches TO authenticated;
GRANT SELECT, INSERT ON TABLE public.stock_movements TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.invoices, public.invoice_items TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.payments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hospital_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.notifications TO authenticated;
GRANT SELECT ON TABLE public.audit_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.doctor_schedules TO authenticated;
GRANT SELECT ON TABLE public.contact_messages TO authenticated;

-- Targeted identity sequence grants (pg_get_serial_sequence only)
DO $$
DECLARE
    seq_name text;
    svc_tables text[][] := ARRAY[
        ['public.users', 'user_id'],
        ['public.patients', 'patient_id'],
        ['public.appointments', 'appointment_id'],
        ['public.notifications', 'notification_id'],
        ['public.audit_logs', 'log_id'],
        ['public.doctor_schedules', 'schedule_id'],
        ['public.contact_messages', 'message_id']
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
        ['public.notifications', 'notification_id'],
        ['public.doctor_schedules', 'schedule_id']
    ];
    pair text[];
BEGIN
    FOREACH pair SLICE 1 IN ARRAY svc_tables LOOP
        seq_name := pg_get_serial_sequence(pair[1], pair[2]);
        IF seq_name IS NOT NULL THEN
            EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO service_role', seq_name::regclass);
        END IF;
    END LOOP;

    FOREACH pair SLICE 1 IN ARRAY auth_tables LOOP
        seq_name := pg_get_serial_sequence(pair[1], pair[2]);
        IF seq_name IS NOT NULL THEN
            EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO authenticated', seq_name::regclass);
        END IF;
    END LOOP;
END
$$;

-- ----------------------------------------------------------------------------
-- 4. Ensure RLS Enabled on All 25 Public Tables (Preserves Existing Policies)
-- ----------------------------------------------------------------------------
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discharges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.beds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medical_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prescription_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medicines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medicine_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 5. Least-Privilege Canonical 'administrator' RLS Policies
-- ----------------------------------------------------------------------------

-- USERS
DROP POLICY IF EXISTS curepulse_users_admin_all ON public.users;
CREATE POLICY curepulse_users_admin_all ON public.users
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_users_own_select ON public.users;
CREATE POLICY curepulse_users_own_select ON public.users
    FOR SELECT TO authenticated
    USING (auth_user_id = auth.uid());

DROP POLICY IF EXISTS curepulse_users_own_update ON public.users;
DROP POLICY IF EXISTS curepulse_users_self_update ON public.users;
CREATE POLICY curepulse_users_self_update ON public.users
    FOR UPDATE TO authenticated
    USING (
        auth_user_id = auth.uid()
        AND lower(trim(status)) IN ('active', 'approved')
    )
    WITH CHECK (
        auth_user_id = auth.uid()
        AND role IS NOT DISTINCT FROM curepulse_private.current_app_raw_role()
        AND status IS NOT DISTINCT FROM curepulse_private.current_app_raw_status()
        AND department_id IS NOT DISTINCT FROM curepulse_private.current_app_department_id()
    );

DROP POLICY IF EXISTS curepulse_users_directory_select ON public.users;
CREATE POLICY curepulse_users_directory_select ON public.users
    FOR SELECT TO authenticated
    USING (
        (
            curepulse_private.current_app_role() IS NOT NULL
            AND EXISTS (SELECT 1 FROM public.doctors d WHERE d.user_id = users.user_id)
        )
        OR (
            curepulse_private.current_app_role() = 'receptionist'
            AND users.role = 'patient'
        )
        OR (
            curepulse_private.current_app_role() = 'doctor'
            AND EXISTS (
                SELECT 1
                FROM public.patients p
                JOIN public.appointments a ON a.patient_id = p.patient_id
                WHERE p.user_id = users.user_id
                  AND a.doctor_id = curepulse_private.current_app_doctor_id()
                  AND a.status IN ('scheduled', 'confirmed', 'completed')
            )
        )
        OR (
            curepulse_private.current_app_role() = 'department_head'
            AND users.role <> 'patient'
            AND curepulse_private.current_app_department_id() IS NOT NULL
            AND users.department_id = curepulse_private.current_app_department_id()
        )
    );

-- PATIENTS
DROP POLICY IF EXISTS curepulse_patients_admin_all ON public.patients;
CREATE POLICY curepulse_patients_admin_all ON public.patients
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_patients_own_select ON public.patients;
CREATE POLICY curepulse_patients_own_select ON public.patients
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND user_id = curepulse_private.current_app_user_id()
    );

DROP POLICY IF EXISTS curepulse_patients_receptionist_rw ON public.patients;
CREATE POLICY curepulse_patients_receptionist_rw ON public.patients
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_patients_receptionist_insert ON public.patients;
CREATE POLICY curepulse_patients_receptionist_insert ON public.patients
    FOR INSERT TO authenticated
    WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_patients_receptionist_update ON public.patients;
CREATE POLICY curepulse_patients_receptionist_update ON public.patients
    FOR UPDATE TO authenticated
    USING (curepulse_private.current_app_role() = 'receptionist')
    WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_patients_doctor_select ON public.patients;
CREATE POLICY curepulse_patients_doctor_select ON public.patients
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.patient_id = patients.patient_id
              AND a.doctor_id = curepulse_private.current_app_doctor_id()
              AND a.status IN ('scheduled', 'confirmed', 'completed')
        )
    );

-- DOCTORS & DEPARTMENTS
DROP POLICY IF EXISTS curepulse_doctors_admin_all ON public.doctors;
CREATE POLICY curepulse_doctors_admin_all ON public.doctors
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_doctors_directory_select ON public.doctors;
CREATE POLICY curepulse_doctors_directory_select ON public.doctors
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() IN (
            'doctor', 'patient', 'receptionist', 'pharmacist', 'laboratory_staff', 'billing_staff'
        )
        OR (
            curepulse_private.current_app_role() = 'department_head'
            AND (
                curepulse_private.current_app_department_id() IS NULL
                OR department_id = curepulse_private.current_app_department_id()
            )
        )
    );

DROP POLICY IF EXISTS curepulse_departments_admin_all ON public.departments;
CREATE POLICY curepulse_departments_admin_all ON public.departments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_departments_directory_select ON public.departments;
CREATE POLICY curepulse_departments_directory_select ON public.departments
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() IN (
            'doctor', 'patient', 'receptionist', 'pharmacist', 'laboratory_staff', 'billing_staff'
        )
        OR (
            curepulse_private.current_app_role() = 'department_head'
            AND (
                curepulse_private.current_app_department_id() IS NULL
                OR department_id = curepulse_private.current_app_department_id()
            )
        )
    );

-- APPOINTMENTS
DROP POLICY IF EXISTS curepulse_appointments_admin_all ON public.appointments;
CREATE POLICY curepulse_appointments_admin_all ON public.appointments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_appointments_receptionist_all ON public.appointments;
CREATE POLICY curepulse_appointments_receptionist_all ON public.appointments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'receptionist')
    WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_appointments_doctor_all ON public.appointments;
CREATE POLICY curepulse_appointments_doctor_all ON public.appointments
    FOR ALL TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
    )
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
    );

DROP POLICY IF EXISTS curepulse_appointments_patient_select ON public.appointments;
CREATE POLICY curepulse_appointments_patient_select ON public.appointments
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    );

DROP POLICY IF EXISTS curepulse_appointments_patient_insert ON public.appointments;
CREATE POLICY curepulse_appointments_patient_insert ON public.appointments
    FOR INSERT TO authenticated
    WITH CHECK (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    );

DROP POLICY IF EXISTS curepulse_appointments_patient_update ON public.appointments;
CREATE POLICY curepulse_appointments_patient_update ON public.appointments
    FOR UPDATE TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    )
    WITH CHECK (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    );

DROP POLICY IF EXISTS curepulse_appointments_dept_head_select ON public.appointments;
CREATE POLICY curepulse_appointments_dept_head_select ON public.appointments
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'department_head'
        AND curepulse_private.current_app_department_id() IS NOT NULL
        AND department_id = curepulse_private.current_app_department_id()
    );

DROP POLICY IF EXISTS curepulse_appointments_billing_select ON public.appointments;
CREATE POLICY curepulse_appointments_billing_select ON public.appointments
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'billing_staff');

-- ADMISSIONS & DISCHARGES
DROP POLICY IF EXISTS curepulse_admissions_admin_all ON public.admissions;
CREATE POLICY curepulse_admissions_admin_all ON public.admissions
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_admissions_receptionist_rw ON public.admissions;
CREATE POLICY curepulse_admissions_receptionist_rw ON public.admissions
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_admissions_receptionist_insert ON public.admissions;
CREATE POLICY curepulse_admissions_receptionist_insert ON public.admissions
    FOR INSERT TO authenticated
    WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_admissions_receptionist_update ON public.admissions;
CREATE POLICY curepulse_admissions_receptionist_update ON public.admissions
    FOR UPDATE TO authenticated
    USING (curepulse_private.current_app_role() = 'receptionist')
    WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_admissions_doctor_select ON public.admissions;
CREATE POLICY curepulse_admissions_doctor_select ON public.admissions
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.patient_id = admissions.patient_id
              AND a.doctor_id = admissions.doctor_id
              AND a.status IN ('scheduled', 'confirmed', 'completed')
        )
    );

DROP POLICY IF EXISTS curepulse_admissions_doctor_insert ON public.admissions;
CREATE POLICY curepulse_admissions_doctor_insert ON public.admissions
    FOR INSERT TO authenticated
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.patient_id = admissions.patient_id
              AND a.doctor_id = admissions.doctor_id
              AND a.status IN ('scheduled', 'confirmed', 'completed')
        )
    );

DROP POLICY IF EXISTS curepulse_admissions_doctor_update ON public.admissions;
CREATE POLICY curepulse_admissions_doctor_update ON public.admissions
    FOR UPDATE TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
    )
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
    );

DROP POLICY IF EXISTS curepulse_admissions_billing_select ON public.admissions;
CREATE POLICY curepulse_admissions_billing_select ON public.admissions
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'billing_staff');

DROP POLICY IF EXISTS curepulse_admissions_dept_head_select ON public.admissions;
CREATE POLICY curepulse_admissions_dept_head_select ON public.admissions
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'department_head'
        AND curepulse_private.current_app_department_id() IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM public.doctors d
            WHERE d.doctor_id = admissions.doctor_id
              AND d.department_id = curepulse_private.current_app_department_id()
        )
    );

DROP POLICY IF EXISTS curepulse_discharges_admin_all ON public.discharges;
CREATE POLICY curepulse_discharges_admin_all ON public.discharges
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_discharges_receptionist_select ON public.discharges;
CREATE POLICY curepulse_discharges_receptionist_select ON public.discharges
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_discharges_receptionist_insert ON public.discharges;
CREATE POLICY curepulse_discharges_receptionist_insert ON public.discharges
    FOR INSERT TO authenticated
    WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_discharges_receptionist_update ON public.discharges;
CREATE POLICY curepulse_discharges_receptionist_update ON public.discharges
    FOR UPDATE TO authenticated
    USING (curepulse_private.current_app_role() = 'receptionist')
    WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

DROP POLICY IF EXISTS curepulse_discharges_doctor_rw ON public.discharges;
CREATE POLICY curepulse_discharges_doctor_rw ON public.discharges
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND EXISTS (
            SELECT 1 FROM public.admissions adm
            WHERE adm.admission_id = discharges.admission_id
              AND adm.doctor_id = curepulse_private.current_app_doctor_id()
        )
    );

DROP POLICY IF EXISTS curepulse_discharges_doctor_insert ON public.discharges;
CREATE POLICY curepulse_discharges_doctor_insert ON public.discharges
    FOR INSERT TO authenticated
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND EXISTS (
            SELECT 1 FROM public.admissions adm
            WHERE adm.admission_id = discharges.admission_id
              AND adm.doctor_id = curepulse_private.current_app_doctor_id()
        )
    );

DROP POLICY IF EXISTS curepulse_discharges_doctor_update ON public.discharges;
CREATE POLICY curepulse_discharges_doctor_update ON public.discharges
    FOR UPDATE TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND EXISTS (
            SELECT 1 FROM public.admissions adm
            WHERE adm.admission_id = discharges.admission_id
              AND adm.doctor_id = curepulse_private.current_app_doctor_id()
        )
    )
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND EXISTS (
            SELECT 1 FROM public.admissions adm
            WHERE adm.admission_id = discharges.admission_id
              AND adm.doctor_id = curepulse_private.current_app_doctor_id()
        )
    );

-- WARDS & BEDS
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

-- MEDICAL RECORDS & PRESCRIPTIONS
DROP POLICY IF EXISTS curepulse_medical_records_admin_all ON public.medical_records;
CREATE POLICY curepulse_medical_records_admin_all ON public.medical_records
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_medical_records_patient_select ON public.medical_records;
CREATE POLICY curepulse_medical_records_patient_select ON public.medical_records
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    );

DROP POLICY IF EXISTS curepulse_medical_records_doctor_select ON public.medical_records;
CREATE POLICY curepulse_medical_records_doctor_select ON public.medical_records
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.patient_id = medical_records.patient_id
              AND a.doctor_id = medical_records.doctor_id
              AND a.status IN ('scheduled', 'confirmed', 'completed')
        )
    );

DROP POLICY IF EXISTS curepulse_medical_records_doctor_insert ON public.medical_records;
CREATE POLICY curepulse_medical_records_doctor_insert ON public.medical_records
    FOR INSERT TO authenticated
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.patient_id = medical_records.patient_id
              AND a.doctor_id = medical_records.doctor_id
              AND a.status IN ('scheduled', 'confirmed', 'completed')
        )
    );

DROP POLICY IF EXISTS curepulse_medical_records_doctor_update ON public.medical_records;
CREATE POLICY curepulse_medical_records_doctor_update ON public.medical_records
    FOR UPDATE TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
    )
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
    );

DROP POLICY IF EXISTS curepulse_prescriptions_admin_all ON public.prescriptions;
CREATE POLICY curepulse_prescriptions_admin_all ON public.prescriptions
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_prescriptions_pharmacist_select ON public.prescriptions;
CREATE POLICY curepulse_prescriptions_pharmacist_select ON public.prescriptions
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'pharmacist');

DROP POLICY IF EXISTS curepulse_prescriptions_patient_select ON public.prescriptions;
CREATE POLICY curepulse_prescriptions_patient_select ON public.prescriptions
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    );

DROP POLICY IF EXISTS curepulse_prescriptions_doctor_rw ON public.prescriptions;
CREATE POLICY curepulse_prescriptions_doctor_rw ON public.prescriptions
    FOR ALL TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
    )
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
    );

DROP POLICY IF EXISTS curepulse_prescription_items_admin_all ON public.prescription_items;
CREATE POLICY curepulse_prescription_items_admin_all ON public.prescription_items
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_prescription_items_pharmacist_select ON public.prescription_items;
CREATE POLICY curepulse_prescription_items_pharmacist_select ON public.prescription_items
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'pharmacist');

DROP POLICY IF EXISTS curepulse_prescription_items_patient_select ON public.prescription_items;
CREATE POLICY curepulse_prescription_items_patient_select ON public.prescription_items
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND EXISTS (
            SELECT 1 FROM public.prescriptions rx
            WHERE rx.prescription_id = prescription_items.prescription_id
              AND rx.patient_id = curepulse_private.current_app_patient_id()
        )
    );

DROP POLICY IF EXISTS curepulse_prescription_items_doctor_all ON public.prescription_items;
CREATE POLICY curepulse_prescription_items_doctor_all ON public.prescription_items
    FOR ALL TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND EXISTS (
            SELECT 1 FROM public.prescriptions rx
            WHERE rx.prescription_id = prescription_items.prescription_id
              AND rx.doctor_id = curepulse_private.current_app_doctor_id()
        )
    )
    WITH CHECK (
        curepulse_private.current_app_role() = 'doctor'
        AND EXISTS (
            SELECT 1 FROM public.prescriptions rx
            WHERE rx.prescription_id = prescription_items.prescription_id
              AND rx.doctor_id = curepulse_private.current_app_doctor_id()
        )
    );

-- LAB TESTS & LAB REPORTS
DROP POLICY IF EXISTS curepulse_lab_tests_select ON public.lab_tests;
CREATE POLICY curepulse_lab_tests_select ON public.lab_tests
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'doctor', 'laboratory_staff', 'patient'));

DROP POLICY IF EXISTS curepulse_lab_reports_admin_lab_select ON public.lab_reports;
CREATE POLICY curepulse_lab_reports_admin_lab_select ON public.lab_reports
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'laboratory_staff'));

DROP POLICY IF EXISTS curepulse_lab_reports_patient_select ON public.lab_reports;
CREATE POLICY curepulse_lab_reports_patient_select ON public.lab_reports
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    );

DROP POLICY IF EXISTS curepulse_lab_reports_doctor_select ON public.lab_reports;
CREATE POLICY curepulse_lab_reports_doctor_select ON public.lab_reports
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'doctor'
        AND doctor_id = curepulse_private.current_app_doctor_id()
        AND EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.patient_id = lab_reports.patient_id
              AND a.doctor_id = lab_reports.doctor_id
              AND a.status IN ('scheduled', 'confirmed', 'completed')
        )
    );

-- MEDICINES, BATCHES & STOCK MOVEMENTS
DROP POLICY IF EXISTS curepulse_medicines_admin_all ON public.medicines;
CREATE POLICY curepulse_medicines_admin_all ON public.medicines
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_medicines_pharmacist_rw ON public.medicines;
CREATE POLICY curepulse_medicines_pharmacist_rw ON public.medicines
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IN ('pharmacist', 'doctor'));

DROP POLICY IF EXISTS curepulse_medicines_pharmacist_insert ON public.medicines;
CREATE POLICY curepulse_medicines_pharmacist_insert ON public.medicines
    FOR INSERT TO authenticated
    WITH CHECK (curepulse_private.current_app_role() = 'pharmacist');

DROP POLICY IF EXISTS curepulse_medicines_pharmacist_update ON public.medicines;
CREATE POLICY curepulse_medicines_pharmacist_update ON public.medicines
    FOR UPDATE TO authenticated
    USING (curepulse_private.current_app_role() = 'pharmacist')
    WITH CHECK (curepulse_private.current_app_role() = 'pharmacist');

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

-- BILLING: INVOICES, INVOICE_ITEMS, PAYMENTS
DROP POLICY IF EXISTS curepulse_invoices_admin_billing_all ON public.invoices;
CREATE POLICY curepulse_invoices_admin_billing_all ON public.invoices
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_invoices_patient_select ON public.invoices;
CREATE POLICY curepulse_invoices_patient_select ON public.invoices
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND patient_id = curepulse_private.current_app_patient_id()
    );

DROP POLICY IF EXISTS curepulse_invoices_dept_head_select ON public.invoices;
CREATE POLICY curepulse_invoices_dept_head_select ON public.invoices
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'department_head'
        AND curepulse_private.current_app_department_id() IS NOT NULL
        AND (
            EXISTS (
                SELECT 1 FROM public.appointments a
                WHERE a.appointment_id = invoices.appointment_id
                  AND a.department_id = curepulse_private.current_app_department_id()
            )
            OR EXISTS (
                SELECT 1 FROM public.admissions adm
                JOIN public.doctors d ON d.doctor_id = adm.doctor_id
                WHERE adm.admission_id = invoices.admission_id
                  AND d.department_id = curepulse_private.current_app_department_id()
            )
        )
    );

DROP POLICY IF EXISTS curepulse_invoice_items_admin_billing_all ON public.invoice_items;
CREATE POLICY curepulse_invoice_items_admin_billing_all ON public.invoice_items
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_invoice_items_patient_select ON public.invoice_items;
CREATE POLICY curepulse_invoice_items_patient_select ON public.invoice_items
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND EXISTS (
            SELECT 1 FROM public.invoices inv
            WHERE inv.invoice_id = invoice_items.invoice_id
              AND inv.patient_id = curepulse_private.current_app_patient_id()
        )
    );

DROP POLICY IF EXISTS curepulse_payments_admin_billing_all ON public.payments;
CREATE POLICY curepulse_payments_admin_billing_all ON public.payments
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'))
    WITH CHECK (curepulse_private.current_app_role() IN ('administrator', 'billing_staff'));

DROP POLICY IF EXISTS curepulse_payments_patient_select ON public.payments;
CREATE POLICY curepulse_payments_patient_select ON public.payments
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'patient'
        AND EXISTS (
            SELECT 1 FROM public.invoices inv
            WHERE inv.invoice_id = payments.invoice_id
              AND inv.patient_id = curepulse_private.current_app_patient_id()
        )
    );

DROP POLICY IF EXISTS curepulse_payments_dept_head_select ON public.payments;
CREATE POLICY curepulse_payments_dept_head_select ON public.payments
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() = 'department_head'
        AND curepulse_private.current_app_department_id() IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM public.invoices inv
            WHERE inv.invoice_id = payments.invoice_id
              AND (
                  EXISTS (
                      SELECT 1 FROM public.appointments a
                      WHERE a.appointment_id = inv.appointment_id
                        AND a.department_id = curepulse_private.current_app_department_id()
                  )
                  OR EXISTS (
                      SELECT 1 FROM public.admissions adm
                      JOIN public.doctors d ON d.doctor_id = adm.doctor_id
                      WHERE adm.admission_id = inv.admission_id
                        AND d.department_id = curepulse_private.current_app_department_id()
                  )
              )
        )
    );

-- HOSPITAL SETTINGS, NOTIFICATIONS, AUDIT LOGS, DOCTOR SCHEDULES, CONTACT MESSAGES
DROP POLICY IF EXISTS curepulse_settings_admin_all ON public.hospital_settings;
CREATE POLICY curepulse_settings_admin_all ON public.hospital_settings
    FOR ALL TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator')
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS curepulse_settings_schedule_staff_select ON public.hospital_settings;
CREATE POLICY curepulse_settings_schedule_staff_select ON public.hospital_settings
    FOR SELECT TO authenticated
    USING (
        curepulse_private.current_app_role() IN ('administrator', 'receptionist', 'doctor')
        AND setting_key IN (
            'appointment_slot_minutes',
            'appointment_booking_horizon_days',
            'appointment_working_hours',
            'timezone'
        )
    );

DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_write ON public.hospital_settings;
DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_insert ON public.hospital_settings;
CREATE POLICY curepulse_settings_schedule_receptionist_insert ON public.hospital_settings
    FOR INSERT TO authenticated
    WITH CHECK (
        curepulse_private.current_app_role() = 'receptionist'
        AND setting_key IN (
            'appointment_slot_minutes',
            'appointment_booking_horizon_days',
            'appointment_working_hours'
        )
    );

DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_update ON public.hospital_settings;
CREATE POLICY curepulse_settings_schedule_receptionist_update ON public.hospital_settings
    FOR UPDATE TO authenticated
    USING (
        curepulse_private.current_app_role() = 'receptionist'
        AND setting_key IN (
            'appointment_slot_minutes',
            'appointment_booking_horizon_days',
            'appointment_working_hours'
        )
    )
    WITH CHECK (
        curepulse_private.current_app_role() = 'receptionist'
        AND setting_key IN (
            'appointment_slot_minutes',
            'appointment_booking_horizon_days',
            'appointment_working_hours'
        )
    );

DROP POLICY IF EXISTS notifications_own_select ON public.notifications;
CREATE POLICY notifications_own_select ON public.notifications
    FOR SELECT TO authenticated
    USING (user_id = curepulse_private.current_app_user_id());

DROP POLICY IF EXISTS notifications_own_update ON public.notifications;
CREATE POLICY notifications_own_update ON public.notifications
    FOR UPDATE TO authenticated
    USING (user_id = curepulse_private.current_app_user_id())
    WITH CHECK (user_id = curepulse_private.current_app_user_id());

DROP POLICY IF EXISTS notifications_admin_insert ON public.notifications;
CREATE POLICY notifications_admin_insert ON public.notifications
    FOR INSERT TO authenticated
    WITH CHECK (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
CREATE POLICY audit_logs_admin_select ON public.audit_logs
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator');

DROP POLICY IF EXISTS doctor_schedules_read_authenticated ON public.doctor_schedules;
CREATE POLICY doctor_schedules_read_authenticated ON public.doctor_schedules
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() IS NOT NULL);

DROP POLICY IF EXISTS doctor_schedules_manage_staff ON public.doctor_schedules;
CREATE POLICY doctor_schedules_manage_staff ON public.doctor_schedules
    FOR ALL TO authenticated
    USING (
        curepulse_private.current_app_role() IN ('administrator', 'receptionist')
        OR doctor_id = curepulse_private.current_app_doctor_id()
    )
    WITH CHECK (
        curepulse_private.current_app_role() IN ('administrator', 'receptionist')
        OR doctor_id = curepulse_private.current_app_doctor_id()
    );

DROP POLICY IF EXISTS contact_messages_admin_read ON public.contact_messages;
CREATE POLICY contact_messages_admin_read ON public.contact_messages
    FOR SELECT TO authenticated
    USING (curepulse_private.current_app_role() = 'administrator');

-- ----------------------------------------------------------------------------
-- 6. In-Transaction Sanity Verification
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    tables_without_rls integer;
    anon_grants integer;
BEGIN
    SELECT count(*) INTO tables_without_rls
    FROM pg_catalog.pg_tables
    WHERE schemaname = 'public'
      AND rowsecurity = false;

    IF tables_without_rls > 0 THEN
        RAISE EXCEPTION '% public table(s) still lack rowsecurity = true.', tables_without_rls;
    END IF;

    SELECT count(*) INTO anon_grants
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee IN ('PUBLIC', 'anon');

    IF anon_grants > 0 THEN
        RAISE EXCEPTION 'Found % unexpected PUBLIC/anon grant(s) on public schema tables.', anon_grants;
    END IF;

    RAISE NOTICE 'Consolidated CurePulse repair checks passed cleanly.';
END
$$;

COMMIT;
