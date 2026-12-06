# CurePulse — Supabase / PostgreSQL Audit

**Mode:** READ-ONLY. No tables were dropped, truncated, reset, or modified. No users or patients were deleted. Existing records are preserved. No production RLS policies were changed. No database credentials are reproduced here.

**Source of live findings:** read-only inspection using the configured `SUPABASE_SERVICE_ROLE_KEY` against the project referenced in `backend/.env`. `auth.users` contains 3 records.

---

## 1. Live schema inventory (observed)

### Tables present in `public`
`users`, `patients`, `doctors`, `departments`, `appointments`, `admissions`, `discharges`, `wards`, `beds`, `medical_records`, `medicines`, `lab_tests`, `lab_reports`, `invoices`, `invoice_items`, `payments`, `hospital_settings`, `prescriptions`, `prescription_items`, `medicine_batches`, `stock_movements`, `audit_logs`.

### Tables NOT present (backend does not require them)
`laboratory_staff`, `staff`. Staff roles are stored as `users.role`; no separate `staff` table is needed by the current controllers.

### Column references verified against backend code
- `public.users`: `user_id`, `auth_user_id`, `full_name`, `email`, `phone`, `role`, `status`, `created_at`
- `public.patients`: `patient_id`, `user_id`, `date_of_birth`, `gender`, `blood_group`, `address`, `emergency_contact`
- `public.doctors`: `doctor_id`, `user_id`, `department_id`, `specialization`, `qualification`, `experience_years`, `consultation_fee`
- `public.departments`: `department_id`, `department_name`, `description`, `status`
- `public.appointments`: `appointment_id`, `patient_id`, `doctor_id`, `department_id`, `appointment_date`, `appointment_time`, `reason`, `status`
- `public.admissions`: `admission_id`, `patient_id`, `doctor_id`, `bed_id`, `admission_date`, `reason`, `status`
- `public.discharges`: `discharge_id`, `admission_id`, `discharge_date`, `discharge_summary`, `follow_up_instructions`, `final_diagnosis`

---

## 2. Privilege findings (CRITICAL)

The `service_role` PostgreSQL role returns `42501 permission denied for table <name>` for **every** inspected public table, including `users` and `patients`.

Consequences:
- `authController.register` uses `createServiceClient()` to `INSERT` into `public.users` and `public.patients`, then `DELETE` for cleanup → **will fail on live DB**.
- `staffController.inviteStaff` uses `createServiceClient()` for `auth.admin.inviteUserByEmail` and `INSERT` into `public.users`, plus cleanup `DELETE` → **will fail on live DB**.
- Service-role cleanup paths in `authController` (registration rollback) cannot execute.

Root cause: `service_role` has not been granted table privileges (SELECT/INSERT/DELETE/UPDATE) or sequence USAGE on `public.users`, `public.patients`, or other tables.

Proposed remediation (review-only, NOT applied): `supabase/migrations/202611280001_registration_service_role_grants.sql` contains a preflight that verifies `service_role`, `public.users`, `public.patients`, required columns, and resolved ID sequences before granting narrow, column-level privileges. It must be reviewed against live metadata and applied only in an independently verified, non-production project first.

---

## 3. Row Level Security (RLS)

- RLS is **enabled on all public tables**.
- Effective policies observed: only an own-profile SELECT policy on `users`.
- All other tables have RLS enabled but **no permissive policies for the `authenticated` role**, so every operational API called with a user JWT returns empty/denied (fails closed).

Proposed remediation (review-only, NOT applied): `supabase/migrations/202607110001_curepulse_rls_proposal.sql` defines policies using two `SECURITY DEFINER` functions in `curepulse_private`:
- `current_app_role()` — resolves the active application role from `public.users` where `auth_user_id = auth.uid()` and `status = 'active'`.
- `current_app_user_id()` — resolves `user_id` for the same authenticated user.

Policies are scoped per table and role (admin all; doctor own/assigned; patient own; receptionist; pharmacist; billing_staff; laboratory_staff; department_head). These have **not** been executed and must be reviewed against live metadata before any application.

- `public.medical_records`: `record_id`, `patient_id`, `doctor_id`, `appointment_id`, `diagnosis`, `symptoms`, `treatment`, `notes`, `record_date`
- `public.medicines`: `medicine_id`, `medicine_name`, `category`, `manufacturer`, `description`, `unit_price`, `status`
- `public.invoices`: `invoice_id`, `patient_id`, `appointment_id`, `admission_id`, `total_amount`, `discount`, `tax`, `grand_total`, `payment_status`, `invoice_date`
- `public.invoice_items`: `invoice_item_id`, `invoice_id`, `item_description`, `quantity`, `unit_price`, `subtotal`
- `public.payments`: `payment_id`, `invoice_id`, `amount`, `payment_method`, `transaction_reference`, `payment_status`, `payment_date`
- `public.hospital_settings`: `setting_key`, `setting_value`, `description`
- `public.prescriptions`, `public.prescription_items`, `public.medicine_batches`, `public.stock_movements`, `public.audit_logs`: referenced by RLS proposal only

**Note:** Exact column lists, defaults, identity definitions, primary keys, foreign keys, constraints, and indexes were NOT independently pulled from `information_schema`/`pg_constraint` because the service-role client lacks reliable schema-level inspection through the PostgREST client. The RLS proposal migration documents intended relationships but is NOT applied.
