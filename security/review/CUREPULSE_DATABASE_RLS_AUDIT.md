# CurePulse Database Permissions & RLS Audit (`CUREPULSE_DATABASE_RLS_AUDIT.md`)

**Phase:** 3 — Supabase Permissions, RLS Policies & Review-Only SQL Migrations  
**Live Diagnostic Evidence:** `node backend/scripts/db-diagnostic.js` against `munzqstdsvxexlpmvlqf.supabase.co`

---

## 1. Live Database Diagnostic Summary (`munzqstdsvxexlpmvlqf.supabase.co`)

| Probe Category | Observed Result | Root Cause |
|---|---|---|
| Supabase Auth | `REACHABLE` | Healthy |
| `anon` Key Access (`22` existing tables + `notifications`) | `22/22 permission_denied`, `1 missing_table` (`0` exposed) | Base `anon` lock is intact |
| `service_role` Access (`users`, `patients`, `audit_logs`) | `3 permission_denied` (`42501`) | Pending SQL migrations not yet run manually in Supabase SQL Editor |
| Missing Tables | `notifications` (`PGRST205`), plus `doctor_schedules` & `contact_messages` added for Phase 3/4 | Pending SQL migrations `202612020001` & `202612040001` |

---

## 2. Root Causes Identified & SQL Fixes Applied (Review-Only)

1. **`42501 permission denied` for `service_role` and `authenticated` & missing sequences:**
   - **Migration:** `supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql`
   - **Fix:** Grants least-privilege `SELECT`/`INSERT`/`UPDATE`/`DELETE` + targeted `pg_get_serial_sequence(...)` sequence `USAGE, SELECT` privileges to `service_role` and `authenticated`, while keeping `PUBLIC` and `anon` revoked and all unnecessary `TRUNCATE`/`TRIGGER`/`REFERENCES`/`MAINTAIN` privileges stripped.
2. **RLS Recursion Risk (`42P17`) & Role Alignment (`admin` -> `administrator`):**
   - **Migrations:** `202612020001` + `202612030001_roles_administrator_and_approval_review_only.sql`
   - **Fix:** Defines private schema `curepulse_private` with non-recursive `SECURITY DEFINER` helpers (`SET row_security = off`): `current_app_role()`, `current_app_user_id()`, `current_app_department_id()`, `current_app_doctor_id()`, `current_app_patient_id()`, `current_app_raw_role()`, `current_app_raw_status()`. Ensures `pending`, `rejected`, and `inactive` users resolve to NULL active identity in RLS helpers and migrates `'admin'` -> `'administrator'` across `users` and all 23 RLS policy predicates.
   - **Note on `users.department_id`:** Additive `ALTER TABLE public.users ADD COLUMN IF NOT EXISTS department_id` is included in `202612020001`; prior to migration, `authMiddleware.js` and `authController.js` gracefully tolerate the absence of `users.department_id`.
3. **Appointment Slot Concurrency, Schedules & Public Contact (`202612040001` Defect Found & Fixed in Phase 3):**
   - **Root Cause Found:** `202612040001_public_appointment_booking_review_only.sql` initially referenced `public.current_app_raw_role()` (which does not exist — helpers are in `curepulse_private`), omitted `authenticated` sequence grant on `public.doctor_schedules.schedule_id`, and did not include scoped `hospital_settings` policies for `receptionist`/`doctor` reading or managing schedule config keys.
   - **Fix:** Updated [202612040001_public_appointment_booking_review_only.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/migrations/202612040001_public_appointment_booking_review_only.sql) and [202612040001_public_appointment_booking_rollback.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/rollback/202612040001_public_appointment_booking_rollback.sql) to use `curepulse_private.current_app_role()` and `curepulse_private.current_app_doctor_id()`, grant sequence permissions on `doctor_schedules.schedule_id`, and add scoped `hospital_settings` schedule-key policies (`appointment_slot_minutes`, `appointment_booking_horizon_days`, `appointment_working_hours`, `timezone`).

---

## 3. Complete Table-by-Table RLS Coverage (`25` Tables)

All `25` tables (`22` existing + `notifications`, `doctor_schedules`, `contact_messages`) enforce `ENABLE ROW LEVEL SECURITY` and `REVOKE ALL FROM PUBLIC, anon`:

| Table | Patient | Doctor | Receptionist / Billing / Lab / Pharm / Dept Head | Administrator |
|---|---|---|---|---|
| `users` | Own row select + constrained self-update (`name`/`phone`) | Own row + directory read | Own row + directory read | Full |
| `patients` | Own record select | Assigned patients select | Receptionist R/W; Dept Head dept select | Full |
| `doctors` | Active directory select | Active directory select | Directory select; Dept Head dept read | Full |
| `departments` | Active directory select | Directory select | Directory select | Full |
| `appointments` | Own patient appointments R/W | Assigned doctor appointments R/W | Receptionist R/W; Dept Head dept select | Full |
| `admissions` & `discharges` | Own admission/discharge read | Assigned patient R/W | Receptionist R/W; Dept Head dept select | Full |
| `wards` & `beds` | None | Read | Receptionist R / status update | Full |
| `medical_records` | Own records select | Assigned patients R/W | Denied (least privilege) | Full |
| `prescriptions` & `prescription_items` | Own select | Assigned R/W | Pharmacist select | Full |
| `lab_tests` & `lab_reports` | Own lab reports select; catalog select | Assigned reports + test catalog | Laboratory staff select/manage | Full |
| `medicines`, `medicine_batches`, `stock_movements` | Denied | Catalog read | Pharmacist R/W | Full |
| `invoices`, `invoice_items`, `payments` | Own invoices & payments select | Denied | Billing staff R/W; Dept Head dept invoices/payments select | Full |
| `notifications` | Own select & mark read | Own select & mark read | Own select & mark read | Insert + own select |
| `audit_logs` | Denied | Denied | Denied | Read (+ `service_role` append) |
| `hospital_settings` | Denied | Schedule keys read | Receptionist schedule keys R/W | Full |
| `doctor_schedules` (`202612040001`) | Denied direct (`service_role` public slots) | Own `doctor_id` R/W + auth read | Receptionist R/W + auth read | Full |
| `contact_messages` (`202612040001`) | Denied (`service_role` insert on POST) | Denied | Receptionist read | Read |

---

## 4. Manual Execution Checklist & Verification Queries (Supabase SQL Editor)

Review and execute in exact sequence (uncommenting `SET LOCAL` inside `BEGIN;` after inspecting each file):
1. `supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql`
2. `supabase/migrations/202612030001_roles_administrator_and_approval_review_only.sql`
3. `supabase/migrations/202612040001_public_appointment_booking_review_only.sql`

Post-execution verification SQL:
```sql
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND indexname = 'uq_appointments_active_doctor_slot';
```
Then re-run: `node backend/scripts/db-diagnostic.js` (expecting `serviceRolePermissionDenied: 0` and `anonExposedCount: 0`).
