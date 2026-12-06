# CurePulse Supabase SQL Permissions Report

**Audit date:** 2026-11-29

**Status:** **NOT EXECUTED — staging/disposable Supabase environment not confirmed**

No SQL was executed, no grants or revokes were applied, no RLS policies or
migrations were changed, and no database data was modified.

## 1. Environment and target identification

The following repository and environment facts were inspected:

- `backend/.env` is present.
- `backend/.env.example` documents:
  - `SUPABASE_URL`
  - `SUPABASE_PUBLISHABLE_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY`
  - `FRONTEND_URL`
  - `PASSWORD_RESET_REDIRECT_URL`
- The actual environment values and credentials were not printed or copied.
- Supabase CLI is unavailable in the current environment.
- No `supabase/config.toml` or Supabase project configuration file exists.
- No project link, migration history, staging indicator, database connection
  string, or deployment project name is available.

The evidence does not establish whether `SUPABASE_URL` belongs to staging,
development, or production. The target therefore remains **unverified**.
Execution is blocked by the safety requirement that a staging/disposable
database be positively identified before migration changes.

The project owner confirmed that this is the only Supabase project and that it
has not been explicitly designated staging or disposable. It must therefore be
treated as **potentially production**. No SQL migration or database change is
authorized for this project.

The previous bounded read-only connectivity probe did not complete. This is
not evidence of project reachability or staging status, and no live SQL
catalog query was attempted.

## 2. Supabase permission inspection

The existing repository has one read-only metadata artifact and several review
drafts:

- `security/review/live_supabase_metadata_audit.sql`
- `security/review/rls_remediation_draft.sql`
- `supabase/migrations/202607110001_curepulse_rls_proposal.sql`
- `supabase/migrations/202611280001_registration_service_role_grants.sql`
- `security/review/rls_catalog_comparison_proposal.md`
- `security/review/rls_remediation_report.md`

The supplied live catalog evidence reports:

- RLS enabled on 22 public tables.
- FORCE RLS disabled on the 22 reported tables.
- The only returned RLS policy is `users_select_own_profile`.
- Authenticated effective access includes:
  - SELECT on `users`.
  - CRUD on `patients`.
  - No effective CRUD in the reported summary for the remaining tables.
- The supplied sequence report says `USAGE`, `SELECT`, and `UPDATE` are false
  for `anon`, `authenticated`, and `service_role` on the reported public
  sequences.
- `service_role` is reported as `BYPASSRLS=true` but not a superuser.
- The live effective privilege export is incomplete for complete table,
  column, sequence, role-membership, inherited, and default ACL verification.

These findings are evidence from supplied catalog exports, not freshly executed
SQL tests in this session.

## 3. SQL operations enabled

**No SQL operations were newly enabled or granted.**

The application currently has source-level support for Supabase operations,
but database privilege readiness has not been established.

The following operation categories are not currently verified against a live
staging database:

| Operation category | Status |
|---|---|
| SELECT | NOT VERIFIED |
| INSERT | NOT VERIFIED |
| UPDATE | NOT VERIFIED |
| DELETE | NOT VERIFIED |
| CREATE TABLE | NOT VERIFIED |
| ALTER TABLE | NOT VERIFIED |
| CREATE INDEX | NOT VERIFIED |
| Foreign keys and constraints | NOT VERIFIED |
| CREATE FUNCTION | NOT VERIFIED |
| CREATE OR REPLACE FUNCTION | NOT VERIFIED |
| CREATE TRIGGER | NOT VERIFIED |
| CREATE POLICY / ALTER POLICY | NOT VERIFIED |
| GRANT / REVOKE | NOT VERIFIED |
| Sequence USAGE / UPDATE | BLOCKED / NOT VERIFIED |
| Schema migration execution | NOT VERIFIED |
| Database schema inspection | Source SQL prepared; live execution not performed |

## 4. Required access-level design

### A. Migration administrator

An administrative migration workflow should use a controlled migration identity
with only the migration-required authority to:

- Create and alter Supabase/PostgreSQL objects.
- Create indexes, constraints, functions, triggers, and policies.
- Execute reviewed migrations in a transaction where practical.
- Grant and revoke narrowly scoped privileges.
- Inspect catalog and effective role privileges.

This role must not be embedded in frontend code or exposed to browser clients.

No migration administrator credential or login was identified.

### B. Backend service

The backend registration and staff onboarding paths use a separate Supabase
service-role client. Its privileges should remain restricted to:

- `public.users`
- `public.patients`
- Only the columns and sequences required by registration and cleanup.
- Supabase Auth administration when explicitly needed for staff onboarding.

The service role must not be used for ordinary hospital CRUD operations.

No live service-role table or sequence grants were confirmed.

### C. Authenticated application users

The caller-token Express client uses the PostgreSQL `authenticated` role.
Database access must remain dependent on RLS and should be limited to:

- The signed-in user's own profile.
- Patient-owned records.
- Doctor assignment relationships.
- Receptionist/admin operational routes.
- Billing and laboratory role scopes.
- Pharmacy catalogue operations.
- Explicitly verified Department Head directory scope.

No authenticated role should receive an unrestricted table grant or the ability
to change identity, role, or ownership fields.

## 5. Permissions intentionally restricted

The following broad permissions are intentionally **not** enabled:

- No unrestricted `GRANT ALL` for `anon`, `authenticated`, or `service_role`.
- No `TRUNCATE` for application roles.
- No trigger or maintenance privileges for application roles.
- No `REFERENCES` privileges for application roles.
- No authenticated access to:
  - `audit_logs`
  - `medicine_batches`
  - `prescriptions`
  - `prescription_items`
  - `stock_movements`
- No live policy enabling Department Head department isolation until an actual
  department mapping is verified.
- No `FORCE RLS` or RLS disablement.
- No migration or destructive database operation.

## 6. Tables and schemas affected by prepared remediation

The existing remediation drafts reference public tables:

- `users`
- `patients`
- `doctors`
- `departments`
- `appointments`
- `admissions`
- `discharges`
- `wards`
- `beds`
- `medical_records`
- `medicines`
- `lab_tests`
- `lab_reports`
- `invoices`
- `invoice_items`
- `payments`
- `hospital_settings`
- `audit_logs`
- `medicine_batches`
- `prescriptions`
- `prescription_items`
- `stock_movements`

A private helper-function candidate schema is also defined in the remediation
draft:

- `curepulse_private`

No table, schema, policy, function, trigger, sequence, or grant exists in this
file or has been applied by this audit.

Every table name and column must be rechecked against the exact live catalog
before applying a migration.

## 7. RLS policy status

Current reported status:

- RLS: enabled on all 22 public tables in the supplied catalog evidence.
- FORCE RLS: disabled.
- Existing policy evidence: own-profile SELECT policy on `users`.
- No complete live policy set was verified for patient, doctor, appointment,
  admission, discharge, laboratory, billing, department, or settings access.

Required policy work before execution:

1. Preserve `users_select_own_profile`.
2. Align the canonical application role check with live PostgreSQL constraints.
3. Resolve whether `department_head` and `laboratory_staff` are supported.
4. Verify or add a Department Head-to-department mapping.
5. Add narrowly scoped policies for each operation and role.
6. Restrict patient, doctor, admission, discharge, and billing relationships.
7. Prevent direct writes to identity and ownership columns.
8. Test permissive-policy interaction; policy additions can widen access.

The existing RLS proposal and remediation draft must not be applied as-is.

## 8. Migration execution status

Migration execution: **NOT STARTED**

The following migrations remain unapplied or unexecuted by this environment:

- `supabase/migrations/202607110001_curepulse_rls_proposal.sql`
- `supabase/migrations/202611280001_registration_service_role_grants.sql`
- `security/review/rls_remediation_draft.sql`

Reasons execution was not attempted:

- Staging/development project not positively identified.
- Supabase CLI/configuration unavailable.
- Migration history unavailable.
- Complete live column, FK, sequence, grant, role-membership, and policy catalog
  unavailable.
- Supplied role constraints conflict with backend role values.
- Department Head ownership mapping is not verified.
- Direct authenticated writes cannot currently reproduce all backend field
  validation with RLS alone.

## 9. Successful SQL tests

No SQL operation was executed against Supabase in this session.

Source-level test evidence that remains valid:

- 218 backend tests passed.
- 0 backend tests failed.
- 0 backend tests skipped.
- 24 frontend JavaScript files passed syntax checks.
- All 33 HTML local references passed.
- 33 authentication/public pages passed browser overflow checks.
- Representative internal workspaces passed page-level overflow checks.

These tests did not connect to or modify Supabase and must not be counted as
live SQL verification.

## 10. Failed SQL tests

No SQL tests were executed.

Therefore:

- 0 SQL tests failed.
- 0 live SQL tests passed.
- Database operation success remains **NOT VERIFIED**.
- Migration execution remains **NOT VERIFIED**.

## 11. Known permission and SQL blockers

1. **Target project classification**
   - Staging status cannot be confirmed.
   - Execution is blocked.

2. **Table and row privileges**
   - Supplied evidence reports RLS with only the users self-profile policy.
   - Most operational tables have no verified caller policy.

3. **Sequence privileges**
   - Supplied sequence evidence reports no `USAGE` or `UPDATE` for application
     roles.
   - Generated primary-key inserts may fail even after table grants are fixed.

4. **Service-role privileges**
   - Registration/staff service-role table and sequence operations remain
     unverified.
   - `BYPASSRLS` does not grant table privileges.

5. **Role constraint mismatch**
   - Backend supports `department_head` and `laboratory_staff`.
   - Supplied live role CHECK evidence does not include those values.
   - Legacy `nurse`/`lab_technician` values are outside canonical backend roles.

6. **Department Head mapping**
   - No verified FK or column assigns a Department Head to a department.

7. **Incomplete catalog evidence**
   - Complete column types, defaults, identity fields, foreign keys, indexes,
     role memberships, effective sequence grants, and function metadata remain
     unverified.

8. **Direct writes**
   - RLS row policies do not enforce every backend field-validation rule.
   - Direct PostgREST writes may bypass Express field restrictions.

## 12. Rollback guidance

No rollback is required because no database object or privilege was changed.

Before a future staging migration:

1. Capture before-state SQL for:
   - Table and column grants.
   - Schema grants.
   - Sequence grants.
   - RLS and force flags.
   - Named policies.
   - Functions, triggers, owners, and search paths.
   - Migration history.
2. Execute changes inside a reviewed migration transaction where possible.
3. Retain exact rollback SQL for only the objects and privileges added.
4. Do not blindly restore broad grants.
5. Re-run registration, profile, CRUD, role, ownership, and denied-access tests.
6. Compare effective privilege state before and after.
7. Require explicit operator approval before any production deployment.

## 13. Remaining permission problems

- Live staging target not confirmed.
- Supabase CLI unavailable.
- Migration history unavailable.
- Live SQL catalog has not been refreshed by this session.
- Table grants and RLS policies are incomplete.
- Service-role table and sequence grants are unverified.
- Authenticated generated-ID sequence access is unverified.
- Department Head mapping is missing.
- Canonical role constraints are inconsistent.
- Direct PostgREST field mutation remains an unresolved boundary.
- No live unauthorized/authorized SQL test matrix has been executed.

## 14. Required next step before execution

Provide or configure a verified disposable/staging Supabase project, then:

1. Obtain the full read-only catalog export.
2. Confirm project and migration status.
3. Reconcile role constraints and Department Head mapping.
4. Test the service-role registration and cleanup path with synthetic users.
5. Apply a narrowly scoped staging migration.
6. Test:
   - anonymous access;
   - application CRUD;
   - RLS row scope;
   - sequence-backed inserts;
   - direct PostgREST denies;
   - authorized service-role operations;
   - function and trigger behavior;
   - rollback.
7. Record actual passed/failed SQL tests in this report.

No production or unclassified database should be changed.

## 19. Phase 1 completion evidence

### Completed safely

- Inspected every SQL file in the repository.
- Reviewed all Supabase migration and security-review drafts.
- Reviewed backend table targets across controllers, middleware, services, and
  registration/staff provisioning code.
- Identified 22 public table names referenced by the supplied catalog evidence
  and proposals.
- Reviewed registration cleanup, staff invitation cleanup, and Auth
  administration use of `service_role`.
- Identified that ordinary authenticated API operations use caller bearer
  tokens, not PostgreSQL application roles.
- Identified the sequence dependency for generated-ID inserts.
- Identified the role mismatch between backend canonical roles and supplied
  live database role CHECK values.
- Prepared a staging-only preflight migration.
- Prepared a staging-only rollback placeholder that must be replaced with exact
  reversible statements after final migration approval.
- Added local source-safety tests for staging guards, review-only migrations,
  canonical roles, registration, and staff provisioning boundaries.

### Local test evidence

- Existing and new backend suite: **223 tests passed, 0 failed, 0 skipped**.
- 223 includes the five new source-safety tests.
- Test evidence is mocked/source-level only.
- It does not verify SQL, live grants, RLS, service-role privileges, sequences,
  or Supabase Auth behavior.

### Database objects reviewed

From supplied metadata and repository SQL:

- 22 public tables: admissions, appointments, audit_logs, beds, departments,
  discharges, doctors, hospital_settings, invoice_items, invoices, lab_reports,
  lab_tests, medical_records, medicine_batches, medicines, patients, payments,
  prescription_items, prescriptions, stock_movements, users, wards.
- RLS is reported enabled on all 22.
- FORCE RLS is reported disabled.
- Only `users_select_own_profile` is confirmed from the returned policy evidence.
- The live role CHECK allows legacy `nurse` and `lab_technician`, while it does
  not include canonical `department_head` or `laboratory_staff`.
- `service_role` is reported as `BYPASSRLS=true` and not a superuser.
- Supplied effective sequence metadata reports no sequence `USAGE` or `UPDATE`
  for `anon`, `authenticated`, or `service_role`.

These are supplied-evidence findings, not newly executed staging SQL results.

## 20. Missing or overly permissive policy findings

### Confirmed missing

- No verified policies for ordinary CRUD on appointments, admissions,
  discharges, doctors, departments, wards, beds, medical records, medicines,
  laboratory tables, invoices, invoice items, payments, or settings.
- No verified update policy for the authenticated own-profile route.
- No verified Department Head department scope.
- No verified laboratory assignment scope.
- No verified billing department-report scope.
- No verified direct-write field restrictions.

### Existing draft-policy risks

The existing RLS proposal is broader than the current backend in several areas:

- It includes writes and policies for tables for which the live catalog and
  backend workflow are incomplete.
- Its doctor patient policy can be broader than appointment-status-specific
  backend access.
- It grants or proposes write paths for laboratory reports and medicine/batch
  workflows that are not fully implemented or verified.
- It does not establish the Department Head-to-department mapping.
- It does not fully distinguish direct PostgREST mutations from validated
  Express controller writes.
- Its permissive policies may combine through OR and unintentionally widen
  access if an existing policy is preserved.

The original RLS proposal and remediation draft must remain unapplied.

## 21. Backend registration and provisioning findings

### Patient registration

- Creates a Supabase Auth user.
- Inserts `public.users` through the service-role client.
- Inserts `public.patients` through the service-role client.
- Requires exact `users` and `patients` sequence/default behavior.
- Performs cleanup after partial profile or patient failure.
- Does not retry duplicate cleanup attempts.
- Application-level verification occurs after provider sign-in.

### Staff provisioning

- Requires an admin-authenticated Express request.
- Invites or creates the Supabase Auth user.
- Inserts only a public `users` profile.
- Cleans the profile and Auth user after failure.
- Accepts canonical roles, but the database role constraint may reject some.
- Uses the service-role key from server environment configuration.

### Session concerns

- Login can create a provider session before inactive, missing-profile, or
  unknown-role checks reject application access.
- The provider-side revocation behavior for those denied branches remains
  unverified.
- Logout sends both access and refresh tokens and calls Supabase sign-out.
- Browser token storage is a separate XSS-risk decision.

## 22. Exact remaining blockers

1. Staging project not configured or independently verified.
2. Staging project reference not available.
3. Full live column/default/identity output unavailable.
4. Full FK, PK, unique, check, index, and constraint output unavailable.
5. Effective live table/column/sequence ACL output unavailable.
6. Role membership/default ACL provenance unavailable.
7. Auth signup trigger body and attachment unavailable.
8. Live canonical role constraint unresolved.
9. Legacy role migration decision unresolved.
10. Department Head mapping unresolved.
11. Laboratory assignment model unresolved.
12. Billing report scope unresolved.
13. Invoice/payment compensation authorization unresolved.
14. Direct PostgREST write boundary unresolved.
15. Service-role sequence privileges unresolved.
16. Authenticated sequence privileges unresolved.
17. No live SQL tests executed.
18. No rollback test executed.

## 23. Phase 2 hold

Phase 2 is not started.

Required to start:

1. Independently verify a separate CurePulse-Staging project.
2. Approve an exact staging project reference.
3. Confirm the reference differs from the potentially-production project.
4. Configure the local migration environment for staging only.
5. Capture pre-change catalog and migration history.
6. Approve a non-draft migration and exact rollback SQL.

Until those gates are met:

- No SQL execution.
- No migration application.
- No RLS test claims.
- No live registration test claims.
- No live service-role test claims.
- No deployment or readiness claim.

## 15. Source and migration review completed

The following source-code and migration reviews were completed without SQL
execution:

- Registration creates an Auth user, inserts `users`, inserts `patients`, and
  performs cleanup after partial failure.
- Staff invitation inserts a public `users` profile after creating an Auth
  user and attempts cleanup on failure.
- Login validates credentials before loading the application profile and status.
- Login can create a provider session before rejecting inactive, missing-profile,
  or unknown-role application profiles.
- Logout requires both bearer access and refresh tokens and calls provider sign-out.
- Refresh creates a token client, validates the refreshed profile, and then
  returns a new session.
- The existing role list supports `admin`, `doctor`, `patient`, `receptionist`,
  `pharmacist`, `laboratory_staff`, `billing_staff`, and `department_head`.
- The supplied live role constraint still conflicts with canonical
  `department_head` and `laboratory_staff` values.
- The supplied live role constraint contains legacy `nurse` and `lab_technician`
  values not recognized by the backend.
- Department Head has no verified department assignment relationship.
- Laboratory staff can reach the lab-report route, and the existing
  controller does not apply an assignment filter.
- Billing, appointment, admission, discharge, and medical-record direct writes
  do not expose every backend field restriction through RLS row predicates.
- Generated-ID inserts depend on confirmed sequence defaults and sequence ACLs.
- The existing RLS proposal defines broad role policies and must not be applied
  as-is.
- The existing remediation draft also remains a candidate only and requires
  complete live catalog and role/relationship verification.

## 16. Staging preparation artifacts

Prepared review artifacts:

- `security/review/CUREPULSE_STAGING_MIGRATION_CHECKLIST.md`
- `supabase/migrations/202611290001_curepulse_staging_permission_preflight.sql`
- `supabase/rollback/202611290001_curepulse_staging_permission_rollback.sql`

The preflight migration and rollback files contain staging guards and perform
no mutation. They must not be applied until the separate project identity is
independently verified.

The rollback file is intentionally incomplete. It must be replaced with exact
reversible statements only after the final staging migration is approved and
the pre-change policy/ACL state is captured.

## 17. Final unresolved database permissions

The following remain unresolved:

- Complete public table/column catalog.
- Complete FK, constraint, and index catalog.
- Effective table, column, sequence, role, and default ACLs.
- Auth signup trigger body and owner.
- Canonical database role constraint.
- Legacy role retention or migration policy.
- Department Head-to-department assignment.
- Laboratory report assignment scope.
- Service-role registration table and sequence grants.
- Staff invitation table and Auth administration privileges.
- Authenticated sequence `USAGE` or `UPDATE`.
- Direct PostgREST ownership/status field constraints.
- Billing compensation and payment cleanup authorization.
- Policy interaction with existing `users_select_own_profile`.

## 18. Project hold status

No staging project is configured or independently verified.

No live SQL connection was opened.

No migration was executed.

No database operation, privilege, policy, function, trigger, sequence, or
table was changed.

Do not proceed to execution until a separate, independently verified
CurePulse-Staging project is available.
