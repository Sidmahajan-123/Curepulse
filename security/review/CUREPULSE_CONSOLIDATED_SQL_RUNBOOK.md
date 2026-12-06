# CurePulse Consolidated Supabase SQL Execution Package

**Status:** Review-Only / Operator Execution Required  
**Target Supabase Project:** `munzqstdsvxexlpmvlqf.supabase.co`  
**Live Preflight Checked On:** `2026-12-01` via read-only diagnostics (`preflight-live-db.js`, `db-diagnostic.js`)

---

## Pre-Execution Live Database Findings (Observed)

Running automated read-only preflight checks against the live Supabase project revealed:

1. **Missing Tables (`PGRST205`):** `public.notifications`, `public.doctor_schedules`, `public.contact_messages`.
2. **Missing Columns (`42703`):** `public.users.department_id`, `public.prescription_items.medicine_name`, `public.audit_logs.resource`, `public.audit_logs.created_at`.
3. **Auth Trigger Auto-Link Detected:** An existing trigger on `auth.users` automatically inserts a row into `public.users` when an Auth account is created.
4. **Live Constraint Conflict Blocker Found (`23514` / `uq_appointments_active_doctor_slot`):**
   - **Pre-migration `users_role_check`:** Currently rejects `'department_head'` (resolved cleanly by `202612020001` & `202612030001`).
   - **Duplicate active appointment slot in `public.appointments`:** Rows **`appointment_id = 23`** and **`appointment_id = 24`** both hold `(doctor_id = 33, appointment_date = '2026-12-01', appointment_time = '15:00:00', status = 'scheduled')`. Migration `202612040001` will intentionally raise an exception and roll back until this duplicate pair is resolved in **Step 0** below.
5. **Base Authenticated Privileges (`42501`):** Live JWT requests for `appointments`, `medical_records`, `prescriptions`, `lab_reports`, `invoices`, `payments`, `departments`, `hospital_settings`, `audit_logs`, and `medicines` currently return PostgreSQL `42501 permission denied for table <X>` until `202612020001` and `202612030001` apply the normalized `GRANT`s and non-recursive `curepulse_private.*` RLS policies.
6. **Legacy Role Rows Preserved:** `2` existing `'nurse'` accounts exist and will remain untouched unless `SET LOCAL curepulse.migrate_nurse_to_receptionist = 'true';` is explicitly opted in; `2` `'lab_technician'` rows will be normalized to `'laboratory_staff'`; `1` `'admin'` row will normalize to `'administrator'`.

---

## Strict Execution Order (Run in Supabase Dashboard -> SQL Editor)

> Back up the database or create a Supabase point-in-time snapshot before running DDL. Never disable RLS or create `USING (true)` policies.

### Step 0 — Inspect & Resolve Existing Duplicate Active Appointment Slot (`#23` vs `#24`)

Run the inspection query first:

```sql
SELECT appointment_id, patient_id, doctor_id, appointment_date, appointment_time, status
FROM public.appointments
WHERE doctor_id = 33
  AND appointment_date = '2026-12-01'
  AND appointment_time = '15:00:00'
ORDER BY appointment_id;
```

Then either reschedule one row or cancel the redundant duplicate row cleanly inside a transaction:

```sql
BEGIN;
UPDATE public.appointments
SET status = 'cancelled'
WHERE appointment_id = 24
  AND doctor_id = 33
  AND appointment_date = '2026-12-01'
  AND appointment_time = '15:00:00'
  AND status = 'scheduled';
COMMIT;
```

---

### Step 1 — Run `202612020001_curepulse_complete_repair_review_only.sql`

Open [202612020001_curepulse_complete_repair_review_only.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql), review statements, uncomment the `SET LOCAL` execution guard line inside `BEGIN;`, and execute once.
- Adds `users.department_id`, `prescription_items.medicine_name`, `audit_logs.resource`/`created_at`, `public.notifications`, `curepulse_private.*` non-recursive RLS helpers, and `GRANT` + RLS policies across all tables.

### Step 2 — Run `202612030001_roles_administrator_and_approval_review_only.sql`

Open [202612030001_roles_administrator_and_approval_review_only.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/migrations/202612030001_roles_administrator_and_approval_review_only.sql), uncomment `SET LOCAL curepulse.allow_role_approval_migration = 'true';` inside `BEGIN;`, and execute once.
- Normalizes `admin` -> `administrator` and `lab_technician` -> `laboratory_staff` (preserving `nurse`), adds approval metadata columns (`approved_by`, `approved_at`, `rejected_by`, `rejected_at`, `rejection_reason`), and prevents self-modification of `role` or `status`.

### Step 3 — Run `202612040001_public_appointment_booking_review_only.sql`

Open [202612040001_public_appointment_booking_review_only.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/migrations/202612040001_public_appointment_booking_review_only.sql), uncomment `SET LOCAL curepulse.allow_public_appointment_migration = 'true';` inside `BEGIN;`, and execute once.
- Creates `uq_appointments_active_doctor_slot`, `public.doctor_schedules`, `public.contact_messages`, and scoped `service_role` grants while keeping `anon` completely blocked.

### Step 4 — Run `202612050001_curepulse_index_optimization_review_only.sql`

Open [202612050001_curepulse_index_optimization_review_only.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/supabase/migrations/202612050001_curepulse_index_optimization_review_only.sql), uncomment `SET LOCAL curepulse.allow_index_optimization_migration = 'true';` inside `BEGIN;`, and execute once.
- Creates the 20 non-duplicating hot-path composite/partial/foreign-key indexes (including `idx_appointments_doctor_date_active`, `idx_users_phone_lookup`, `idx_users_auth_user_id`, and clinical/billing indexes).

---

## Step 5 — Post-Migration Verification Queries

Run in Supabase SQL Editor:

```sql
-- 1. Confirm all 25 tables exist and have RLS enabled
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- 2. Confirm double-booking partial unique index and optimization indexes exist
SELECT tablename, indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
      'uq_appointments_active_doctor_slot',
      'idx_appointments_doctor_date_active',
      'idx_users_auth_user_id',
      'idx_users_phone_lookup',
      'idx_patients_user_id'
  )
ORDER BY tablename, indexname;
```

Then run in the workspace terminal:

```powershell
node backend/scripts/db-diagnostic.js
```

Expected healthy outcome: `anonExposedCount: 0`, `serviceRolePermissionDenied: 0`, `serviceRoleMissingTables: 0`.
