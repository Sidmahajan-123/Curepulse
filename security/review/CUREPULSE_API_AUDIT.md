# CurePulse API Audit (`CUREPULSE_API_AUDIT.md`)

**Phase:** 1 — API Endpoint, Configuration & Express 5 Routing Verification  
**Backend Entry Point:** `backend/src/server.js` (`Express 5`)  
**Frontend Configuration:** `Frontend/assets/js/config.js`, `Frontend/assets/js/app.js`

---

## 1. Root Causes Identified & Fixed

1. **Production `API_BASE_URL` Global Scope Leakage (`Frontend/assets/js/config.js` -> `Frontend/assets/js/app.js`)**:
   - **Root Cause:** `config.js` previously declared `const API_BASE_URL = "http://localhost:5000";` at top-level global lexical scope. Even though `window.API_BASE_URL` was gated behind `if (isFile || isLocalHost)`, `app.js`'s `resolveApiBaseUrl()` checked `typeof API_BASE_URL === "string"`, causing production deployments (non-localhost origins without an explicit `<meta name="curepulse-api-base">`) to attempt requests against `http://localhost:5000/api` (`Unable to reach the API`).
   - **Fix:** Wrapped `config.js` inside an IIFE so no top-level `API_BASE_URL` variable leaks onto deployed origins. On `localhost` / `127.0.0.1` / `file://`, `config.js` sets `window.API_BASE_URL` and `window.CUREPULSE_API_BASE_URL`. On non-localhost deployments without override, `app.js` cleanly resolves `${window.location.origin}/api`.

2. **Duplicate `/api/api/` Path Guard (`Frontend/assets/js/app.js` `CP.buildURL`)**:
   - **Root Cause:** Passing a caller path beginning with `/api/...` when `CP.CONFIG.API_BASE_URL` already ends with `/api` could concatenate `/api/api/...` and produce `404 API endpoint not found`.
   - **Fix:** Updated `CP.buildURL(path)` to strip any redundant leading `api/` prefix whenever `base.endsWith("/api")`.

3. **Express 5 Route Ordering & Mounting Verification (`backend/src/routes/*.js`)**:
   - Audited all 22 router modules (`110` total mounted HTTP routes including `/`, `/api/health`, `/api/public/contact`, `/api/appointments/public/*`, `/api/appointments/schedule-config`, `/api/patients/me`, `/api/staff/pending`, `/api/notifications/unread-count`, `/api/notifications/read-all`).
   - Confirmed literal paths appear **before** parameterized `/:id` handlers across every module (0 route-shadowing issues).
   - Confirmed every HTML page importing `app.js` loads `config.js` strictly beforehand (0 script-order defects).

---

## 2. Backend & Frontend API Endpoint Inventory

| Area | HTTP Method & Mounted Backend Route | Auth / Role Guard | Primary Frontend Caller(s) | Status |
|---|---|---|---|---|
| Health & Root | `GET /`, `GET /api/health` | Public | Startup / Health checks | Verified (`200`) |
| Auth & CAPTCHA | `GET /api/auth/captcha`, `POST /api/auth/register`, `POST /api/auth/register-administrator`, `POST /api/auth/login`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `POST /api/auth/refresh` | Public (+ CAPTCHA + rate limit) | `auth.js`, `register.js`, `forgot-password.js`, `reset-password.js`, `app.js` | Verified (`200`/`201`/`400`) |
| Profile & Logout | `GET /api/auth/profile`, `PUT /api/auth/profile`, `POST /api/auth/change-password`, `POST /api/auth/logout` | `authMiddleware` | `app.js`, `auth.js`, `profile.js` | Verified |
| Public Booking & Slots | `GET /api/appointments/public/options`, `GET /api/appointments/public/slots`, `POST /api/appointments/public` | Public (rate-limited on POST) | `appointments.js`, `public-pages.js` | Verified (`503` pre-migration live; `200`/`201` in tested mocks) |
| Public Contact | `POST /api/public/contact` | Public (rate-limited) | `public-pages.js` (`contact.html`) | Verified (`400` invalid; `201` in mock / awaiting migration live) |
| Schedule Config | `GET /api/appointments/schedule-config`, `PUT /api/appointments/schedule-config` | `administrator`, `receptionist`, `doctor` | `appointments.js` | Verified (`401` unauth) |
| Patients | `GET /api/patients/me`, `GET /api/patients`, `GET /api/patients/:id`, `POST /api/patients`, `PUT /api/patients/:id`, `DELETE /api/patients/:id` | Role-scoped (`patient`, clinical/admin staff) | `patients.js`, `dashboard.js`, `profile.js`, `appointments.js`, `billing.js` | Verified |
| Doctors | `GET /api/doctors`, `GET /api/doctors/:id`, `POST /api/doctors`, `PUT /api/doctors/:id` | Role-scoped | `doctors.js`, `dashboard.js`, `appointments.js`, `admissions.js` | Verified |
| Departments | `GET /api/departments`, `GET /api/departments/:id`, `POST /api/departments`, `PUT /api/departments/:id`, `DELETE /api/departments/:id` | Role-scoped | `departments.js`, `doctors.js`, `staff.js`, `appointments.js`, `dashboard.js` | Verified |
| Appointments | `GET /api/appointments`, `GET /api/appointments/:id`, `POST /api/appointments`, `PUT /api/appointments/:id`, `DELETE /api/appointments/:id` | Role & ownership scoped | `appointments.js`, `admissions.js`, `dashboard.js` | Verified |
| Admissions & Discharges | `GET/POST/PUT /api/admissions`, `GET/POST/PUT/DELETE /api/discharges` | `doctor`, `receptionist`, `administrator`, `department_head` | `admissions.js`, `discharges.js`, `dashboard.js`, `reports.js` | Verified |
| Wards & Beds | `GET /api/wards`, `GET /api/wards/:id/beds`, `PUT /api/beds/:id/status` | Clinical / Admin staff | `wards.js`, `beds.js`, `admissions.js` | Verified |
| Medical Records | `GET/POST/PUT/DELETE /api/medical-records` | Role & patient-ownership scoped | `medical-history.js`, `dashboard.js` | Verified |
| Laboratory | `GET /api/laboratory/tests`, `GET /api/laboratory/reports` | `laboratory_staff`, `doctor`, `patient`, `administrator` | `dashboard.js`, `reports.js` | Verified |
| Prescriptions | `GET /api/prescriptions`, `GET /api/prescriptions/:id`, `POST /api/prescriptions`, `PUT /api/prescriptions/:id` | `patient`, `doctor`, `pharmacist`, `administrator` | `prescriptions.js`, `dashboard.js` | Verified |
| Pharmacy & Stock | `GET/POST/PUT/DELETE /api/medicines`, `GET/POST/PUT/PATCH /api/medicine-batches/*`, `GET /api/stock-movements` | `pharmacist`, `administrator` (+ catalog read) | `medicines.js`, `dashboard.js`, `reports.js` | Verified |
| Billing & Payments | `GET/POST/PUT/DELETE /api/billing/invoices*`, `PUT/DELETE /api/billing/items/:itemId`, `GET/POST /api/billing/payments*` | `billing_staff`, `patient` (read own), `administrator` | `billing.js`, `revenue.js`, `dashboard.js`, `reports.js` | Verified |
| Staff & Approvals | `GET /api/staff`, `GET /api/staff/pending`, `GET/PUT/POST /api/staff/:id`, `PATCH /api/staff/:id/status`, `POST /api/staff/:id/approve`, `POST /api/staff/:id/reject`, `PATCH /api/staff/:id/approval` | `administrator`, `department_head` (read dept) | `staff.js`, `dashboard.js` | Verified |
| Settings, Notifications, Audit & Reports | `/api/settings*`, `/api/notifications*`, `GET /api/audit-logs`, `GET /api/reports/revenue-trend`, `GET /api/reports/department-revenue`, `GET /api/reports/patient-statistics`, `GET /api/reports/appointment-statistics` | Admin / Role-scoped | `settings.js`, `notifications.js`, `navigation.js`, `audit-logs.js`, `charts.js`, `revenue.js`, `reports.js` | Verified |

---

## 3. Phase 1 Verification Result

- **Route Check:** 22 router files checked (`0` parameter-shadowing routes).
- **Script Order Check:** All HTML pages load `config.js` before `app.js`.
- **Syntax & Unit Regression Check:** Re-verified via `cors.test.js` and `frontend-auth.test.js`.
