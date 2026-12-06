# CurePulse registration approval design

**Status: proposed, review-only.** This document records the intended application design. It does not authorize or describe an applied database change. No SQL has been executed and no live Supabase state has been verified here.

## Role policy

The canonical application roles are `patient`, `doctor`, `nurse`, `receptionist`, `pharmacist`, `laboratory_staff`, `billing_staff`, `department_head`, and `admin`.

Public registration is limited to the eight non-admin roles. `admin` is never selectable on the public form. Any future admin account must be provisioned through a non-public, audited process and approved by a different active administrator; first-admin bootstrap requires a trusted out-of-band procedure. No `super_admin` role is introduced.

## Proposed request lifecycle

1. The public form submits an application to the backend with one allowed non-admin role and role-specific details.
2. The backend validates and stores the request as pending. Do not create a Supabase Auth user, application profile, patient/staff row, password, or session at this stage.
3. Verify applicant email ownership before placing a request in the review queue. Store supporting documents privately and expose them only to authorized reviewers.
4. An authenticated administrator reviews the request and its documents, then approves or rejects it. A decision is accepted only while the request is pending.
5. On approval, a server-only, idempotent provisioning flow creates/invites the Auth identity and provisions the approved application role. Mark the request complete only after required provisioning succeeds.
6. On rejection, retain the decision, reviewer, timestamp, and reason; do not create an Auth identity or application profile.

Do not store plaintext passwords or reusable plaintext invitation/verification tokens. Keep provisioning state for safe retry and audit events for review history. Duplicate requests and existing Auth/profile email conflicts must be handled without creating orphaned or duplicate accounts.

## Auth trigger and profile writer

The existing registration controller currently performs Supabase Auth signup and manually inserts a `users` row. A supplied audit summary mentioned a possible Auth-user trigger, but the live trigger attachment, function body, and behavior have not been verified.

The new public request path must not create Auth users or profiles. For approved provisioning, exactly one process owns profile creation:

- If an Auth trigger is verified and suitable, it is the sole profile writer; the backend must not also insert the same profile.
- If no suitable trigger exists, the backend provisioning service is the sole profile writer.
- If the trigger is unsuitable, changing it requires separate database review and approval.

Do not enable public Auth signup as a second path to an active application profile. Verify Auth configuration and trigger behavior before implementation.

## API and authorization

- Preserve the existing registration endpoint shape where feasible, but change it to submit an application rather than create an active account.
- Add admin-protected list, search/filter, detail, approve, reject, and audit-history operations.
- Apply authentication and an explicit `admin` role check before any service-role database operation.
- Load the requested role from the stored request. Never accept role, reviewer, status, or user ID as authoritative from the browser.
- Prevent self-approval using the applicant's verified identity, record the responsible administrator and timestamp, and make decisions single-transition and retry-safe.
- Do not assume service-role access replaces route authorization or RLS for direct client access.

## Storage and RLS requirements

Pending requests, review decisions, audit events, and supporting-document metadata must not be directly readable or writable by `anon` or ordinary `authenticated` users. Public submissions and reviewer operations should pass through validated backend endpoints. Store documents in private storage and authorize reviewer access server-side.

Keep application tables protected by verified, least-privilege RLS and grants. Do not disable RLS or treat local policy drafts as deployed state. Do not define profile relationships or role-specific database fields until current columns, keys, constraints, and foreign keys have been verified.

## Account activation and password recovery

Pending and rejected applicants have no Auth account and cannot obtain an application session. Only after approval does the system issue an invitation and provision the approved role. Login, token refresh, protected middleware, and RLS must continue to reject inactive profiles.

Forgot-password responses remain non-enumerating. Password recovery must not create an account, change a role, or activate a profile. Recovery for any legacy inactive account must leave it inactive and unable to use protected functionality.

## Permission-scope notes

Use explicit route allowlists; adding `nurse` to a shared role list must not implicitly grant broad directory access. Proposed nurse access is limited to verified assigned-care workflows and remains blocked until assignment relationships and a least-privilege matrix are approved. Department-head access must be department-scoped only after the actual user-to-department mapping is established. Laboratory access must not expose unassigned reports.

The existing login page and its CSS/JavaScript are protected. The current login flow does not support a nurse role/dashboard; nurse sign-in therefore requires a separately approved compatible access path or a change to that restriction before nurse access can be considered complete.

## Required pre-implementation verification

- Complete live schema, role-constraint, foreign-key, RLS, grant, and sequence evidence.
- Auth trigger definition, attachment, and behavior; public Auth signup configuration.
- Role-specific form fields, required documents, retention rules, and reapplication policy.
- Supabase invitation and recovery behavior in a non-production environment.
- A role-by-role API and RLS test matrix, including denied cross-role and ownership cases.

Until that evidence and separate database approval are available, registration approval remains a design only.
