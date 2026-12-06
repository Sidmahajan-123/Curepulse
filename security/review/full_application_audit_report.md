# CurePulse Full-Stack Application Audit

**Audit mode:** Read-only source review. No application source or database objects were modified. No live Supabase connection or SQL was used.

**Overall status:** The core backend workflows and client integrations are substantially implemented, with role and ownership checks in Express and focused automated tests. The project is **not ready to treat as production-ready** until its live RLS/grants are verified and the database changes are staged and tested. Several UI modules are explicitly incomplete, and the current local test run has one failing report test.

## 1. Scope and evidence

Reviewed the first-party HTML/CSS/JavaScript inventory, backend routes/controllers/middleware/configuration, SQL and security-review files, README/package configuration, and automated tests.

- Frontend inventory: 33 HTML pages, 24 JavaScript files, 7 CSS files.
- Backend: 16 route modules, 16 controllers, 5 middleware modules, one service, server and Supabase client configuration.
- Automated tests: 18 `backend/test/*.test.js` files.
- Database files: two Supabase migration drafts and two security-review SQL drafts; no schema-creation migration or live catalog export was found.
- No production browser session or live database was available, so rendering and live database behavior are not independently verified.

### Evidence labels

- **Verified in code:** directly observed in this repository.
- **Supplied metadata:** findings described by the prior database audit; not independently confirmed against Supabase.
- **Conditional:** applies only if the stated deployment/database condition is true.

## 2. Executive findings, prioritized

| Priority | Finding | Status and impact |
|---|---|---|
| P1 | Database readiness is unverified. | **Supplied metadata:** RLS enabled on 22 public tables, FORCE RLS off, and only `users_select_own_profile` returned. If accurate, ordinary authenticated API calls to other tables are default-denied. Registration/staff profile creation may also fail if service-role table/sequence grants are absent. |
| P1 | The existing RLS proposal is not safe to treat as production-ready. | **Verified in draft, not live:** policy scopes omit/mismatch backend operations and some omit relationship checks. Applying it as written can block legitimate routes and permit direct PostgREST operations that bypass Express validation. |
| P1 | Production CORS requires exact configured frontend origins. | **Conditional, verified in code:** when `NODE_ENV=production`, the allowlist starts empty; without `FRONTEND_URL`, browser-origin requests are rejected. |
| P1 | Local test suite is not green. | **Verified:** `npm test --prefix backend` reported 194 tests, 193 passing, 1 failing. The failing revenue test appears to be a mock defect, not evidence that the production query omits its filter; details below. |
| P2 | Revenue page is an unconnected placeholder despite existing report endpoints. | **Verified:** `pages/revenue.html` says its API is unavailable and has no chart/data module; the backend exposes revenue-trend and department-revenue endpoints. |
| P2 | Prescription and notification pages have no data APIs. | **Verified and disclosed in UI:** no corresponding backend routes/controllers; pages are explanatory placeholders. |
| P2 | Settings page does not use its existing API. | **Verified and intentional for safety:** the page deliberately avoids requesting settings values; it provides no actual management UI. |
| P2 | Admission UI requires manually entering a bed ID despite existing bed-read APIs. | **Verified:** the form says bed records are unavailable, but the backend provides ward bed reads and bed-status updates. There is no integrated bed selector/assignment workflow. |
| P2 | No verified live schema/privilege evidence or automated DB integration tests. | **Verified in repository/docs:** tests are mock-based; no production schema dump was found. Schema, constraints, effective ACLs, RLS and sequences remain unknown. |

## 3. Frontend page-to-API mapping

`CP.API` maps to the backend routes mounted in `backend/src/server.js`. The mappings below are based on HTML script references and first-party JavaScript.

### Public and authentication pages

| Page | Integration |
|---|---|
| [index.html](../../Frontend/index.html) | Static landing page; links to login and appointment flow. No data API. |
| [login.html](../../Frontend/login.html) | `POST /api/auth/login`; profile is verified by the backend before role routing. |
| [pages/register.html](../../Frontend/pages/register.html) | `POST /api/auth/register`; patient-only registration. |
| [pages/forgot-password.html](../../Frontend/pages/forgot-password.html) | `POST /api/auth/forgot-password`. |
| [pages/reset-password.html](../../Frontend/pages/reset-password.html) | `POST /api/auth/reset-password`; token parameters are consumed by the client module. |
| [pages/profile.html](../../Frontend/pages/profile.html) | `GET`/`PUT /api/auth/profile`, `POST /api/auth/change-password`; patient profile lookup uses `/api/patients/me`. |
| [public-appointment.html](../../Frontend/public-appointment.html) | Uses the appointment module and existing doctor/department/appointment APIs. Despite its filename, it is explicitly patient-authenticated (`data-protected=true`, patient role) and requires sign-in; it is not public booking. |

### Role dashboards

All eight dashboard pages load the shared dashboard module and use role-selected existing APIs. The admin dashboard also loads charts.

| Dashboard | Observed integration |
|---|---|
| [admin.html](../../Frontend/dashboards/admin.html) | Patient, doctor, appointment, department, admission/discharge and billing summaries; reports endpoints; admin charts. |
| [doctor.html](../../Frontend/dashboards/doctor.html) | Scoped appointments, patients, admissions, medical records and lab reports. |
| [patient.html](../../Frontend/dashboards/patient.html) | Patient self-profile, appointments, admissions, medical records, reports, invoices and payments. |
| [receptionist.html](../../Frontend/dashboards/receptionist.html) | Appointments, patients, admissions and discharges. |
| [billing.html](../../Frontend/dashboards/billing.html) | Invoices and payments. |
| [department-head.html](../../Frontend/dashboards/department-head.html) | Department directory only; the UI explicitly avoids fabricating department-scoped totals because there is no scoped API. |
| [laboratory.html](../../Frontend/dashboards/laboratory.html) | Laboratory reports and tests through existing read APIs. |
| [pharmacist.html](../../Frontend/dashboards/pharmacist.html) | Medicine catalog only; no prescription/stock API. |

### Feature pages

| Page | API integration / limitation |
|---|---|
| [pages/patients.html](../../Frontend/pages/patients.html) | `/api/patients`, `/api/patients/me`; backend role restrictions distinguish directory, self and admin operations. |
| [pages/doctors.html](../../Frontend/pages/doctors.html) | `/api/doctors`, `/api/departments`; create/update is admin-only. |
| [pages/departments.html](../../Frontend/pages/departments.html) | `/api/departments` list/detail/create/update/delete. |
| [pages/appointments.html](../../Frontend/pages/appointments.html) | `/api/appointments`, plus patient/doctor/department lookups; patient cancellation and doctor status changes are client-scoped. |
| [pages/admissions.html](../../Frontend/pages/admissions.html) | `/api/admissions` plus patient/doctor/appointment lookups. Bed ID is manual; page text incorrectly says no bed API exists. |
| [pages/discharges.html](../../Frontend/pages/discharges.html) | `/api/discharges` and `/api/admissions`; UI restricts delete to admin. |
| [pages/wards.html](../../Frontend/pages/wards.html) | `/api/wards`; links to bed page. |
| [pages/beds.html](../../Frontend/pages/beds.html) | `/api/wards/:id/beds`, `/api/beds/:id/status`. |
| [pages/medical-history.html](../../Frontend/pages/medical-history.html) | `/api/medical-records`; role-scoped reads and doctor/admin writes. |
| [pages/lab-reports.html](../../Frontend/pages/lab-reports.html) | Shared dashboard module calls `/api/laboratory/reports` and, for authorized staff, `/api/laboratory/tests`. |
| [pages/medicines.html](../../Frontend/pages/medicines.html) | `/api/medicines`; admin/pharmacist CRUD limits. |
| [pages/billing.html](../../Frontend/pages/billing.html) | `/api/billing/invoices`, invoice items and `/api/billing/payments`. |
| [pages/staff.html](../../Frontend/pages/staff.html) | `POST /api/staff`; admin-only staff invitation. |
| [pages/reports.html](../../Frontend/pages/reports.html) | Reads authorized existing APIs for report categories; includes client-side filter/print/CSV export. |
| [pages/revenue.html](../../Frontend/pages/revenue.html) | No API request or chart script. It claims revenue APIs are unavailable although `/api/reports/revenue-trend` and `/api/reports/department-revenue` exist and are used by chart code elsewhere. |
| [pages/settings.html](../../Frontend/pages/settings.html) | No API call. `settings.js` explicitly avoids retrieving settings due to unspecified sensitivity/approved keys. Backend admin settings CRUD exists, but this page is not a management interface. |
| [pages/notifications.html](../../Frontend/pages/notifications.html) | No history API or page module; it explicitly says history is unavailable. The shared navigation contains an unused notification-count helper; automatic invocation is disabled in code. |
| [pages/prescriptions.html](../../Frontend/pages/prescriptions.html) | No prescription route/controller or data integration. Page explicitly says it is not connected. |

## 4. Backend route and controller inventory

All 16 route modules are mounted in `backend/src/server.js`.

| API mount | Operations | Main role controls |
|---|---|---|
| `/api/auth` | register, login, refresh, profile, password change, recovery/reset, logout | Public auth flows are rate-limited; profile/password/logout require authentication. |
| `/api/patients` | self profile, list/detail, create/update/delete | Admin/receptionist/doctor/patient split; delete admin-only. |
| `/api/doctors` | list/detail/create/update | Authenticated directory; create/update admin-only. |
| `/api/departments` | list/detail/create/update/delete | Authenticated directory; mutations admin-only. |
| `/api/appointments` | list/detail/create/update/delete | Patient/doctor/receptionist/admin; patient delete excluded. |
| `/api/admissions` | list/detail/create/update | Receptionist/doctor/admin. |
| `/api/discharges` | list/detail/create/update/delete | Receptionist/doctor/admin; delete admin-only. |
| `/api/wards` | list and ward bed list | Receptionist/admin. |
| `/api/beds` | update bed status | Receptionist/admin. |
| `/api/medical-records` | list/detail/create/update/delete | Doctor/patient/admin reads; doctor/admin create/update; delete admin-only. |
| `/api/medicines` | list/detail/create/update/delete | Admin/pharmacist; delete admin-only. |
| `/api/laboratory` | tests/reports reads | Role-specific laboratory/doctor/admin/patient access. |
| `/api/billing` | invoice, invoice-item and payment operations | Admin/billing staff; patient read scope; payment create but no payment update/delete route. |
| `/api/settings` | settings CRUD | Admin-only. |
| `/api/staff` | invitation | Admin-only. |
| `/api/reports` | revenue trend, department revenue, patient statistics, appointment statistics | Admin/billing staff; patient statistics admin-only. |

No backend route exists for prescriptions, notifications, audit logs, medicine batches, stock movements, or public/anonymous appointment booking.

## 5. Completed features

### Authentication and roles

- Supabase Auth is used for sign-up, login, password recovery/reset, refresh and logout.
- Backend `authMiddleware` validates the bearer token with Supabase Auth, loads the linked application profile, checks active status and normalizes/validates the database role.
- `authorizeRoles` validates allowed roles and checks the profile-derived role.
- Public registration hardcodes application role `patient`; the client does not choose a privileged role.
- Staff invitations are admin-only and reject unsupported roles.
- Auth routes have rate limits for registration, login, recovery, reset and refresh.
- Frontend session refresh and cleanup are implemented.

### Data access and domain flows

- Patient, doctor, appointment, admission, discharge, medical-record, billing, medicines, beds, department and settings modules have API routes/controllers.
- Patient scope derives the patient ID from the authenticated application's `users.user_id` link.
- Doctor identity is derived from the authenticated profile, and doctor/patient access helpers check eligible appointments for important workflows.
- Backend validation restricts many mutable fields and role-specific actions.
- Response/error handling generally avoids returning raw Supabase database errors to clients.

### Tests

The test files cover authentication, role authorization, patient/doctor ownership, appointment/admission/discharge workflows, medical-record access, dashboard/API contracts, staff onboarding, and reports UI/API.

## 6. Incomplete or unavailable features

1. **Prescriptions/pharmacy inventory:** no prescription, prescription-item, batch, or stock-movement API/controller exists. The page is intentionally a placeholder.
2. **Notifications:** no notification delivery/history/count API exists. The page is intentionally informational; no automatic missing-endpoint request is made.
3. **Revenue page:** page itself has no data integration, while the backend already has revenue and department-revenue endpoints. This is a stale/incomplete UI, not an absent backend API.
4. **Settings page:** backend CRUD exists, but current UI intentionally does not retrieve configuration and implements no settings CRUD.
5. **Public appointment booking:** current flow is for signed-in patient users only. If anonymous/public booking is a product requirement, the route and backend workflow are missing.
6. **Bed assignment during admission:** the backend has bed reads/status updates, but the admission form relies on manually entered bed IDs rather than a verified bed selector/assignment workflow.
7. **Payment provider integration:** the current billing endpoint records a payment as `completed` after staff/admin request validation. No external payment processor or settlement verification was found. Treat this as manual payment recording, not online payment processing.
8. **Database schema as code:** no canonical schema definition or migration establishing the application tables/constraints is present in the inspected SQL. This leaves schema drift and reproducibility unresolved.

## 7. Broken or misleading behavior

### Confirmed UI defects/limitations

- **Revenue page is disconnected:** `pages/revenue.html` explicitly reports that the revenue API is unavailable and contains no chart script. Existing `/api/reports/revenue-trend` and `/api/reports/department-revenue` are implemented and used by `assets/js/charts.js` on other surfaces.
- **Bed form text is stale:** admissions page states bed records are not available, but `/api/wards/:id/beds` and `/api/beds/:id/status` exist. The page still lacks a bed selector/assignment workflow.
- **Settings page is read-only placeholder:** it renders a message instead of loading settings; there are no controls for the existing API.
- **Notifications and prescriptions are nonfunctional modules by design:** their pages explain that the backend endpoints do not exist; no data is fabricated.

### Local test failure

The latest local command `npm test --prefix backend` completed with:

- 194 tests
- 193 passing
- 1 failing

Failure: `backend/test/report-api.test.js`, “revenue trend aggregates completed payments using integer cents”; expected `12.30`, received `62.30`.

The implementation at `backend/src/controllers/reportController.js` sends `.eq("payment_status", "completed")`. The test harness's mock query `then()` returns the full fixture and does not apply recorded `.eq()` filters; the fixture includes a pending `50.00` payment. The test also does not assert that the filter was recorded. This points to a stale/incomplete mock, not a confirmed production calculation defect, but the current suite is still red and should not be reported as passing until the test harness is corrected and rerun.

The supplied test report of 176 passed is not reproducible from this checked-out snapshot.

## 8. Security and authorization findings

### Positive controls in backend code

- Ordinary request clients use the publishable key plus caller bearer token; service-role use is confined to registration/staff onboarding and cleanup.
- Roles come from the linked application profile rather than browser-supplied role fields.
- Patient records and several doctor clinical workflows use server-side ownership/assignment checks.
- Patient users cannot create medical records or delete appointments through the defined routes.
- Payment routes expose no update/delete operation; invoice/payment reads have patient ownership filtering.
- Frontend rendering generally uses DOM `textContent` for server-derived values. The observed `innerHTML` uses are static templates or fixed local asset names, not direct interpolation of returned patient content.

### Database/RLS status

**Supplied metadata only; not live-verified here:** RLS is reportedly enabled on 22 public tables, FORCE RLS disabled, with only `users_select_own_profile` found. Under that state:

- The own-profile SELECT path can work if the existing table/column grants allow it.
- Other ordinary authenticated reads/writes are denied by RLS unless matching policies exist, even if Express authorizes them.
- Profile update is likely denied: the endpoint performs `UPDATE users`, but the supplied policy is SELECT-only.
- Patient, doctor, appointment, admission, discharge, medical-record, billing, laboratory, medicine, settings and report APIs may fail or return empty/permission errors.
- Registration and staff profile insert/cleanup require table privileges and generated-ID sequence privileges for `service_role`; BYPASSRLS does not grant table/sequence privileges.

No catalog result in the repository independently verifies the 22-table inventory, columns/types, constraints, grants, memberships, sequences or functions.

### Existing RLS proposal is not production-ready

`supabase/migrations/202607110001_curepulse_rls_proposal.sql` is labeled review-only and is not known to be applied. Source review found these compatibility/security gaps:

1. **Missing route-compatible patient SELECT for receptionist.** The proposal provides admin, doctor-assigned and patient-own patient reads, plus receptionist INSERT/UPDATE, but no receptionist SELECT. The existing patient routes permit receptionist list/detail and the controller reads patients.
2. **Doctor-directory role mismatch.** The doctor directory route permits every known application role; proposed `doctors_directory_select` only covers doctor and laboratory staff (admin is handled separately). Receptionist, patient, pharmacist, billing staff and department head directory calls would be denied.
3. **Patient appointment mutations omitted.** The backend permits a patient to cancel their own appointment by UPDATE, but the proposal has patient SELECT and INSERT only.
4. **Appointment deletes omitted for doctor/receptionist.** The backend route allows doctor, receptionist and admin delete, while the proposal has no doctor/receptionist DELETE policy.
5. **Assignment check omitted from doctor patient SELECT.** Proposed `patients_doctor_assigned_select` checks only for any matching appointment and does not filter eligible appointment status. This can expose a patient to a doctor on a cancelled/no-show-only relationship, contrary to current backend status checks.
6. **RLS check weaker than Express validation for direct REST writes.** The proposal's doctor appointment INSERT/UPDATE primarily constrains `doctor_id` to the current doctor; it does not enforce the same patient assignment/allowed-field/status rules as the controller. Doctor medical-record INSERT/UPDATE policies similarly constrain `doctor_id`, but do not require the eligible patient/appointment relationship enforced by Express. Since the API forwards the caller JWT, a direct PostgREST request uses the same `authenticated` role and can bypass Express-only checks if corresponding table grants are present.
7. **Lab-report doctor scope is weaker than backend scope.** The proposed doctor SELECT policy checks `doctor_id` but not the eligible appointment relationship; the current controller additionally filters reports through that relationship.
8. **Role alias mismatch.** Backend aliases include `billing_person`, `laboratory`, and `departmenthead`; the proposal helper does not map those same aliases. Accounts storing these database values may pass Express normalization but fail RLS role checks.
9. **More permission surface than current endpoints.** The proposal includes lab-report write policies and prescription/batch/stock policies without corresponding current backend write routes/features. These are not live exposures unless the proposal is applied and corresponding table privileges exist, but they should not be enabled without an approved workflow.
10. **Policies alone do not grant table access.** The proposal mostly creates functions/policies; it does not supply the operation-level table grants required by PostgreSQL. Applying it alone will not make denied operations work.

`security/review/rls_remediation_draft.sql` is also a draft, not a migration. It grants broad operation-level rights to `authenticated` on several tables and relies on RLS for row scope; it does not grant the profile UPDATE columns used by `/api/auth/profile` and contains no sequence grants for authenticated inserts. Its object list and column assumptions require live schema verification.

### Service-role migration

`supabase/migrations/202611280001_registration_service_role_grants.sql` is a narrow draft for registration. It grants specific users/patients columns and DELETE operations and resolves exact ID sequences before granting service-role USAGE. It does not fix authenticated application API grants/RLS and does not establish that the target live columns/defaults/sequences match. Its stated preflight checks column existence but not exact types, required defaults, or schema USAGE. Do not treat it as verified against the live database.

### Additional authorization caveats

- UI role gating is not security enforcement; the backend checks routes, and database RLS is still required for direct PostgREST access.
- Any operation-level grant to `authenticated` is shared by direct client requests and Express-forwarded user-token calls. Controller field validation cannot by itself constrain direct API access.
- Service-role and PUBLIC/inherited/default privileges must be checked as effective privileges. The existing metadata audit SQL is read-only; it is not evidence that its queries have been run.
- No live SECURITY DEFINER function inventory was available. The only reviewed SECURITY DEFINER functions are proposed helpers in the unapplied RLS draft; verify owner, search path, execute ACLs, schema exposure and row-security behavior before any use.

## 9. Database operations and schema gaps

The controllers use Supabase PostgREST operations against the tables in Section 4. Insert paths need corresponding sequence USAGE where IDs are serial/identity-backed. These include patient/doctor/department/appointment/admission/discharge/medical-record/medicine/invoice/invoice-item/payment and other table creates.

Actual primary keys, foreign keys, unique constraints, checks, nullability, types, generated expressions, sequence ownership, and cascade behavior cannot be confirmed from this repository. Do not infer their existence from controller names or SQL policy predicates.

No authoritative schema-definition migration (for example, `CREATE TABLE` definitions) was identified. One Supabase migration draft proposes a private schema, helper functions and RLS policies; the other proposes service-role grants. Both are review drafts, not proof of live state. No SQL was executed in this audit.

## 10. Deployment and runtime review

### Verified configuration

- Backend start/test scripts are `npm start` and `npm test` in `backend/package.json`.
- Server applies Helmet, CORS, JSON/urlencoded parsing, a health route and a JSON 404/error handler.
- Server binds to `0.0.0.0` and uses `PORT` or 5000.
- Frontend is documented as separately hosted static files; the server does not serve the frontend.
- README documents API-base configuration and Supabase Auth redirect allowlisting.
- No first-party CI workflow, Dockerfile, Compose file, hosting manifest, or Supabase local config was found in the inspected project inventory.

### Deployment blockers/risks

1. **Production CORS:** set `FRONTEND_URL` to every exact deployed frontend origin. If absent, production allowlist is empty, so browsers cannot call the API.
2. **API base:** if frontend/API are hosted on separate origins, inject `window.CUREPULSE_API_BASE_URL` or the supported meta tag before `app.js`; otherwise the client uses the frontend origin's `/api`.
3. **Supabase Auth redirects:** configure deployed site URL and reset-password allowlist. Incorrect redirect configuration breaks recovery.
4. **Database policies/grants:** deploy only after live metadata reconciliation and nonproduction auth/RLS tests; application tests do not test PostgreSQL.
5. **Rate limiting:** auth rate limiting uses the default in-memory limiter store. Multi-instance deployments need shared rate-limit state for consistent distributed limits. Proxy/IP behavior also needs validation in the target host.
6. **Static hosting security headers:** Helmet protects Express responses, not separately hosted HTML. Configure HTTPS and suitable static-host headers/CSP.
7. **No CI/release gate found:** test execution and database change review are not enforced by checked-in deployment automation.

## 11. Recommended remediation order (no changes made)

1. Export live Supabase metadata read-only: all public table columns/types/defaults, constraints, table/column/schema/sequence ACLs, role attributes/memberships, defaults, owners, RLS flags/policies, and function ACLs.
2. Confirm current migration history and whether either draft has ever been applied. Do not infer application from filenames.
3. In a disposable Supabase project, verify the `users` own-profile select and test the current registration/staff onboarding paths; capture exact permission errors.
4. Reconcile service-role profile INSERT/SELECT/DELETE and exact generated-ID sequence USAGE independently from authenticated role grants.
5. Design and test per-role RLS predicates against current controller tests, including receptionist patient SELECT, patient appointment cancellation, doctor/receptionist appointment delete, doctor assignment status, and relationships on direct clinical writes.
6. Resolve API-vs-direct-PostgREST trust boundary: use restrictive column grants/RPCs or fully equivalent database checks for sensitive fields. Do not assume Express validation protects direct API calls.
7. Apply only minimal table/column/sequence grants after policies and schema are approved; avoid `GRANT ALL`, broad sequence grants, and grants to `anon`.
8. Re-run role-specific integration tests against the disposable database, then rerun the Node suite. First fix or accurately model the `.eq()` filter in the failing revenue test harness.
9. Implement or explicitly defer the revenue, settings, notification, prescription, bed-assignment and payment-provider features; keep placeholder copy accurate.
10. Add deployment checks for required environment variables, exact production CORS origins, API base URL, HTTPS/Auth redirects, and test execution.

## 12. Manual verification checklist

Run `security/review/live_supabase_metadata_audit.sql` manually using a read-only database role. Do not run migration files during this audit. Verify:

- The actual public table inventory and whether the 22-table supplied count is correct.
- `users` and `patients` columns/types/defaults and their ID-generation mechanisms.
- All PK/FK/unique/check constraints and delete behavior.
- `users.auth_user_id` relationship to `auth.users.id`.
- RLS enabled/forced flags and every policy's roles, command, USING and WITH CHECK.
- Effective table and column privileges for `anon`, `authenticated`, `service_role`, and `postgres`, including PUBLIC and role memberships.
- Public/auth/private schema privileges.
- Exact sequence names and effective USAGE/SELECT/UPDATE privileges.
- Role attributes, including service-role BYPASSRLS; remember it does not imply table privileges.
- Function ownership, SECURITY DEFINER status, `search_path`, row-security setting and EXECUTE ACLs.
- Default privileges and table/sequence owners.

In a disposable project, test:

- Public registration creates only patient-role profiles and cleans up partial failures.
- Staff invite is admin-only and rejects patient/unknown roles.
- Each patient can access only their linked patient, appointment, clinical and billing rows.
- Doctors cannot access unrelated patients/reports/records, including direct PostgREST requests.
- Cancelled/no-show appointments do not grant access where the backend disallows them.
- Receptionist cannot access medical records, payment mutation, or admin-only delete actions.
- Billing staff cannot reassign invoice ownership or mutate/delete payments outside approved operations.
- Anonymous requests have no protected table access.
- All authorized API workflows operate with RLS enabled and exact grants.

## 13. Limitations

This report distinguishes local source evidence from previously supplied database metadata. It does not claim the live Supabase schema or permissions are verified. No credentials/secrets were intentionally inspected or displayed. No migration, SQL statement, or database change was executed, and no application code was changed.
