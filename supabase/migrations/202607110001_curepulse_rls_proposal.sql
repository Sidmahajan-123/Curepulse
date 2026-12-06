-- REVIEW ONLY: This migration has not been applied.
-- It adds policies without dropping or altering existing policies.

CREATE SCHEMA IF NOT EXISTS curepulse_private;
REVOKE ALL ON SCHEMA curepulse_private FROM PUBLIC;
GRANT USAGE ON SCHEMA curepulse_private TO authenticated;

CREATE OR REPLACE FUNCTION curepulse_private.current_app_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
SET row_security = off
AS $function$
    SELECT CASE
        WHEN count(*) = 1 AND bool_and(lower(status) = 'active') THEN
            min(
                CASE lower(replace(role, ' ', '_'))
                    WHEN 'admin' THEN 'admin'
                    WHEN 'doctor' THEN 'doctor'
                    WHEN 'patient' THEN 'patient'
                    WHEN 'receptionist' THEN 'receptionist'
                    WHEN 'pharmacist' THEN 'pharmacist'
                    WHEN 'laboratory_staff' THEN 'laboratory_staff'
                    WHEN 'lab_staff' THEN 'laboratory_staff'
                    WHEN 'billing_staff' THEN 'billing_staff'
                    WHEN 'billing' THEN 'billing_staff'
                    WHEN 'department_head' THEN 'department_head'
                    ELSE NULL
                END
            )
        ELSE NULL
    END
    FROM public.users
    WHERE auth_user_id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION curepulse_private.current_app_user_id()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
SET row_security = off
AS $function$
    SELECT CASE
        WHEN count(*) = 1 AND bool_and(lower(status) = 'active') THEN min(user_id)
        ELSE NULL
    END
    FROM public.users
    WHERE auth_user_id = auth.uid()
$function$;

ALTER FUNCTION curepulse_private.current_app_role() OWNER TO postgres;
ALTER FUNCTION curepulse_private.current_app_user_id() OWNER TO postgres;

REVOKE ALL ON FUNCTION curepulse_private.current_app_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION curepulse_private.current_app_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION curepulse_private.current_app_user_id() TO authenticated;

CREATE POLICY curepulse_users_admin_all
ON public.users
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_patients_admin_all
ON public.patients
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_patients_doctor_assigned_select
ON public.patients
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND EXISTS (
        SELECT 1
        FROM public.appointments
        WHERE appointments.patient_id = patients.patient_id
        AND appointments.doctor_id IN (
            SELECT doctors.doctor_id
            FROM public.doctors
            WHERE doctors.user_id =
                curepulse_private.current_app_user_id()
        )
    )
);

CREATE POLICY curepulse_patients_receptionist_insert
ON public.patients
FOR INSERT TO authenticated
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_patients_receptionist_update
ON public.patients
FOR UPDATE TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist')
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_patients_own_select
ON public.patients
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND user_id = curepulse_private.current_app_user_id()
);

CREATE POLICY curepulse_doctors_admin_all
ON public.doctors
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_doctors_directory_select
ON public.doctors
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() IN (
        'doctor', 'laboratory_staff'
    )
);

CREATE POLICY curepulse_doctors_own_select
ON public.doctors
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND user_id = curepulse_private.current_app_user_id()
);

CREATE POLICY curepulse_departments_admin_all
ON public.departments
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_departments_directory_select
ON public.departments
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() IN (
        'doctor', 'patient', 'receptionist', 'pharmacist',
        'laboratory_staff', 'billing_staff', 'department_head'
    )
);

CREATE POLICY curepulse_appointments_admin_all
ON public.appointments
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_appointments_receptionist_select
ON public.appointments
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_appointments_receptionist_insert
ON public.appointments
FOR INSERT TO authenticated
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_appointments_receptionist_update
ON public.appointments
FOR UPDATE TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist')
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_appointments_doctor_select
ON public.appointments
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_appointments_doctor_insert
ON public.appointments
FOR INSERT TO authenticated
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_appointments_doctor_update
ON public.appointments
FOR UPDATE TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
)
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_appointments_patient_select
ON public.appointments
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND patient_id IN (
        SELECT patients.patient_id
        FROM public.patients
        WHERE patients.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_appointments_patient_insert
ON public.appointments
FOR INSERT TO authenticated
WITH CHECK (
    curepulse_private.current_app_role() = 'patient'
    AND patient_id IN (
        SELECT patients.patient_id
        FROM public.patients
        WHERE patients.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_admissions_admin_all
ON public.admissions
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_admissions_receptionist_select
ON public.admissions
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_admissions_receptionist_insert
ON public.admissions
FOR INSERT TO authenticated
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_admissions_receptionist_update
ON public.admissions
FOR UPDATE TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist')
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_admissions_doctor_select
ON public.admissions
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_admissions_doctor_insert
ON public.admissions
FOR INSERT TO authenticated
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_admissions_doctor_update
ON public.admissions
FOR UPDATE TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
)
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_discharges_admin_all
ON public.discharges
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_discharges_receptionist_select
ON public.discharges
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_discharges_receptionist_insert
ON public.discharges
FOR INSERT TO authenticated
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_discharges_receptionist_update
ON public.discharges
FOR UPDATE TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist')
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_discharges_doctor_select
ON public.discharges
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND admission_id IN (
        SELECT admissions.admission_id
        FROM public.admissions
        WHERE admissions.doctor_id IN (
            SELECT doctors.doctor_id
            FROM public.doctors
            WHERE doctors.user_id = curepulse_private.current_app_user_id()
        )
    )
);

CREATE POLICY curepulse_discharges_doctor_insert
ON public.discharges
FOR INSERT TO authenticated
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND admission_id IN (
        SELECT admissions.admission_id
        FROM public.admissions
        WHERE admissions.doctor_id IN (
            SELECT doctors.doctor_id
            FROM public.doctors
            WHERE doctors.user_id = curepulse_private.current_app_user_id()
        )
    )
);

CREATE POLICY curepulse_discharges_doctor_update
ON public.discharges
FOR UPDATE TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND admission_id IN (
        SELECT admissions.admission_id
        FROM public.admissions
        WHERE admissions.doctor_id IN (
            SELECT doctors.doctor_id
            FROM public.doctors
            WHERE doctors.user_id = curepulse_private.current_app_user_id()
        )
    )
)
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND admission_id IN (
        SELECT admissions.admission_id
        FROM public.admissions
        WHERE admissions.doctor_id IN (
            SELECT doctors.doctor_id
            FROM public.doctors
            WHERE doctors.user_id = curepulse_private.current_app_user_id()
        )
    )
);

CREATE POLICY curepulse_wards_admin_all
ON public.wards
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_wards_receptionist_manage
ON public.wards
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist')
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_beds_admin_all
ON public.beds
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_beds_receptionist_manage
ON public.beds
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'receptionist')
WITH CHECK (curepulse_private.current_app_role() = 'receptionist');

CREATE POLICY curepulse_medical_records_admin_all
ON public.medical_records
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_medical_records_doctor_select
ON public.medical_records
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_medical_records_doctor_insert
ON public.medical_records
FOR INSERT TO authenticated
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_medical_records_doctor_update
ON public.medical_records
FOR UPDATE TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
)
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_medical_records_patient_select
ON public.medical_records
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND patient_id IN (
        SELECT patients.patient_id
        FROM public.patients
        WHERE patients.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_medicines_admin_all
ON public.medicines
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_medicines_pharmacist_select
ON public.medicines
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_medicines_pharmacist_insert
ON public.medicines
FOR INSERT TO authenticated
WITH CHECK (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_medicines_pharmacist_update
ON public.medicines
FOR UPDATE TO authenticated
USING (curepulse_private.current_app_role() = 'pharmacist')
WITH CHECK (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_lab_tests_admin_all
ON public.lab_tests
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_lab_tests_staff_select
ON public.lab_tests
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() IN (
        'doctor', 'laboratory_staff'
    )
);

CREATE POLICY curepulse_lab_reports_admin_all
ON public.lab_reports
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_lab_reports_staff_select
ON public.lab_reports
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'laboratory_staff');

CREATE POLICY curepulse_lab_reports_staff_insert
ON public.lab_reports
FOR INSERT TO authenticated
WITH CHECK (
    curepulse_private.current_app_role() = 'laboratory_staff'
    AND technician_id = curepulse_private.current_app_user_id()
);

CREATE POLICY curepulse_lab_reports_staff_update
ON public.lab_reports
FOR UPDATE TO authenticated
USING (
    curepulse_private.current_app_role() = 'laboratory_staff'
    AND technician_id = curepulse_private.current_app_user_id()
)
WITH CHECK (
    curepulse_private.current_app_role() = 'laboratory_staff'
    AND technician_id = curepulse_private.current_app_user_id()
);

CREATE POLICY curepulse_lab_reports_doctor_select
ON public.lab_reports
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_lab_reports_patient_select
ON public.lab_reports
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND patient_id IN (
        SELECT patients.patient_id
        FROM public.patients
        WHERE patients.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_invoices_admin_all
ON public.invoices
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_invoices_billing_select
ON public.invoices
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'billing_staff');

CREATE POLICY curepulse_invoices_billing_insert
ON public.invoices
FOR INSERT TO authenticated
WITH CHECK (curepulse_private.current_app_role() = 'billing_staff');

CREATE POLICY curepulse_invoices_billing_update
ON public.invoices
FOR UPDATE TO authenticated
USING (curepulse_private.current_app_role() = 'billing_staff')
WITH CHECK (curepulse_private.current_app_role() = 'billing_staff');

CREATE POLICY curepulse_invoices_patient_select
ON public.invoices
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND patient_id IN (
        SELECT patients.patient_id
        FROM public.patients
        WHERE patients.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_invoice_items_admin_all
ON public.invoice_items
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_invoice_items_billing_manage
ON public.invoice_items
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'billing_staff')
WITH CHECK (curepulse_private.current_app_role() = 'billing_staff');

CREATE POLICY curepulse_invoice_items_patient_select
ON public.invoice_items
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND invoice_id IN (
        SELECT invoices.invoice_id
        FROM public.invoices
        WHERE invoices.patient_id IN (
            SELECT patients.patient_id
            FROM public.patients
            WHERE patients.user_id = curepulse_private.current_app_user_id()
        )
    )
);

CREATE POLICY curepulse_payments_admin_all
ON public.payments
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_payments_billing_select
ON public.payments
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'billing_staff');

CREATE POLICY curepulse_payments_billing_insert
ON public.payments
FOR INSERT TO authenticated
WITH CHECK (curepulse_private.current_app_role() = 'billing_staff');

CREATE POLICY curepulse_payments_patient_select
ON public.payments
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND invoice_id IN (
        SELECT invoices.invoice_id
        FROM public.invoices
        WHERE invoices.patient_id IN (
            SELECT patients.patient_id
            FROM public.patients
            WHERE patients.user_id = curepulse_private.current_app_user_id()
        )
    )
);

CREATE POLICY curepulse_hospital_settings_admin_all
ON public.hospital_settings
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_audit_logs_admin_select
ON public.audit_logs
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_medicine_batches_admin_all
ON public.medicine_batches
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_medicine_batches_pharmacist_select
ON public.medicine_batches
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_medicine_batches_pharmacist_insert
ON public.medicine_batches
FOR INSERT TO authenticated
WITH CHECK (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_medicine_batches_pharmacist_update
ON public.medicine_batches
FOR UPDATE TO authenticated
USING (curepulse_private.current_app_role() = 'pharmacist')
WITH CHECK (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_prescriptions_admin_all
ON public.prescriptions
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_prescriptions_doctor_select
ON public.prescriptions
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_prescriptions_doctor_insert
ON public.prescriptions
FOR INSERT TO authenticated
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_prescriptions_doctor_update
ON public.prescriptions
FOR UPDATE TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
)
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND doctor_id IN (
        SELECT doctors.doctor_id
        FROM public.doctors
        WHERE doctors.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_prescriptions_pharmacist_select
ON public.prescriptions
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_prescriptions_patient_select
ON public.prescriptions
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND patient_id IN (
        SELECT patients.patient_id
        FROM public.patients
        WHERE patients.user_id = curepulse_private.current_app_user_id()
    )
);

CREATE POLICY curepulse_prescription_items_admin_all
ON public.prescription_items
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_prescription_items_doctor_manage
ON public.prescription_items
FOR ALL TO authenticated
USING (
    curepulse_private.current_app_role() = 'doctor'
    AND prescription_id IN (
        SELECT prescriptions.prescription_id
        FROM public.prescriptions
        WHERE prescriptions.doctor_id IN (
            SELECT doctors.doctor_id
            FROM public.doctors
            WHERE doctors.user_id = curepulse_private.current_app_user_id()
        )
    )
)
WITH CHECK (
    curepulse_private.current_app_role() = 'doctor'
    AND prescription_id IN (
        SELECT prescriptions.prescription_id
        FROM public.prescriptions
        WHERE prescriptions.doctor_id IN (
            SELECT doctors.doctor_id
            FROM public.doctors
            WHERE doctors.user_id = curepulse_private.current_app_user_id()
        )
    )
);

CREATE POLICY curepulse_prescription_items_pharmacist_select
ON public.prescription_items
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_prescription_items_patient_select
ON public.prescription_items
FOR SELECT TO authenticated
USING (
    curepulse_private.current_app_role() = 'patient'
    AND prescription_id IN (
        SELECT prescriptions.prescription_id
        FROM public.prescriptions
        WHERE prescriptions.patient_id IN (
            SELECT patients.patient_id
            FROM public.patients
            WHERE patients.user_id = curepulse_private.current_app_user_id()
        )
    )
);

CREATE POLICY curepulse_stock_movements_admin_all
ON public.stock_movements
FOR ALL TO authenticated
USING (curepulse_private.current_app_role() = 'admin')
WITH CHECK (curepulse_private.current_app_role() = 'admin');

CREATE POLICY curepulse_stock_movements_pharmacist_select
ON public.stock_movements
FOR SELECT TO authenticated
USING (curepulse_private.current_app_role() = 'pharmacist');

CREATE POLICY curepulse_stock_movements_pharmacist_insert
ON public.stock_movements
FOR INSERT TO authenticated
WITH CHECK (
    curepulse_private.current_app_role() = 'pharmacist'
    AND user_id = curepulse_private.current_app_user_id()
);
