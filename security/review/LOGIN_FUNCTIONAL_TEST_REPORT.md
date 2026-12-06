# CurePulse Login Functionality Test Report

**Test date:** 2026-11-29  
**Result:** Mocked authentication and route integration checks passed. Real-user login was not verified.

## 1. Safety and test environment

- No `.env` file was opened or parsed for this audit. Login-specific tests used placeholders and mocked clients; no secret values were printed, copied, or included in this report.
- All authentication tests used synthetic identities and mocked Supabase responses. No production Supabase request, real credential, account creation, activation, or database write was performed.
- The browser loaded the local [login page](../../Frontend/login.html) using its `file://` URL. Its two local stylesheets and two local scripts loaded; the application and auth globals were present.
- The supplied HTTP frontend origin, `http://127.0.0.1:8080`, refused the browser navigation (`ERR_CONNECTION_REFUSED`). Thus, HTTP-hosted frontend behavior could not be tested.
- The local backend responded to a safe OPTIONS preflight on port 5000. No live login POST was made.

## 2. Results summary

| Area | Result |
|---|---:|
| Focused authentication and CORS suite | 56 passed, 0 failed |
| Complete backend test suite | 218 passed, 0 failed |
| Browser login-page runtime errors | 0 console errors, 0 uncaught page errors |
| Failed resource requests while viewing the local file page | 0 |
| HTTP frontend navigation | 1 unavailable origin (`ERR_CONNECTION_REFUSED`) |
| Real end-to-end login | Not performed |

The focused and complete test counts overlap; they should not be added together.

## 3. Route trace and 404 diagnosis

The checked source forms a consistent route:

1. `Frontend/assets/js/app.js` resolves the local API base to `http://localhost:5000/api` and defines the login endpoint as `/auth/login`.
2. `Frontend/assets/js/auth.js` posts to that endpoint, producing `POST /api/auth/login`.
3. `backend/src/server.js` imports `./routes/authRoutes` and mounts it at `/api/auth` before the 404 handler.
4. `backend/src/routes/authRoutes.js` registers `POST /login` with the existing login rate limiter and `login` controller.
5. `backend/src/controllers/authController.js` exports `login`.

The frontend path, Express mount, router path, method, and controller export match. The current source therefore has no missing route registration or endpoint mapping to correct. The reported generic 404 means the process that handled the request did not have this route mounted (for example, a stale backend process or a different entry point listening on port 5000). Source inspection cannot distinguish which runtime condition occurred. Adding another login route would duplicate the existing route and is not appropriate.

The local `/api/health` endpoint returned HTTP 200, confirming a listener on port 5000. That health check does not identify the process or confirm which route table it loaded.

An isolated HTTP regression test now mounts the actual `authRoutes` at the same `/api/auth` prefix and exercises the actual `login` controller with mocked Supabase responses. It proves that `POST /api/auth/login` reaches the intended handler.

## 4. Frontend login checks

Browser checks on the local-file page confirmed:

- The login page renders with the role, email, password, remember-me, and submit controls.
- Required fields reject an empty form; malformed email fails native email validation.
- A synthetically completed form passes browser constraint validation.
- The password visibility control switches between visible and hidden, and was left hidden with all fields cleared.
- `assets/css/auth.css`, `assets/css/responsive.css`, `assets/js/app.js`, and `assets/js/auth.js` load. No browser console errors, uncaught errors, or failed resource requests were observed during the page check.

Mock-based frontend tests additionally verified:

- The API base resolves from `http://127.0.0.1:8080` to `http://localhost:5000/api`.
- The login request does not submit the browser-selected role; the backend response is checked against the selected role.
- A selected-role mismatch does not save the returned session.
- The loading state disables and updates the submit button, then restores it after a mocked authentication failure.
- Failed authentication displays an error and does not create a browser session.
- Successful mocked login stores the session according to the remember-me selection, then verifies the server profile before routing.
- Logout calls the mocked endpoint, clears the remembered session, and redirects to login.

## 5. Backend authentication checks

The new controller tests use mocked Supabase modules; they do not call Supabase. They verified:

- Valid synthetic credentials plus an active, known-role application profile return success and the mocked session.
- Missing email or password is rejected before Supabase Auth is called.
- Invalid credentials return a generic 401 without a session in the response.
- Inactive/pending status, an unknown role, or a missing application profile are denied without returning the session.
- Auth and profile-lookup service failures return safe errors.
- Logout rejects missing session data and calls mocked session setup/sign-out for a valid synthetic session.

Protected-route middleware tests verified that missing/invalid tokens, inactive accounts, unknown roles, missing profiles, and profile lookup failures fail closed. Only a token with a verified active profile and known role reaches the protected handler.

## 6. CORS checks

- **Actual local OPTIONS preflight:** `204`; `Access-Control-Allow-Origin` was exactly `http://127.0.0.1:8080`; credentials were enabled; allowed methods and headers were returned.
- **POST login path:** The isolated route integration test accepted the origin, returned CORS headers, and reached the actual login controller with mocked Supabase behavior. A separate CORS test also checks the mocked route behavior.
- **Disallowed origin:** The mock integration test returned 403 without an allow-origin header.

The POST check ran against an isolated Express server with the actual auth router and login controller, while Supabase was mocked. A real login POST to the running backend was not sent.

## 7. Security observations and limitations

- Tests found no password or synthetic token values in the captured login error logs. The report does not include test credentials or token values.
- Login checks application account status and role before returning a session. Protected-route middleware independently verifies the Auth token and rechecks the application profile status and role.
- **Conditional session-revocation concern:** The controller calls Supabase password sign-in before checking application-profile status. For inactive, unknown-role, or missing-profile responses it returns no session, but the inspected code does not explicitly sign out/revoke the provider session on those branches. Application access denial is verified; provider-side revocation is not. If “no active sessions” requires revoking any session created by the provider, that requirement remains unverified and needs a separately reviewed change.
- Existing browser session tokens are stored in `localStorage` or `sessionStorage` depending on the remember-me choice. This was not changed; browser storage increases the impact of any future XSS and remains a security-hardening consideration.
- Because the HTTP frontend was unavailable and no real authentication POST was made, successful real-user login, live Supabase behavior, and deployed frontend/backend integration remain unverified.

## 8. Files changed for the reported route issue

Test/documentation changes:

- Updated [auth-login.test.js](../../backend/test/auth-login.test.js) with an HTTP integration regression test covering the actual router and controller with mocked Supabase responses.
- Updated this report.

No application source, including [server.js](../../backend/src/server.js), [authRoutes.js](../../backend/src/routes/authRoutes.js), or [authController.js](../../backend/src/controllers/authController.js), was modified. Login page, login CSS/JavaScript, homepage, database, SQL, Supabase configuration, and environment files were also left unchanged.

## 9. Commands run

Focused authentication/CORS tests:

```powershell
node --test backend/test/auth-login.test.js backend/test/auth-middleware.test.js backend/test/frontend-auth.test.js backend/test/auth-registration.test.js backend/test/auth-rate-limit.test.js backend/test/authorization.test.js backend/test/cors.test.js
```

Complete backend suite:

```powershell
npm test --prefix backend
```

## 10. Remaining blockers

1. Restart the backend from the `backend` package so the running process loads the checked route registration. From the project root, run `npm run dev --prefix backend` (or `npm run start --prefix backend`).
2. Start the frontend at `http://127.0.0.1:8080` to verify its HTTP-served behavior and confirm static asset routing.
3. Use an approved isolated test Supabase project before attempting a real end-to-end credential flow.
4. Decide whether inactive-account login must revoke the Auth-provider session created before the application status check.

**Final status:** The source route is correctly wired and the mounted route regression test passes. Restart the correct backend process to resolve the reported runtime 404. Real-user login remains **not verified**.
