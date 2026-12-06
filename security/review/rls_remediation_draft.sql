-- ============================================================================
-- DO NOT APPLY – REVIEW DRAFT ONLY
-- CurePulse RLS / table privilege remediation candidate.
--
-- No SQL in this file has been executed. The live metadata supplied by the
-- project owner says RLS is enabled on 22 public tables, FORCE RLS is off, and
-- only users_select_own_profile exists. The live report did not include the
-- names/columns of all 22 tables, full grants (including inherited/PUBLIC
-- grants), sequence privileges, or FK definitions. Table names below are the
-- union of application query targets and the prior proposal; reconcile every
-- name and column against a fresh catalog export before considering execution.
--
-- This draft deliberately does not ENABLE/FORCE RLS, alter schema, add FKs,
-- touch data, change defaults, or grant TRUNCATE/TRIGGER/REFERENCES. It also
-- does not DROP existing policies. Review in a disposable Supabase project,
-- inside a transaction, after checking policy names and effective grants.
--
-- IMPORTANT ARCHITECTURE LIMIT:
-- The API creates req.supabase using the caller's bearer token, so Postgres
-- sees the same `authenticated` role for API calls and direct browser calls.
-- RLS can scope rows, but it cannot reliably distinguish validated API field
-- updates from a direct PostgREST update to another column on an allowed row.
-- Do not use this draft to authorize direct browser writes until column-level
-- privileges/RPC boundaries or another approved design have been tested.
-- ============================================================================

-- Candidate public table inventory (22 names from the repository/proposal;
-- existence in live schema must be confirmed before any statement is run).
-- users, patients, doctors, departments, appointments, admissions, discharges,
-- wards, beds, medical_records, medicines, lab_tests, lab_reports, invoices,
-- invoice_items, payments, hospital_settings, audit_logs, medicine_batches,
-- prescriptions, prescription_items, stock_movements.

-- Table privileges. Start from no anonymous access. Authenticated privileges
-- below are operation-level; row scope is supplied by the policies below.
REVOKE ALL PRIVILEGES ON TABLE
    public.users, public.patients, public.doctors, public.departments,
    public.appointments, public.admissions, public.discharges,
    public.wards, public.beds, public.medical_records, public.medicines,
    public.lab_tests, public.lab_reports, public.invoices,
    public.invoice_items, public.payments, public.hospital_settings,
    public.audit_logs, public.medicine_batches, public.prescriptions,
    public.prescription_items, public.stock_movements
FROM PUBLIC, anon;

REVOKE ALL PRIVILEGES ON TABLE
    public.users, public.patients, public.doctors, public.departments,
    public.appointments, public.admissions, public.discharges,
    public.wards, public.beds, public.medical_records, public.medicines,
    public.lab_tests, public.lab_reports, public.invoices,
    public.invoice_items, public.payments, public.hospital_settings,
    public.audit_logs, public.medicine_batches, public.prescriptions,
    public.prescription_items, public.stock_movements
FROM authenticated;

-- API operations observed in routes/controllers. RLS narrows rows below.
-- Column list is based on fields selected by reviewed backend code; compare
-- with the live column export. In particular, do not give browser roles SELECT
-- on password/credential columns if such columns exist.
GRANT SELECT (user_id, auth_user_id, full_name, email, phone, role, status, created_at)
ON public.users TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patients TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.doctors TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.departments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.appointments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.admissions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.discharges TO authenticated;
GRANT SELECT ON public.wards TO authenticated;
GRANT SELECT, UPDATE ON public.beds TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.medical_records TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.medicines TO authenticated;
GRANT SELECT ON public.lab_tests, public.lab_reports TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_items TO authenticated;
GRANT SELECT, INSERT ON public.payments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hospital_settings TO authenticated;

-- The reviewed backend has no controller/route using audit_logs,
-- medicine_batches, prescriptions, prescription_items or stock_movements.
-- Therefore this draft grants authenticated no table privileges on them.

-- AuthController's trusted registration/cleanup path uses service_role only
-- for users/patients SELECT, INSERT and DELETE. It does not UPDATE these rows.
-- BYPASSRLS does not itself confer table privileges. Do not grant service_role
-- access to clinical/business tables based on the current code review.
GRANT SELECT (user_id, auth_user_id) ON public.users TO service_role;
GRANT INSERT (auth_user_id, full_name, email, phone, role, status)
ON public.users TO service_role;
GRANT DELETE ON public.users TO service_role;
GRANT SELECT (patient_id, user_id) ON public.patients TO service_role;
GRANT INSERT (user_id) ON public.patients TO service_role;
GRANT DELETE ON public.patients TO service_role;

-- No blanket service_role revoke is included: Supabase-managed inherited,
-- PUBLIC, or platform defaults were not fully supplied. Audit effective
-- privileges/default privileges before applying any revoke.

-- Helper functions. SECURITY DEFINER is used only for cross-table identity
-- and relationship checks to avoid recursive RLS evaluation (for example,
-- users -> patients -> appointments -> doctors). The owner must be a trusted
-- non-login role that can read these tables despite RLS. search_path is empty,
-- all objects are schema-qualified, PUBLIC execution is revoked, and no
-- client-supplied role/user ID is accepted. Verify function owner/privileges
-- in the target project before use. Arguments use text casts to avoid guessing
-- whether live ID columns are integer or bigint.
CREATE SCHEMA IF NOT EXISTS curepulse_private;
REVOKE ALL ON SCHEMA curepulse_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA curepulse_private TO authenticated;

CREATE OR REPLACE FUNCTION curepulse_private.app_user_id()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
    SELECT CASE WHEN count(*) = 1 AND bool_and(lower(u.status::text) = 'active')
        THEN min(u.user_id::text) ELSE NULL END
    FROM public.users AS u
    WHERE u.auth_user_id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION curepulse_private.app_role()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
    SELECT CASE WHEN count(*) = 1 AND bool_and(lower(u.status::text) = 'active')
        THEN min(CASE lower(replace(u.role::text, ' ', '_'))
            WHEN 'admin' THEN 'admin'
            WHEN 'doctor' THEN 'doctor'
            WHEN 'patient' THEN 'patient'
            WHEN 'receptionist' THEN 'receptionist'
            WHEN 'pharmacist' THEN 'pharmacist'
            WHEN 'laboratory_staff' THEN 'laboratory_staff'
            WHEN 'lab_staff' THEN 'laboratory_staff'
            WHEN 'laboratory' THEN 'laboratory_staff'
            WHEN 'billing_staff' THEN 'billing_staff'
            WHEN 'billing' THEN 'billing_staff'
            WHEN 'billing_person' THEN 'billing_staff'
            WHEN 'department_head' THEN 'department_head'
            WHEN 'departmenthead' THEN 'department_head'
            ELSE NULL END)
        ELSE NULL END
    FROM public.users AS u
    WHERE u.auth_user_id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION curepulse_private.app_doctor_id()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
    SELECT min(d.doctor_id::text)
    FROM public.doctors AS d
    WHERE d.user_id::text = curepulse_private.app_user_id()
      AND curepulse_private.app_role() = 'doctor'
$function$;

CREATE OR REPLACE FUNCTION curepulse_private.doctor_has_patient(
    p_patient_id text, p_statuses text[]
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
    SELECT curepulse_private.app_role() = 'doctor'
       AND EXISTS (
           SELECT 1 FROM public.appointments AS a
           WHERE a.patient_id::text = p_patient_id
             AND a.doctor_id::text = curepulse_private.app_doctor_id()
             AND a.status::text = ANY (p_statuses)
       )
$function$;

CREATE OR REPLACE FUNCTION curepulse_private.doctor_has_admission(
    p_admission_id text, p_statuses text[]
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
    SELECT curepulse_private.app_role() = 'doctor'
       AND EXISTS (
           SELECT 1 FROM public.admissions AS ad
           WHERE ad.admission_id::text = p_admission_id
             AND ad.doctor_id::text = curepulse_private.app_doctor_id()
             AND curepulse_private.doctor_has_patient(
                 ad.patient_id::text, p_statuses
             )
       )
$function$;

CREATE OR REPLACE FUNCTION curepulse_private.can_read_linked_user(
    p_user_id text
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
    SELECT curepulse_private.app_role() = 'admin'
       OR p_user_id = curepulse_private.app_user_id()
       OR (curepulse_private.app_role() = 'receptionist' AND (
            EXISTS (SELECT 1 FROM public.patients AS p
                    WHERE p.user_id::text = p_user_id)
            OR EXISTS (SELECT 1 FROM public.users AS u
                    WHERE u.user_id::text = p_user_id
                      AND lower(u.role::text) = 'patient')
       ))
       OR (curepulse_private.app_role() = 'doctor' AND (
            EXISTS (SELECT 1 FROM public.doctors AS d
                    WHERE d.user_id::text = p_user_id)
            OR EXISTS (SELECT 1 FROM public.patients AS p
                    WHERE p.user_id::text = p_user_id
                      AND curepulse_private.doctor_has_patient(
                          p.patient_id::text,
                          ARRAY['scheduled','confirmed','completed']::text[]
                      ))
       ))
       OR (curepulse_private.app_role() IN (
            'patient','receptionist','pharmacist','laboratory_staff',
            'billing_staff','department_head'
       ) AND EXISTS (SELECT 1 FROM public.doctors AS d
                    WHERE d.user_id::text = p_user_id))
$function$;

REVOKE ALL ON FUNCTION curepulse_private.app_user_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION curepulse_private.app_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION curepulse_private.app_doctor_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION curepulse_private.doctor_has_patient(text,text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION curepulse_private.doctor_has_admission(text,text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION curepulse_private.can_read_linked_user(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION curepulse_private.app_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.app_doctor_id() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.doctor_has_patient(text,text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.doctor_has_admission(text,text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.can_read_linked_user(text) TO authenticated;

-- USERS. Preserve the existing users_select_own_profile policy; do not create
-- a duplicate self policy. Add only the admin workflow and linked display
-- profiles needed by the current doctor/patient/reception workflows.
CREATE POLICY curepulse_users_admin_all ON public.users
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_users_linked_read ON public.users
FOR SELECT TO authenticated
USING (curepulse_private.can_read_linked_user(user_id::text));

-- PATIENTS. Doctor directory and clinical checks use separate status sets in
-- the backend. RLS cannot distinguish those two SELECT endpoints, so the
-- policy uses the broader clinical set required for individual clinical reads.
CREATE POLICY curepulse_patients_admin_all ON public.patients
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_patients_receptionist_read ON public.patients
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_patients_receptionist_insert ON public.patients
FOR INSERT TO authenticated WITH CHECK (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_patients_receptionist_update ON public.patients
FOR UPDATE TO authenticated USING (curepulse_private.app_role() = 'receptionist')
WITH CHECK (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_patients_doctor_select ON public.patients
FOR SELECT TO authenticated USING (
    curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_patients_patient_select ON public.patients
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'patient'
    AND user_id::text = curepulse_private.app_user_id()
);

-- DOCTORS / DEPARTMENTS. Current routes expose doctor/department directories
-- to recognized roles; writes are admin-only. Department-head is directory
-- read only; no department-specific authorization was found.
CREATE POLICY curepulse_doctors_admin_all ON public.doctors
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_doctors_directory_read ON public.doctors
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() IN ('doctor','patient','receptionist','pharmacist',
        'laboratory_staff','billing_staff','department_head')
);
CREATE POLICY curepulse_departments_admin_all ON public.departments
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_departments_directory_read ON public.departments
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() IN ('doctor','patient','receptionist','pharmacist',
        'laboratory_staff','billing_staff','department_head')
);

-- APPOINTMENTS. Patient owns its row; doctor operations are limited to the
-- linked doctor ID. The API validates permitted status/field transitions.
CREATE POLICY curepulse_appointments_admin_all ON public.appointments
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_appointments_receptionist_all ON public.appointments
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'receptionist')
WITH CHECK (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_appointments_doctor_all ON public.appointments
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'doctor'
       AND doctor_id::text = curepulse_private.app_doctor_id())
WITH CHECK (curepulse_private.app_role() = 'doctor'
       AND doctor_id::text = curepulse_private.app_doctor_id());
CREATE POLICY curepulse_appointments_patient_select ON public.appointments
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'patient'
    AND patient_id IN (SELECT p.patient_id FROM public.patients AS p
                       WHERE p.user_id::text = curepulse_private.app_user_id())
);
CREATE POLICY curepulse_appointments_patient_insert ON public.appointments
FOR INSERT TO authenticated WITH CHECK (
    curepulse_private.app_role() = 'patient'
    AND patient_id IN (SELECT p.patient_id FROM public.patients AS p
                       WHERE p.user_id::text = curepulse_private.app_user_id())
);
CREATE POLICY curepulse_appointments_patient_update ON public.appointments
FOR UPDATE TO authenticated USING (
    curepulse_private.app_role() = 'patient'
    AND patient_id IN (SELECT p.patient_id FROM public.patients AS p
                       WHERE p.user_id::text = curepulse_private.app_user_id())
) WITH CHECK (
    curepulse_private.app_role() = 'patient'
    AND patient_id IN (SELECT p.patient_id FROM public.patients AS p
                       WHERE p.user_id::text = curepulse_private.app_user_id())
);
CREATE POLICY curepulse_appointments_patient_delete ON public.appointments
FOR DELETE TO authenticated USING (false); -- route excludes patients

-- ADMISSIONS / DISCHARGES. Doctor access requires linked doctor identity AND
-- the backend's eligible appointment statuses, including completed history.
CREATE POLICY curepulse_admissions_admin_all ON public.admissions
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_admissions_receptionist_manage ON public.admissions
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'receptionist')
WITH CHECK (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_admissions_doctor_read ON public.admissions
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_admissions_doctor_insert ON public.admissions
FOR INSERT TO authenticated WITH CHECK (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_admissions_doctor_update ON public.admissions
FOR UPDATE TO authenticated USING (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
) WITH CHECK (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_discharges_admin_all ON public.discharges
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_discharges_receptionist_read ON public.discharges
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_discharges_receptionist_insert ON public.discharges
FOR INSERT TO authenticated WITH CHECK (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_discharges_receptionist_update ON public.discharges
FOR UPDATE TO authenticated USING (curepulse_private.app_role() = 'receptionist')
WITH CHECK (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_discharges_doctor_read ON public.discharges
FOR SELECT TO authenticated USING (
    curepulse_private.doctor_has_admission(
        admission_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_discharges_doctor_insert ON public.discharges
FOR INSERT TO authenticated WITH CHECK (
    curepulse_private.doctor_has_admission(
        admission_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_discharges_doctor_update ON public.discharges
FOR UPDATE TO authenticated USING (
    curepulse_private.doctor_has_admission(
        admission_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
) WITH CHECK (
    curepulse_private.doctor_has_admission(
        admission_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);

-- WARDS / BEDS. Only receptionist/admin routes exist; current route permits
-- listing and bed-status update, not ward/bed deletion or bed creation.
CREATE POLICY curepulse_wards_admin_read ON public.wards
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_wards_receptionist_read ON public.wards
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_beds_admin_all ON public.beds
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_beds_receptionist_read ON public.beds
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'receptionist');
CREATE POLICY curepulse_beds_receptionist_update ON public.beds
FOR UPDATE TO authenticated USING (curepulse_private.app_role() = 'receptionist')
WITH CHECK (curepulse_private.app_role() = 'receptionist');

-- MEDICAL RECORDS. Doctor write/read requires linked doctor and eligible
-- appointment; patient may read own only. Delete is admin-only in routes.
CREATE POLICY curepulse_medical_records_admin_all ON public.medical_records
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_medical_records_doctor_select ON public.medical_records
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_medical_records_doctor_insert ON public.medical_records
FOR INSERT TO authenticated WITH CHECK (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_medical_records_doctor_update ON public.medical_records
FOR UPDATE TO authenticated USING (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
) WITH CHECK (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_medical_records_patient_read ON public.medical_records
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'patient'
    AND patient_id IN (SELECT p.patient_id FROM public.patients AS p
                       WHERE p.user_id::text = curepulse_private.app_user_id())
);

-- LABORATORY. The current backend exposes lab tests/reports as read endpoints
-- only. Doctor report access follows clinical appointment scope; patient reads
-- own reports. No technician write access is granted without an API workflow.
CREATE POLICY curepulse_lab_tests_admin_all ON public.lab_tests
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_lab_tests_staff_read ON public.lab_tests
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() IN ('doctor','laboratory_staff')
);
CREATE POLICY curepulse_lab_reports_admin_all ON public.lab_reports
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_lab_reports_staff_read ON public.lab_reports
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'laboratory_staff');
CREATE POLICY curepulse_lab_reports_doctor_read ON public.lab_reports
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'doctor'
    AND doctor_id::text = curepulse_private.app_doctor_id()
    AND curepulse_private.doctor_has_patient(
        patient_id::text, ARRAY['scheduled','confirmed','completed']::text[]
    )
);
CREATE POLICY curepulse_lab_reports_patient_read ON public.lab_reports
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'patient'
    AND patient_id IN (SELECT p.patient_id FROM public.patients AS p
                       WHERE p.user_id::text = curepulse_private.app_user_id())
);

-- BILLING. Billing staff/admin manage invoices and invoice items as exposed by
-- billingRoutes; patients read only rows linked through their own invoice.
CREATE POLICY curepulse_invoices_admin_all ON public.invoices
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_invoices_billing_read ON public.invoices
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'billing_staff');
CREATE POLICY curepulse_invoices_billing_insert ON public.invoices
FOR INSERT TO authenticated WITH CHECK (curepulse_private.app_role() = 'billing_staff');
CREATE POLICY curepulse_invoices_billing_update ON public.invoices
FOR UPDATE TO authenticated USING (curepulse_private.app_role() = 'billing_staff')
WITH CHECK (curepulse_private.app_role() = 'billing_staff');
CREATE POLICY curepulse_invoices_patient_read ON public.invoices
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'patient'
    AND patient_id IN (SELECT p.patient_id FROM public.patients AS p
                       WHERE p.user_id::text = curepulse_private.app_user_id())
);
CREATE POLICY curepulse_invoice_items_admin_all ON public.invoice_items
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_invoice_items_billing_all ON public.invoice_items
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'billing_staff')
WITH CHECK (curepulse_private.app_role() = 'billing_staff');
CREATE POLICY curepulse_invoice_items_patient_read ON public.invoice_items
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'patient'
    AND EXISTS (SELECT 1 FROM public.invoices AS i
        WHERE i.invoice_id::text = invoice_items.invoice_id::text
          AND i.patient_id IN (SELECT p.patient_id FROM public.patients AS p
              WHERE p.user_id::text = curepulse_private.app_user_id()))
);
CREATE POLICY curepulse_payments_admin_all ON public.payments
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_payments_billing_read ON public.payments
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'billing_staff');
CREATE POLICY curepulse_payments_billing_insert ON public.payments
FOR INSERT TO authenticated WITH CHECK (curepulse_private.app_role() = 'billing_staff');
CREATE POLICY curepulse_payments_patient_read ON public.payments
FOR SELECT TO authenticated USING (
    curepulse_private.app_role() = 'patient'
    AND EXISTS (SELECT 1 FROM public.invoices AS i
        WHERE i.invoice_id::text = payments.invoice_id::text
          AND i.patient_id IN (SELECT p.patient_id FROM public.patients AS p
              WHERE p.user_id::text = curepulse_private.app_user_id()))
);

-- PHARMACY. Only medicines have a reviewed backend controller. There are no
-- reviewed routes/controllers for batches, prescriptions, items or movements.
CREATE POLICY curepulse_medicines_admin_all ON public.medicines
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');
CREATE POLICY curepulse_medicines_pharmacist_read ON public.medicines
FOR SELECT TO authenticated USING (curepulse_private.app_role() = 'pharmacist');
CREATE POLICY curepulse_medicines_pharmacist_insert ON public.medicines
FOR INSERT TO authenticated WITH CHECK (curepulse_private.app_role() = 'pharmacist');
CREATE POLICY curepulse_medicines_pharmacist_update ON public.medicines
FOR UPDATE TO authenticated USING (curepulse_private.app_role() = 'pharmacist')
WITH CHECK (curepulse_private.app_role() = 'pharmacist');

-- SETTINGS and AUDIT. Settings routes are admin-only. No audit_logs endpoint
-- was found, so do not grant authenticated table access to audit_logs.
CREATE POLICY curepulse_settings_admin_all ON public.hospital_settings
FOR ALL TO authenticated
USING (curepulse_private.app_role() = 'admin')
WITH CHECK (curepulse_private.app_role() = 'admin');

-- No policies are proposed for audit_logs, medicine_batches, prescriptions,
-- prescription_items or stock_movements until their schema and application
-- workflows are verified. With RLS already enabled and no table grant, access
-- remains denied to anon/authenticated in this candidate design.

-- No FORCE ROW LEVEL SECURITY is proposed. Table owners and trusted service
-- operations require a separate reviewed threat model and operational test.
