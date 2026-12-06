# CurePulse HMS — Progress, Corrections & Deployment-Readiness Report

**Analysed:** `hospital_management_system_2.zip` (Dec 6, 2026)
**Stack:** Static HTML/CSS/JS frontend · Node 20+/Express 5 API · Supabase (Auth + PostgreSQL + RLS)
**Size:** 21 controllers · 21 route files · 113 endpoints · 8 role dashboards · 24 portal pages · 14 SQL migrations · 49 test files

---

## 1. Executive verdict

| Area | Status |
|---|---|
| Feature completeness | **~95 %** — all 8 roles, all modules built |
| Code quality / tests | **Was broken → now green** (see §2) |
| Security posture | **Strong design**, 3 items need your action (§5) |
| Live database state | **Cannot be verified from the ZIP** — migrations are manual-guarded (§6) |
| Deployment readiness | **~85 % → ready once the 6 owner actions in §7 are done** |

**Biggest finding:** the uploaded build **could not start**. `appointmentController.js` declared `const nextStatus` twice in one function → `SyntaxError` at `require()` time → the whole API crashed on boot and 11 tests failed. This is fixed.

---

## 2. Test results

| Run | Tests | Pass | Fail | Cancelled |
|---|---|---|---|---|
| ZIP as received | 357 | 341 | **11** | **5** |
| After fixes | **398** | **398** | **0** | **0** |

(The count rises from 357 to 398 because crashed test files now load and run their tests.)

Also verified: `node --check` passes on every backend and frontend JS file; `npm audit --omit=dev` = **0 vulnerabilities**; real server boot smoke-test passed (health 200, unauthenticated route 401, hostile-origin preflight 403, allowed-origin preflight 204, clean SIGTERM shutdown).

---

## 3. Corrections made (all applied in the corrected ZIP)

### Critical / blocking
| # | File | Problem | Fix |
|---|---|---|---|
| 1 | `backend/src/controllers/appointmentController.js` (~L1255) | Duplicate `const nextStatus` in `updateAppointment` → **server fails to start** | Renamed the post-update variable to `updatedStatus` |
| 2 | `backend/src/config/supabaseTimeoutFetch.js` | Abort timer was `unref()`'d, so the 504 timeout path could be skipped when nothing else holds the event loop (5 timeout tests cancelled) | Removed `unref()` (timer is already cleared in `finally`, so no leak) |

### Hardening / deployment
| # | File | Change |
|---|---|---|
| 3 | `backend/src/server.js` | **Production config guard** — refuses to start if `FRONTEND_URL` / `PASSWORD_RESET_REDIRECT_URL` are missing or not `https://` (prevents the "NODE_ENV unset ⇒ dev CORS open" mistake) |
| 4 | `backend/src/server.js` | Global `/api` rate limiter (default 1000 req/15 min/IP, `API_RATE_LIMIT_MAX`), skipped for `/health` and tests; stricter per-route limiters kept |
| 5 | `backend/src/server.js` | Graceful shutdown on `SIGTERM`/`SIGINT`, `uncaughtException` handler (needed by Docker/Render/Railway rolling deploys) |
| 6 | `Frontend/assets/js/navigation.js` | Avatar initials were interpolated into `innerHTML` from the user's display name → now set with `textContent` (closes a self-XSS sink) |
| 7 | `Frontend/assets/js/config.js` | Added single `PRODUCTION_API_BASE_URL` setting for split-origin hosting |
| 8 | `Frontend/index.html` | Removed UTF-8 BOM (only issue flagged by the repo's own encoding checker) |
| 9 | `backend/test/automatic-notifications.test.js` | Test DB mock returned the same object for "before" and "after" rows, so the status transition was never seen; mock now returns copies |
| 10 | `package.json` ×2 | Added `engines: node >=20` |
| 11 | `backend/Dockerfile`, `.dockerignore` | New: non-root, prod-only deps, `/api/health` HEALTHCHECK |
| 12 | `backend/.env.example` | Documented `HOST`, `SUPABASE_REQUEST_TIMEOUT_MS`, `API_RATE_LIMIT_MAX`, `CAPTCHA_SECRET`, production rules |
| 13 | `.github/workflows/ci.yml` | New CI: tests + `npm audit` + encoding check |
| 14 | `.gitignore`, `.gitattributes` | Normalised ignores; LF line endings (repo had mixed CRLF/LF) |
| 15 | `README.md` | Migration list corrected to `…020001 → …080001`; container/CI notes added |

---

## 4. Module-by-module progress

| Module | Backend | Frontend | Tests | Notes |
|---|---|---|---|---|
| Auth (register/login/refresh/reset/logout) | ✅ | ✅ | ✅ | Server-side SVG CAPTCHA, email login, rate limits, staff approval flow |
| Roles & RBAC (8 roles) | ✅ | ✅ | ✅ | Aliases normalised (`admin`→`administrator`) |
| Patients | ✅ | ✅ | ✅ | Patient-scope middleware |
| Doctors / Departments / Staff | ✅ | ✅ | ✅ | Department-head scoping |
| Appointments (portal + public booking) | ✅ *(was crashing)* | ✅ | ✅ | Double-booking guard, slots, temp-password post-booking account |
| Admissions / Discharges / Wards / Beds | ✅ | ✅ | ✅ | Bed-status sync tested |
| Medical records / Prescriptions | ✅ | ✅ | ✅ | Doctor↔patient ownership enforced |
| Laboratory | ✅ | ✅ | ✅ | Release notifications; **needs migration `…080001` live** |
| Pharmacy (medicines, batches, stock) | ✅ | ✅ | ✅ | |
| Billing / Revenue | ✅ | ✅ | ✅ | |
| Notifications | ✅ | ✅ | ✅ | **Table missing on live DB until migrations run** |
| Reports / Dashboards / Charts | ✅ | ✅ | ✅ | Row-bounded queries |
| Audit logs / Settings | ✅ | ✅ | ✅ | Metadata sanitised |
| Infra (CORS, Helmet, timeouts, health) | ✅ | n/a | ✅ | |
| **CI/CD, containerisation** | ✅ *(added)* | — | — | |
| **Monitoring / backups** | ❌ | — | — | Not present (§8) |

---

## 5. Security review

**Good (keep):** Helmet; strict production CORS; service-role key only on the server (no match in `Frontend/`); RLS on all public tables with SECURITY DEFINER helpers; CAPTCHA + rate limits on auth, booking and contact; `1mb` body cap; sanitised audit metadata; upstream timeouts mapped to 504; escaped rendering via `escapeHTML`/`textContent` across the frontend; `.env` is git-ignored and **not** tracked in git history.

**Needs your action:**
1. 🔴 **Live secrets were inside the ZIP** (`backend/.env`: Supabase URL, publishable key, `sb_secret_…` service-role key). Treat them as exposed → **rotate both keys in Supabase (Settings → API)** and never zip `.env`. The corrected ZIP excludes it.
2. 🟠 **Tokens in `localStorage`** when "remember me" is on (`curepulse_token`, refresh token) are readable by any XSS. Acceptable for now given the escaping discipline; the stronger option is httpOnly cookies. Add a **Content-Security-Policy** at your static host (none of the 39 HTML pages sets one).
3. 🟠 **`authMiddleware` makes 2 sequential Supabase calls per request** (`auth.getUser` + `users` lookup). Fine for a demo; add a short (30–60 s) in-memory cache or local JWT verification before heavy load.

---

## 6. Database / Supabase (the real gating item)

All SQL migrations are intentionally **guarded** (`RAISE EXCEPTION` unless you uncomment `SET LOCAL curepulse.allow_… = 'true'`), so `supabase db push` will refuse them — that is by design. Run them **in the SQL Editor, in this order**, after backing up:

1. `202612020001_curepulse_complete_repair_review_only.sql` — grants, `notifications` table, `users.department_id`, RLS
2. `202612030001_roles_administrator_and_approval_review_only.sql`
3. `202612040001_public_appointment_booking_review_only.sql` — `doctor_schedules`, `contact_messages`, slot-uniqueness index
4. `202612050001_curepulse_index_optimization_review_only.sql`
5. `202612060001_fix_users_rls_recursion_review_only.sql` — fixes `42P17` on login/profile
6. `202612070001_normalize_phones_and_verify_id_sequences_review_only.sql`
7. `202612080001_lab_reports_release_grants_and_rls_review_only.sql`

⚠️ Do **not** run `202607110001_curepulse_rls_proposal.sql` (older proposal, superseded). Then run `npm run db:check --prefix backend` and require: `serviceRolePermissionDenied: 0`, `missingTables: []`, `anonExposedCount: 0`.

> I could not reach your Supabase project from this environment, so **I cannot confirm which migrations are already applied**. The repo's own last diagnostic showed `notifications` missing and 3 service-role permission denials — i.e. not yet applied at that time.

---

## 7. Owner checklist to go live (in order)

1. Rotate Supabase publishable + service-role keys.
2. Back up DB → run migrations 1–7 → run `db:check`.
3. Supabase Auth → URL Configuration: Site URL + Redirect URL `https://<frontend>/pages/reset-password.html`; configure **custom SMTP**.
4. Deploy API (Docker or Node host) with `NODE_ENV=production`, `FRONTEND_URL`, `PASSWORD_RESET_REDIRECT_URL`, 3 Supabase vars. **Run a single instance** (CAPTCHA store + rate-limit counters are in-memory, CAPTCHA also persists to `os.tmpdir()`; use Redis before scaling horizontally or on serverless).
5. Deploy `Frontend/` to HTTPS static hosting; set `PRODUCTION_API_BASE_URL` in `config.js` (or reverse-proxy `/api` on the same domain). Add CSP/HSTS headers.
6. Create the first administrator (`/api/auth/register-administrator` with `ADMIN_REGISTRATION_KEY`), then smoke-test every role: patient signup→login; staff signup→pending→admin approval→login; public booking; lab release; billing.

---

## 8. Recommended after launch (not blockers)

- Error monitoring (Sentry) and structured logs; uptime check on `/api/health`.
- Automated Supabase backups / point-in-time recovery.
- Split `appointmentController.js` (~2,700 lines) into services; add real-DB integration tests (current tests mock Supabase).
- Consolidate the ~30 overlapping audit reports in `security/review/` (several contain Windows `file:///c:/Users/...` links and stale test counts, e.g. "364/364").
- Because this handles patient health data, review obligations under India's DPDP Act 2023 (consent, retention, breach process) with a qualified advisor.

---

## 9. What I could not verify

Live Supabase state; browser rendering/responsiveness (the repo's own report also lists this as incomplete); email delivery; behaviour under multi-instance load.
