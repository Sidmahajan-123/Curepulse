# Supabase Metadata Audit and Role Verification Plan

**Status:** Static review only. No Supabase connection, catalog export, staging project, role test, or migration execution was available or performed.

## Metadata audit script review

Inspected the complete [`live_supabase_metadata_audit.sql`](./live_supabase_metadata_audit.sql). Its 20 numbered executable statements are `SELECT` queries against PostgreSQL/Supabase catalog views and metadata functions. No statement in the file executes `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `CREATE`, `GRANT`, `REVOKE`, `SET`, `CALL`, `DO`, or `COPY`.

The script is read-only with respect to the database: it inspects metadata and does not change schema, data, permissions, policies, or settings. The queries may reveal schema/security metadata, but they do not select hospital table rows.

| Section | What it returns |
|---|---|
| 1 | Public relations (tables, views, materialized views, foreign tables, sequences), owner and RLS flags. |
| 2 | Public table columns: declared/underlying types, nullability, defaults, identity/generated properties and collation. |
| 3 | Public primary, foreign, unique, check and exclusion constraints, definitions, referenced relations and validation/deferred flags. |
| 4 | Whether a visible `public.users.auth_user_id` to `auth.users.id` foreign key exists, with matching definition/count. |
| 5 | Public table indexes, including primary/unique status, validity/readiness and definitions. |
| 6 | RLS-enabled and FORCE-RLS state and owner for each public table/partition. |
| 7 | Visible policies on public tables: roles, command, permissive mode, `USING` and `WITH CHECK`. |
| 8 | Effective table privileges for `anon`, `authenticated`, and `service_role`, plus explicit `PUBLIC` ACL privileges. This section does not report `postgres` table privileges. |
| 9 | Explicit column-level ACL entries on public tables. These are not, by themselves, a complete effective-privilege calculation. |
| 10 | Effective `USAGE`/`CREATE` on `public`, `auth` and `curepulse_private` for the target roles, plus direct `PUBLIC` schema grants. |
| 11 | Public sequence owners and effective `USAGE`, `SELECT` and `UPDATE` privileges for the target roles. |
| 12 | Explicit `PUBLIC` ACL entries on public sequences. |
| 13 | Attributes of `anon`, `authenticated`, `service_role`, `postgres` and `authenticator`, including superuser, login and BYPASSRLS flags. |
| 14 | Role-membership edges relevant to those roles, including grantor and membership options where supported. |
| 15 | Default ACLs for future tables/views, sequences, functions, types and schemas, by object creator and grantee. |
| 16 | Owners and RLS flags for public relations and sequences. |
| 17 | User-defined triggers on public tables, including trigger definitions and trigger-function owner/name. |
| 18 | Public views/materialized views and their recorded dependencies on public tables. |
| 19 | Function signatures, owners, SECURITY DEFINER status, volatility, result type and function-level settings. Function source bodies are not returned. |
| 20 | Effective function EXECUTE privileges for the target roles and explicit `PUBLIC` EXECUTE ACLs for functions in `public` and `curepulse_private`. |

### Output handling

Section 19 returns `proc.proconfig`, which can contain arbitrary function-level settings. The expected values are commonly settings such as `search_path`, but the catalog does not guarantee that all values are non-sensitive. Review/redact that field before sharing exports; do not share any custom setting value that could contain a secret. Constraint/default/trigger/function metadata can also expose implementation details even though it contains no table-row data.

Section 9 reports explicit column ACLs and must be interpreted alongside effective table privileges, role inheritance, and ownership. Empty results can mean either absence or restricted catalog visibility, as the script comments state.

## Collecting live metadata safely

No live output has been collected. The local environment had no `supabase`, `psql` or `pg_dump` command, no configured `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` or `DATABASE_URL`, and no `supabase/config.toml`. The user also confirmed that no separate staging project currently exists. These are environment checks only; no credential values were read.

To collect the metadata, an authorized project owner should:

1. Open the Supabase Dashboard and explicitly verify the selected project and environment before opening SQL Editor.
2. Use an account authorized to read the relevant catalogs. Do not paste credentials, tokens, patient data or secrets into the SQL file or report.
3. Review the script and run each numbered `SELECT` separately, preserving each result set and its section number.
4. Export metadata results only. Review section 19's `proconfig` values and redact any sensitive custom setting before sharing.
5. If a catalog query is denied, ask the database owner to run that same read-only query. Do not broaden grants or switch to an unapproved production credential.
6. Record the project/environment and collection time with the exports. Treat empty or NULL results cautiously.
7. Do not run either migration draft as part of this collection.

Until those outputs are returned, table/column types, constraints, live policies, effective privileges, sequences, functions and current Supabase state remain **unverified**.

## Local backend access-control evidence

These are source-code observations, not live database findings:

- Authenticated requests use the caller's bearer token to construct `req.supabase`; normal controller requests therefore rely on authenticated-role PostgREST privileges and RLS. The service-role client is separately created in authentication/staff onboarding code; its key value was not accessed.
- Department and doctor list routes allow every application role, and their controllers query all departments/doctors without a Department Head-specific filter. This does not meet the stated “own department only” restriction.
- Department Head is not allowed by the current appointment, reports or medical-record route role lists. There is no department schedule route/controller in the inspected backend.
- No explicit medical-record consent/permission check or Department Head-to-department mapping was found in the inspected backend source. The actual database may contain relevant columns/relationships, but that cannot be assumed without catalog results.
- The lab-report controller filters results for patients and doctors, but not for `laboratory_staff`; the latter path can return all rows visible to the caller. This needs an explicit product rule and corresponding backend/RLS scope before granting that role report access.
- The revenue-report route is restricted to Admin and Billing. Its controller reads payments/invoices across departments and aggregates them; it must not be exposed to Department Heads without a department-scoped implementation.
- Existing RLS SQL files are drafts. No evidence here proves they are applied or that their referenced tables/columns exist.

## Role-based verification plan

**No role test has been executed.** There is no confirmed non-production project or synthetic test data. All test outcomes below are therefore **NOT TESTED**, not PASS. Creating a staging project, synthetic users or database records was not attempted.

### Staging fixture requirements

After confirming a non-production project and reviewing the actual schema, create only synthetic fixtures through an approved staging-only process. At minimum, the fixture set should support:

- One synthetic account for each of the eight roles.
- Two departments and Department Heads assigned to different departments, if the verified schema supports that relationship.
- Doctors in both departments; patients with assigned and unassigned appointments; appointments covering the application's observed `scheduled`, `confirmed`, `completed` and `cancelled` statuses.
- Synthetic medical records, lab reports, invoices/payments and medicine records only where the actual schema and supported workflows permit them.
- An explicit medical-record permission/consent fixture only if the real schema has a verified representation for it.

Do not add guessed tables or columns. If the schema has no existing representation for department-head assignment, schedule authorization or explicit medical-record permission, stop and resolve the data model before writing migrations or seeding fixtures.

### Per-role test matrix

| Role | Positive-path checks to run | Negative-path checks to run | Result |
|---|---|---|---|
| Admin | Exercise the Admin-authorized management, settings and reporting endpoints and only the operations allowed by the verified policy design. | Unauthenticated/anon access; role/profile tampering; operations outside the approved admin surface. | **NOT TESTED** |
| Doctor | Read assigned patients/appointments and eligible clinical records; create/update records only through authorized doctor workflows. | Other doctors' patients/records; unrelated appointments; medical-record DELETE (the current route is Admin-only); forged doctor/patient IDs. | **NOT TESTED** |
| Patient | Read own profile, appointments, medical records, lab reports and invoice/payment views; create only own permitted appointment operations. | Read/update/delete another patient's rows; change own role or ownership; access unrelated clinical/billing rows. | **NOT TESTED** |
| Receptionist | Exercise patient demographic, appointment, admission/discharge and ward/bed operations allowed by current routes. | Medical records, unrestricted lab reports, billing/payment changes and Admin-only deletion/settings operations. | **NOT TESTED** |
| Billing | Read/manage invoices and invoice items; read/create payments; use authorized revenue reports. | Clinical records, unrelated patient data, payment update/delete, invoice delete (Admin-only), and unrestricted department-head access. | **NOT TESTED** |
| Pharmacist | Read/create/update medicines as allowed by current routes. | Medicine deletion (Admin-only), clinical records, billing, and unsupported prescription/stock workflows. | **NOT TESTED** |
| Laboratory | Read authorized lab tests and reports under the agreed assignment/privacy rule. | Reports for unauthorized patients/departments and all write/delete operations absent from current lab routes. | **NOT TESTED** |
| Department Head | After implementing an actual assignment mapping: read only own department, assigned doctors, department appointments and department-scoped reports; access a patient's record only when the verified clinical relationship and explicit permission rule both pass. | Other departments, unrelated doctors/appointments/patients, records without explicit permission, hospital-wide billing/admin data, and unauthorized schedule changes. | **NOT TESTED** |

For every positive and negative case, test both:

1. The Express endpoint with the corresponding synthetic user's session.
2. Direct Supabase PostgREST access with that same user's access token and the project publishable key, bypassing Express. This checks whether RLS independently enforces the rule. Never use a service-role key for user-role tests.

Record only role, endpoint/operation, synthetic fixture label, expected result, observed HTTP/database result, and PASS/FAIL. Do not record tokens, passwords, API keys, real patient data, or sensitive response bodies. Add explicit unauthenticated/anon negative tests. A test is PASS only after it has actually run in the confirmed staging project.

## Current outcome and blockers

- **Metadata queries:** statically confirmed read-only; not executed.
- **Database schema, current RLS, grants and actual operation success:** not verified.
- **Staging environment:** user reports no separate staging project exists; its existence was not independently checked.
- **All eight role test suites:** NOT TESTED; no test outcomes are available.
- **Department Head requirement:** not implemented. Current unfiltered department/doctor list routes conflict with own-department-only access; appointment/report/medical-record features are not exposed to this role. The assignment, schedule and explicit-permission data model must be verified before implementation.
- **Migration status:** no migration was applied or changed. Do not apply either draft until catalog evidence, policy design, schema compatibility and staging role tests are available.
