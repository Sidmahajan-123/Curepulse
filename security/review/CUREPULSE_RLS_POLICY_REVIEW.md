# CUREPULSE — RLS POLICY SECURITY REVIEW (`CUREPULSE_RLS_POLICY_REVIEW.md`)

Evaluates the Row Level Security architecture across all **25** CurePulse public tables (`22` existing + `notifications`, `doctor_schedules`, `contact_messages`) with focus on recursion safety (`42P17`), horizontal/vertical privilege escalation, pending/rejected account lockouts, and pre-existing policy preservation.

---

## 1. Anti-Recursion & Privilege-Escalation Architecture (`curepulse_private.*`)

- Querying `public.users` inside a `public.users` RLS policy directly causes PostgreSQL `42P17 infinite recursion detected in policy for relation "users"`.
- Both `202612020001` and `202612030001` isolate identity lookups inside private schema `curepulse_private` (`REVOKE ALL FROM PUBLIC`, `GRANT USAGE TO authenticated`) via `STABLE SECURITY DEFINER` functions with `SET search_path = pg_catalog, public` and `SET row_security = off`, owned by `postgres`:
  1. `curepulse_private.current_app_role()` — returns normalized canonical role ONLY if `lower(trim(status)) IN ('active', 'approved')`; returns `NULL` for `'pending'`, `'rejected'`, `'inactive'`, or unlinked users.
  2. `curepulse_private.current_app_user_id()` — returns `user_id` ONLY for active/approved users.
  3. `curepulse_private.current_app_department_id()` — returns `users.department_id` ONLY for active/approved users.
  4. `curepulse_private.current_app_doctor_id()` — resolves `doctors.doctor_id` via `current_app_user_id()`.
  5. `curepulse_private.current_app_patient_id()` — resolves `patients.patient_id` via `current_app_user_id()`.
  6. `curepulse_private.current_app_raw_role()` and `current_app_raw_status()` (`202612030001`) — read the caller's unchanged stored `role` and `status` so `curepulse_users_self_update` can enforce `WITH CHECK (auth_user_id = auth.uid() AND role = current_app_raw_role() AND status = current_app_raw_status())` without recursion.

> **Recommendation (HIGH):** Add `WHEN 'lab_technician' THEN 'laboratory_staff'` inside `current_app_role()` alongside `lab_staff` / `laboratory` so any environment holding unmigrated `'lab_technician'` rows evaluates RLS policies cleanly without granting unverified escalation.

---

## 2. Preserved Pre-Existing Live Policies

The live production DB (`munzqstdsvxexlpmvlqf.supabase.co`) has two pre-existing policies:
- `users_select_own_profile` on `public.users`
- `patients_select_own_profile` on `public.patients`

Neither `202612020001`, `202612030001`, `202612040001`, nor our consolidated [CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql) drops or alters those pre-existing policies. All newly introduced policies use explicit `curepulse_*`, `medicine_batches_pharmacy_all`, `stock_movements_pharmacy_rw`, `notifications_*`, `audit_logs_admin_select`, `doctor_schedules_*`, and `contact_messages_admin_read` names.

---

## 3. Policy Weaknesses & Defects Identified

| ID | Severity | Policy / Table | Observed Flaw | Safe Remediation |
|---|---|---|---|---|
| **RLS-01** | **CRITICAL** | `users_role_check` + `202612020001` / `202612030001` | Role `'admin'` policies in `202612020001` do not match `'administrator'`; `202612030001` updates `'admin'` -> `'administrator'` before dropping `users_role_check`, crashing with `23514`; neither preserves `'nurse'` (2 rows). | Drop constraint -> migrate `'admin' -> 'administrator'` and `'lab_technician' -> 'laboratory_staff'` -> retain `'nurse'` pending owner decision -> re-add `CHECK` -> enforce `'administrator'` across all RLS policies. |
| **RLS-02** | **HIGH** | `curepulse_users_own_update` (`202612020001` L373–376) | Missing `WITH CHECK` lock on `role` and `status` until `202612030001` runs (`curepulse_users_self_update`). | Always deploy `curepulse_users_self_update` (`WITH CHECK (auth_user_id = auth.uid() AND role = current_app_raw_role() AND status = current_app_raw_status())`) immediately alongside `GRANT UPDATE (full_name, phone)`. |
| **RLS-03** | **MEDIUM** | `doctor_schedules_read_authenticated` (`202612040001` L138–140) | `USING (true)` grants schedule read access to `pending`, `rejected`, and `inactive` authenticated users, bypassing approval gating. | Replace `USING (true)` with `USING (curepulse_private.current_app_role() IS NOT NULL)`. |
| **RLS-04** | **MEDIUM** | `curepulse_users_directory_select` (`202612020001` L384–400) | `receptionist` can only select a patient's `public.users` row if a `public.patients` row already exists, breaking `POST /api/patients` (`patientController.js:401–405`) when creating the initial patient record. | Allow `receptionist` to select `public.users` rows where `users.role = 'patient'` (as well as existing `patients` links). |
| **RLS-05** | **MEDIUM** | `public.contact_messages` (`202612040001` L155) | Policy `contact_messages_admin_read` exists for `authenticated` (`administrator`, `receptionist`), but `authenticated` was not granted `SELECT` on `contact_messages`. | Add `GRANT SELECT ON TABLE public.contact_messages TO authenticated;` if staff inbox reading via RLS is desired, or keep table `service_role`-only until admin endpoint exists. |
| **RLS-06** | **MEDIUM** | `public.users` approval columns (`202612030001` L106–110) | `approved_by`, `approved_at`, `rejected_by`, `rejected_at`, `rejection_reason` lack explicit `authenticated` `SELECT` column grants (`202612020001` ran `REVOKE ALL ON TABLE public.users FROM authenticated` earlier). | Grant `SELECT (approved_by, approved_at, rejected_by, rejected_at, rejection_reason)` only if needed for admin RLS views; otherwise keep `service_role` in `staffController.js` (least privilege — preferable to keep hidden from non-admin `directory_select`!). |
| **RLS-07** | **LOW** | `curepulse_doctors_directory_select` / `curepulse_departments_directory_select` | When `department_head` has `department_id IS NULL`, falls back to full directory view (`IS NULL OR department_id = ...`), whereas `appointments`, `admissions`, `invoices`, `payments`, and `users` fail closed (`IS NOT NULL`). | Intentional because `GET /api/doctors` and `GET /api/departments` permit `...ROLES` directory lookup; clinical/financial `department_head` tables remain strictly fail-closed when `department_id IS NULL`. |
| **RLS-08** | **LOW** | `curepulse_settings_schedule_receptionist_write` (`202612040001` L173–190) | `FOR ALL` grants `DELETE` to `receptionist` on the 3 schedule setting keys when only `SELECT, INSERT, UPDATE` are used by `updateScheduleConfig`. | Split or restrict to `FOR SELECT` + `FOR INSERT` + `FOR UPDATE` (never `DELETE` by receptionist). |

---

## 4. Per-Table RLS Coverage Matrix (`25` Tables)

All `25` tables enforce `ENABLE ROW LEVEL SECURITY` (`FORCE ROW LEVEL SECURITY` intentionally omitted so `postgres`/`service_role` admin/bypass behaviors remain standard) and `REVOKE ALL FROM PUBLIC, anon`:

- **`users`**: own row `SELECT` (any status, so pending/rejected login shows meaningful message); own `UPDATE (full_name, phone)` when `active`/`approved` with locked `role`/`status`; directory `SELECT` (linked doctors for active users, patient users for `receptionist`/assigned `doctor`, dept non-patient staff for `department_head`); `administrator` full `FOR ALL` (column-guarded).
- **`patients`**: `administrator` all; `patient` own `user_id`; `receptionist` S/I/U; `doctor` `SELECT` via active/completed `appointments`.
- **`doctors` & `departments`**: `administrator` all; active roles `SELECT` directory.
- **`appointments`**: `administrator` all; `receptionist` all; `doctor` own `doctor_id`; `patient` S/I/U own `patient_id` (D denied); `department_head` dept-scoped `SELECT`; `billing_staff` `SELECT` (for revenue reporting).
- **`admissions` & `discharges`**: `administrator` all; `receptionist` S/I/U; `doctor` own/assigned S/I/U; `department_head` dept `SELECT` on `admissions`; `billing_staff` `SELECT` on `admissions`.
- **`wards` & `beds`**: `wards` `SELECT` (`administrator`, `receptionist`); `beds` `SELECT` & `UPDATE` (`administrator`, `receptionist`, `doctor`).
- **`medical_records`**: `administrator` all; `patient` own `SELECT`; `doctor` assigned patient `SELECT`/`INSERT`/`UPDATE`.
- **`prescriptions` & `prescription_items`**: `administrator` all; `doctor` own/linked `FOR ALL`; `pharmacist` `SELECT`; `patient` own `SELECT`.
- **`lab_tests` & `lab_reports`**: `lab_tests` `SELECT` (`administrator`, `doctor`, `laboratory_staff`, `patient`); `lab_reports` `SELECT` scoped to `administrator` + `laboratory_staff`, own `patient`, and assigned `doctor`.
- **`medicines`, `medicine_batches`, `stock_movements`**: `administrator` all; `pharmacist` full workflow (read/write); `doctor` catalog `SELECT` on `medicines`.
- **`invoices`, `invoice_items`, `payments`**: `administrator` & `billing_staff` `FOR ALL`; `patient` own `SELECT`; `department_head` dept-scoped `SELECT` on `invoices` & `payments`.
- **`notifications`**: own `user_id` `SELECT` & `UPDATE`; `administrator` `INSERT`; internal emitters use `service_role`.
- **`audit_logs`**: `administrator` `SELECT` only (immutable log for authenticated users; inserts via `service_role`).
- **`hospital_settings`**: `administrator` `FOR ALL`; `receptionist` & `doctor` scoped `SELECT` on 4 schedule keys; `receptionist` scoped `INSERT`/`UPDATE` on 3 schedule keys.
- **`doctor_schedules`**: active authenticated users `SELECT`; `administrator`, `receptionist`, and owning `doctor` `FOR ALL`.
- **`contact_messages`**: public `POST /api/public/contact` inserts via `service_role`; direct `SELECT` restricted strictly to `'administrator'` only.
