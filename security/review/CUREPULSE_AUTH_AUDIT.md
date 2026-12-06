# CurePulse Authentication & Authorization Audit (`CUREPULSE_AUTH_AUDIT.md`)

**Phase:** 2 — Authentication, CAPTCHA, Role Normalization & Approval Workflow Verification  
**Files Audited:**
- Backend: `backend/src/controllers/authController.js`, `backend/src/routes/authRoutes.js`, `backend/src/middleware/authMiddleware.js`, `backend/src/middleware/roles.js`, `backend/src/middleware/authorizeRoles.js`, `backend/src/services/captchaService.js`
- Frontend: `Frontend/assets/js/app.js`, `Frontend/assets/js/auth.js`, `Frontend/assets/js/register.js`, `Frontend/assets/js/forgot-password.js`, `Frontend/assets/js/reset-password.js`, `Frontend/login.html`, `Frontend/pages/register.html`, `Frontend/pages/forgot-password.html`, `Frontend/pages/reset-password.html`

---

## 1. Root Causes Identified & Repairs Verified

1. **Consistent CAPTCHA Mechanism Across All 4 Auth Flows:**
   - **Previous State:** Cloudflare Turnstile was wired only on login and skipped cleanly when `TURNSTILE_SECRET_KEY` was unset, while Registration, Forgot Password, and Reset Password lacked matching verification controls.
   - **Fix:** Unified all four flows onto one consistent server-verified alphanumeric SVG CAPTCHA (`captchaService.js` + `GET /api/auth/captcha`). Every challenge is HMAC-SHA256 hashed, expires via configurable TTL (`CAPTCHA_TTL_SECONDS`, default `300s`), is consumed single-use on check (success or failure), never returns the answer in API responses, and blocks Supabase Auth calls on `login`, `register`, `forgotPassword`, and `resetPassword` when missing or mismatched.
   - **Frontend UI:** Rendered consistent `<img id="captchaImage">`, `<button id="refreshCaptchaBtn">`, and `<input id="captchaCode">` controls across `login.html`, `pages/register.html`, `pages/forgot-password.html`, and `pages/reset-password.html` using `CurePulseAuth.createCaptchaController`. Removed redundant `"Show"` password toggle buttons on auth forms.

2. **Email Login & Server-Derived Role Routing:**
   - Removed the client role dropdown from `login.html` and role-mismatch blocking from `auth.js`. `login()` signs in via Supabase Auth, verifies the user record via the caller's token client (`getProfileByAuthId` matching `auth_user_id`), rejects `pending` (`403 awaiting administrator approval`), `rejected` (`403`), and `inactive` (`403`) accounts cleanly without returning sessions, and redirects strictly from `profile.role` retrieved via `/api/auth/profile`.

3. **Registration Role Restrictions & Guest-Appointment Account Linking:**
   - Removed public `administrator` selection and provisioning fields from `Frontend/pages/register.html` and `Frontend/assets/js/register.js`.
   - Preserved server-side admin provisioning checks in `authController.js` (`register` with `role: "administrator"` and `POST /api/auth/register-administrator`), requiring an active administrator session or `ADMIN_REGISTRATION_KEY` (`>= 16` chars, constant-time compare).
   - Patient registrations default to `status = 'active'` and insert or reuse a `patients` row; the 6 staff roles (`doctor`, `receptionist`, `pharmacist`, `laboratory_staff`, `department_head`, `billing_staff`) are created with `status = 'pending'` and require administrator approval via `/api/staff/:id/approve` before login succeeds.
   - Added atomic guest-patient linking in `register()` (`role = 'patient'`): when inserting into `users` hits unique-email violation (`23505`) for a pre-booked guest row (`auth_user_id IS NULL` and `role = 'patient'`), the account is linked to the newly confirmed `data.user.id` and reuses the existing `patients` row without duplicating patient profiles.

4. **Role Normalization Preservation (`backend/src/middleware/roles.js` & `Frontend/assets/js/auth.js`):**
   - Verified `normalizeRole()` normalizes `admin` -> `administrator` cleanly while preserving exact canonical internal role strings (`patient`, `doctor`, `administrator`, `receptionist`, `pharmacist`, `laboratory_staff`, `department_head`, `billing_staff`) without corrupting substrings (e.g., `receptionist`, `pharmacist`, `billing_staff`, `laboratory_staff`).

5. **Session Lifecycle, Refresh Tokens & Logout:**
   - Verified `CP.refreshSession()` uses single-flight concurrency deduplication and avoids sending stale `Authorization` headers to public auth endpoints (`noAuthHeaderEndpoints` in `app.js`).
   - Verified `CP.logout()` calls `POST /api/auth/logout` with `{ refresh_token }`, clears `sessionStorage` and `localStorage` even on network failure, hides protected page contents, and redirects to `index.html`.
   - Verified `pageshow` back-navigation protection on `data-protected="true"` pages prevents unauthenticated cached dashboard viewing.

---

## 2. Phase 2 Test Verification

Command executed:
```bash
node --test backend/test/auth-*.test.js backend/test/image-captcha.test.js backend/test/roles-registration-approval-logout.test.js backend/test/frontend-auth.test.js
```
Result: **`82/82` passing (`0` failed, `0` skipped)** covering:
- `auth-login.test.js` (HTTP route + Supabase Auth + profile + status + role checks)
- `auth-registration.test.js` (patient default, staff pending approval, rollback cleanup, guest-booking `auth_user_id` linking)
- `auth-forgot-backend.test.js` (malformed email `400`, non-enumerating `200`, CAPTCHA enforcement)
- `auth-middleware.test.js` (token presence, invalid JWT, inactive/missing/unknown profile rejection, fail-closed lookups)
- `auth-rate-limit.test.js` (rate-limit enforcement)
- `auth-change-password.test.js` (current-password verification, minimum length, restricted profile updates)
- `auth-repair.test.js` (redirect & role normalization protections)
- `image-captcha.test.js` (SVG generation, case-insensitive HMAC check, replay block, expiry, all 4 auth pages)
- `roles-registration-approval-logout.test.js` (8-role RBAC, pending/approve/reject transitions, logout clearing & back-nav guard)
- `frontend-auth.test.js` (email login routing, token refresh, registration payloads, logout redirect to `index.html`)
