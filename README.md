# CurePulse Hospital Management System

CurePulse is a static HTML/CSS/JavaScript frontend paired with a Node.js / Express 5 REST API backed by Supabase Auth and PostgreSQL.

## Supported Roles

- `patient`
- `doctor`
- `receptionist`
- `pharmacist`
- `laboratory_staff`
- `billing_staff`
- `department_head`
- `administrator`

## Local Setup

1. Install Node.js (v20+ recommended; uses the built-in `node --test` runner).
2. Install backend dependencies:

   ```powershell
   npm install --prefix backend
   ```

3. Copy `backend/.env.example` to `backend/.env` and configure valid values:
   - `PORT=5000`
   - `NODE_ENV=development`
   - `SUPABASE_URL=https://<project-ref>.supabase.co`
   - `SUPABASE_PUBLISHABLE_KEY=<supabase-publishable-key>`
   - `SUPABASE_SERVICE_ROLE_KEY=<supabase-service-role-key>` *(server-side only — never expose in `Frontend/` or commit to git)*
   - `FRONTEND_URL=http://127.0.0.1:5500,http://localhost:5500`
   - `PASSWORD_RESET_REDIRECT_URL=http://127.0.0.1:5500/pages/reset-password.html`
   - Optional: `ADMIN_REGISTRATION_KEY` (16+ chars for CLI/API admin provisioning), `CAPTCHA_TTL_SECONDS` (60–900, default `300`)

4. Verify Supabase connectivity and RLS protection:

   ```powershell
   npm run db:check --prefix backend
   ```

5. Start the backend API:

   ```powershell
   npm run start --prefix backend
   ```

6. Serve `Frontend/` with a local static web server on port `5500` (e.g., `http://127.0.0.1:5500`). For local loopback hosts, `Frontend/assets/js/config.js` defaults API requests to `http://localhost:5000/api`.

## Automated Testing

Run the full backend unit/integration suite:

```powershell
npm test --prefix backend
```

## Security & Database Architecture

- **Authentication & Registration:** Handled via Supabase Auth and `backend/src/controllers/authController.js` protected by server-side SVG CAPTCHA challenges and rate limiters.
  - Public registration creates active `patient` accounts (syncing `public.users` + `public.patients` and reconciling `on_auth_user_created` DB triggers).
  - Non-admin staff roles (`doctor`, `receptionist`, `pharmacist`, `laboratory_staff`, `billing_staff`, `department_head`) register as `pending` and cannot sign in or call protected APIs until approved by an `administrator` via `/api/staff/:id/approve`.
  - Public registration cannot create `administrator` accounts (`403`).
- **Row Level Security (RLS):** Enabled on all `25` public tables (`relrowsecurity = true`) with zero unrestricted `USING (true)` policies and zero anonymous table access. Cross-table `users` ↔ `patients` recursion (`42P17`) is resolved via `SECURITY DEFINER` (`SET row_security = off`) helpers in `curepulse_private` (`supabase/migrations/202612060001_fix_users_rls_recursion_review_only.sql`).
- **HTTP Hardening:** Express runs with `trust proxy = 1`, Helmet security headers, strict production CORS (`FRONTEND_URL`), JSON body limits (`1mb`), sanitized audit logs, and upstream Supabase timeout classification.

## Production Deployment Instructions

### 1. Supabase Configuration
- Review and verify migrations in `supabase/migrations/` (apply `202612020001`, `202612030001`, `202612040001`, `202612050001`, `202612060001`, `202612070001`, `202612080001`, and `202612090001` in that order via the Supabase SQL Editor; each file has a `SET LOCAL curepulse.allow_*` guard that must be uncommented deliberately, so `supabase db push` will intentionally refuse them).
- Configure **Supabase Auth → URL Configuration** (`Site URL`: `https://hms.curepulse.org` and `Redirect URLs`: `https://hms.curepulse.org/pages/reset-password.html`).
- Configure a **custom SMTP provider** in Supabase Auth to avoid built-in email rate limits (`429 over_email_send_rate_limit`) during user signups and password resets.

### 2. Backend Hosting (Node.js Service / Render)
- Blueprint configuration is provided in `render.yaml` (`backend/Dockerfile`).
- Working directory: `backend/`
- Install & start command: `npm install && npm start` (runs `node src/server.js`)
- Set secret environment variables in the host secret manager:
  - `NODE_ENV=production` *(disables loopback CORS origins automatically)*
  - `PORT` (e.g., `5000` or platform-injected port)
  - `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `FRONTEND_URL=https://hms.curepulse.org` *(comma-separated if multiple)*
  - `PASSWORD_RESET_REDIRECT_URL=https://hms.curepulse.org/pages/reset-password.html`
- Terminate TLS/HTTPS at your reverse proxy or load balancer forwarding `X-Forwarded-*` headers (`trust proxy = 1` is preconfigured).
- Health probe endpoint: `GET /api/health`

### 3. Frontend Hosting (Netlify Static Hosting)
- `netlify.toml` publishes `Frontend/` with production security headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`, and `Content-Security-Policy`).
- `Frontend/assets/js/config.js` configures `PRODUCTION_API_BASE_URL` for split-origin hosting (`https://curepulsehms.onrender.com`); update it if your backend API domain changes, or leave empty when reverse-proxied under `/api` on `https://hms.curepulse.org`.


### 4. Container / one-click hosting (added)
- `backend/Dockerfile` builds the API image (`docker build -t curepulse-api backend`). Run with the env vars above; health check uses `/api/health`.
- In production the server refuses to start unless `FRONTEND_URL` and `PASSWORD_RESET_REDIRECT_URL` are `https://` URLs.
- Run **one** API instance (CAPTCHA challenges and rate-limit counters are in process memory) or back them with Redis before scaling out.
- If the frontend and API are on different origins, set `PRODUCTION_API_BASE_URL` at the top of `Frontend/assets/js/config.js`.
- CI: `.github/workflows/ci.yml` runs tests, `npm audit` and the frontend encoding check on every push.
