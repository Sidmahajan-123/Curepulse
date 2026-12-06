# CurePulse Staging Migration Checklist

**Status:** PREPARATION ONLY

Do not use this checklist against the existing project. That project is
potentially production and has not been confirmed disposable.

## 0. Project identity gate

- [ ] Independently verify project name is `CurePulse-Staging`.
- [ ] Verify the staging project reference with the Supabase dashboard.
- [ ] Confirm the staging dashboard URL matches `SUPABASE_URL`.
- [ ] Confirm migration history belongs to CurePulse-Staging.
- [ ] Capture project identity evidence for the change record.
- [ ] Confirm synthetic data is isolated from production.
- [ ] Confirm no production backup, table, or credential is reused.
- [ ] Configure separate staging publishable and service-role keys.
- [ ] Never use existing production keys in staging or local configuration.

## 1. Read-only catalog capture

- [ ] Capture all public relation names and RLS/force flags.
- [ ] Capture all public table columns, types, nullability, defaults, and identity
  flags.
- [ ] Capture PK, FK, unique, check, and exclusion constraints.
- [ ] Capture indexes and sequence definitions.
- [ ] Capture table policies, commands, roles, `USING`, and `WITH CHECK`.
- [ ] Capture effective table privileges for `anon`, `authenticated`, and
  `service_role`.
- [ ] Capture explicit column privileges.
- [ ] Capture schema, role membership, and default ACL metadata.
- [ ] Capture sequence ACLs and effective sequence privileges.
- [ ] Capture trigger names, owners, functions, and attachments.
- [ ] Capture the `handle_new_auth_user` trigger body and owner.
- [ ] Export aggregate role counts only; do not dump real patient rows.

## 2. Pre-migration decisions

- [ ] Reconcile backend roles with the live role constraint.
- [ ] Decide whether `department_head` is a supported stored role.
- [ ] Decide whether `laboratory_staff` is a supported stored role.
- [ ] Decide whether legacy `nurse` and `lab_technician` values remain valid.
- [ ] Decide whether `nurse` needs a separate dashboard and assignment model.
- [ ] Verify an actual Department Head-to-department mapping.
- [ ] Verify a laboratory assignment model for lab report access.
- [ ] Approve the exact doctor-to-patient appointment status scope.
- [ ] Decide direct PostgREST write boundaries for ownership/status fields.
- [ ] Decide how invoice/payment compensation cleanup is performed.
- [ ] Decide whether registration also depends on an Auth signup trigger.
- [ ] Verify staff onboarding role/constraint compatibility.

## 3. Migration design approval

- [ ] Reject the existing RLS proposal as-is.
- [ ] Reject the existing remediation draft as-is.
- [ ] Keep RLS enabled; do not disable or add FORCE RLS automatically.
- [ ] Keep the existing users self-profile policy.
- [ ] Avoid broad `FOR ALL` policies.
- [ ] Avoid blanket grants to `PUBLIC`, `anon`, or `authenticated`.
- [ ] Do not grant `TRUNCATE`, `TRIGGER`, `REFERENCES`, or `MAINTAIN`.
- [ ] Add only route-required table and column privileges.
- [ ] Grant exact sequence usage only for confirmed generated-ID defaults.
- [ ] Restrict direct authenticated writes for identity/ownership fields.
- [ ] Keep unimplemented tables denied.
- [ ] Narrow `laboratory_staff` report access with a verified assignment model.
- [ ] Keep Department Head access denied until department mapping exists.
- [ ] Limit service role to registration and staff provisioning operations.
- [ ] Keep service-role credentials server-only.

## 4. Before execution

- [ ] Receive explicit written approval for the staging migration.
- [ ] Snapshot or back up the staging project.
- [ ] Capture pre-change policies, ACLs, sequences, and migration history.
- [ ] Set a session-level staging guard required by the migration.
- [ ] Independently confirm project identity again.
- [ ] Review every SQL statement for destructive operations.
- [ ] Review function owner, `search_path`, and execute privileges.
- [ ] Review policy names and existing permissive-policy interactions.
- [ ] Confirm rollback SQL is approved before migration execution.

## 5. Execution in staging only

- [ ] Execute in CurePulse-Staging with an independently verified migration identity.
- [ ] Execute inside a transaction where supported.
- [ ] Do not run the migration against unclassified or production projects.
- [ ] Record migration version and execution timestamp.
- [ ] Capture migration output and warnings/errors.
- [ ] Capture post-change policy and grant metadata.
- [ ] Stop if a preflight check fails.

## 6. Functional verification

- [ ] Patient registration succeeds with synthetic credentials.
- [ ] Registration creates the application profile and patient record.
- [ ] Registration cleanup succeeds after an injected failure.
- [ ] Staff invitation succeeds only for canonical approved roles.
- [ ] Staff invitation cleanup succeeds after a synthetic failure.
- [ ] Login succeeds for active canonical roles.
- [ ] Inactive profile login is denied.
- [ ] Missing profile login is denied.
- [ ] Unknown role login is denied.
- [ ] Access refresh succeeds and returns a current active profile.
- [ ] Logout invalidates the expected session scope.
- [ ] Profile update cannot change role or identity fields.
- [ ] Unauthorized appointment, admission, and discharge writes are denied.

## 7. RLS verification

Use synthetic JWT users and direct PostgREST requests.

- [ ] Anonymous access to protected public tables is denied.
- [ ] Patient can read only their own profile and records.
- [ ] Patient cannot read another patient.
- [ ] Doctor can read only assigned/scheduled/confirmed/completed data.
- [ ] Doctor cannot read unrelated patient or admission records.
- [ ] Receptionist access matches approved operational routes.
- [ ] Admin access matches approved administrative scope.
- [ ] Billing staff access is limited to billing/report scope.
- [ ] Laboratory staff access is limited to approved lab records.
- [ ] Pharmacist access is limited to the medicine catalogue workflow.
- [ ] Department Head remains denied until mapping and policy are verified.
- [ ] Direct PostgREST spoofed ownership updates are denied.
- [ ] Direct PostgREST role/status mutations are denied where not approved.

## 8. Sequence and privilege verification

- [ ] Confirm exact generated-ID sequence mappings.
- [ ] Confirm `USAGE` or `UPDATE` only where required.
- [ ] Test patient registration inserts.
- [ ] Test staff provisioning inserts.
- [ ] Test appointment, admission, department, doctor, and discharge inserts.
- [ ] Test invoice and invoice-item sequence-backed inserts.
- [ ] Confirm `anon` has no protected-table access.
- [ ] Confirm `authenticated` has no unapproved table operations.
- [ ] Confirm `service_role` has only approved table/sequence operations.
- [ ] Confirm no broad `TRUNCATE`/`REFERENCES`/`TRIGGER`/`MAINTAIN` privileges.

## 9. Rollback test

- [ ] Verify rollback removes only reviewed objects and grants.
- [ ] Verify rollback preserves existing policies and data.
- [ ] Verify no RLS is disabled.
- [ ] Verify existing users self-profile policy remains.
- [ ] Re-run profile and registration smoke tests after rollback.
- [ ] Re-capture effective ACL/RLS state.

## 10. Final evidence

- [ ] Record actual passed/failed SQL tests.
- [ ] Record migration version and project reference.
- [ ] Record post-change policies and effective grants.
- [ ] Record synthetic role test matrix.
- [ ] Update `SUPABASE_SQL_PERMISSIONS_REPORT.md`.
- [ ] Do not claim production readiness.
