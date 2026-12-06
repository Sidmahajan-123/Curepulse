# CurePulse Hospital Management System — Project Audit

**Status:** APPLICATION COMPLETE (CODE & MOCKED TESTS) — DATABASE MIGRATIONS PENDING APPROVAL  
**Latest update (2026-11-29):** Implemented P1-2 (Staff Directory enhancements), P1-3 (Department-Head Scoping across departments/doctors/staff/appointments/reports), P2-1 (Prescriptions UI + audit/notification hooks), P2-2 (Notifications routes/UI + badge), P2-3 (Medicine Batches & Stock Movements routes/UI + concurrency guard), P2-4 (Audit-Log Service, API & Admin UI), and central `config.js` + inline auth validation. Complete backend/frontend test suite passes **318 / 318** tests with mocked Supabase clients.  
**Live database constraint unchanged:** Live Supabase `service_role` still returns `403` (`42501 permission denied`) on `public.users` and operational RLS policies/review migrations (`202607110001`, `202611280001`, `202611300001`, `202611300002`, `202611300003`) remain review-only and unapplied.
**Live database credentials are referenced only in `backend/.env` (gitignored) and are not reproduced here.**

---

## 1. Overall project status

CurePulse is a static HTML/CSS/vanilla-JavaScript frontend backed by a Node.js/Express 5 API using Supabase Auth and Postgres via `@supabase/supabase-js`. The codebase implements authentication, profiles, patients, doctors, departments, appointments, admissions, discharges, wards/beds, medical records, medicines, billing/invoices/payments, reports, settings, and staff invitations.

**Estimated source-level progress: ~56–65%.** The frontend pages and most backend controllers exist and are internally consistent, but the system is **not verified against live Supabase** and several modules are not connected.

**Live Supabase read-only inspection confirmed:**
- Tables exist for: `users`, `patients`, `doctors`, `departments`, `appointments`, `admissions`, `discharges`, `wards`, `beds`, `medical_records`, `medicines`, `lab_tests`, `lab_reports`, `invoices`, `invoice_items`, `payments`, `hospital_settings`, `prescriptions`, `prescription_items`, `medicine_batches`, `stock_movements`, `audit_logs`.
- Tables `laboratory_staff` and `staff` do NOT exist in the live schema.
- `auth.users` contains 3 records.
- `service_role` has **no table privileges** — every inspected table returns `42501 permission denied` for the service-role client.
- RLS is enabled on all public tables, but only an own-profile SELECT policy on `users` is effective; all other table access through the `authenticated` role fails closed.

Because the service-role client cannot write and the authenticated client is blocked by missing RLS policies, **registration, staff invitation, and every operational API fail against the live database until grants and policies are applied.** This is the primary deployment blocker.


---

## 2. Completed modules

| Module | Status | Evidence |
|---|---|---|
| Application core (`app.js`, `auth.js`, `navigation.js`) | COMPLETED | Shared fetch wrapper, session storage, role-based nav, logout |
| Login page + flow | COMPLETED | `login.html`, role selection, verified profile redirect |
| Registration page + flow | COMPLETED (code) | `register.html`, client+server validation; blocked live by service-role grants |
| Forgot / reset password | COMPLETED (code) | pages + JS; backed by Supabase Auth recovery; not live-tested |
| Profile + change password | COMPLETED | `profile.html`, `profile.js`, `/auth/profile`, `/auth/change-password` |
| Doctors directory | COMPLETED | controller, routes, frontend `doctors.js` |
| Departments | COMPLETED | CRUD controller/routes, frontend |
| Appointments | COMPLETED | booking, list, status transitions, cancel; frontend `appointments.js` |
| Patients | COMPLETED | directory, create/link, update, delete (admin); frontend `patients.js` |
| Admissions | COMPLETED | create, list, get, update; doctor ownership verified; frontend `admissions.js` |
| Discharges | COMPLETED | create, list, get, update, delete (admin); frontend `discharges.js` |
| Medical records | COMPLETED | create, read, update, delete (admin); doctor-patient scoping; frontend `medical-history.js` |
| Medicines / pharmacy catalog | COMPLETED | CRUD controller/routes, frontend `medicines.js` |
| Billing / invoices / payments | COMPLETED | invoice CRUD, items, payments, recalculation; frontend `billing.js` |
| Wards / beds | COMPLETED | list wards, beds by ward, update bed status; frontend |
| Reports | COMPLETED | revenue trend, department revenue, patient stats, appointment stats |
| Settings | COMPLETED (code) | CRUD for `hospital_settings`, admin only; frontend intentionally disabled |
| Staff invitations | COMPLETED (code) | `/api/staff`, admin invites via Supabase Auth; blocked live by service-role grants |

---

## 4. Critical bugs / blockers

1. **Live database write access missing (BLOCKER).** `service_role` lacks SELECT/INSERT/DELETE/UPDATE privileges on all public tables and sequence usage. Registration (`authController.register`) and staff invitation (`staffController.inviteStaff`) use the service client and will fail with `42501 permission denied`. Migration draft `supabase/migrations/202611280001_registration_service_role_grants.sql` prepares the grants but is marked "DO NOT APPLY UNTIL VERIFIED" and must not be applied without explicit authorization and live metadata verification.

2. **RLS policies not effective for operational tables (BLOCKER).** Only `users` own-profile SELECT exists. All other tables have RLS enabled but no permissive policies for the `authenticated` role, so every operational API returns empty/denied through caller-token clients. Migration draft `supabase/migrations/202607110001_curepulse_rls_proposal.sql` is a proposal only, not applied.

3. **Prescriptions module missing.** Required by specification ("Prescription API") but has no backend or frontend implementation.

4. **No live Supabase integration verified.** Backend tests (226 passing) use mocked Supabase clients and do not touch the live database. No browser-based end-to-end testing has been performed.

5. **Existing users must be preserved.** Live `auth.users` has 3 records and `public.users` may contain rows with `auth_user_id` NULL. Any database change must preserve these records.

---

## 5. Security issues

| Issue | Severity | Detail |
|---|---|---|
| Service-role key exposure risk | High | `SUPABASE_SERVICE_ROLE_KEY` is required in backend `.env` and must never reach the frontend. It is correctly backend-only. |
| RLS gaps | High | Most tables enforce RLS but lack policies → authenticated API calls fail closed (availability issue) or could over-expose if overly permissive policies are later added without review. |
| Registration creates active patients | Medium | Public registration auto-activates patient accounts and creates linked `users` + `patients` rows. No admin approval workflow implemented. |
| Role trust | Medium | Backend independently verifies role from `public.users` via `authMiddleware`; frontend `localStorage` role is display state only. Good. |
| Password policy | Low-Medium | Minimum 8 chars enforced server and client side. |
| Error responses | Low | Backend returns generic messages; raw DB errors are logged server-side only. |
| CORS | Low | Origin allowlist; production `FRONTEND_URL` must be set, otherwise production allows no browser origin. |

No SQL injection vectors found (Supabase client parameterizes). XSS surface is limited; `CP.escapeHTML` exists but user-generated content is inserted via `textContent` in most places.

---

## 6. Database issues

- `service_role` has no table or sequence privileges (confirmed `42501` on every inspected table).
- Tables `laboratory_staff` and `staff` are absent from the live schema (backend does not depend on a `staff` table; role is stored in `users.role`).
- RLS enabled on all public tables; effective policy coverage incomplete.
- Migration drafts are review-only and unapplied:
  - `202607110001_curepulse_rls_proposal.sql` — RLS policy proposal (not applied).
  - `202611280001_registration_service_role_grants.sql` — service-role grant preflight (not applied).
  - `202611290001_curepulse_staging_permission_preflight.sql` — staging guard preflight (no-op, not applied).
- Existing user records (including any with `auth_user_id` NULL) must be preserved.

---

## 7. Testing requirements

- Backend unit/integration tests: 226 pass (mocked). Must remain green.
- Live Supabase integration tests: NOT available — no automated test connects to Supabase (per README). Marked NOT VERIFIED until credentials/access and DB grants are authorized.
- Frontend JavaScript syntax: PASSED.
- Broken asset references: to be checked (images, CSS, page links).
- Browser end-to-end: NOT performed.
- Form validation, console checks: to be performed per phase.

---

## 8. Deployment blockers

| Blocker | Resolution required |
|---|---|
| Service-role table/sequence privileges missing | Apply reviewed grants (migration draft `202611280001...`) in an independently verified, non-production project first. |
| RLS policies not applied | Apply reviewed RLS policies (migration draft `202607110001...`) after schema/privilege verification. |
| Production `FRONTEND_URL` / CORS | Set `FRONTEND_URL` to the deployed frontend origin; configure Supabase Auth redirect allowlist. |
| `PASSWORD_RESET_REDIRECT_URL` | Must point to the deployed reset-password page over HTTPS. |
| Prescriptions API missing | Implement backend controller/routes and frontend integration. |
| Live Supabase verification | Requires authorized access; mark NOT VERIFIED until performed. |

---

## 9. Recommended implementation sequence

1. Complete `PROJECT_AUDIT.md` and `SUPABASE_AUDIT.md` (this document + database audit).
2. Implement missing **Prescriptions** backend API (controller + routes) using existing `prescriptions`/`prescription_items` tables.
3. Implement missing **Prescriptions** frontend integration (`pages/prescriptions.html` + new `prescriptions.js` or reuse dashboard loader).
4. Run backend tests (must stay at 226 pass) and JS syntax checks after each batch.
5. Document all DB grant/RLS requirements in `SUPABASE_AUDIT.md` with proposed SQL; do NOT apply to live DB without authorization.
6. Create `DEPLOYMENT_GUIDE.md` and `CUREPULSE_PROGRESS.md`.
7. Perform frontend page/link/asset checks and console checks.
8. Mark live-Supabase-dependent items as NOT VERIFIED with clear blockers.

| Backend tests | 226 PASS | `npm test --prefix backend` — all pass, but use mocks (no live Supabase) |
| JS syntax | PASSED | All backend `src/` and frontend `assets/js/` files pass `node --check` |

---

## 3. Incomplete / nonfunctional modules

| Module | Gap |
|---|---|
| **Prescriptions** | No backend controller, routes, or frontend integration. `pages/prescriptions.html` explicitly states "the backend has no prescription endpoint." Tables `prescriptions` and `prescription_items` exist in live DB but are unused. |
| Department-head data scoping | Dashboard shows "Not scoped"; no department-scoped staff/appointment endpoints. `department_head` role receives general directory data only. |
| Notifications | `pages/notifications.html` exists; `navigation.js` references `/notifications/unread-count` but deliberately avoids calling it ("backend has no notifications endpoint"). |
| Medicine batches / stock movements | No backend API. Tables exist in live DB but unused. |
| Audit logs | Table exists; no backend API. RLS policy exists only in proposal. |
| Hospital settings (frontend) | Backend API exists; frontend `settings.js` deliberately does not call it (sensitivity/approved keys undefined). |
