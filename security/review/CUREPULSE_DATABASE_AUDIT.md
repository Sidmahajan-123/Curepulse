# CUREPULSE — COMPLETE DATABASE AUDIT (`CUREPULSE_DATABASE_AUDIT.md`)

**Project:** CurePulse Hospital Management System  
**Live Supabase Target:** `munzqstdsvxexlpmvlqf.supabase.co`  
**Backend:** Node.js + Express 5 (`http://localhost:5000/api`) | **Frontend:** Vanilla HTML/CSS/JS (`http://127.0.0.1:5500`)  
**Audit Mode:** Read-only code, migration, OpenAPI schema, and non-destructive diagnostic inspection. **No SQL DDL or database mutations were executed.**

---

## 1. Executive Severity Summary

| Severity | Finding | Current Status |
|---|---|---|
| **CRITICAL** | Live `authenticated` lacks RLS policies & grants across **20 of 22 existing tables** (`users` & `patients` have basic `SELECT` only), and **3 required tables** (`notifications`, `doctor_schedules`, `contact_messages`) are still missing (`serviceRoleMissingTables: 3`), breaking dashboard modules, public slots/contact, and scheduling endpoints. *(Note: `db-diagnostic.js` confirms `service_role` reads are now `7/10` ready (`serviceRolePermissionDenied: 0`) on existing base tables, leaving `3` missing tables blocked.)* | Latest `db-diagnostic.js`: `serviceRoleReadyCount: 7`, `serviceRoleMissingTables: 3`, `anonExposedCount: 0`. |
| **CRITICAL** | Migration execution blockers (`PostgreSQL 23514`) in existing scripts: `202612020001` drops/replaces `users_role_check` without handling live `nurse` (2) and `lab_technician` (2) rows; `202612030001` updates `role = 'administrator'` **before** dropping `users_role_check`. | Corrected in [CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql); original scripts flagged `NEEDS CORRECTION`. |
| **CRITICAL** | Missing database tables & columns (`PGRST205` / `42703`): `notifications`, `doctor_schedules`, and `contact_messages` do not exist in live schema; `users` lacks `department_id`, `approved_by`, `approved_at`, `rejected_by`, `rejected_at`, `rejection_reason`; `prescription_items` lacks `medicine_name` / nullable `medicine_id`; `audit_logs` lacks `resource`, `resource_id`, `metadata`. | Schema additions prepared in `REVIEW ONLY` SQL. |
| **HIGH** | Only `users` and `patients` have live RLS policies (`users_select_own_profile`, `patients_select_own_profile`); 20 existing tables have RLS enabled with zero `authenticated` policies (fail-closed) and zero sequence `USAGE/SELECT` privileges. | Full least-privilege policy set designed and reviewed. |
| **HIGH** | Legacy stored user roles (`admin: 1`, `lab_technician: 2`, `nurse: 2`) mismatch canonical application roles (`backend/src/middleware/roles.js`: `patient`, `doctor`, `administrator`, `receptionist`, `pharmacist`, `laboratory_staff`, `department_head`, `billing_staff`). | `admin -> administrator` and `lab_technician -> laboratory_staff` safe; **`nurse -> receptionist` explicitly held for owner confirmation**. |
| **MEDIUM** | Concurrency & edge-case gaps: missing `uq_appointments_active_doctor_slot` unique partial index on live `appointments`; `202612040001` `doctor_schedules_read_authenticated` uses `USING (true)` (leaks schedules to `pending`/`rejected` JWTs); `receptionist` cannot read `patient`-role `users` rows prior to `patients` record creation (`POST /api/patients`); `contact_messages_admin_read` lacks `GRANT SELECT ON contact_messages TO authenticated`; `notificationController.createNotification` role query filters `.eq("status", "active")` omitting `'approved'`. | Addressed in review & repair plan. |
| **LOW** | Pre-existing `anon` access across all `22` existing tables returns `permission_denied` (`anonExposedCount: 0`), confirmed healthy. Live `authController` & `authMiddleware` already degrade gracefully for missing `users.department_id`. | Verified (`364/364` mocked tests pass). |

---

## 2. Live Database State (Confirmed Facts)

### 2.1 Live Diagnostic Run (`node backend/scripts/db-diagnostic.js`)
- **Supabase Auth:** `REACHABLE`
- **Public Tables Checked (`25`):** `22` existing (`users`, `patients`, `doctors`, `departments`, `appointments`, `admissions`, `discharges`, `wards`, `beds`, `medical_records`, `prescriptions`, `prescription_items`, `lab_tests`, `lab_reports`, `medicines`, `medicine_batches`, `stock_movements`, `invoices`, `invoice_items`, `payments`, `audit_logs`, `hospital_settings`) + `3` missing (`notifications`, `doctor_schedules`, `contact_messages`).
- **`anon` Access:** `22/22` existing tables denied (`0` exposed), `3` missing (`PGRST205`).
- **`service_role` Probe (`10` required backend tables checked):** `7` ready (`users`, `patients`, `doctors`, `departments`, `appointments`, `audit_logs`, `hospital_settings` return `service_role=ok`), `0` `permission_denied`, `3` `missing_table` (`notifications`, `doctor_schedules`, `contact_messages`).
- **Missing `authenticated` RLS Policies:** Only `users_select_own_profile` and `patients_select_own_profile` exist live; `20` remaining existing tables lack `authenticated` RLS policies (`0` operational table policies + missing sequences/department/approval schema columns).

### 2.2 Confirmed Live `public.users` Role Counts & Constraint
- **Live `users.role` distribution (23 total rows):**
  - `patient`: `8`
  - `doctor`: `4`
  - `billing_staff`: `2`
  - `lab_technician`: `2`
  - `nurse`: `2`
  - `pharmacist`: `2`
  - `receptionist`: `2`
  - `admin`: `1`
- **Live `users_role_check` constraint:** allows `admin`, `receptionist`, `doctor`, `patient`, `nurse`, `pharmacist`, `lab_technician`, `billing_staff`. Does **not** yet allow `'administrator'`, `'laboratory_staff'`, or `'department_head'`.
- **Live `pg_policies` observed:** only `users_select_own_profile` (`public.users`) and `patients_select_own_profile` (`public.patients`).

---

## 3. Application Role Reconciliation

Canonical application roles defined in [roles.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/middleware/roles.js#L1-L47):

1. `patient` (live count: `8`) — canonical match.
2. `doctor` (live count: `4`) — canonical match.
3. `administrator` (live count: `1` stored as `'admin'`) — `roleAliases` maps `admin -> administrator`; safe SQL rename once `users_role_check` is dropped.
4. `receptionist` (live count: `2`) — canonical match.
5. `pharmacist` (live count: `2`) — canonical match.
6. `laboratory_staff` (live count: `2` stored as `'lab_technician'`) — backend routes (`laboratoryRoutes.js`) authorize `"laboratory_staff"`; SQL rename `'lab_technician' -> 'laboratory_staff'` is functionally equivalent, AND RLS/helper aliasing should support both `'lab_technician'` (pre-migration safety) and `'laboratory_staff'`.
7. `department_head` (live count: `0`) — supported across routes (`appointmentRoutes.js`, `staffRoutes.js`, `reportRoutes.js`) and `Frontend/dashboards/department-head.html`; requires `users.department_id` (`bigint REFERENCES public.departments(department_id)`) to scope queries.
8. `billing_staff` (live count: `2`) — canonical match.

### Explicit Confirmation Required: Live `'nurse'` Role (`2` rows)
- **Observation:** Zero backend routes, controllers, or dashboards authorize `"nurse"` (`Select-String` across `backend/src/` and `Frontend/assets/js/` shows 0 functional `"nurse"` role rules; only alt-text in `visuals.js`).
- **Risk of silent mutation:** Automatically converting `nurse -> receptionist` changes clinical nursing identities into front-desk receptionist identities (granting billing/appointment/patient-registration/admission desk rights).
- **Recommended Safe Approach:**
  1. **Do not silently rewrite `'nurse'` rows** in automated migrations.
  2. Temporarily allow `'nurse'` inside `users_role_check` (or stage a manual confirmation gate) until the system owner explicitly chooses between:
     - **Option A:** Map existing 2 `nurse` users -> `'receptionist'` (with written sign-off), OR
     - **Option B:** Retain `'nurse'` in DB / deactivate or keep dedicated nursing workflow outside receptionist privileges.

---

## 4. Schema Mismatches (Live DB vs Application Code)

| Table | Missing Live Column / Index / Constraint | Application Consumer | Severity |
|---|---|---|---|
| `public.notifications` | Entire table (`notification_id`, `user_id`, `title`, `message`, `type`, `is_read`, `created_at`) | [notificationController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/notificationController.js) (`GET/PATCH/POST /api/notifications`) | **CRITICAL** |
| `public.doctor_schedules` | Entire table (`schedule_id`, `doctor_id`, `day_of_week`, `is_available`, `start_time`, `end_time`, `break_start`, `break_end`, `slot_minutes`, `blocked_dates`, `updated_at`) | [appointmentController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/appointmentController.js) (`getPublicDoctorSlots`, `getScheduleConfig`, `updateScheduleConfig`) | **CRITICAL** |
| `public.contact_messages` | Entire table (`message_id`, `full_name`, `email`, `phone`, `subject`, `message`, `status`, `created_at`) | [publicController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/publicController.js) (`POST /api/public/contact`) | **CRITICAL** |
| `public.users` | `department_id bigint REFERENCES departments(department_id)`; `approved_by`, `approved_at`, `rejected_by`, `rejected_at`, `rejection_reason`; updated `users_role_check` & `users_status_check` | [authMiddleware.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/middleware/authMiddleware.js), [staffController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/staffController.js), [departmentScope.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/middleware/departmentScope.js) | **CRITICAL** |
| `public.appointments` | Partial unique index `uq_appointments_active_doctor_slot` on `(doctor_id, appointment_date, appointment_time) WHERE status IN ('scheduled', 'confirmed')` | Concurrency-safe booking in [appointmentController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/appointmentController.js) | **HIGH** |
| `public.prescription_items` | `medicine_name text`, nullable `medicine_id` (`DROP NOT NULL`), `quantity DEFAULT 1` | [prescriptionController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/prescriptionController.js) | **MEDIUM** |
| `public.audit_logs` | `resource text`, `resource_id text`, `metadata jsonb DEFAULT '{}'`, `created_at timestamptz DEFAULT now()` | [auditLogService.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/services/auditLogService.js), [auditLogController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/auditLogController.js) | **MEDIUM** |

---

## 5. Supabase Client & Authentication Architecture Inspection

- **Public/Anon Auth Client** ([supabase.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/config/supabase.js#L1-L24)): uses `SUPABASE_PUBLISHABLE_KEY`, `persistSession: false`. Never exposes `SUPABASE_SERVICE_ROLE_KEY`.
- **Per-Request Caller-Scoped Client** ([authMiddleware.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/middleware/authMiddleware.js#L1-L129)): verifies Bearer JWT via `supabase.auth.getUser`, creates per-request `req.supabase` carrying `Authorization: Bearer <token>`, loads `users` profile (`role` normalized via `normalizeRole`, `status` verified via `isAccountActive` accepting `'active'` and `'approved'`).
- **`service_role` Usage Inventory (Strictly Server-Side Only):**
  1. [authController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/authController.js#L21-L37) (`createServiceClient`): registration `users`/`patients` insert, guest patient email linking (`auth_user_id IS NULL`), failure rollback cleanup (`delete`).
  2. [staffController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/staffController.js#L1-L569): `listStaff`, `getStaff`, `updateStaff`, `setStaffStatus`, pending approval/rejection (`users`), `inviteStaff` (`auth.admin.inviteUserByEmail` + `users`).
  3. [appointmentController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/appointmentController.js#L1604-L1925): `getPublicAppointmentOptions` (`departments`, `doctors`, `users`), `getPublicDoctorSlots` (`doctors`, `appointments`, `hospital_settings`, `doctor_schedules`), `createPublicAppointment` (`doctors`, `departments`, `appointments`, `users`, `patients` + rollback cleanup).
  4. [publicController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/publicController.js#L57-L71): `submitContactMessage` (`contact_messages` insert).
  5. [notificationController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/notificationController.js#L240-L244): `emitNotification` (`notifications`).
  6. [auditLogService.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/services/auditLogService.js#L35-L116): `recordAuditLog` (`audit_logs`).
  7. [auditLogController.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/controllers/auditLogController.js#L5-L57): uses `req.supabase || getServiceClient()` (`audit_logs`).
