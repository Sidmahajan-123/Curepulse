# CurePulse Hospital Management System
# Complete Project Analysis and Audit Report

## Evidence and scope statement

This is a repository-based, read-only audit. Source files, tests, SQL drafts, and supplied audit summaries were reviewed; no live Supabase connection was made, no SQL was executed, and no environment-file contents or credentials were read. Draft migrations are not treated as applied database state.

The report distinguishes:

- **Verified in source:** directly supported by the checked-in application code.
- **Verified by local tests:** observed in the test run recorded below; tests use mocks and do not verify Supabase.
- **Supplied database metadata:** reported in the existing audit artifacts or prior user-provided exports; not freshly queried or independently verified live.
- **Unknown / not verified:** evidence is incomplete or conflicting.

No application, login, homepage, or database files were changed. This report is the only file created for the current request.

## 1. Executive Summary

CurePulse is a static HTML/CSS/vanilla JavaScript frontend backed by a Node.js/Express API that uses Supabase Auth and Postgres through `@supabase/supabase-js`. The repository contains substantial implementations for authentication, patient and staff workflows, appointments, admissions/discharges, clinical records, billing, and reports. The backend enforces role checks and applies patient/doctor relationship checks in several clinical workflows. Automated tests are extensive and passed in this review.

The project is **partially implemented and not verified for production readiness**. The principal release blocker is database uncertainty: Supabase schema, RLS, table/column/sequence privileges, role constraints, trigger behavior, and live compatibility were not verified in this review. Existing SQL changes are proposals only. Supplied audit artifacts describe RLS on 22 public tables with only a users self-read policy, but the underlying exports are incomplete and do not establish current live state.

Other material gaps include:

- The implemented registration path creates active patient accounts; it does not implement the proposed role-based, administrator-approved registration workflow.
- The backend currently recognizes eight roles; the proposed ninth role, `nurse`, is not implemented. `lab_technician` is also not a recognized backend role.
- The Department Head role has no verified department assignment mapping and receives general doctor/department directory data rather than department-scoped data.
- Prescriptions, notifications, and medicine inventory batches/stock movements have no backend APIs.
- The revenue page claims its API is unavailable even though revenue report endpoints exist.
- The settings page intentionally does not use existing settings APIs; the staff directory is unavailable; admission bed assignment is not integrated.
- Complete Query 2 column metadata, Query 3 constraints/foreign keys, and several effective privilege exports are still missing or incomplete.

### Overall status

**PARTIALLY COMPLETE — 56% estimated source-level project progress.** This estimate is a planning aid, not a measured percentage of code or a readiness certification. It considers the presence of frontend features, backend operations, API integration, validation/authorization, and tests, while withholding production-readiness credit for unverified database behavior.

## 2. Project Introduction

CurePulse is a hospital-management application organized around role-specific dashboards and operational pages. The frontend is served as static files; the API is a separate Express process. Application data access uses Supabase's PostgREST client, while Supabase Auth handles credentials, token issuance, invitations, recovery, and password updates.

The backend has no separate ORM or model layer. Controllers issue Supabase queries directly. The request middleware validates a bearer token, retrieves the linked `public.users` profile, checks active status and role, and creates a request-scoped Supabase client carrying the caller token for ordinary operations.

## 3. Project Objectives

The source implements hospital workflows for:

- Authentication, profile maintenance, and password recovery.
- Patient and doctor directories.
- Departments, appointments, admissions, discharges, wards, and bed status.
- Medical records and read-only laboratory data.
- Medicines, invoices, invoice items, payments, and report views.
- Admin-gated staff invitations and hospital settings APIs.

The proposed role architecture has nine roles: `patient`, `doctor`, `nurse`, `receptionist`, `pharmacist`, `laboratory_staff`, `billing_staff`, `department_head`, and `admin`. That architecture and a registration approval workflow are not fully represented in the current implementation; the role expansion and nurse access remain under review.

## 4. Technology Stack

| Technology | Evidence and purpose |
|---|---|
| HTML5 | 33 frontend pages; static document structure and forms. |
| CSS3 | Seven stylesheets for shared layout, authentication, dashboards, components, and responsive presentation. |
| Browser JavaScript | 24 first-party scripts; vanilla JavaScript modules use the shared `window.CurePulse` API/auth helpers. No frontend framework or bundler was identified. |
| Node.js | Backend runtime; package scripts run the server and Node's built-in test runner. |
| Express 5 | API routing, middleware, request parsing, health endpoint, and error handling. |
| Supabase Auth | User signup/sign-in, token verification, staff invitations, recovery, and password changes. |
| PostgreSQL / Supabase PostgREST | Application data access through `@supabase/supabase-js`; live schema and access are not verified here. |
| `helmet` | Backend security response headers. |
| `cors` | Configured browser-origin allowlist. |
| `express-rate-limit` | Rate limits for public authentication and token-refresh routes. |
| `dotenv` | Loads backend configuration when starting the API. Environment-file values were not inspected. |
| `node:test` and `node:assert` | Backend tests with mocked Supabase clients and frontend contract tests. |
| `nodemon` | Development server restart script. |

No TypeScript, ORM, frontend build tool, frontend package manifest, Docker configuration, or hosting manifest was identified in the inspected project structure.

## 5. System Architecture

```text
Static HTML/CSS/JavaScript
        |
        | HTTPS + bearer access token
        v
Express API
  - Helmet, CORS, JSON body limit
  - Auth token verification
  - public.users profile/status/role lookup
  - role and patient/doctor scope middleware
        |
        +-- caller-token Supabase client for ordinary requests
        |
        +-- service-role client for registration and staff provisioning
        v
Supabase Auth + Postgres/PostgREST
```

Ordinary operational controllers use the caller's token, so Express authorization does not replace database grants and RLS. Registration and staff invitation use a server-side service-role client. The service key is not embedded in frontend code, but this audit did not read any environment-file contents.

The request handler mounts 16 route modules. The source defines 75 API route operations, plus `/` and `/api/health`. The health route confirms that the Node process responds; it does not test database connectivity.

## 6. Complete Project Structure

The project inventory below excludes `node_modules`, the backend `.env` file, generated artifacts, and build outputs. The `.env.example` filename is listed, but its contents were not opened. **145 in-scope files were inventoried**: 72 frontend files, 62 backend files including the example-config filename, two root files, seven security-review files, and two migration drafts.

```text
.
├── .gitignore
├── README.md
├── Frontend
│   ├── index.html
│   ├── login.html
│   ├── public-appointment.html
│   ├── dashboards
│   │   ├── admin.html
│   │   ├── billing.html
│   │   ├── department-head.html
│   │   ├── doctor.html
│   │   ├── laboratory.html
│   │   ├── patient.html
│   │   ├── pharmacist.html
│   │   └── receptionist.html
│   ├── pages
│   │   ├── admissions.html
│   │   ├── appointments.html
│   │   ├── beds.html
│   │   ├── billing.html
│   │   ├── departments.html
│   │   ├── discharges.html
│   │   ├── doctors.html
│   │   ├── forgot-password.html
│   │   ├── lab-reports.html
│   │   ├── medical-history.html
│   │   ├── medicines.html
│   │   ├── notifications.html
│   │   ├── patients.html
│   │   ├── prescriptions.html
│   │   ├── profile.html
│   │   ├── register.html
│   │   ├── reports.html
│   │   ├── reset-password.html
│   │   ├── revenue.html
│   │   ├── settings.html
│   │   ├── staff.html
│   │   └── wards.html
│   └── assets
│       ├── css
│       │   ├── auth-pages.css
│       │   ├── auth.css
│       │   ├── components.css
│       │   ├── dashboard.css
│       │   ├── responsive.css
│       │   ├── style.css
│       │   └── workspace.css
│       ├── images
│       │   ├── healthcare-billing.svg
│       │   ├── healthcare-care-team.svg
│       │   ├── healthcare-consultation.svg
│       │   ├── healthcare-hospital.svg
│       │   ├── healthcare-laboratory.svg
│       │   ├── healthcare-pharmacy.svg
│       │   ├── healthcare-reception.svg
│       │   └── logo.jpeg
│       └── js
│           ├── admissions.js
│           ├── app.js
│           ├── appointments.js
│           ├── auth.js
│           ├── beds.js
│           ├── billing.js
│           ├── charts.js
│           ├── dashboard.js
│           ├── departments.js
│           ├── discharges.js
│           ├── doctors.js
│           ├── forgot-password.js
│           ├── medical-history.js
│           ├── medicines.js
│           ├── navigation.js
│           ├── patients.js
│           ├── profile.js
│           ├── register.js
│           ├── reports.js
│           ├── reset-password.js
│           ├── settings.js
│           ├── staff.js
│           ├── visuals.js
│           └── wards.js
├── backend
│   ├── .gitignore
│   ├── .env.example                 [contents not inspected]
│   ├── package.json
│   ├── package-lock.json
│   ├── src
│   │   ├── server.js
│   │   ├── config
│   │   │   └── supabase.js
│   │   ├── controllers
│   │   │   ├── admissionController.js
│   │   │   ├── appointmentController.js
│   │   │   ├── authController.js
│   │   │   ├── bedController.js
│   │   │   ├── billingController.js
│   │   │   ├── departmentController.js
│   │   │   ├── dischargeController.js
│   │   │   ├── doctorController.js
│   │   │   ├── laboratoryController.js
│   │   │   ├── medicalRecordController.js
│   │   │   ├── medicineController.js
│   │   │   ├── patientController.js
│   │   │   ├── reportController.js
│   │   │   ├── settingsController.js
│   │   │   ├── staffController.js
│   │   │   └── wardController.js
│   │   ├── middleware
│   │   │   ├── authMiddleware.js
│   │   │   ├── authRateLimit.js
│   │   │   ├── authorizeRoles.js
│   │   │   ├── patientScope.js
│   │   │   └── roles.js
│   │   ├── routes
│   │   │   ├── admissionRoutes.js
│   │   │   ├── appointmentRoutes.js
│   │   │   ├── authRoutes.js
│   │   │   ├── bedRoutes.js
│   │   │   ├── billingRoutes.js
│   │   │   ├── departmentRoutes.js
│   │   │   ├── dischargeRoutes.js
│   │   │   ├── doctorRoutes.js
│   │   │   ├── laboratoryRoutes.js
│   │   │   ├── medicalRecordRoutes.js
│   │   │   ├── medicineRoutes.js
│   │   │   ├── patientRoutes.js
│   │   │   ├── reportRoutes.js
│   │   │   ├── settingsRoutes.js
│   │   │   ├── staffRoutes.js
│   │   │   └── wardRoutes.js
│   │   └── services
│   │       └── doctorPatientAccess.js
│   └── test                         [18 files]
├── security
│   └── review
│       ├── full_application_audit_report.md
│       ├── live_supabase_metadata_audit.sql
│       ├── registration_approval_design.md
│       ├── rls_catalog_comparison_proposal.md
│       ├── rls_remediation_draft.sql
│       ├── rls_remediation_report.md
│       └── supabase_metadata_audit_and_role_test_plan.md
└── supabase
    └── migrations
        ├── 202607110001_curepulse_rls_proposal.sql
        └── 202611280001_registration_service_role_grants.sql
```

Backend tests:

`admission-ownership.test.js`, `appointment-ownership.test.js`, `auth-change-password.test.js`, `auth-rate-limit.test.js`, `auth-registration.test.js`, `authorization.test.js`, `dashboard-integration.test.js`, `discharge-ownership.test.js`, `frontend-auth.test.js`, `frontend-contract.test.js`, `hospital-workflow-integration.test.js`, `management-integration.test.js`, `medical-history-ui.test.js`, `medical-record-ownership.test.js`, `patient-data-access.test.js`, `report-api.test.js`, `reports-ui.test.js`, and `staff-onboarding.test.js`.

No separate models directory or canonical schema-creation migration was found. The two Supabase migration files are proposals, not evidence that the live database has those changes.

## 7. Module-Wise Implementation

Status definitions: **COMPLETE** means the reviewed scope is implemented and verified; **PARTIALLY COMPLETE** means meaningful code exists but a feature, integration, or verification gap remains; **NOT IMPLEMENTED** means no implementation was found; **BLOCKED** means the safe path depends on missing database evidence or approval; **NOT VERIFIED** means the repository cannot establish the behavior.

| Module | Frontend | Backend | API integration | Validation / authorization | Testing | Overall status |
|---|---|---|---|---|---|---|
| Login and authentication | Login, session storage, refresh, logout | Supabase Auth; profile/status/role checks | Implemented | Bearer verification, active profile, exact backend role checks | Auth and rate-limit tests | PARTIALLY COMPLETE; live Auth config unverified |
| Registration | Patient registration form | Patient-only Auth signup and profile creation | Implemented | Name/email/password/phone checks; submitted role is ignored | Registration tests | PARTIALLY COMPLETE; approval workflow not implemented |
| Admin dashboard | Metrics, summary, recent records and charts | Existing admin-readable endpoints | Implemented | Admin dashboard gate; individual APIs authorize | Dashboard/API tests | PARTIALLY COMPLETE; database access unverified |
| Patient management | Directory, detail, patient self-profile, forms | List/detail/create/update/delete | Implemented | Patient ownership; doctor appointment scope; receptionist/admin limits | Patient access and UI tests | PARTIALLY COMPLETE |
| Doctor management | Directory and admin forms | List/detail/create/update | Implemented | Admin writes; directory reads for recognized roles | Management tests | PARTIALLY COMPLETE |
| Department management | Directory and admin CRUD forms | List/detail/create/update/delete | Implemented | Admin writes; recognized roles can read | Management tests | PARTIALLY COMPLETE; Department Head scope absent |
| Appointments | List, booking, search, filters, role-specific actions | List/detail/create/update/delete | Implemented | Patient scope; doctor identity/assignment checks; role and field validation | Ownership and integration tests | PARTIALLY COMPLETE |
| Admissions | Forms, details, search, status updates | List/detail/create/update | Implemented | Doctor assignment and status/field restrictions; receptionist/admin rules | Ownership/workflow tests | PARTIALLY COMPLETE; bed assignment is manual |
| Discharges | Forms, details, search, admin delete | List/detail/create/update/delete | Implemented | Doctor admission/appointment relationship; delete admin-only | Ownership/workflow tests | PARTIALLY COMPLETE |
| Laboratory | Reports and test views | Read-only test/report endpoints | Implemented | Patient and doctor scope; laboratory staff reads all reports | Clinical access tests | PARTIALLY COMPLETE; lab workflow/assignment and writes absent |
| Pharmacy | Medicine catalog and CRUD | Medicine list/detail/create/update/delete | Implemented for catalog | Pharmacist/admin; delete admin-only | Management/dashboard tests | PARTIALLY COMPLETE; prescriptions and stock workflows absent |
| Billing | Invoices, items, payments, forms | Invoice/item CRUD; payment list/detail/create | Implemented | Patient own-invoice scope; billing/admin mutation gates | Billing/controller tests | PARTIALLY COMPLETE; no payment-provider settlement |
| Medical records | Patient history and doctor/admin forms | List/detail/create/update/delete | Implemented | Patient own rows; doctor linked profile and eligible appointment; delete admin-only | Ownership/access tests | PARTIALLY COMPLETE |
| Reports | Filter, search, print, CSV export | Four aggregate reports plus role-scoped list APIs | Partially implemented | Admin/billing endpoints; Department Head gets general directories only | API/UI tests | PARTIALLY COMPLETE; revenue page is stale |
| Staff management | Admin invitation form; no directory | Admin invitation and profile provisioning | Implemented for invitation only | Backend role validation and cleanup; invite starts profile as active | Staff tests | PARTIALLY COMPLETE; no directory or nurse onboarding |
| Settings | Informational, deliberately does not load values | Admin CRUD on `hospital_settings` | Not integrated | Backend admin-only; frontend avoids retrieving unclassified configuration | No workflow test proving UI CRUD | PARTIALLY COMPLETE |
| Forgot password | Recovery request form | Supabase recovery email; generic response | Implemented | Rate-limited; non-enumerating success text | Frontend/auth tests | PARTIALLY COMPLETE; provider redirect config unverified |
| Reset password | Recovery-token form | Supabase recovery session and password update | Implemented | Token/session and minimum password length checked | Frontend/auth tests | PARTIALLY COMPLETE; account-state behavior for future approval workflow unverified |

### Module findings

- **Login:** the backend signs in with Supabase Auth, loads the linked profile, and returns a session only if the profile is active and its normalized role is recognized. Frontend role selection is not authoritative.
- **Registration:** public signup always creates an active `patient` profile and linked patient record. It does not store a pending request, collect role-specific credentials/documents, or wait for admin approval.
- **Patient/doctor access:** patient identity is derived from the authenticated profile. Doctor identity is derived from the linked doctor row; doctor access to patient/clinical records is checked against appointments in eligible statuses.
- **Laboratory:** laboratory staff can list all laboratory reports in the current controller, while patient/doctor queries are scoped. No technician assignment or write workflow is present.
- **Pharmacy:** only medicine catalog operations exist. The prescriptions page explicitly says it is not connected; no prescriptions, batches, or stock-movement controller/routes were found.
- **Billing:** payment creation records a payment in the database; no external payment gateway or settlement confirmation was found. The billing controller includes compensation deletes on some failed multi-step operations; exact database permissions must account for those operations without exposing them as unrestricted direct API capability.
- **Reports:** the report page offers Department Heads doctor and department list reports, not department-scoped data. The revenue page's unavailable-API message is stale: the backend exposes revenue-trend and department-revenue routes.
- **Settings:** backend CRUD exists, but frontend settings code intentionally avoids retrieving values until approved keys and sensitivity are defined.
- **Registration approval and nurse access:** neither is implemented. The review-only registration design file is not a migration or a runtime feature.

## 8. Backend and API Analysis

### Route inventory

There are **16 route files**, **16 controller files**, **five middleware files**, and **75 route operations**. `server.js` also defines the unauthenticated root status and `/api/health`.

| Mounted path | Methods and endpoint shapes | Access summary |
|---|---|---|
| `/api/auth` | `POST /register`, `/login`, `/forgot-password`, `/reset-password`, `/refresh`, `/change-password`, `/logout`; `GET /profile`; `PUT /profile` | Public signup/login/recovery/reset/refresh with rate limits; profile/password/logout require authentication. |
| `/api/patients` | `GET /me`, `/`, `/:id`; `POST /`; `PUT /:id`; `DELETE /:id` | Patient self scope; list/detail for admin/receptionist/doctor; writes split by role; delete admin-only. |
| `/api/doctors` | `GET /`, `/:id`; `POST /`; `PUT /:id` | Recognized roles read directory; admin writes. |
| `/api/departments` | `GET /`, `/:id`; `POST /`; `PUT /:id`; `DELETE /:id` | Recognized roles read; admin writes. |
| `/api/appointments` | `GET /`, `/:id`; `POST /`; `PUT /:id`; `DELETE /:id` | Patient/doctor/receptionist/admin with patient/doctor scope; delete excludes patient. |
| `/api/admissions` | `GET /`, `/:id`; `POST /`; `PUT /:id` | Receptionist/doctor/admin; doctor linked-assignment checks. |
| `/api/discharges` | `GET /`, `/:id`; `POST /`; `PUT /:id`; `DELETE /:id` | Receptionist/doctor/admin; delete admin-only. |
| `/api/wards` | `GET /`; `GET /:wardId/beds` | Receptionist/admin. |
| `/api/beds` | `PUT /:id/status` | Receptionist/admin. |
| `/api/medical-records` | `GET /`, `/:id`; `POST /`; `PUT /:id`; `DELETE /:id` | Patient/doctor/admin reads with scope; doctor/admin writes; delete admin-only. |
| `/api/medicines` | `GET /`, `/:id`; `POST /`; `PUT /:id`; `DELETE /:id` | Pharmacist/admin; delete admin-only. |
| `/api/laboratory` | `GET /tests`, `/reports` | Laboratory staff/doctor/admin tests; lab reports also patient-scoped. |
| `/api/billing` | `GET /invoices`, `/invoices/:id`, `/invoices/:id/items`, `/payments`, `/payments/:id`; `POST /invoices`, `/invoices/:id/items`, `/payments`; `PUT /invoices/:id`, `/items/:itemId`; `DELETE /invoices/:id`, `/items/:itemId` | Patient read scope; billing staff/admin invoice operations; invoice delete admin-only; no payment update/delete route. |
| `/api/settings` | `GET /`, `GET /:key`; `POST /`; `PUT /:key`; `DELETE /:key` | Admin-only. |
| `/api/staff` | `POST /` | Admin-only staff invitation. |
| `/api/reports` | `GET /revenue-trend`, `/department-revenue`, `/patient-statistics`, `/appointment-statistics` | Admin/billing revenue reports; patient and appointment statistics admin-only. |

No route/controller was found for prescriptions, notifications, audit logs, medicine batches, stock movements, or anonymous appointment booking. Some of these tables appear in supplied metadata/drafts, but code references and drafts do not prove that the database supports them.

### Validation and error handling

- Controllers validate many IDs, required values, dates, status transitions, allowed update fields, and monetary inputs.
- Patient/doctor identities are generally derived from the authenticated profile rather than trusted from request fields.
- The server uses Helmet, a 1 MB JSON body limit, a CORS allowlist, a 404 response, and a global error handler that uses a generic message for 5xx responses.
- Most controller failures return structured JSON with `success: false`; Supabase errors are logged server-side. Some endpoint-specific errors may still use provider/status messages and should be reviewed for consistent public error detail.
- Auth rate limits are process-local by default. A multi-instance deployment should use a shared limiter store and correctly configure proxy IP handling.

### Frontend/API gaps and inconsistencies

1. `pages/revenue.html` says revenue APIs are unavailable and provides no data module, although `/api/reports/revenue-trend` and `/api/reports/department-revenue` exist.
2. `pages/settings.html` has no settings CRUD integration despite the admin API; current code intentionally avoids exposing unclassified values.
3. Staff page implements invitation only; the staff directory is explicitly unavailable.
4. Admission UI accepts a manually entered bed ID instead of an integrated bed-selection/assignment workflow.
5. Prescriptions and notifications pages are explanatory placeholders without API calls.
6. `CP.API.NOTIFICATIONS` is defined in the shared frontend API map, but the backend has no matching route. The page currently does not issue a request to it.
7. Department Head report choices return general doctor/department directory lists; no verified department assignment or scoped report API exists.
8. The README contains an older “current implementation limits” list that says some features lack APIs, including staff and reports, while the current source has staff and reports route/controller implementations. Documentation should be refreshed after the implementation state is agreed.
9. Automated local-reference scanning did not finish in the available command environment. Broken local links are therefore **not verified absent**.

## 9. Authentication and Authorization Analysis

### Verified authentication flow

1. Public registration validates input, creates a Supabase Auth user, then uses a service-role client to insert an active `users` row with role `patient` and a linked `patients` row. It attempts scoped cleanup if either profile insert fails.
2. Login calls Supabase Auth, then loads `public.users` by `auth_user_id`. The backend rejects missing, inactive, or unknown-role profiles and does not return the Auth session on those error paths.
3. Protected requests validate the bearer token through Supabase Auth, load `user_id`, `auth_user_id`, `role`, and `status` using a caller-token Supabase client, then require active status and a recognized role.
4. `authorizeRoles` normalizes allowed roles and checks the profile-derived role. Client-supplied role values do not authorize a request.
5. Patient scope maps the authenticated application `user_id` to a patient record. Doctor scope maps the authenticated application profile to a doctor record and checks eligible appointment relationships in relevant workflows.
6. Password recovery returns a generic “if an account exists” response. Reset uses a recovery session to update the Supabase Auth password; it does not change application profile status.
7. Password changes reauthenticate with the current password before calling Supabase Auth to update the password.
8. “Remember me” stores tokens in local storage; otherwise the frontend uses session storage. This preserves current behavior but means XSS prevention and HTTPS are important.

### Current recognized backend roles and aliases

| Role / alias | Current status |
|---|---|
| `admin` | Recognized; admin-only operations exist. |
| `doctor` | Recognized; clinical access is scoped in several controllers. |
| `patient` | Recognized; self-scope middleware is used. |
| `receptionist` | Recognized; operational patient/appointment/admission/discharge/ward workflows. |
| `pharmacist` | Recognized; medicines catalog only. |
| `laboratory_staff` | Recognized; tests/reports read workflows. |
| `billing_staff` | Recognized; invoice/payment/report workflows. |
| `department_head` | Recognized; no verified department mapping or scoped data authorization. |
| `nurse` | **Not recognized** by the current role helper; no nurse-specific route/dashboard access. |
| `billing`, `billing_person` | Normalize to `billing_staff`. |
| `lab_staff`, `laboratory` | Normalize to `laboratory_staff`. |
| `departmenthead` | Normalizes to `department_head`. |
| `lab_technician` | Not a current alias or recognized backend role. |

The currently implemented eight-role set is not the proposed nine-role set. Do not silently convert stored database role values; the supplied role constraint metadata also conflicts with the current backend values (see Section 10).

### Role permission matrix (current source-level behavior)

This is a summary of Express routes, not a recommendation to grant direct database privileges.

| Role | Current route-level access | Important limitation / risk |
|---|---|---|
| `admin` | Broad administrative access to supported patient, doctor, department, appointment, admission/discharge, medical-record, medicine, billing, settings, staff, and report routes. | Database/RLS behavior remains unverified. Admin invitation accepts several staff roles and admin itself. |
| `patient` | Own patient profile and scoped appointments, medical records, lab reports, invoices, invoice items, and payments. | Must remain paired with database row policies; backend scoping does not protect direct PostgREST calls by itself. |
| `doctor` | Assigned patient/appointment/clinical workflows; doctor directory, admissions/discharges, medical records, lab reports. | Assignment/status predicates are in application code; equivalent RLS scope is not verified. |
| `receptionist` | Operational patient, appointment, admission/discharge, ward and bed workflows. | No medical-record route access; supplied database policies do not demonstrate the same boundaries. |
| `pharmacist` | Medicine catalog read/create/update; no delete. | No prescription, batch, or stock movement APIs. |
| `laboratory_staff` | Laboratory tests and reports. | Current report controller returns all lab reports to this role; no technician assignment filter is evidenced. |
| `billing_staff` | Invoice/item/payment workflows and revenue reports. | No payment update/delete endpoint; report page retrieves data from role-authorized list APIs. |
| `department_head` | General doctor and department directory; report UI offers those two categories. | No user-to-department mapping; directory is not department-scoped; no nurse/department-head privilege matrix is implemented. |
| `nurse` | No current route role or dashboard access. | Keep disabled until an explicit least-privilege permission matrix and database alignment are approved. |

### Registration, account status, and recovery risks

- No registration approval queue, pending/rejected status workflow, approval API, rejection reason, document review, or approval audit history exists.
- Public registration hardcodes `patient` and sets profile status to `active`; staff invitation is a separate admin-only active-account workflow.
- The future approval design must ensure pending applicants cannot obtain usable application access and that password recovery cannot change an account's authorization state.
- The backend status check protects Express routes, but direct Supabase Auth token issuance and direct PostgREST behavior depend on Auth configuration, table grants, and RLS. Those behaviors were not tested live.
- An existing metadata summary reports a `handle_new_auth_user` `SECURITY DEFINER` function with `search_path=public` and PUBLIC execute rights. The function body and trigger attachment were not supplied/verified. If it inserts `public.users` on Auth signup, it may conflict with the current manual `users` insert and create duplicates or registration failures. Resolve this before implementing approval or provisioning changes.

## 10. Database and Security Review

### Evidence status

No database connection was made and no SQL was executed. Database findings below are explicitly **supplied metadata/report claims**, not fresh live verification. Raw catalog output is incomplete; multiple audit artifacts identify missing evidence for Query 2 (columns), Query 3 (constraints/FKs), Query 8 (effective table privileges), Query 9 (column privileges), Query 14 (role memberships), Query 15 (default privileges), and Query 21 (direct ACL entries). Effective sequence evidence and trigger details also remain incomplete.

### Supplied public table inventory

The supplied metadata summary lists these 22 tables:

`admissions`, `appointments`, `audit_logs`, `beds`, `departments`, `discharges`, `doctors`, `hospital_settings`, `invoice_items`, `invoices`, `lab_reports`, `lab_tests`, `medical_records`, `medicine_batches`, `medicines`, `patients`, `payments`, `prescription_items`, `prescriptions`, `stock_movements`, `users`, and `wards`.

These are not treated as independently confirmed current tables. The backend directly references a subset; the additional inventory tables do not have corresponding reviewed backend APIs.

### Columns, IDs, and constraints

- Complete Query 2 column/type/default/identity output is still missing. Do not infer database types or ID defaults from JavaScript field names.
- The latest supplied Query 2 evidence confirms `medicine_batches` has seven columns and that `purchase_price` is `numeric(10,2)`, nullable, default `NULL`; an earlier supplied row identifies `quantity` as ordinal 6, integer, non-null, default `0`. Query 2 remains incomplete.
- The registration controller inserts into `users` without a `user_id` and into `patients` without a `patient_id`; staff provisioning inserts into `users` without a `user_id`. If those columns use sequence-backed defaults, corresponding service-role sequence privileges are required. The exact defaults and sequences are not verified.
- Supplied constraint summaries report links including patients/doctors to users, doctors to departments, appointments to patients/doctors/departments, admissions to patients/doctors/beds, discharges to admissions, beds to wards, records/reports to clinical entities, and invoice/payment relations. Raw, complete Query 3 output is missing; treat all FK enforcement and delete behavior as unverified.
- The supplied report artifacts conflict about whether `users.auth_user_id` has a foreign key to `auth.users.id`: one artifact lists it, while another says its presence was not established by the available FK output. This remains unresolved.
- No verified Department Head-to-department relationship is established. `doctors.department_id` and other department fields do not prove a user-level Department Head assignment.
- Supplied role-constraint metadata reports allowed values including `nurse` and `lab_technician` but not `laboratory_staff` or `department_head`. If accurate, current staff provisioning for `laboratory_staff` and `department_head` can fail at the database constraint even though the backend recognizes those roles. Confirm the constraint and stored values before any role change.

### RLS audit: all supplied tables

The supplied audit summary reports RLS enabled and FORCE RLS disabled on all 22 listed public tables, with only `users_select_own_profile` returned (`authenticated SELECT`, `USING auth.uid() = auth_user_id`). The complete current policy export was not independently verified. Under that reported state, other tables have no matching policy and ordinary access is default-denied even if table grants exist.

| Public table | RLS / FORCE (supplied report) | Supplied policy finding |
|---|---|---|
| `admissions` | Enabled / not forced | No policy reported |
| `appointments` | Enabled / not forced | No policy reported |
| `audit_logs` | Enabled / not forced | No policy reported |
| `beds` | Enabled / not forced | No policy reported |
| `departments` | Enabled / not forced | No policy reported |
| `discharges` | Enabled / not forced | No policy reported |
| `doctors` | Enabled / not forced | No policy reported |
| `hospital_settings` | Enabled / not forced | No policy reported |
| `invoice_items` | Enabled / not forced | No policy reported |
| `invoices` | Enabled / not forced | No policy reported |
| `lab_reports` | Enabled / not forced | No policy reported |
| `lab_tests` | Enabled / not forced | No policy reported |
| `medical_records` | Enabled / not forced | No policy reported |
| `medicine_batches` | Enabled / not forced | No policy reported |
| `medicines` | Enabled / not forced | No policy reported |
| `patients` | Enabled / not forced | No policy reported |
| `payments` | Enabled / not forced | No policy reported |
| `prescription_items` | Enabled / not forced | No policy reported |
| `prescriptions` | Enabled / not forced | No policy reported |
| `stock_movements` | Enabled / not forced | No policy reported |
| `users` | Enabled / not forced | `users_select_own_profile` only |
| `wards` | Enabled / not forced | No policy reported |

If accurate, default-deny behavior can block nearly all ordinary API reads/writes beyond the users self-profile path. Grants alone cannot make rows visible through RLS. FORCE RLS was not proposed as a default remedy and must not be changed without separate review.

### Effective privileges and sequences

The available supplied excerpts describe:

- `anon`: no ordinary table SELECT/INSERT/UPDATE/DELETE in the reported effective summary.
- `authenticated`: SELECT on `users`, CRUD on `patients`, and no CRUD on other reported tables.
- `service_role`: no effective CRUD on the listed tables in the reported summary.
- `postgres`: reported as table owner in a catalog summary; ownership-related behavior is not a substitute for application-role grants.
- Column-level privileges, membership inheritance, default ACL ownership, and direct ACL provenance are incomplete or missing.
- A prior excerpt reports unexpected `TRUNCATE`, `REFERENCES`, and `TRIGGER` privileges for API roles on some tables and broad default privileges (including `MAINTAIN`) for future objects. Exact rows and effective-query reconciliation are missing; treat this as a high-priority privilege review item, not as a verified current grant set.
- The effective sequence output is incomplete. A supplied summary reports no effective sequence rights for API roles on listed public sequences. Exact sequence names, `nextval()` defaults, inherited rights, owners, and effective grants remain unverified.
- A reported `handle_new_auth_user` function is SECURITY DEFINER, owned by `postgres`, has `search_path=public`, and is executable by PUBLIC. The body and trigger attachment are not verified. This is a material review item because a SECURITY DEFINER function needs a safe fixed search path and tightly reviewed execution/trigger exposure.

Do not assume `BYPASSRLS` supplies ordinary table privileges. Do not infer live permissions from the SQL drafts.

### Migration and database-file inventory

| File | Repository status | Scope |
|---|---|---|
| `supabase/migrations/202607110001_curepulse_rls_proposal.sql` | Draft only; not executed | Proposed helper functions and RLS policies; not proof of current schema/policy state. |
| `supabase/migrations/202611280001_registration_service_role_grants.sql` | Draft only; not executed | Proposed narrow service-role column/table grants and sequence USAGE for registration/provisioning. It does not add anon/authenticated grants, use broad `GRANT ALL`, alter columns/tables, or change RLS policies. |
| `security/review/rls_remediation_draft.sql` | Review draft only | Contains broader table grants, helper functions, and policy proposals; it is not an applied migration and must not be treated as approved executable SQL. |
| `security/review/live_supabase_metadata_audit.sql` | Query definitions only | Read-only metadata queries; not executed during this review. |

No schema-creation migration establishing the application tables was identified. Do not run any draft until all missing catalog evidence is reconciled, the proposed changes are reviewed, and separate approval is obtained.

### Backend-to-database operation and privilege mapping

| Backend workflow | Supabase client | Database operations visible in source | Permission/evidence dependency |
|---|---|---|---|
| Public registration | Supabase Auth publishable client plus service-role data client | Auth signup; `users` INSERT/SELECT-return; `patients` INSERT/SELECT-return; on failure, linked `patients`/`users` DELETE and Auth-user delete | Requires exact table/column grants, RLS bypass behavior, constraints, and any generated-ID sequence rights; Auth trigger conflict unresolved. |
| Staff invitation | Service-role client after admin route authorization | Auth invite; `users` INSERT; on failure, profile and Auth-user cleanup DELETE | Depends on role constraint and user ID default/sequence; service role is not used for ordinary requests. |
| Login/profile/password | Auth client or caller-token client | Auth sign-in/recovery/reset/refresh; profile SELECT; profile `full_name`/`phone` UPDATE; Auth password updates | Profile policy/grants and Auth redirect/provider settings unverified. |
| Patient/doctor/directory | Caller-token client | SELECT plus route-supported INSERT/UPDATE/DELETE on patient, doctor, department tables; linked user/profile SELECT | Requires row policies and linked-profile visibility; doctor patient reads are appointment-scoped in controllers. |
| Appointments/admissions/discharges | Caller-token client | SELECT/INSERT/UPDATE/DELETE as exposed by routes | Requires exact table grants, sequences for inserts, RLS matching patient/doctor relationship and allowed operations. |
| Wards/beds | Caller-token client | Ward/bed SELECT; bed status UPDATE | Requires receptionist/admin access policies and table privileges. |
| Medical/laboratory | Caller-token client | Medical-record SELECT/INSERT/UPDATE/DELETE; lab-test/report SELECT | Doctor/patient checks exist in controllers; laboratory staff report reads are not assignment-filtered. |
| Pharmacy | Caller-token client | Medicine catalog SELECT/INSERT/UPDATE/DELETE (route deletion admin-only) | No API evidence for batches, prescriptions, or stock movements. |
| Billing | Caller-token client | Invoice/item/payment SELECT and writes; invoice/item deletes on exposed operations; compensation cleanup may issue deletes | Patient scope and billing role policies required; transactional cleanup and direct-PostgREST implications need review. |
| Settings/reports | Caller-token client | Admin settings CRUD; reports SELECT across billing/clinical/department tables as needed | Settings page does not currently use the API; report role policies and cross-table dependencies need verification. |

The exact table columns used by each query are not a substitute for Query 2. The exact database-generated ID mechanism is also unresolved.

### Security risks and compatibility conflicts

1. **RLS/grant compatibility:** if the supplied no-policy/no-grant findings are accurate, many authenticated routes and service-role provisioning paths will fail. No live route was tested.
2. **Auth trigger/manual profile duplication:** current signup manually inserts a `users` row; a reported Auth trigger may also insert one. Trigger body and attachment must be confirmed.
3. **Role constraint mismatch:** the supplied users role check conflicts with backend-recognized values for `laboratory_staff` and `department_head`, and includes legacy values not accepted by backend roles.
4. **Department Head data scope:** no user-to-department assignment is verified; current doctor/department directory APIs are broad for recognized roles.
5. **Laboratory data scope:** the laboratory staff list operation returns all laboratory reports in the controller, with no technician-to-report relationship filter.
6. **Clinical direct API boundary:** Express filters/validates ownership and mutable fields, but caller-token direct PostgREST requests rely on matching grants and RLS. Policies must not inadvertently grant broader changes than the API.
7. **Service-role privilege and sequences:** registration/staff cleanup requires appropriate table rights; generated IDs may require exact sequence usage. Missing privileges can cause partial provisioning.
8. **Billing compensation operations:** cleanup DELETE operations can force extra direct caller permissions if implemented with the caller token. A transactional/server-side cleanup boundary is safer than broadening user-facing deletes.
9. **Privileged defaults:** supplied ACL excerpts report unexpected broad table/default rights. Exact privilege rows are required before remediation; do not revoke or grant based on excerpts.
10. **Pending/rejected account states:** not implemented. Existing active-status middleware is useful for Express routes but does not itself control direct Supabase Auth token issuance or future approval behavior.
11. **SECURITY DEFINER trigger function:** reported `search_path=public` and PUBLIC execute are unverified but warrant body/owner/trigger review.
12. **No live compatibility evidence:** the passing tests mock Supabase and cannot confirm the schema, constraints, RLS, ACLs, Auth trigger, or sequence behavior.

## 11. Frontend UI/UX Review

### Implemented patterns

- Shared sidebar/navigation, dashboard layout, common API/auth helpers, forms, tables, dialogs/panels, and status messages are present.
- Responsive stylesheet and dashboard tests include tablet/phone breakpoint coverage at the source/style level.
- Many modules display loading/error/empty states, disable submit buttons during requests, and use `role=status` / `aria-live` messaging.
- Forms use native HTML constraints plus JavaScript validation.
- Several pages use SVG illustrations and a logo; no bundled icon framework was identified. Emoji are used for many navigation and status icons.

### Limitations

- No browser session, screenshot, manual keyboard walkthrough, screen-reader test, CSS validator, or browser console inspection was performed.
- Automated local file-reference scanning stalled and was stopped; broken links/images have not been ruled out.
- The revenue page's unavailable-API copy conflicts with actual report routes.
- Settings, staff directory, prescriptions, and notifications are intentionally partial or unavailable.
- Admission form's manually supplied bed ID is less usable and more error-prone than an integrated selector.
- Department Head report categories expose general doctor/department API results; no department-specific UI/API scope exists.
- Token persistence in local storage when “Remember me” is selected increases the importance of effective XSS controls and HTTPS.

The protected login page, its CSS/JavaScript, and homepage were not modified.

## 12. Testing and Quality Assurance

### Executed in this review

| Check | Result |
|---|---|
| `npm test --prefix backend` | **Passed: 195 tests, 0 failed, 0 skipped, 0 cancelled.** Uses mocked clients; no live database connection. |
| `node --check` over frontend asset scripts | **Passed: 24 JavaScript files checked, 0 syntax failures.** |
| HTML/CSS local-reference scan | **Not completed.** The scan did not produce results and was stopped; no pass/fail conclusion. |

### Not executed / not available

- No Supabase integration tests, SQL, migrations, live database checks, production account tests, or real-patient-data tests.
- No browser-based UI/console test, Playwright run, visual responsiveness review, accessibility audit, CSS syntax check, or deployment smoke test.
- No production Auth redirect/email confirmation verification.
- No evidence that migrations have been applied.

The current test result supersedes older result summaries in repository audit documents for this run. Mock tests do not establish live API/database success.

## 13. Current Project Progress

| Module | Frontend | Backend | API Integration | Testing | Overall Status |
|---|---|---|---|---|---|
| Login/authentication | Implemented | Implemented | Implemented | Auth mocks pass | PARTIALLY COMPLETE |
| Registration | Patient-only form | Patient-only signup | Implemented | Registration mocks pass | PARTIALLY COMPLETE |
| Admin dashboard | Implemented | Existing APIs | Implemented | Dashboard tests pass | PARTIALLY COMPLETE |
| Patients | Implemented | CRUD/self endpoints | Implemented | Scope tests pass | PARTIALLY COMPLETE |
| Doctors | Implemented | Directory/create/update | Implemented | Management tests pass | PARTIALLY COMPLETE |
| Departments | Implemented | CRUD | Implemented | Management tests pass | PARTIALLY COMPLETE |
| Appointments | Implemented | CRUD | Implemented | Ownership tests pass | PARTIALLY COMPLETE |
| Admissions | Implemented | Read/create/update | Implemented | Workflow tests pass | PARTIALLY COMPLETE |
| Discharges | Implemented | CRUD | Implemented | Ownership tests pass | PARTIALLY COMPLETE |
| Laboratory | Partial/read views | Read APIs | Implemented | Scope tests pass | PARTIALLY COMPLETE |
| Pharmacy | Catalog only | Medicine CRUD | Implemented | Partial tests | PARTIALLY COMPLETE |
| Billing | Invoice/payment UI | Invoice/item/payment routes | Implemented | Controller tests pass | PARTIALLY COMPLETE |
| Medical records | History/forms | CRUD | Implemented | Scope tests pass | PARTIALLY COMPLETE |
| Reports | List reports/export; revenue placeholder | Four aggregate endpoints | Partial | API/UI tests pass | PARTIALLY COMPLETE |
| Staff | Invitation only | Admin invitation | Implemented | Staff tests pass | PARTIALLY COMPLETE |
| Settings | No live settings UI | Admin CRUD | Not integrated | No complete UI workflow test | PARTIALLY COMPLETE |
| Forgot password | Implemented | Recovery endpoint | Implemented | Mock tests pass | PARTIALLY COMPLETE |
| Reset password | Implemented | Auth password update | Implemented | Mock tests pass | PARTIALLY COMPLETE |

### Estimate method

The **56%** estimate treats the 18 requested modules equally and scores the visible frontend, backend, API integration, and test evidence on a coarse 0–1 scale. Partial or absent workflows receive partial/no credit; unverified live database behavior receives no production-verification credit. It is not a code-line metric, does not claim database readiness, and is intentionally conservative because all runtime database behavior remains unverified.

## 14. Problems Identified

### Critical / release-blocking

- Current live RLS, grants, sequences, role constraints, and trigger state are unknown.
- Incomplete/contradictory catalog exports prevent a trustworthy migration compatibility conclusion.
- Registration approval is absent; public patient registration currently activates accounts immediately.
- The database role-constraint values reported in supplied evidence conflict with current application role values.
- Service-role and sequence privileges needed by registration/staff provisioning are not verified.

### High priority

- Resolve the Auth trigger versus manual profile insertion behavior before more signup/provisioning work.
- Define and verify department assignment before exposing Department Head-specific data.
- Review broad laboratory-report visibility and direct PostgREST access against least privilege.
- Reconcile route-level controller scope with RLS and table/column grants, including billing cleanup operations.
- Confirm production `FRONTEND_URL`, password reset redirect, HTTPS, and Supabase Auth allowlist.

### Medium priority

- Connect or correct the revenue page.
- Provide a reviewed settings management interface or keep the feature clearly unavailable.
- Build a safe staff directory if required.
- Integrate bed selection/assignment into admission workflows.
- Decide whether to implement prescription, notification, and pharmacy-stock workflows.
- Refresh stale README implementation notes.
- Complete local-reference, browser, accessibility, and responsive validation.

## 15. Pending Development Roadmap

| Priority | Task | Related files / areas | Dependencies | Complexity | Acceptance criteria |
|---|---|---|---|---|---|
| P0 | Obtain complete, same-environment database metadata and resolve contradictions | `security/review/live_supabase_metadata_audit.sql`; audit reports | Authorized export from the correct Supabase environment | M | Complete Query 2/3/8/9/14/15/21 and sequence/trigger evidence is labeled, timestamped, and reconciled; no secrets included. |
| P0 | Verify role constraint, stored role distribution, generated IDs, and registration FK/trigger behavior | `users`, `patients`, Auth trigger; `authController.js`, `staffController.js` | Complete catalog evidence and approved non-production test environment | L | Canonical values/defaults/trigger path are confirmed; signup and cleanup pass in disposable environment without duplicate or orphaned records. |
| P0 | Design and separately approve registration approval before implementation | Registration UI/API, admin dashboard, auth provisioning, database design | Auth trigger decision; role and document requirements; explicit implementation approval | XL | Pending requests cannot access protected data; admin-only approval/rejection is audited; approval creates exactly one active profile; rejection cannot activate an account. |
| P0 | Reconcile table grants, column grants, RLS, and sequence rights | Supabase migration proposals and all caller-token controllers | Complete database evidence; approved least-privilege matrix | XL | Staging tests prove role-scoped CRUD, generated inserts, cleanup, and deny cases; anon remains denied; no unnecessary broad privileges. |
| P1 | Establish permission matrix for all nine roles, keeping nurse disabled until approved | `roles.js`, route middleware, dashboards, RLS proposal | Product approval and Department Head mapping decision | L | One reviewed matrix matches frontend gates, backend routes, DB roles, and RLS; nurse receives no access before sign-off. |
| P1 | Scope Department Head directory/report data | Department assignment model and API queries | Verified user-to-department relationship and approved policy | L | Department Head sees only assigned department data; cross-department test users are denied; no mapping is inferred from doctor department. |
| P1 | Review laboratory staff report scope | `laboratoryRoutes.js`, `laboratoryController.js`, RLS policies | Verified technician/report assignment workflow | M | Staff can access only explicitly authorized lab reports, or broad access is formally approved and tested. |
| P1 | Resolve billing compensation/transaction boundary | `billingController.js`, invoice/payment operations | Database transaction/RPC design and test environment | L | A failed multi-step billing operation cannot leave inconsistent data and does not require unnecessary user-facing DELETE grants. |
| P2 | Connect revenue page to existing endpoints or correct its content | `Frontend/pages/revenue.html`, `Frontend/assets/js/charts.js`, report API | Authorization and metrics definitions verified | M | UI text matches capability; role-appropriate trend/department results load with clear errors and empty states. |
| P2 | Complete settings management safely | `Frontend/pages/settings.html`, `Frontend/assets/js/settings.js`, settings controller | Approved non-sensitive setting allowlist | M | UI edits only approved keys; secrets/configuration values are not exposed; server remains admin-only. |
| P2 | Decide and implement missing operational features, or keep them explicitly out of scope | Prescriptions, notifications, batches, stock movement routes/pages | Approved workflows, schema evidence, permissions and tests | XL | No page implies functionality without a real endpoint; each implemented workflow has role/RLS tests. |
| P2 | Improve admission-bed workflow | Admission/ward/bed UI and controller | Verified schema and bed status rules | M | Staff select valid available beds; assignments and status changes remain consistent; invalid or occupied bed submissions fail. |
| P2 | Complete browser/reference/accessibility QA | All frontend pages/assets | Stable test environment | M | Local references verified; browser console clean for critical workflows; responsive and keyboard/accessibility checks recorded. |
| P3 | Prepare deployment hardening and CI | Backend hosting, static hosting, tests, README | DB/RLS readiness and hosting decision | M | CI runs tests/syntax checks; health check and CORS are verified; HTTPS/Auth redirect and secret-manager config pass staging smoke tests. |

No database change or implementation is authorized by this report.

## 16. Deployment Readiness

| Area | Assessment |
|---|---|
| Frontend hosting | Static deployment is feasible; API base URL can be configured at page load. No build command is required by current source. |
| Backend hosting | `npm start` starts the Express server; default port is 5000 and it binds to `0.0.0.0`. |
| Environment configuration | Source expects `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` for provisioning, `FRONTEND_URL`, `PASSWORD_RESET_REDIRECT_URL`, `NODE_ENV`, and optionally `PORT`. Values were not inspected. |
| CORS | In production the allowlist begins empty and depends on exact comma-separated `FRONTEND_URL` origins. Missing configuration blocks browser-origin requests. |
| Authentication | Supabase site URL/redirect allowlists and email-confirmation behavior require staging verification. |
| HTTPS | Required for deployed frontend/API and reset-token flows; not verified. |
| Security headers / parsing | Helmet is enabled; JSON body limit is 1 MB. |
| Health checks | `/api/health` reports process uptime and timestamp only; it is not a database/Auth readiness check. |
| Logging | Server logs errors to console; deployment needs retention, redaction, alerting, and protected log access. |
| Build / CI | Backend test script exists; no frontend build/lint script or CI workflow was identified. |
| Database readiness | **BLOCKED / NOT VERIFIED.** RLS, grants, constraints, sequence defaults, Auth triggers, and migrations were not verified live. |
| Hosting manifests | No Docker or hosting-specific configuration was identified in the inspected structure. |

**Deployment recommendation:** do not deploy as production-ready until database evidence is complete, the required permission design is approved and tested in a disposable/staging project, production CORS/Auth settings are verified, and missing/partial workflows are explicitly accepted.

## 17. Future Scope

Potential future work, subject to separate review and approval:

- Role-based registration requests with admin approval, rejection, supporting-document review, and auditable status changes.
- Nurse access only after a least-privilege matrix is approved.
- Department Head assignment and department-scoped reporting.
- Prescription workflows, pharmacy stock/batch/expiry management, and notifications.
- Integrated bed assignment and admission/discharge coordination.
- Safe settings UI with an explicit allowlist.
- Payment-provider integration if online payment processing is a requirement.
- Live, repeatable database schema migrations and staging security/integration tests.
- Browser-level accessibility, responsive, and end-to-end testing.

## 18. Final Conclusion and Inspection Boundaries

CurePulse has a broad, test-covered application codebase, but successful mock tests do not prove that Supabase accepts the queries or that the deployed database enforces the intended boundaries. The safest next step is to finish the read-only catalog evidence, reconcile the trigger/role/sequence issues, then review a least-privilege staging plan before any migration or approval-workflow implementation.

### Inspected / inventoried

- Enumerated the 33 HTML pages, 24 frontend JavaScript files, seven CSS files, and eight image assets.
- Reviewed frontend/backend integration patterns, role gates, unavailable pages, reports/settings behavior, and relevant UI source.
- Enumerated 16 backend route modules, 16 controllers, five middleware files, one service, server/configuration, and package/test configuration; directly reviewed route definitions and security-critical authentication, staff, patient, laboratory, medical-record, and billing paths.
- Enumerated all 18 backend test files and ran the test suite.
- Reviewed repository-held database audit reports, role/RLS proposals, registration design, audit SQL definitions, and both Supabase migration drafts.
- Enumerated the project structure while excluding generated dependencies and secret values.

### Not inspected or not verified

- No `.env` or other environment-file values, credentials, database tokens, or secrets.
- No live Supabase database, production account, patient data, SQL query execution, migration execution, or database modification.
- No fresh catalog evidence for columns/types/defaults/identities, complete constraints/FKs, effective privileges, role memberships, defaults, direct ACL provenance, sequence mappings, or trigger body/attachment.
- No browser render/console, full manual responsive/accessibility session, or completed local-reference scan.
- No deployment or production-readiness verification.

**Audit status: PARTIALLY COMPLETE; live database and deployment readiness remain unverified. No application or database changes were made.**
