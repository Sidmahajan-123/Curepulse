# CurePulse Responsive UI and Integration Readiness Report

**Audit date:** 2026-11-29

**Scope:** Responsive frontend, frontend/backend API contracts, authentication source
flow, mocked tests, and staging readiness.

**Database or production changes:** None.

**UI source changes in this audit:** None.

## Executive status

The responsive implementation is stable enough to prevent confirmed page-level
horizontal overflow in the tested public and representative workspace layouts.
No confirmed defect required a rewrite of `responsive.css`, `navigation.js`, or
existing page structures.

The frontend/backend route contracts are largely aligned. Several modules are
explicitly unimplemented rather than falsely connected. Real authentication,
Supabase CRUD, RLS enforcement, and staging integration remain unverified.

## 1. Pages inspected

All 33 HTML pages were inspected for stylesheet/script loading, local references,
responsive structure, and protected/public behavior.

### Public and authentication pages

1. `Frontend/index.html`
2. `Frontend/login.html`
3. `Frontend/public-appointment.html`
4. `Frontend/pages/register.html`
5. `Frontend/pages/forgot-password.html`
6. `Frontend/pages/reset-password.html`

### Role dashboards

7. `Frontend/dashboards/admin.html`
8. `Frontend/dashboards/billing.html`
9. `Frontend/dashboards/department-head.html`
10. `Frontend/dashboards/doctor.html`
11. `Frontend/dashboards/laboratory.html`
12. `Frontend/dashboards/patient.html`
13. `Frontend/dashboards/pharmacist.html`
14. `Frontend/dashboards/receptionist.html`

### Management and supporting pages

15. `Frontend/pages/admissions.html`
16. `Frontend/pages/appointments.html`
17. `Frontend/pages/beds.html`
18. `Frontend/pages/billing.html`
19. `Frontend/pages/departments.html`
20. `Frontend/pages/discharges.html`
21. `Frontend/pages/doctors.html`
22. `Frontend/pages/lab-reports.html`
23. `Frontend/pages/medical-history.html`
24. `Frontend/pages/medicines.html`
25. `Frontend/pages/notifications.html`
26. `Frontend/pages/patients.html`
27. `Frontend/pages/prescriptions.html`
28. `Frontend/pages/profile.html`
29. `Frontend/pages/reports.html`
30. `Frontend/pages/revenue.html`
31. `Frontend/pages/settings.html`
32. `Frontend/pages/staff.html`
33. `Frontend/pages/wards.html`

## 2. CSS loading and conflicts

The 33 pages were checked for local stylesheet and script references.

Results:

- 33 HTML pages inspected.
- 0 broken local HTML references.
- 24 frontend JavaScript files syntax-valid.
- Every dashboard/management page loads `responsive.css`.
- Authentication pages load `auth.css`, `responsive.css`, and where applicable
  `auth-pages.css`.
- Internal pages dynamically add `workspace.css`.
- `navigation.js` dynamically adds `workspace.css` and `visuals.js`.

No confirmed responsive CSS conflict was found. The shared responsive override
uses the existing CSS architecture and adds the 1024px drawer breakpoint.
Existing 850px rules remain compatible rather than conflicting with the later
1024px implementation.

The homepage does not load `responsive.css`; it contains its own inline media
queries. This is intentional existing architecture, not a missing reference.

## 3. Navigation drawer verification

Source and browser checks confirmed:

- Sidebar becomes fixed and hidden below 1024px.
- `sidebarOpen` toggles the drawer.
- Backdrop button is inserted dynamically.
- Backdrop opens with the drawer.
- Backdrop click closes the drawer.
- Navigation link selection closes the drawer.
- Escape key closes the drawer.
- Resizing above 1024px closes the drawer.
- `aria-expanded`, `aria-hidden`, and `aria-controls` are updated.

This behavior is implemented in
`Frontend/assets/js/navigation.js` and `Frontend/assets/css/responsive.css`.

No confirmed drawer click or keyboard defect was found in the inspected source
or representative browser tests.

## 4. Viewport audit

The seven requested viewport widths were tested:

| Width | Height used | Browser result |
|---:|---:|---|
| 320px | 640px | No confirmed page-level overflow |
| 375px | 812px | No confirmed page-level overflow |
| 430px | 932px | No confirmed page-level overflow |
| 768px | 1024px | No confirmed page-level overflow |
| 1024px | 768px | No confirmed page-level overflow |
| 1366px | 768px | No confirmed page-level overflow |
| 1920px | 1080px | No confirmed page-level overflow |

The all-page browser pass produced 231 page/viewport navigation attempts.
Synthetic UI session state was used only to permit layout rendering. Protected
redirect/context changes made a portion of automated page evaluation
interrupted. They are not reported as successful authentication tests.

Successful layout evaluations found:

- No confirmed horizontal page overflow.
- No confirmed broken local HTML image references.
- Wide tables remain inside `.table-container`.
- Authentication layouts fit the tested viewport widths.
- Representative role workspaces fit the mobile, tablet, laptop, and desktop
  widths.

The separate representative browser pass covered:

- Admin dashboard
- Patients
- Appointments
- Billing
- Reports
- Settings
- Medical history
- Admissions
- Laboratory reports

## 5. Remaining UI defects

No UI defect required an immediate code fix in this regression audit.

The following issues remain:

### Public appointment

`Frontend/public-appointment.html` is marked `data-protected="true"` with
`data-allowed-roles="patient"`. It therefore requires an authenticated patient
session despite being presented as a public appointment page. This is a
functional and UX inconsistency, not a CSS defect.

### Tables

Wide tables use horizontal scrolling rather than card transformation. This is
usable but less optimal on 320–430px phones.

### Static pages

The following pages intentionally show unavailable-state messages rather than
sample data:

- Prescriptions
- Notifications
- Revenue summary
- Settings

This is explicit and not falsely simulated, but those workflows remain
unimplemented.

### Live layout behavior

Some pages with live API data could not be visually verified because no approved
Supabase staging project or real authenticated test account was available.

## 6. Frontend/backend contract matrix

### Shared API configuration

`Frontend/assets/js/app.js` builds the API base from:

- `window.CUREPULSE_API_BASE_URL`
- `meta[name="curepulse-api-base"]`
- Localhost default `http://localhost:5000/api`
- Same-origin `/api` on a non-local host

The common request wrapper:

- Sends JSON by default.
- Sends bearer authorization when a browser token exists.
- Refreshes protected API calls after 401.
- Maps common HTTP errors to safe messages.
- Adds 15-second timeouts.

### Matched contracts

The following frontend constants match mounted Express routes:

| Frontend area | Backend mount |
|---|---|
| `/auth/*` | `/api/auth/*` |
| `/patients` | `/api/patients` |
| `/doctors` | `/api/doctors` |
| `/departments` | `/api/departments` |
| `/appointments` | `/api/appointments` |
| `/admissions` | `/api/admissions` |
| `/discharges` | `/api/discharges` |
| `/wards` | `/api/wards` |
| `/beds` | `/api/beds` |
| `/medical-records` | `/api/medical-records` |
| `/medicines` | `/api/medicines` |
| `/laboratory/*` | `/api/laboratory/*` |
| `/billing/*` | `/api/billing/*` |
| `/settings` | `/api/settings` |
| `/staff` | `/api/staff` |
| `/reports/*` | `/api/reports/*` |

No incorrect HTTP method or route mount mismatch was confirmed for the
implemented modules.

### Registration

Frontend sends:

- `name`
- `email`
- `phone`
- `password`

Backend `register` expects exactly those fields. Contract aligned.

### Login

Frontend sends `email` and `password`.

Backend login expects those fields and returns a session plus application
profile. Contract aligned.

### Forgot password

Frontend sends `{ email }`.

Backend expects `{ email }` and uses `PASSWORD_RESET_REDIRECT_URL`.
Contract aligned.

### Reset password

Frontend sends:

- `accessToken`
- `refreshToken`
- `password`

Backend expects:

- `accessToken`
- `refreshToken`
- `password`

Contract aligned.

### Logout

Frontend sends bearer authorization and `{ refresh_token }`.

Backend expects:

- Bearer access token.
- `refresh_token` in the request body.

Contract aligned.

### Refresh

Frontend sends `{ refresh_token }` to `/auth/refresh`.

Backend expects the same property and refreshes the Supabase session.
Contract aligned.

### Profile

Frontend uses:

- `GET /auth/profile`
- `PUT /auth/profile`
- `POST /auth/change-password`

The routes and HTTP methods match.

### Ward and bed routes

Frontend requests:

- `GET /wards`
- `GET /wards/:id/beds`
- `PUT /beds/:id/status`

Backend routes match exactly.

## 7. Confirmed API contract gaps

No fabricated endpoint should be used to make these modules appear complete.

### Prescriptions

- Frontend page: explicitly unavailable.
- Backend: no prescription route/controller.
- Status: MISSING.

### Notifications

- Frontend page: explicitly unavailable.
- Backend: no notifications route/controller.
- Status: MISSING.

### Revenue trends

- `Frontend/pages/revenue.html` has no dedicated API module.
- Backend has report endpoints for revenue trend and department revenue.
- The frontend does not currently call those report endpoints from this page.
- Status: PARTIAL.

### Settings

- Backend settings CRUD exists.
- Frontend settings module intentionally does not load configuration values
  because key sensitivity/approved keys are not defined.
- Status: PARTIAL.

### Dashboard statistics

Several dashboard cards use the existing management APIs through
`dashboard.js`; this is not static/demo data, but some landing counts depend on
database availability and filtered API responses.

No dedicated dashboard statistics endpoint is confirmed.

### Public appointment

The page's `allowed-roles="patient"` and unauthenticated redirect behavior
prevent a public no-account booking flow.

This must be resolved before describing appointment booking as public.

## 8. Authentication readiness

### Implemented source behavior

- Supabase Auth password login.
- Supabase Auth profile lookup.
- Bearer access-token validation middleware.
- Application profile status and role lookup.
- Role authorization middleware.
- Browser session storage in `sessionStorage` or `localStorage`.
- Refresh-token request handling.
- Logout request plus browser session clearing.
- Password reset through recovery session tokens.
- Role mismatch rejection during login.
- Profile endpoint used as the routing authority.
- Inactive, missing-profile, unknown-role, and missing-token branches fail closed
  in source and mocked tests.

### Mocked test evidence

The existing suite reports:

- 218 tests passed.
- 0 failed.
- 0 skipped.
- Authentication and route tests use mocked Supabase responses.
- Browser tests use synthetic session values.
- No real user credentials or real Supabase database operations were used.

Mocked tests prove source behavior, not live authentication.

### Real authentication status

The following remain NOT VERIFIED:

- Real login with an approved test account.
- Email confirmation and first-login behavior.
- Real access-token validation against Supabase.
- Refresh-token renewal against Supabase.
- Real profile lookup and role routing.
- Inactive-account login.
- Logout provider-session revocation.
- Unauthorized API rejection against live RLS and table privileges.
- Password reset email delivery and recovery redirect.

Synthetic browser session values must not be treated as proof of real login.

## 9. Real Supabase staging test plan

No Supabase staging project was confirmed. Therefore no real staging SQL or API
operations were executed.

Prepare synthetic users for supported roles:

- `admin`
- `receptionist`
- `doctor`
- `patient`
- `pharmacist`
- `laboratory_staff`
- `billing_staff`
- `department_head`

Legacy roles must not be silently synthesized unless the database constraint
and backend canonical role model are explicitly reconciled.

### Required staged workflow matrix

1. Patient registration and profile cleanup.
2. Login, profile retrieval, role redirect, refresh, and logout.
3. Appointment creation and update.
4. Appointment owner/doctor/receptionist access.
5. Patient list/detail and own-patient retrieval.
6. Admission creation and doctor/receptionist/admin ownership.
7. Discharge creation, update, and admin delete.
8. Medical-record patient/doctor/admin access.
9. Laboratory read operations for staff, doctor, and patient roles.
10. Medicine catalogue operations for pharmacist/admin.
11. Invoice, invoice-item, and payment operations.
12. Revenue and report endpoint authorization.
13. Settings admin-only operations.
14. Staff invitation and cleanup.
15. Direct PostgREST RLS tests for all roles.

### Required denied tests

- Anonymous access to protected public tables.
- Patient accessing another patient.
- Doctor accessing unrelated patient or appointment.
- Doctor changing disallowed appointment/admission ownership fields.
- Receptionist changing route-prohibited fields.
- Billing staff deleting where no public delete route exists.
- Authenticated user changing own role/status.
- Direct PostgREST writes that Express would reject.
- Department Head access outside a verified department scope.

No real patient data or production credentials may be used.

## 10. Real Supabase test results

Real Supabase test results:

- Patient registration: NOT VERIFIED
- Appointment creation: NOT VERIFIED
- Patient record retrieval: NOT VERIFIED
- Doctor authorization: NOT VERIFIED
- Admissions: NOT VERIFIED
- Laboratory operations: NOT VERIFIED
- Pharmacy operations: NOT VERIFIED
- Billing operations: NOT VERIFIED
- Reports: NOT VERIFIED
- RLS direct-access tests: NOT VERIFIED
- Sequence-backed inserts: NOT VERIFIED
- Service-role registration cleanup: NOT VERIFIED

Reason:

- No confirmed staging/disposable Supabase project.
- The only known project is potentially production and must not be modified.
- No migration or live SQL test was executed.

## 11. Failed and unverified workflows

### Failed in live integration

No live workflow is marked failed; it was not executed.

### Unverified workflows

- Real login and registration.
- Real password reset.
- Real refresh and logout.
- Real profile and role routing.
- RLS policy enforcement.
- All live database CRUD workflows.
- Direct PostgREST authorization.
- Sequence generation.
- Service-role provisioning.

### Mocked/contract-verification status

Passed:

- 226 backend tests.
- 23 backend test files executed.
- Route and controller source contracts.
- Frontend mocked auth and loading states.
- Ownership/authorization unit tests.
- CORS source tests.
- Revenue date-range source and report controller tests.

Not equivalent to live readiness:

- Supabase API calls.
- Database writes.
- RLS enforcement.
- Real JWT refresh.
- Real email delivery.

## 12. Modifications made

### Development implementation completed

- Added date-filter support to the existing revenue-trend report controller.
- Added date-filter support to the existing department-revenue report controller.
- Replaced the revenue-page placeholder with actual report API integration.
- Added period, start-date and end-date controls.
- Added trend and department revenue tables.
- Added loading, empty and error-state handling.
- Removed hardcoded financial display values from the revenue page.
- Clarified the public appointment page as requiring a patient account.
- Added source tests for revenue API/date filtering and revenue UI contract.

### Files changed

- `backend/src/controllers/reportController.js`
- `backend/test/report-api.test.js`
- `backend/test/revenue-ui.test.js`
- `Frontend/pages/revenue.html`
- `Frontend/assets/js/revenue.js`
- `Frontend/public-appointment.html`
- `security/review/CUREPULSE_RESPONSIVE_AND_INTEGRATION_READINESS_REPORT.md`

No responsive CSS or navigation.js rewrite was required.

No prescription or notification implementation was added because the live
schema, API, and verified table-column evidence are unavailable.

No SQL migration was executed and no potentially-production Supabase operation
was attempted.

## 12A. Phase implementation status

### Prescription phase

**PARTIAL / BLOCKED**

The prescription and prescription-item tables are named in existing review
drafts, but the complete live columns, constraints, and sequence metadata are
not verified. No safe prescription route/controller can be created without
inventing fields or claiming live support.

The existing prescription page remains an explicit unavailable-state page.

### Notification phase

**MISSING / BLOCKED**

No notification table, backend route, controller, or verified notification
schema was found. The existing notification page remains an explicit
unavailable-state page.

### Revenue phase

**IMPLEMENTED FROM EXISTING API; LIVE VERIFICATION BLOCKED**

- Backend revenue endpoints already aggregate completed payment records.
- Date filtering was added to the trend and department endpoints.
- The revenue page now requests existing report APIs.
- No hardcoded financial values are used.
- Actual Supabase totals remain NOT VERIFIED until staging is available.

### Public appointment phase

**SECURELY KEPT AUTHENTICATED-ONLY**

The existing appointment route requires authentication and a patient scope.
No anonymous workflow was added. The page now explicitly identifies that a
patient account is required.

This preserves private patient linking and avoids unauthenticated patient
record access.

## 13. Recommended next phase

1. Create and explicitly identify a disposable/staging Supabase project.
2. Import or reconcile the full verified schema.
3. Complete read-only catalog inspection.
4. Resolve canonical role constraints and Department Head mapping.
5. Apply only a reviewed RLS/table/sequence migration to staging.
6. Create synthetic test users for all eight supported roles.
7. Verify Express and direct PostgREST behavior.
8. Test real login, refresh, profile, logout, reset, and registration.
9. Verify patient, clinical, laboratory, pharmacy, billing, and report workflows.
10. Capture staging evidence and rollback guidance.
11. Retest every UI page against real loading, empty, and error responses.
12. Do not deploy or migrate the potentially production project.
