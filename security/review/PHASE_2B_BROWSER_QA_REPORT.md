# CurePulse Phase 2B — Browser-Level QA Report

**Audit date:** 2026-11-29  
**Mode:** Read-only browser QA; no source, database, or configuration changes.

## 1. Executive Summary

Integrated browser automation was available and used against the repository's local HTML files. All 33 frontend HTML pages were navigated at least once at 1440 × 900. Five pages that do not require authentication rendered for inspection; the other 28 protected pages redirected to the login page, as expected without a test identity.

The five accessible pages were checked at all four requested viewports. The homepage has a confirmed horizontal-overflow/navigation issue at 768 × 1024: the navigation actions extend to 797 px, 29 px beyond the viewport. No JavaScript console errors or broken resources were observed on the pages/resources that loaded. Two raw browser `requestfailed` events were canceled document navigations during rapid protected-page redirects; there were no failed application API requests or failed asset requests observed.

This is **not a full authenticated functional pass**. No safe test accounts or local API/database environment were available. No forms were submitted, no API success responses were fabricated, and no records were created or changed. Role-specific data rendering, protected form actions, tables, API errors, and database behavior therefore remain unverified. Source review also identified potentially over-broad laboratory report access and an unimplemented administrator-approved registration workflow.

**QA status: PARTIAL — do not treat as release sign-off.** Complete authenticated testing in a disposable, approved environment before the next implementation/release phase.

## 2. Testing Environment

- **Browser automation:** Integrated Playwright-capable browser tools were available; they were used without installing packages. The backend package manifest does not declare Playwright or Puppeteer.
- **Page source:** Local repository files loaded using `file:///C:/Users/skmah/OneDrive/Desktop/hospital_management_system/Frontend/...`.
- **API/database:** No backend service or Supabase connection was used. No database requests or SQL were executed.
- **Authentication:** No credentials, real accounts, fabricated access tokens, or mocked successful API responses were used. Protected routes were tested unauthenticated.
- **Test data:** No patient data was entered or used.
- **HTTP static server:** A local static server was unavailable in the environment. The browser could load the local files directly, but this is not equivalent to testing under the deployed HTTP origin and prevents realistic API/CORS integration testing.
- **Network safety:** No form was submitted. On the local file origin, there was no configured, authenticated application API call. The homepage loaded remote static images/fonts; no user or patient information was submitted to those resources.

## 3. Browser Automation Tool Availability

The integrated browser supports navigation, accessibility snapshots, Playwright-based inspection, viewport changes, and screenshots. It was sufficient for local page loading, unauthenticated access checks, resource/console observation, and viewport measurement.

No separate Playwright/Puppeteer package was installed. No dependency was added.

## 4. Pages Tested

All **33 HTML page files** were navigated at 1440 × 900. Five public/non-protected pages remained available; 28 protected pages redirected to `login.html`.

### Pages rendered and inspected

| Page | Result |
|---|---|
| `Frontend/index.html` | Loaded; homepage sections and fragment-link targets inspected. |
| `Frontend/login.html` | Loaded; role options, form labels, required fields, and links inspected only. No login attempted. |
| `Frontend/pages/register.html` | Loaded; patient-only form and required fields inspected only. No registration attempted. |
| `Frontend/pages/forgot-password.html` | Loaded; email form and required-field state inspected. No recovery request submitted. |
| `Frontend/pages/reset-password.html` | Loaded; with no recovery token, the page displayed its invalid/missing-link state and disabled the update button. No password submitted. |

These five pages were additionally inspected at:

- Desktop: 1440 × 900
- Laptop: 1366 × 768
- Tablet: 768 × 1024
- Mobile: 390 × 844

The form `checkValidity()` state was false while required fields were empty on the observed forms. This was a browser-side validity inspection only; no submit event was sent.

### Protected pages: access check passed; feature UI not testable

Each of these pages redirected to the login page with no authenticated user. That is the expected unauthenticated behavior. The page-specific authenticated content and actions were not testable without safe role accounts.

- Dashboards: `admin.html`, `patient.html`, `doctor.html`, `receptionist.html`, `pharmacist.html`, `laboratory.html`, `billing.html`, `department-head.html`.
- Feature pages: `patients.html`, `doctors.html`, `departments.html`, `appointments.html`, `admissions.html`, `discharges.html`, `wards.html`, `beds.html`, `lab-reports.html`, `medicines.html`, `billing.html`, `medical-history.html`, `reports.html`, `revenue.html`, `settings.html`, `staff.html`, `prescriptions.html`, `notifications.html`, `profile.html`.
- Additional linked page: `public-appointment.html`, which is protected for the patient role despite its filename.

The list above contains 28 HTML pages. The user-provided 30-item list combines Wards/Beds into one item and omits the profile and public-appointment pages; those two additional pages were included in this repository-wide page navigation check.

## 5. Pages Not Tested and Reasons

No HTML URL was skipped during the basic navigation/access-guard pass. However, the following authenticated functionality was **not tested**:

1. Dashboard data, charts, tables, and role-specific empty/error states: no authenticated test accounts.
2. Protected management forms, buttons, tables, and sidebar behavior: pages redirect before their authenticated UI can be exercised.
3. API request methods, payloads, response parsing, timeout behavior, and server-side authorization: no safe local API/test backend was available; no API success was fabricated.
4. Invalid-token, expired-token, role-mismatch, and cross-role access scenarios: no credentials or tokens were used.
5. Destructive or mutating workflows: no create/update/delete or invitation actions were submitted.
6. External password reset flow: no real email or recovery token was requested.
7. Visual/responsive inspection of protected dashboard/feature layouts: the unauthenticated redirect prevents trustworthy inspection of those page layouts.

## 6. Console Errors

- **Observed JavaScript console errors:** 0.
- **Observed uncaught page errors:** 0.
- These counts apply to the page navigations and public-page viewport runs performed. They do not prove that authenticated screens or API-backed modules are error-free.

## 7. Network Errors

- **Raw browser `requestfailed` events:** 2.
- Both events were `net::ERR_ABORTED` document navigations to the login page while the test loop moved rapidly between protected pages and their redirects. They were not failed API calls or failed assets.
- **Failed application API requests observed:** 0. No application API request was intentionally sent.
- **Failed CSS/JavaScript/image resource requests observed:** 0 on the loaded pages/resources.
- The protected-page modules were not functionally exercised; no conclusion is made about their runtime network/API behavior.

## 8. Broken References and Assets

- No missing CSS/JavaScript resource or broken image was observed on the pages that remained loaded.
- All stylesheet links reported loaded on the five rendered pages.
- The homepage's six externally hosted images loaded in the browser checks.
- Homepage fragment links (`#home`, `#about`, `#services`, `#departments`, `#doctors`, `#contact`) each resolved to an existing element.
- **Broken assets detected:** 0.
- This is not a guarantee that every reference in all protected pages is valid: those pages redirected, and a complete filesystem-wide reference scan was not completed in this environment.

## 9. Responsive Layout Findings

### Finding R-01 — Homepage navigation overflows at tablet width

- **Severity:** Medium
- **Page/file:** `Frontend/index.html` — inline navbar styles and markup (`.navbar`, `.nav-actions`, `.nav-book`; responsive rules begin at `@media (max-width: 700px)`).
- **Reproduction:** Open the local homepage; set the viewport to 768 × 1024; inspect document width and navbar action bounds.
- **Expected:** Navigation and action buttons fit within the viewport with no horizontal scrolling or clipped controls.
- **Actual:** `document.documentElement.scrollWidth` was 797 px at a 768 px viewport. `.nav-actions` and `.nav-book` reached 797 px, extending 29 px past the viewport. The compact navbar breakpoint is at 700 px, so it does not apply at this tablet width.
- **Recommended correction:** Adjust the homepage navbar layout/breakpoint so navigation links and actions wrap, collapse, or otherwise fit from tablet widths upward; verify at 768 px and nearby widths.

### Other responsive observations

- The homepage and four auth-related pages showed no document-width overflow at 1440 × 900, 1366 × 768, or 390 × 844.
- No overflow was observed on the five rendered pages at the tested mobile viewport.
- Dashboard cards, operational tables, sidebar behavior, and feature forms could not be visually assessed because those pages require authentication.
- **Total confirmed responsive issues:** 1.

## 10. Form and Button Findings

### Finding F-01 — Role-based registration and approval workflow is absent

- **Severity:** High (required feature gap; not an implementation request in this QA phase)
- **Page/files:** `Frontend/pages/register.html`, `Frontend/assets/js/register.js`, `backend/src/controllers/authController.js`, `backend/src/routes/authRoutes.js`.
- **Reproduction:** Open the registration page. It presents a patient account form with name, email, phone, password, confirmation, and terms; there is no role selector, pending status, or approval notice.
- **Expected:** Under the previously stated product requirement, applicants choose from permitted regular roles and remain pending until admin approval; no public admin signup.
- **Actual:** The UI says public signup creates a patient account. The backend signup path creates a patient profile with active status. No approval queue/review workflow is present.
- **Recommended correction:** Keep this feature blocked until its database/Auth-trigger architecture and role policy are approved. Do not treat this report as authorization to implement it.

### Findings not observed or not tested

- Login and registration were inspection-only; no buttons were clicked and no credentials were entered.
- Forgot/reset forms exposed required fields; their empty-form validity was false. No recovery/reset request was sent.
- Reset with no recovery token correctly showed “Password reset link is missing or invalid” and disabled “Update Password”; this is expected behavior for the test URL, not a defect.
- Buttons and validation on protected pages remain untested because no safe role account was available.
- No destructive form was submitted and no records were created, updated, or deleted.

## 11. API Integration Findings

No browser API request was sent, so there are no runtime HTTP method, payload, response, or network conclusions. Static source-to-route comparison and earlier local tests provide the following items:

### Finding A-01 — Revenue page reports an API as unavailable when routes exist

- **Severity:** Medium
- **Files:** `Frontend/pages/revenue.html`; `Frontend/assets/js/charts.js`; `backend/src/routes/reportRoutes.js`.
- **Reproduction:** Open the revenue page. Its content states revenue APIs are not provided. Source inspection shows `GET /api/reports/revenue-trend` and `GET /api/reports/department-revenue` are mounted and chart code calls them elsewhere.
- **Expected:** The page should either use the existing authorized APIs or explain that this specific UI is not connected while accurately describing backend availability.
- **Actual:** The page says the backend API is unavailable and presents only a link to Billing.
- **Recommended correction:** After authorization and non-production API behavior are verified, connect the page to the existing endpoints or revise its copy. No API call was made in this QA run.

### Finding A-02 — Notification API constant has no matching backend route

- **Severity:** Low
- **Files/pages:** `Frontend/assets/js/app.js`; `Frontend/pages/notifications.html`; `backend/src/server.js`; no notification route/controller exists.
- **Reproduction:** Compare the frontend `CP.API.NOTIFICATIONS` entry with mounted backend routes. The notifications page itself currently avoids making a request.
- **Expected:** A referenced API constant should map to an implemented endpoint, or be removed/clearly marked unused when a future code change is approved.
- **Actual:** The constant points to `/notifications`, which is not mounted. No failed request occurred because the page did not call it.
- **Recommended correction:** Keep the page explicitly unavailable until a real notification API is designed; do not simulate successful history.

### Finding A-03 — No API integration could be exercised safely

- **Severity:** High (QA coverage blocker; not an application defect finding)
- **Files:** Frontend API helper `Frontend/assets/js/app.js`; API base configuration and all protected modules.
- **Reproduction:** Open a protected page without a session; it redirects to login before making an authorized module request. No local API server or approved test identity was available.
- **Expected:** A disposable test environment should provide real, controlled role accounts and a non-production backend/database for API contract and authorization tests.
- **Actual:** Only browser source/page-load behavior and source-to-route mappings could be checked. There were zero browser API requests.
- **Recommended correction:** Run the next authenticated test pass in an approved isolated environment with synthetic accounts and a disposable database. Do not use production credentials or patient records.

## 12. Role-Based Access Findings

### Unauthenticated guard

- **Result:** 28/28 protected HTML pages redirected to `login.html` without a session. No protected page was left accessible.
- This verifies the unauthenticated frontend guard only; it does not establish server authorization or role-specific behavior.

### Finding RB-01 — Laboratory staff report query is not assignment-scoped

- **Severity:** High (potential clinical-data overexposure; requires policy-owner confirmation)
- **Files/pages:** `Frontend/pages/lab-reports.html`, `Frontend/dashboards/laboratory.html`, `backend/src/routes/laboratoryRoutes.js`, `backend/src/controllers/laboratoryController.js`.
- **Reproduction:** Source inspection of `getAllLabReports`: patient results are filtered by `patient_id`; doctor results are filtered by the linked `doctor_id` and eligible appointments; the laboratory-staff branch applies no corresponding assignment/department filter.
- **Expected:** Laboratory staff should receive only the reports authorized by the approved laboratory access policy and assignment model.
- **Actual:** The controller selects all `lab_reports` rows for `laboratory_staff`. This could expose unrelated patients' clinical results if broad access is not intended.
- **Browser result:** Not runtime-tested; no laboratory-staff account or API request was used.
- **Recommended correction:** Confirm the intended lab access boundary and implement matching backend and RLS scope before granting broader data access.

### Finding RB-02 — Department Head reports use unscoped directories

- **Severity:** Medium
- **Files/pages:** `Frontend/pages/reports.html`, `Frontend/dashboards/department-head.html`, `Frontend/assets/js/reports.js`, `backend/src/routes/doctorRoutes.js`, `backend/src/routes/departmentRoutes.js`; database assignment evidence remains incomplete.
- **Reproduction:** Source inspection shows Department Head report choices include doctor and department lists. The corresponding list routes are available to recognized roles and are not scoped to a verified Department Head department assignment.
- **Expected:** If Department Head access is intended to be department-limited, list/report responses should be restricted to the assigned department.
- **Actual:** No user-to-department mapping is verified; available directory results are general rather than department-scoped.
- **Browser result:** Not role-tested; no Department Head account or API call was used.
- **Recommended correction:** Confirm a real assignment relationship and approved permission matrix before enabling department-specific access; do not infer assignment from a doctor's department.

### Nurse role

The login page exposes eight roles and does not include `nurse`. The backend role helper also does not recognize nurse. This is consistent with the instruction not to implement nurse authentication during this phase; no nurse access was tested or added.

## 13. Screenshots

Screenshot capture was supported. A browser screenshot of the homepage at 768 × 1024 was captured during the session and showed the compressed/overflowing navbar. It remains a browser-session attachment and was not written as a separate project file, honoring the instruction to create only the QA report.

## 14. Severity Classification and Finding Summary

| ID | Severity | Summary |
|---|---|---|
| R-01 | Medium | Homepage navbar extends beyond the 768 px tablet viewport. |
| F-01 | High | Role-based administrator-approved registration is not implemented; current registration is active patient signup. |
| A-01 | Medium | Revenue page says the API is unavailable although revenue routes exist. |
| A-02 | Low | Unused notification API constant has no matching backend endpoint. |
| A-03 | High | Authenticated API workflows could not be tested safely in this environment. |
| RB-01 | High | Laboratory-staff report query returns all reports without assignment scoping (potential risk; runtime unverified). |
| RB-02 | Medium | Department Head reports use general, unscoped doctor/department directories. |

**Critical findings:** 0 observed.  
**High findings:** 3 (one is a QA coverage blocker, not a code defect).  
**Medium findings:** 3.  
**Low findings:** 1.

Severity reflects potential impact and the evidence limits stated for each finding. High findings do not establish that a live database is exploitable or that the reported behavior is enabled in production.

## 15. Recommended Fixes / Next Steps

1. Fix and retest the homepage tablet navbar at 768 px and neighboring breakpoint widths.
2. In an approved test environment, verify lab-report access expectations and scope `laboratory_staff` reads to the approved assignment model.
3. Resolve Department Head mapping and permissions before exposing department-level data.
4. Keep registration approval blocked until the Auth-trigger/manual-profile conflict and required database design are resolved and separately approved.
5. Connect or accurately describe the revenue UI without returning fabricated data.
6. Keep notification and prescription pages explicit about unavailable functionality until real APIs exist.
7. Run authenticated role-by-role browser/API tests with synthetic identities, controlled database state, and deny-case coverage.
8. Re-run browser console, failed-request, local-reference, accessibility, and responsive checks over all protected screens after safe test identities are available.

No fixes were applied during this phase.

## 16. Final QA Status and Totals

### Page totals

- **HTML page files navigated:** 33
- **Pages passing basic load/access-guard checks:** 33
- **Pages failing basic load/access-guard checks:** 0
- **Pages not navigated:** 0
- **Protected page feature workflows not tested:** 28, because no safe authenticated role accounts/API environment were available
- **Public page UI/viewport checks:** 5 pages × 4 viewports
- **Forms submitted / data mutations:** 0

### Error and issue totals

- **JavaScript console errors:** 0 observed
- **Uncaught page errors:** 0 observed
- **Raw failed browser requests:** 2; both were canceled login-document navigations (`net::ERR_ABORTED`) during rapid test-loop redirects
- **Failed application API requests:** 0 observed; no API requests were made
- **Failed CSS/JavaScript/image requests:** 0 observed on loaded pages
- **Broken assets detected:** 0 observed; protected-page assets were not exhaustively audited
- **Confirmed responsive layout issues:** 1
- **Critical issues:** 0
- **High findings:** 3, including the authenticated-test coverage blocker

### Final decision

**Browser QA is not sufficient to proceed to release or to claim the application is fully verified.** It is sufficient to identify the tablet navbar issue, confirm unauthenticated frontend redirects, and document several source-level authorization/integration risks. Complete authenticated testing in a safe, approved, non-production environment is required before proceeding to a phase that depends on verified protected workflows.

## Scope and safety confirmation

- No application files, login files, homepage files, migrations, database records, or permissions were modified.
- No SQL was executed and no production database was accessed.
- No environment files or credentials were read or exposed.
- No fake successful API responses, accounts, or patient records were created.
- Only `security/review/PHASE_2B_BROWSER_QA_REPORT.md` was created for this phase.
