# CurePulse Deployment Readiness & Demo Runbook (`CUREPULSE_DEPLOYMENT_READINESS.md`)

**Phase:** 6 — Final Verification, Remaining Blockers, Local Demo & Deployment Instructions  
**Project Status:** Code & tests verified locally; **NOT YET DEPLOYMENT/DEMO READY ON LIVE SUPABASE** until the manual SQL migrations in Section 3 are executed against the target Supabase project.

---

## 1. Final Verified Checks (Observed After Last Edit)

| Check | Command | Observed Result |
|---|---|---|
| Full Automated Test Suite | `npm test --prefix backend` | **PASS (`364/364` tests, `0` failed, `0` skipped)** |
| JavaScript Syntax | `node --check` across `backend/src`, `backend/test`, `Frontend/assets/js` | **PASS (`136/136` files)** |
| Frontend Encoding & Hygiene | `node backend/scripts/verify-frontend-encoding.js` | **PASS (`77` files / `39` HTML files, `0` issues)** |
| Frontend Asset & Link Integrity | Static HTML ref check across `Frontend/**/*.html` | **PASS (`0` broken relative asset links)** |
| Frontend Secret Isolation | Scan for `service_role`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET` in `Frontend/` | **PASS (`0` matches)** |
| Live Local Backend & Frontend HTTP | Probes against `http://localhost:5000` & `http://127.0.0.1:5500` | **PASS** on `/api/health` (`200`), `/api/auth/captcha` (`200`), `/api/auth/login` missing CAPTCHA (`400`), `/api/appointments/schedule-config` unauth (`401`), `/api/public/contact` validation (`400`), and all `11` tested HTML routes (`200`); `/api/appointments/public/options` returns `503` pre-migration. |
| Live Database Diagnostic | `node backend/scripts/db-diagnostic.js` (`munzqstdsvxexlpmvlqf.supabase.co`) | `Auth=REACHABLE`, `anonProtectedDenied=22/23`, `anonExposedCount=0`, `serviceRolePermissionDenied=3`, `missingTables=['notifications']` (plus `doctor_schedules` & `contact_messages` added in `202612040001`). |
| Live Chrome DevTools UI Check | Chrome DevTools MCP (`127.0.0.1:5500`) | **NOT COMPLETED (NEEDS MANUAL VERIFICATION)**: Chrome DevTools connection failed (`ENOENT ... DevToolsActivePort`). Visual responsive/console verification in a real desktop + mobile browser must be run before final demo. |

---

## 2. All Phase Audit Deliverables Created (`security/review/`)

1. [CUREPULSE_API_AUDIT.md](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_API_AUDIT.md) — Complete `110`-route backend/frontend inventory, `config.js` production leakage fix, `/api/api/` guard.
2. [CUREPULSE_AUTH_AUDIT.md](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_AUTH_AUDIT.md) — Unified server-verified SVG image CAPTCHA (`captchaService.js`), email-only login, role approval workflow, guest-booking linking.
3. [CUREPULSE_DATABASE_RLS_AUDIT.md](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DATABASE_RLS_AUDIT.md) — All `25` public tables, non-recursive `curepulse_private.*` helpers, RLS policies, review-only SQL migration & rollback repair (`202612040001`).
4. [CUREPULSE_APPOINTMENT_AUDIT.md](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_APPOINTMENT_AUDIT.md) — Public booking path without redirect, live `Available`/`Booked`/`Unavailable` slots, staff schedule config, `23505` concurrency index, post-booking account link.
5. [CUREPULSE_ROLE_TEST_REPORT.md](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_ROLE_TEST_REPORT.md) — Verification of all `8` dashboards (`patient`, `doctor`, `administrator`, `receptionist`, `pharmacist`, `laboratory_staff`, `department_head`, `billing_staff`).
6. [CUREPULSE_DEPLOYMENT_READINESS.md](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/security/review/CUREPULSE_DEPLOYMENT_READINESS.md) — This runbook & demo readiness report.

---

## 3. Mandatory Manual Supabase Steps (External Blocker Before Live Demo)

Review and run these three scripts in order in **Supabase Dashboard -> SQL Editor** (uncomment each `SET LOCAL` guard inside `BEGIN;` after inspecting the script):
1. `supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql`
2. `supabase/migrations/202612030001_roles_administrator_and_approval_review_only.sql`
3. `supabase/migrations/202612040001_public_appointment_booking_review_only.sql`

Then verify database grants & RLS:
```bash
node backend/scripts/db-diagnostic.js
```
Confirm `serviceRolePermissionDenied: 0`, `serviceRoleMissingTables: 0`, and `anonExposedCount: 0`.
Also verify in **Supabase Dashboard -> Authentication -> URL Configuration** that `Site URL` and `Redirect URLs` include your frontend origin + reset page (`http://127.0.0.1:5500/pages/reset-password.html` locally; `https://<your-domain>/pages/reset-password.html` in production).

---

## 4. Local Demo Startup Instructions

1. Populate `backend/.env` from [backend/.env.example](file:///c:/Users/skmah/OneDrive/Desktop/hospital_management_system/backend/.env.example) (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `FRONTEND_URL`, `PASSWORD_RESET_REDIRECT_URL`, optional `ADMIN_REGISTRATION_KEY`, `CAPTCHA_TTL_SECONDS`).
2. Start backend API (`http://localhost:5000`):
   ```bash
   npm start --prefix backend
   ```
3. Serve `Frontend/` over HTTP on port `5500` (for example VS Code Live Server or `npx serve Frontend -l 5500`) and open `http://127.0.0.1:5500/index.html`.
   *(Do not open pages via `file://` directly, as browser CORS blocks `file://` origins.)*

---

## 5. Production Deployment Checklist

1. **Backend (`backend/`):**
   - Set `NODE_ENV=production`.
   - Set `FRONTEND_URL` to exact HTTPS production frontend origin(s) (comma-separated); loopback dev origins are automatically disabled when `NODE_ENV=production`.
   - Set `PASSWORD_RESET_REDIRECT_URL` to `https://<frontend-domain>/pages/reset-password.html`.
   - Keep `SUPABASE_SERVICE_ROLE_KEY` strictly in server environment variables; never commit `.env` (`.gitignore` excludes `**/.env*` except `.env.example`).
   - Note on single-instance CAPTCHA store: `captchaService.js` stores CAPTCHA challenges in process memory; scale to a single Node instance or back `captchaService.js` with Redis if running multiple horizontal workers.
2. **Frontend (`Frontend/`):**
   - `config.js` no longer injects `localhost:5000` on non-localhost domains.
   - If the backend API is hosted on the same domain under `/api`, no HTML change is needed (`resolveApiBaseUrl()` resolves `${window.location.origin}/api`).
   - If the backend API is hosted on a separate origin (e.g., `https://api.yourdomain.com`), add `<meta name="curepulse-api-base" content="https://api.yourdomain.com/api">` to `<head>` or set `window.CUREPULSE_API_BASE_URL` before `app.js` loads.
3. **Pre-Demo Visual Check:**
   - Open `http://127.0.0.1:5500` in Chrome with DevTools Network/Console open (desktop `1280px+` and mobile `~390px`) and verify end-to-end flows once the 3 Supabase migrations are applied:
     - Public appointment booking + post-booking patient account creation
     - Patient signup -> login -> dashboard -> logout -> `index.html` + back button blocked
     - Staff signup (`pending`) -> blocked login -> Admin approval -> active login across all 8 roles.
