# CurePulse All-8-Dashboards & Public Appointment Repair Report

**Date:** 2026-12-01  
**Workspace:** `c:\Users\skmah\OneDrive\Desktop\hospital_management_system`  
**Live Supabase Project:** `munzqstdsvxexlpmvlqf.supabase.co`  

---

## 1. Confirmed Common Root Cause Across All 8 Dashboards & Public Appointment Page

Live Supabase probing (`backend/scripts/db-diagnostic.js`, `probe-all-25-tables.js`, and direct HTTP calls to `http://localhost:5000/api`) proved that **authentication and login work, while data loading fails at the PostgreSQL privilege layer**:

1. `SUPABASE_PUBLISHABLE_KEY` (`sb_publishable`, length 46) and `SUPABASE_SERVICE_ROLE_KEY` (`sb_secret`, length 41) are valid, and `auth.admin.listUsers()` returns `8` users (`error: null`).
2. Only `public.users` and `public.patients` currently allow `authenticated` PostgREST queries (`HTTP 200`).
3. Consequently, `POST /api/auth/login` and `GET /api/auth/profile` succeed and dashboards open—**then every dashboard module and public booking query fails on the underlying PostgreSQL tables**:
   - **20 existing operational `public` tables return `HTTP 403`, PostgreSQL code `42501` (`permission denied for table ...`)** to **both** `authenticated` and `service_role`:
     `doctors`, `departments`, `appointments`, `admissions`, `discharges`, `wards`, `beds`, `medical_records`, `prescriptions`, `prescription_items`, `lab_tests`, `lab_reports`, `medicines`, `medicine_batches`, `stock_movements`, `invoices`, `invoice_items`, `payments`, `audit_logs`, `hospital_settings`.
   - `public.users` and `public.patients` return `403` / `42501` (`permission denied`) to `service_role`.
   - **3 required tables do not exist in live Supabase (`HTTP 404`, PostgREST `PGRST205`):**
     `notifications`, `doctor_schedules`, `contact_messages`.
   - **`backend/.env` has no `DATABASE_URL` (`hasDatabaseUrl: false`)**, and migrations are intentionally review-only (`SET LOCAL` commented out inside `BEGIN; ... COMMIT;`), so live DDL and `GRANT` statements must be executed manually in the Supabase SQL Editor.

---

## 2. All 8 Dashboards Audited (Frontend -> Backend -> Supabase Table Impact)

All 8 dashboards initialize via `Frontend/assets/js/navigation.js` (`CP.requireLogin` -> `CP.loadDashboard` in `Frontend/assets/js/dashboard.js`) using `CP.CONFIG.API_BASE_URL` (`http://localhost:5000/api` from `Frontend/assets/js/config.js` and `Frontend/assets/js/app.js`):

| # | Dashboard (`Frontend/dashboards/`) | Allowed Roles (`body[data-allowed-roles]`) | Endpoints Called on Load | Primary Failing Tables / Live Error Codes |
|---|---|---|---|---|
| 1 | `admin.html` | `administrator` | `GET /api/patients`, `GET /api/doctors`, `GET /api/appointments`, `GET /api/departments`, `GET /api/admissions`, `GET /api/discharges` | `doctors`, `appointments`, `departments`, `admissions`, `discharges` -> `42501` (`authenticated`) -> HTTP `500` |
| 2 | `patient.html` | `patient` | `GET /api/patients/me`, `GET /api/appointments`, `GET /api/medical-records`, `GET /api/laboratory/reports`, `GET /api/billing/invoices`, `GET /api/billing/payments`, `GET /api/prescriptions` | `appointments`, `medical_records`, `lab_reports`, `invoices`, `payments`, `prescriptions` -> `42501` (`authenticated`) -> HTTP `500` (`403/404` if unlinked `patients` row) |
| 3 | `doctor.html` | `doctor` | `GET /api/appointments`, `GET /api/patients`, `GET /api/admissions`, `GET /api/medical-records`, `GET /api/laboratory/reports`, `GET /api/doctors` | `doctors`, `appointments`, `admissions`, `medical_records`, `lab_reports` -> `42501` (`authenticated`) -> HTTP `500` |
| 4 | `receptionist.html` | `receptionist` | `GET /api/appointments`, `GET /api/patients` | `appointments` (+ `doctors`/`departments` inside `getAppointments`) -> `42501` (`authenticated`) -> HTTP `500` |
| 5 | `billing.html` | `billing,billing_staff` | `GET /api/billing/invoices`, `GET /api/billing/payments` | `invoices`, `payments` -> `42501` (`authenticated`) -> HTTP `500` |
| 6 | `department-head.html` | `department_head,department-head` | `GET /api/departments`; when `department_id` set also `GET /api/doctors`, `GET /api/appointments`, `GET /api/staff` | `departments`, `doctors`, `appointments` -> `42501` (`authenticated`); `/api/staff` -> `42501` (`service_role` on `users`) -> HTTP `500` |
| 7 | `pharmacist.html` | `pharmacist` | `GET /api/medicines`, `GET /api/medicine-batches`, `GET /api/prescriptions` | `medicines`, `medicine_batches`, `prescriptions` -> `42501` (`authenticated`) -> HTTP `500` |
| 8 | `laboratory.html` | `laboratory_staff` | `GET /api/laboratory/reports`, `GET /api/laboratory/tests` | `lab_reports`, `lab_tests` -> `42501` (`authenticated`) -> HTTP `500` |

Shared header counter across all 8 dashboards: `GET /api/notifications/unread-count` hits missing `public.notifications` (`PGRST205`); `notificationController.js` tolerates missing-table probes cleanly (`200 { count: 0 }`) until `202612020001` creates `public.notifications`.

---

## 3. Public Appointment Options Failure (`GET /api/appointments/public/options`)

- **Observed live responses (`http://localhost:5000`):**
  - `GET /api/health` -> `200` (`CurePulse backend is healthy.`)
  - `GET /api/appointments/public/options` -> `503` (`{"success":false,"message":"Appointment options are temporarily unavailable."}`)
  - `GET /api/appointments/public/slots?doctor_id=1&date=2026-12-02` -> `503` (`{"success":false,"message":"Unable to load doctor schedule right now."}`)
  - `POST /api/appointments/public` -> `503` (`{"success":false,"message":"Appointment booking service is temporarily unavailable."}`)
  - `GET /api/departments`, `GET /api/doctors`, `GET /api/appointments` (without token) -> `401` (`Authorization token is missing.`)
- **Verified Frontend (`Frontend/public-appointment.html`, `Frontend/assets/js/appointments.js`, `Frontend/assets/js/app.js`, `Frontend/assets/js/config.js`):**
  - `public-appointment.html` has `data-public-page="public-appointment"` (no `data-protected="true"` and no login redirect).
  - Public endpoints in `appointmentRoutes.js` (`/public/options`, `/public/slots`, `/public`) are mounted **before** `router.use(authMiddleware)` and before `/:id`.
  - `app.js` excludes all three public endpoints from attaching stale `Authorization` headers (`noAuthHeaderEndpoints` & `noRefreshEndpoints`).
- **Root Cause:** `getPublicAppointmentOptions()` queries `departments`, `doctors`, and `hospital_settings` via `createServiceClient()` (`service_role`), and live PostgreSQL returns `403` / `42501` (`permission denied for table departments`, `permission denied for table doctors`).
- **Code Improvements Applied:**
  1. `backend/src/controllers/appointmentController.js` (`getPublicAppointmentOptions`): excludes doctors whose linked `users` account or `departments` row is explicitly inactive (`status` not active/approved).
  2. `Frontend/assets/js/appointments.js` (`loadPublicBookingPage` catch block): updates `#dateHorizonNote` to `"Bookable date range is currently unavailable."` on options failure instead of leaving `"Loading bookable date range..."` stuck indefinitely.

---

## 4. Files Modified

1. `backend/scripts/db-diagnostic.js` — expanded `EXPECTED_TABLES` to 25 tables (`doctor_schedules`, `contact_messages`) and `SERVICE_ROLE_REQUIRED_TABLES` to all 10 tables accessed by `createServiceClient()`.
2. `backend/test/auth-migration-repair-regression.test.js` — updated diagnostic table list and expected count assertions (`10`).
3. `backend/src/controllers/appointmentController.js` — filtered inactive doctor users and inactive departments out of `getPublicAppointmentOptions()`.
4. `Frontend/assets/js/appointments.js` — updated `#dateHorizonNote` fallback text when `/appointments/public/options` fails.
5. `backend/test/public-appointment.test.js` — added regression assertions for inactive doctor/department filtering and `#dateHorizonNote` error state handling.
6. `security/review/CUREPULSE_ALL_8_DASHBOARDS_REPAIR_REPORT.md` — this report.

---

## 5. Required Manual Database & RLS Changes (Supabase SQL Editor)

All three review-only migrations preserve strict RLS isolation (no global RLS disable, `anon` denied direct table access, `service_role` restricted to server-side endpoints only) and require manual uncommenting of each transaction's `SET LOCAL` flag inside `BEGIN`:

1. **Migration 1:** `supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql`
   - Guard flag: `SET LOCAL curepulse.allow_repair_migration = 'true';`
   - Adds `public.notifications`, `public.users.department_id`, structured `audit_logs` & `prescription_items` columns, non-recursive `SECURITY DEFINER` helpers in `curepulse_private`, `service_role` grants (`users`, `patients`, `notifications`, `audit_logs`), `authenticated` table/sequence grants, and role-scoped RLS policies across all 23 base tables.
2. **Migration 2:** `supabase/migrations/202612030001_roles_administrator_and_approval_review_only.sql`
   - Guard flag: `SET LOCAL curepulse.allow_role_approval_migration = 'true';`
   - Normalizes legacy `admin` -> `'administrator'`, adds approval tracking columns/constraints, updates non-recursive self-update policy & `curepulse_private` helpers, and synchronizes administrator RLS policies.
3. **Migration 3:** `supabase/migrations/202612040001_public_appointment_booking_review_only.sql`
   - Guard flag: `SET LOCAL curepulse.allow_public_appointment_migration = 'true';`
   - Creates `public.doctor_schedules` & `public.contact_messages`, adds `uq_appointments_active_doctor_slot`, grants narrow `service_role` privileges (`departments`, `doctors`, `doctor_schedules`, `hospital_settings`, `appointments`, `contact_messages`), and configures `authenticated` RLS for schedule management and contact logs.

*(Rollback scripts exist in `supabase/rollback/` and must be applied in reverse order `202612040001` -> `202612030001` -> `202612020001` if needed.)*

---

## 6. Verification & Remaining Blockers

- **Automated Backend Suite (`npm test --prefix backend`):** Executed outside sandbox; **verified latest post-edit run results reported alongside final reply.**
- **Chrome Browser Verification:** **Blocked** — `chrome_devtools` MCP returned `Could not find DevToolsActivePort for chrome at C:\Users\skmah\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` (remote debugging disabled / Chrome not inspectable).
- **Remaining Live Blockers Until Migrations Run:**
  1. Execute migrations `202612020001` -> `202612030001` -> `202612040001` in Supabase Dashboard SQL Editor.
  2. Ensure seed/active `departments`, linked `doctors`, and role-specific accounts exist in Supabase.
  3. Re-run `node backend/scripts/db-diagnostic.js` (`CUREPULSE_DIAGNOSTIC_JWT` set for RLS check) and verify live authenticated dashboard loading across all 8 roles plus Chrome E2E on `public-appointment.html` with remote debugging enabled.
