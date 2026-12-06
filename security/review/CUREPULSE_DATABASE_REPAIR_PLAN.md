# CUREPULSE — SAFE DATABASE REPAIR PLAN (`CUREPULSE_DATABASE_REPAIR_PLAN.md`)

Step-by-step manual deployment plan for resolving CurePulse's Supabase permissions, schema mismatches, RLS policies, and role alignment **without executing destructive changes or silently altering clinical roles**.

---

## Phase 1 — Decisions Required Before Running Any SQL

1. **Resolve Legacy `nurse` Accounts (`2` rows in live `public.users`):**
   - Current backend codebase (`roles.js`, routes, dashboards) has **no `"nurse"` role**.
   - **Temporary Safe Default in [CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql):** Preserves existing `'nurse'` rows untouched inside `users_role_check` unless the owner explicitly sets `SET LOCAL curepulse.migrate_nurse_to_receptionist = 'true';` in the transaction.
   - **Owner Decision Needed:** Confirm whether to transition those 2 accounts to `'receptionist'`, assign them another clinical/staff role, or keep them `'nurse'` with a future dedicated policy/dashboard.
2. **Confirm Safe Canonical Renames:**
   - `'admin'` (1 row) -> `'administrator'` (backend already treats both equivalently via `normalizeRole`).
   - `'lab_technician'` (2 rows) -> `'laboratory_staff'` (backend routes require `"laboratory_staff"` for `GET /api/laboratory/*`).
3. **Confirm Department Head Assignments (`users.department_id`):**
   - Live `department_head` row count is `0`. Any future `department_head` account must be assigned a valid `users.department_id` (`UPDATE public.users SET department_id = <dept_id> WHERE user_id = <id>;`) or departmental endpoints/policies intentionally fail closed.

---

## Phase 2 — Pre-Flight Backup & Read-Only Snapshot

1. Confirm the target Supabase project ref is `munzqstdsvxexlpmvlqf` (prefer staging clone first if available).
2. Create a database backup / manual snapshot in Supabase Dashboard.
3. Run **Section A** of [CUREPULSE_DATABASE_VERIFICATION.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_VERIFICATION.sql) in Supabase SQL Editor and export results:
   - Existing `users.role` and `users.status` counts.
   - Active duplicate `(doctor_id, appointment_date, appointment_time)` check on `public.appointments`. *(If duplicates exist, resolve them before applying `uq_appointments_active_doctor_slot`.)*
   - Baseline table/sequence/policy catalog (`users_select_own_profile`, `patients_select_own_profile`, `pg_tables.rowsecurity`).

---

## Phase 3 — Execute Corrected Consolidated Repair SQL (Manual SQL Editor)

1. Review every line of [CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql) and its non-destructive rollback pair [CUREPULSE_DATABASE_ROLLBACK_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_ROLLBACK_REVIEW_ONLY.sql).
2. Capture **Section A6** baseline manual `service_role` & `authenticated` privileges from [CUREPULSE_DATABASE_VERIFICATION.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_VERIFICATION.sql) before applying changes. *(Live diagnostics already confirm `service_role` access on the 7 existing required base tables `users`, `patients`, `doctors`, `departments`, `appointments`, `audit_logs`, `hospital_settings`; the consolidated repair preserves those grants while adding missing permissions for `notifications`, `doctor_schedules`, `contact_messages`, and sequences.)*
3. Copy [CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql) into Supabase SQL Editor, uncomment `SET LOCAL curepulse.allow_database_repair_review_only = 'true';` inside `BEGIN;` (keep `curepulse.migrate_nurse_to_receptionist` commented unless explicitly approved in Phase 1).
4. Execute as a **single atomic transaction** (`BEGIN ... COMMIT`):
   - **Step 1 (Preflight):** Checks roles, base `22` tables, zero unknown roles, and zero case/trim-normalized duplicate active appointment slots.
   - **Step 2 (Constraints & Columns):** Drops `users_role_check` & `users_status_check` **first**, performs safe canonical role normalization (`admin -> administrator`, `lab_technician -> laboratory_staff`), retains `'nurse'` untouched, re-adds `CHECK` constraints, adds nullable `department_id` + 5 approval audit columns on `users`, adjusts `prescription_items` & `audit_logs`, creates `notifications`, `doctor_schedules`, `contact_messages`, and case/trim-safe `uq_appointments_active_doctor_slot`.
   - **Step 3 (`curepulse_private` Helpers):** Installs non-recursive `SECURITY DEFINER` (`row_security = off`, `OWNER TO postgres`) functions enforcing `status IN ('active', 'approved')` + `current_app_raw_role()` / `current_app_raw_status()`.
   - **Step 4 (Least-Privilege Grants):** Revokes `PUBLIC`/`anon` across all `25` tables, strips `TRUNCATE/TRIGGER/REFERENCES`, reconciles `service_role` across all `10` backend tables & sequences, and grants scoped `authenticated` table/column/sequence privileges.
   - **Step 5 (RLS Policies):** Keeps RLS enabled on all `25` tables, preserves `users_select_own_profile` & `patients_select_own_profile`, enforces NULL-safe `curepulse_users_self_update` (`IS NOT DISTINCT FROM` locking `role`, `status`, `department_id`), restricts `contact_messages_admin_read` strictly to `'administrator'`, and tightens `doctor_schedules_read_authenticated`.

### Phase 3B — Non-Destructive Rollback Plan (If Needed)

- Use [CUREPULSE_DATABASE_ROLLBACK_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_ROLLBACK_REVIEW_ONLY.sql) (or sequential rollbacks `202612040001_rollback` -> `202612030001_rollback` -> `202612020001_rollback` in strict reverse order).
- All rollbacks preserve patient rows, `users` approval history (`approved_by`, `approved_at`, `rejected_by`, `rejected_at`, `rejection_reason`), `notifications`, `doctor_schedules`, `contact_messages`, `'nurse'` accounts, pre-existing manual `service_role` grants, `users_select_own_profile`, and `patients_select_own_profile`.

---

## Phase 4 — Post-Migration Verification & Application Testing

1. Run **Sections B–D** of [CUREPULSE_DATABASE_VERIFICATION.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_VERIFICATION.sql) in SQL Editor:
   - Confirm `25/25` tables have `rowsecurity = true` and `0` `anon` privileges.
   - Confirm `service_role` and `authenticated` table/column/sequence ACLs match the Permission Matrix.
2. From local workspace (`backend/`), run:
   - `node backend/scripts/db-diagnostic.js` -> verify `anonExposedCount: 0`, `missingTablesCount: 0`, `serviceRolePermissionDenied: 0`, `serviceRoleReadyCount: 10`.
   - `npm test --prefix backend` -> confirm unit & integration checks pass.
3. Verify live application end-to-end:
   - Public website: `/api/appointments/public/options`, `/api/appointments/public/slots`, `POST /api/appointments/public`, `POST /api/public/contact`.
   - Authenticated smoke check across all 8 dashboards (`admin.html`, `patient.html`, `doctor.html`, `receptionist.html`, `billing.html`, `department-head.html`, `pharmacist.html`, `laboratory.html`) + pending staff approval flow + `department_head` scoping.
4. Keep rollback procedure documented in [CUREPULSE_FINAL_PRE_MIGRATION_CHECKLIST.md](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_FINAL_PRE_MIGRATION_CHECKLIST.md) ready in case recovery is needed.
