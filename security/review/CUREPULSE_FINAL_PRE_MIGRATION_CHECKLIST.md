# CUREPULSE — FINAL PRE-MIGRATION DATABASE SAFETY CHECKLIST

**Target Project:** CurePulse Hospital Management System (`munzqstdsvxexlpmvlqf.supabase.co`)  
**Review Date:** 2026-12-01  
**Mode:** STRICTLY READ-ONLY SAFETY REVIEW — **ZERO SQL statements were executed against live Supabase.**  
**Overall Release Gate:** **READY AFTER OWNER SIGN-OFF / MANUAL EXECUTION REQUIRED** — Previously detected `23514` constraint/ordering blockers and RLS tightenings have been corrected in both the sequential migrations (`202612020001`, `202612030001`, `202612040001`) and the unified consolidated script (`CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql`). Live execution awaits manual SQL Editor authorization and owner confirmation on the 2 existing `'nurse'` rows.

---

## 1. Per-Migration Classification Summary

| Order | Migration & Rollback Pair | Classification | Status / Notes |
|---|---|---|---|
| **1** | [202612020001_curepulse_complete_repair_review_only.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql)<br>[202612020001_curepulse_complete_repair_rollback.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/rollback/202612020001_curepulse_complete_repair_rollback.sql) | **CORRECTED (SAFE PENDING SIGN-OFF)** | Fixed constraint blocker: drops `users_role_check`, normalizes `'lab_technician' -> 'laboratory_staff'`, preserves `'nurse'` rows safely in `users_role_check`, adds `lab_technician` alias to `current_app_role()`, and lets `receptionist` select `users.role='patient'`. Still requires manual staging/owner approval before execution. |
| **2** | [202612030001_roles_administrator_and_approval_review_only.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/migrations/202612030001_roles_administrator_and_approval_review_only.sql)<br>[202612030001_roles_administrator_and_approval_rollback.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/rollback/202612030001_roles_administrator_and_approval_rollback.sql) | **CORRECTED (SAFE PENDING SIGN-OFF)** | Fixed critical `23514` ordering defect: drops `users_role_check` **before** updating `'admin' -> 'administrator'` and `'lab_technician' -> 'laboratory_staff'`, and preserves `'nurse'` unless `SET LOCAL curepulse.migrate_nurse_to_receptionist = 'true'` is explicitly set. Rollback updated to retain `'nurse'` if unmigrated. |
| **3** | [202612040001_public_appointment_booking_review_only.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/migrations/202612040001_public_appointment_booking_review_only.sql)<br>[202612040001_public_appointment_booking_rollback.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/rollback/202612040001_public_appointment_booking_rollback.sql) | **CORRECTED (SAFE AFTER 1 & 2)** | Added duplicate active slot preflight check before `uq_appointments_active_doctor_slot`, tightened `doctor_schedules_read_authenticated` to `current_app_role() IS NOT NULL`, granted `SELECT` on `contact_messages` to `authenticated`, and replaced receptionist `FOR ALL` on `hospital_settings` with `INSERT` + `UPDATE`. |

> **Consolidated Corrected Script:** Use [CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql) together with [CUREPULSE_DATABASE_VERIFICATION.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_VERIFICATION.sql) after obtaining staging verification and resolving the `nurse` role confirmation item.

---

## 2. Detailed Line-by-Line Safety Inspection

### A. Migration 1 — `202612020001_curepulse_complete_repair_review_only.sql` (**NEEDS CORRECTION**)

- **Transaction & Guard Verification:**
  - `BEGIN;` opens at **L27**, before the `DO $$` guard at **L32–39** checking `current_setting('curepulse.allow_repair_migration', true) <> 'true'`.
  - `SET LOCAL curepulse.allow_repair_migration = 'true';` is commented at **L30** (passes accidental-run guard).
- **Schema & Constraint Audit (`ALTER TABLE` / `CREATE TABLE`):**
  - `ALTER TABLE public.users ADD COLUMN IF NOT EXISTS department_id bigint REFERENCES public.departments(department_id) ON DELETE SET NULL` (**L45–46**) + `CREATE INDEX IF NOT EXISTS idx_users_department_id` (**L48–49**): safe, additive, nullable.
  - **BLOCKER (CRITICAL):** **L51–76** drops `users_role_check` (**L60**) and adds `CHECK (role IN ('admin', 'doctor', 'patient', 'receptionist', 'pharmacist', 'laboratory_staff', 'billing_staff', 'department_head'))` (**L63–75**).
    - Confirmed live `public.users` counts: `nurse = 2`, `lab_technician = 2`, `admin = 1`, `billing_staff = 2`, `doctor = 4`, `patient = 8`, `pharmacist = 2`, `receptionist = 2`.
    - Neither `'nurse'` nor `'lab_technician'` is in the new `CHECK`, and no row migration runs before adding the constraint -> **`ERROR 23514: check constraint "users_role_check" of relation "users" is violated by some row`**.
  - **L79–86**: `prescription_items.medicine_name text`, `ALTER COLUMN medicine_id DROP NOT NULL`, `ALTER COLUMN quantity SET DEFAULT 1`: safe, matches `prescriptionController.js`.
  - **L89–103**: `CREATE TABLE IF NOT EXISTS public.notifications` + index + `ENABLE ROW LEVEL SECURITY`: safe.
  - **L106–114**: `audit_logs` additive columns (`resource`, `resource_id`, `metadata`, `created_at`) + indexes + `ENABLE ROW LEVEL SECURITY`: safe.
- **Helper Functions (`curepulse_private.*`, L120–220):**
  - Creates private schema `curepulse_private`, revokes from `PUBLIC`, grants `USAGE` only to `authenticated`.
  - Defines 5 `STABLE SECURITY DEFINER` functions with `SET search_path = pg_catalog, public` and `SET row_security = off`, owned by `postgres`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO authenticated`: `current_app_role()`, `current_app_user_id()`, `current_app_department_id()`, `current_app_doctor_id()`, `current_app_patient_id()`.
  - Prevents `42P17` self-referencing RLS infinite recursion on `public.users`.
  - **MEDIUM Note:** `current_app_role()` normalizes `lab_staff`/`laboratory` -> `'laboratory_staff'` (**L135–136**) cleanly, and keeps `'active'` status check (`lower(trim(u.status)) = 'active'`) until `202612030001` widens to `('active', 'approved')`. Does **not** map `'lab_technician'` unless added or rows are migrated.
- **`GRANT` / `REVOKE` Audit (L226–329):**
  - `GRANT USAGE ON SCHEMA public TO authenticated, service_role;` (**L226**)
  - `REVOKE ALL ON TABLE ... (23 tables) FROM PUBLIC, anon;` (**L229–238**) — preserves `anon` denial.
  - `REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE ... (23 tables) FROM authenticated, service_role;` (**L241–250**) — strips dangerous non-CRUD DDL/trigger privileges.
  - `service_role` grants (**L253–254**): `SELECT, INSERT, UPDATE, DELETE` on `users, patients, notifications`; `SELECT, INSERT` on `audit_logs`. *(Note: does not include `departments`, `doctors`, `appointments`, `hospital_settings`, which `backend` uses via `serviceClient` for public booking/options — those wait until `202612040001`.)*
  - `authenticated` column grants on `public.users` (**L257–260**): `REVOKE ALL ON TABLE public.users FROM authenticated;` followed by `GRANT SELECT (user_id, auth_user_id, full_name, email, phone, role, status, created_at, department_id)` and `GRANT UPDATE (full_name, phone)`. Safely excludes `password_hash` and stops column updates to `role`/`status`/`department_id` by `authenticated`.
  - Table CRUD grants on `patients` .. `audit_logs` (**L263–282**): least privilege matching route handlers (e.g., `lab_tests`/`lab_reports`/`audit_logs`/`wards` = `SELECT` only; `beds` = `SELECT, UPDATE`; `stock_movements` = `SELECT, INSERT`; `doctors` = `SELECT, INSERT, UPDATE`).
  - Sequences (**L285–329**): uses `pg_get_serial_sequence(pair[1], pair[2])` safely for `svc_tables` (4) and `auth_tables` (17).
- **RLS Policies (`ENABLE ROW LEVEL SECURITY` L334–354; Policies L361–1055):**
  - **Preserves `users_select_own_profile` & `patients_select_own_profile`** (neither is dropped).
  - Uses explicit `DROP POLICY IF EXISTS <curepulse_*> ... CREATE POLICY ...` for idempotency.
  - **HIGH Note:** `curepulse_users_own_update` (**L372–376**) lacks `WITH CHECK` lock on `role`/`status` until `202612030001` replaces it (partially mitigated by `GRANT UPDATE (full_name, phone)` at L260, but unsafe if column grants change later).
  - **MEDIUM Note:** `curepulse_users_directory_select` (**L379–408**) allows `receptionist` to see patient `users` rows only when `EXISTS (SELECT 1 FROM public.patients p WHERE p.user_id = users.user_id)`, blocking `POST /api/patients` (`patientController.js:401–405`) for a `role='patient'` user without a `patients` row yet.
  - **LOW Note:** All `admin` checks use `'admin'` instead of canonical `'administrator'`, requiring `202612030001` immediately afterward.

#### Rollback 1 — `202612020001_curepulse_complete_repair_rollback.sql`
- Guarded (`BEGIN;` at L16, `SET LOCAL curepulse.allow_repair_rollback = 'true'` at L19).
- Drops **only** `curepulse_*`, `medicine_batches_pharmacy_all`, `stock_movements_pharmacy_rw`, `notifications_*`, `audit_logs_admin_select` policies — **preserves** `users_select_own_profile`, `patients_select_own_profile`, tables, and additive columns.
- Revokes only grants added by `202612020001` (preserves pre-existing legacy `SELECT` columns on `public.users` where still present; note L140 revokes `SELECT (department_id), UPDATE (full_name, phone)`).
- Drops the 5 `curepulse_private.*` functions (**L199–203**).
- **Dependency Warning:** Rolling back `202612020001` before `202612030001` or `202612040001` fails/breaks dependent policies (`DROP FUNCTION` without cascade would fail if policies from `202612040001` still reference `current_app_doctor_id()` — Wait: policies check functions by name/OID, `DROP FUNCTION` raises `2BP01 cannot drop function ... because other objects depend on it` if dependent policies still exist!). Always roll back **in reverse order: `202612040001` -> `202612030001` -> `202612020001`**.

---

### B. Migration 2 — `202612030001_roles_administrator_and_approval_review_only.sql` (**CORRECTED**)

- **Constraint Ordering Fix:** Now runs `ALTER TABLE public.users DROP CONSTRAINT users_role_check` **first**, then normalizes `'admin' -> 'administrator'` and `'lab_technician' -> 'laboratory_staff'`, preserves `'nurse'` rows untouched unless `curepulse.migrate_nurse_to_receptionist = 'true'` is explicitly set, and then re-adds `users_role_check`.
- **Helper & Security Alignment:** Adds `'lab_technician'` alias in `curepulse_private.current_app_role()`, widens active status checks to `('active', 'approved')`, enforces `curepulse_users_self_update`, and aligns all 23 admin RLS policies to `'administrator'`.

#### Rollback 2 — `202612030001_roles_administrator_and_approval_rollback.sql` (**UPDATED NON-DESTRUCTIVE**)
- **Preserves approval columns** (`approved_by`, `approved_at`, `rejected_by`, `rejected_at`, `rejection_reason`), preserves `'nurse'` in `users_role_check`, lossily reverts `'administrator' -> 'admin'` only, and must run **after** `202612040001_rollback.sql`.

---

### C. Migration 3 — `202612040001_public_appointment_booking_review_only.sql` (**CORRECTED**)

- **Preflight & Concurrency Fix:** Validates zero active duplicate `(doctor_id, appointment_date, appointment_time)` rows inside its `DO $$` guard before creating `uq_appointments_active_doctor_slot`.
- **Policy & Grant Tightening:** Changes `doctor_schedules_read_authenticated` to `curepulse_private.current_app_role() IS NOT NULL` (active/approved users only), splits receptionist `hospital_settings` writes to `INSERT`/`UPDATE` only (no receptionist `DELETE`), and reconciles `service_role` & `authenticated` grants without wiping existing `service_role` privileges.

#### Rollback 3 — `202612040001_public_appointment_booking_rollback.sql` (**UPDATED NON-DESTRUCTIVE**)
- Drops only newly created policies & index while **preserving** `public.doctor_schedules`, `public.contact_messages`, and pre-existing manual `service_role` table grants on `departments`, `doctors`, `hospital_settings`, and `appointments`.

---

## 3. Correct Execution Order & Dependencies

```text
[1] Backup / Snapshot + Live Metadata & ACL Capture (CUREPULSE_DATABASE_VERIFICATION.sql Sections A1-A6)
        │
        ▼
[2] Confirm Legacy Role Decision ('nurse': 2 rows preserved unless explicit sign-off)
        │
        ▼
[3] Apply Corrected Consolidated Migration (CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql) inside single transaction
    OR corrected sequential bundle:
       (a) Fixed 202612020001 -> (b) Fixed 202612030001 -> (c) Fixed 202612040001
        │
        ▼
[4] Run Post-Migration Verification (CUREPULSE_DATABASE_VERIFICATION.sql Sections B-D + node backend/scripts/db-diagnostic.js)
```

- **Rollback Order (if ever required):** Use [CUREPULSE_DATABASE_ROLLBACK_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_ROLLBACK_REVIEW_ONLY.sql) for the consolidated repair, or **Strict Reverse Sequence** `202612040001_rollback` -> `202612030001_rollback` -> `202612020001_rollback` for sequential rollbacks. All rollbacks preserve existing user data, approval audit columns, and manual `service_role` grants.

---

## 4. Backup & Recovery Checklist Before Any Execution

- [ ] **Project Identity Check:** Confirm Supabase Dashboard project ref matches `munzqstdsvxexlpmvlqf` (and test in staging first if available before touching production).
- [ ] **Point-in-Time / Logical Backup:** Trigger manual Supabase backup / `pg_dump` (schema + data + roles/ACLs) before opening SQL Editor.
- [ ] **Pre-Change Catalog Snapshot:** Run **Sections A1–A6** of [CUREPULSE_DATABASE_VERIFICATION.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_VERIFICATION.sql) and save CSV/JSON outputs (`pg_tables`, `information_schema.columns`, pre-existing `service_role`/`authenticated` privileges, `pg_policies`, `pg_sequences`, role counts, duplicate slots).
- [ ] **Owner Sign-Off on Legacy `nurse` Accounts (2 rows):** Confirm explicitly whether the 2 `nurse` users stay `'nurse'` (preserved safely in `users_role_check`) or are formally transitioned via explicit operator opt-in.
- [ ] **Duplicate Appointment Check:** Confirm Section A5 returns `0` active duplicate `(doctor_id, appointment_date, appointment_time)` rows before applying `uq_appointments_active_doctor_slot`.
- [ ] **Transaction Safety Verification:** Execute in a single transaction, confirm zero errors, inspect post-migration `pg_policies` / `rowsecurity = true` on all `25` tables, then re-run `node backend/scripts/db-diagnostic.js`.
