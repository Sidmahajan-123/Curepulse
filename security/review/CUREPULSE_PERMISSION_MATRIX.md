# CUREPULSE — ENDPOINT-TO-DATABASE PERMISSION MATRIX (`CUREPULSE_PERMISSION_MATRIX.md`)

Maps every mounted Express API group in [server.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/server.js#L120-L139), authorized application roles (`normalizeRole` in [roles.js](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/src/middleware/roles.js)), Supabase client mode (`req.supabase` as `authenticated` vs `service_role`), tables touched, SQL operations required, and required sequence usage.

> **Legend:** `S` = `SELECT`, `I` = `INSERT`, `U` = `UPDATE`, `D` = `DELETE` | `Auth` = `authenticated` (`req.supabase` JWT + RLS) | `Svc` = `service_role` (server-side only).

---

## 1. Backend Route-to-Database Access Matrix

| API Prefix / Endpoints | Allowed Roles (`authorizeRoles` / Public) | Client Role | Tables & Operations Required | Sequence Usage (`USAGE, SELECT`) |
|---|---|---|---|---|
| **Auth (`/api/auth/*`)** | | | | |
| `GET /captcha`, `POST /login`, `forgot-password`, `reset-password`, `refresh` | Public + Rate Limit | Anon / Auth JWT | Auth API only (`supabase.auth`); `login`/`profile` read `users` | — |
| `POST /register`, `POST /register-administrator` | Public (`patient` / 6 pending staff roles; admin-gated for `register-administrator`) | `Svc` | `users` (`S,I,U,D`), `patients` (`S,I,D`), `audit_logs` (`I`) | `users.user_id`, `patients.patient_id`, `audit_logs.log_id` |
| `GET /profile`, `PUT /profile`, `POST /change-password`, `POST /logout` | Any active/approved authenticated user | `Auth` | `users` (`S` own profile, `U` constrained `(full_name, phone)` only) | — |
| **Public Website & Booking (`/api/public/*`, `/api/appointments/public*`)** | | | | |
| `GET /api/appointments/public/options` | Public (no auth) | `Svc` | `departments` (`S`), `doctors` (`S`), `users` (`S` doctor names) | — |
| `GET /api/appointments/public/slots` | Public (no auth) | `Svc` | `doctors` (`S`), `appointments` (`S`), `hospital_settings` (`S`), `doctor_schedules` (`S`) | — |
| `POST /api/appointments/public` | Public + Rate Limit (`10 / 15m`) | `Svc` | `doctors` (`S`), `departments` (`S`), `users` (`S,I,D`), `patients` (`S,I,D`), `appointments` (`S,I`), `notifications` (`S,I`), `audit_logs` (`I`) | `users.user_id`, `patients.patient_id`, `appointments.appointment_id`, `notifications.notification_id`, `audit_logs.log_id` |
| `POST /api/public/contact` | Public + Rate Limit | `Svc` | `contact_messages` (`I,S`), `audit_logs` (`I`) | `contact_messages.message_id`, `audit_logs.log_id` |
| **Patients (`/api/patients/*`)** | | | | |
| `GET /me` | `patient` | `Auth` | `patients` (`S` own) | — |
| `GET /`, `GET /:id` | `administrator`, `receptionist`, `doctor` | `Auth` | `patients` (`S`), `users` (`S`) | — |
| `POST /`, `PUT /:id` | `administrator`, `receptionist` | `Auth` | `users` (`S`), `patients` (`S,I,U`) | `patients.patient_id` |
| `DELETE /:id` | `administrator` | `Auth` | `patients` (`S,D`) | — |
| **Doctors (`/api/doctors/*`) & Departments (`/api/departments/*`)** | | | | |
| `GET /`, `GET /:id` (Doctors) | All 8 canonical roles (`...ROLES`) | `Auth` | `doctors` (`S`), `users` (`S`), `departments` (`S`) | — |
| `POST /`, `PUT /:id` (Doctors) | `administrator` | `Auth` | `users` (`S`), `departments` (`S`), `doctors` (`S,I,U`) | `doctors.doctor_id` |
| `GET /`, `GET /:id` (Departments) | All 8 canonical roles (`...ROLES`) | `Auth` | `departments` (`S`), `doctors` (`S`) | — |
| `POST /`, `PUT /:id`, `DELETE /:id` (Departments) | `administrator` | `Auth` | `departments` (`S,I,U,D`) | `departments.department_id` |
| **Appointments (`/api/appointments/*`)** | | | | |
| `GET /schedule-config`, `PUT /schedule-config` | `doctor`, `receptionist`, `administrator` | `Auth` | `doctor_schedules` (`S,I,U`), `hospital_settings` (`S,I,U`) | `doctor_schedules.schedule_id`, `hospital_settings.setting_id` |
| `GET /`, `GET /:id` | `patient`, `doctor`, `receptionist`, `department_head`, `administrator` | `Auth` | `appointments` (`S`), `patients` (`S`), `doctors` (`S`), `departments` (`S`), `users` (`S`) | — |
| `POST /`, `PUT /:id` | `patient`, `doctor`, `receptionist`, `administrator` | `Auth` | `appointments` (`S,I,U`), `patients` (`S`), `doctors` (`S`), `departments` (`S`), `hospital_settings` (`S`), `doctor_schedules` (`S`) | `appointments.appointment_id` |
| `DELETE /:id` | `doctor`, `receptionist`, `administrator` | `Auth` | `appointments` (`S,D`) | — |
| **Admissions (`/api/admissions/*`), Wards (`/api/wards/*`), Beds (`/api/beds/*`), Discharges (`/api/discharges/*`)** | | | | |
| `GET/POST/PUT /api/admissions*` | `receptionist`, `doctor`, `administrator` | `Auth` | `admissions` (`S,I,U`), `beds` (`S,U`), `doctors` (`S`), `appointments` (`S`) | `admissions.admission_id` |
| `GET /api/wards`, `GET /api/wards/:id/beds` | `receptionist`, `administrator` | `Auth` | `wards` (`S`), `beds` (`S`) | — |
| `PUT /api/beds/:id/status` | `receptionist`, `administrator` | `Auth` | `admissions` (`S`), `beds` (`S,U`) | — |
| `GET/POST/PUT /api/discharges*` | `receptionist`, `doctor`, `administrator` | `Auth` | `discharges` (`S,I,U`), `admissions` (`S,U`), `beds` (`S,U`) | `discharges.discharge_id` |
| `DELETE /api/discharges/:id` | `administrator` | `Auth` | `discharges` (`S,D`) | — |
| **Medical Records (`/api/medical-records/*`) & Prescriptions (`/api/prescriptions/*`)** | | | | |
| `GET /`, `GET /:id` (Medical Records) | `doctor`, `administrator`, `patient` | `Auth` | `medical_records` (`S`) | — |
| `POST /`, `PUT /:id` (Medical Records) | `doctor`, `administrator` | `Auth` | `medical_records` (`S,I,U`) | `medical_records.record_id` |
| `DELETE /:id` (Medical Records) | `administrator` | `Auth` | `medical_records` (`S,D`) | — |
| `GET /`, `GET /:id` (Prescriptions) | `doctor`, `patient`, `pharmacist`, `administrator` | `Auth` | `prescriptions` (`S`), `prescription_items` (`S`) | — |
| `POST /`, `PUT /:id` (Prescriptions) | `doctor`, `administrator` | `Auth` | `prescriptions` (`S,I,U,D` cleanup), `prescription_items` (`S,I,D`), `medicines` (`S`), `patients` (`S`), `doctors` (`S`) | `prescriptions.prescription_id`, `prescription_items.prescription_item_id` |
| **Laboratory (`/api/laboratory/*`)** | | | | |
| `GET /tests` | `laboratory_staff`, `doctor`, `administrator` | `Auth` | `lab_tests` (`S`) | — |
| `GET /reports` | `laboratory_staff`, `doctor`, `administrator`, `patient` | `Auth` | `lab_reports` (`S`), `lab_tests` (`S`) | — |
| **Pharmacy (`/api/medicines*`, `/api/medicine-batches*`, `/api/stock-movements*`)** | | | | |
| `GET/POST/PUT /api/medicines*` | `pharmacist`, `administrator` | `Auth` | `medicines` (`S,I,U`) | `medicines.medicine_id` |
| `DELETE /api/medicines/:id` | `administrator` | `Auth` | `medicines` (`S,D`) | — |
| `GET/POST/PUT/stock-in/adjust /api/medicine-batches*` | `pharmacist`, `administrator` | `Auth` | `medicine_batches` (`S,I,U,D` cleanup), `stock_movements` (`I`) | `medicine_batches.batch_id`, `stock_movements.movement_id` |
| `GET /api/stock-movements` | `pharmacist`, `administrator` | `Auth` | `stock_movements` (`S`) | — |
| **Billing (`/api/billing/*`) & Reports (`/api/reports/*`)** | | | | |
| `GET /invoices*`, `GET /invoices/:id/items`, `GET /payments*` | `billing_staff`, `administrator`, `patient` | `Auth` | `invoices` (`S`), `invoice_items` (`S`), `payments` (`S`) | — |
| `POST/PUT /invoices*`, `/invoices/:id/items`, `/items/:itemId`, `POST /payments` | `billing_staff`, `administrator` | `Auth` | `invoices` (`S,I,U`), `invoice_items` (`S,I,U,D`), `payments` (`S,I,D` rollback cleanup) | `invoices.invoice_id`, `invoice_items.invoice_item_id`, `payments.payment_id` |
| `DELETE /invoices/:id` | `administrator` | `Auth` | `invoices` (`S,D`) | — |
| `GET /api/reports/revenue-trend` | `administrator`, `billing_staff` | `Auth` | `payments` (`S`) | — |
| `GET /api/reports/department-revenue` | `administrator`, `billing_staff`, `department_head` | `Auth` | `payments` (`S`), `invoices` (`S`), `appointments` (`S`), `admissions` (`S`), `doctors` (`S`), `departments` (`S`) | — |
| `GET /api/reports/patient-statistics` | `administrator` | `Auth` | `patients` (`S`), `users` (`S`) | — |
| `GET /api/reports/appointment-statistics` | `administrator`, `department_head` | `Auth` | `appointments` (`S`) | — |
| **Admin, Staff, Settings, Notifications, Audit Logs** | | | | |
| `GET /api/staff`, `GET /api/staff/:id` | `administrator`, `department_head` (dept-scoped) | `Svc` | `users` (`S`) | — |
| `GET /api/staff/pending`, `PUT /:id`, `PATCH /:id/status`, `POST /:id/approve`, `POST /:id/reject`, `PATCH /:id/approval`, `POST /` | `administrator` | `Svc` | `users` (`S,I,U,D` rollback) + `auth.admin.inviteUserByEmail`, `audit_logs` (`I`) | `users.user_id`, `audit_logs.log_id` |
| `GET/POST/PUT/DELETE /api/settings*` | `administrator` | `Auth` | `hospital_settings` (`S,I,U,D`) | `hospital_settings.setting_id` |
| `GET /api/notifications*`, `PATCH /*read*` | Any active/approved authenticated user | `Auth` | `notifications` (`S,U` own `user_id`) | — |
| `POST /api/notifications` | `administrator` | `Auth` | `users` (`S`), `notifications` (`S,I`) | `notifications.notification_id` |
| `GET /api/audit-logs` | `administrator` | `Auth`/`Svc` | `audit_logs` (`S`) | — |

---

## 2. Dashboard-to-Endpoint Surface (`Frontend/dashboards/*.html`)

All 8 dashboards exist in `Frontend/dashboards/`:
1. **Administrator** (`admin.html`) — `/api/staff*`, `/api/doctors`, `/api/departments`, `/api/patients`, `/api/appointments`, `/api/admissions`, `/api/discharges`, `/api/reports/*`, `/api/settings*`, `/api/audit-logs`, `/api/notifications`.
2. **Patient** (`patient.html`) — `/api/patients/me`, `/api/appointments`, `/api/medical-records`, `/api/laboratory/reports`, `/api/billing/invoices`, `/api/billing/payments`, `/api/prescriptions`, `/api/notifications`.
3. **Doctor** (`doctor.html`) — `/api/appointments`, `/api/appointments/schedule-config`, `/api/patients`, `/api/medical-records`, `/api/prescriptions`, `/api/laboratory/*`, `/api/admissions`, `/api/discharges`, `/api/notifications`.
4. **Receptionist** (`receptionist.html`) — `/api/appointments`, `/api/appointments/schedule-config`, `/api/patients`, `/api/admissions`, `/api/discharges`, `/api/wards`, `/api/beds/:id/status`, `/api/doctors`, `/api/departments`, `/api/notifications`.
5. **Billing Staff** (`billing.html`) — `/api/billing/*`, `/api/reports/revenue-trend`, `/api/reports/department-revenue`, `/api/notifications`.
6. **Department Head** (`department-head.html`) — `/api/staff`, `/api/doctors`, `/api/departments`, `/api/appointments`, `/api/reports/department-revenue`, `/api/reports/appointment-statistics`, `/api/notifications`.
7. **Pharmacist** (`pharmacist.html`) — `/api/medicines*`, `/api/medicine-batches*`, `/api/stock-movements`, `/api/prescriptions`, `/api/notifications`.
8. **Laboratory Staff** (`laboratory.html`) — `/api/laboratory/tests`, `/api/laboratory/reports`, `/api/notifications`.

---

## 3. PostgreSQL Privileges Needed vs Explicitly Denied

- **Allowed for `service_role` (strictly server-side only):**
  - `SELECT, INSERT, UPDATE, DELETE` + identity sequences on `public.users`, `public.patients`, `public.appointments`, `public.notifications`.
  - `SELECT` on `public.departments`, `public.doctors`, `public.doctor_schedules`, `public.hospital_settings`.
  - `INSERT, SELECT` + sequence on `public.contact_messages` and `public.audit_logs`.
- **Denied to `anon` and `PUBLIC`:** **ALL** table, column, and sequence access on all `25` public tables (`REVOKE ALL ON TABLE ... FROM PUBLIC, anon`).
- **Denied to `authenticated` & `service_role`:** `TRUNCATE`, `TRIGGER`, `REFERENCES` on all `25` public tables.
- **Restricted on `public.users` for `authenticated`:** Never grant `SELECT` on `password_hash`, `INSERT`, `DELETE`, or `UPDATE` on `role`, `status`, `auth_user_id`, `user_id`, `department_id`, or `approved_*`/`rejected_*`.
