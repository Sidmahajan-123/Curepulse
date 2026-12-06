const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "../..");

const read = (relativePath) => fs.readFileSync(
    path.join(projectRoot, relativePath),
    "utf8"
);

test("supabase staging preflight contains an execution guard", () => {
    const sql = read(
        "supabase/migrations/202611290001_curepulse_staging_permission_preflight.sql"
    );

    assert.match(sql, /curepulse\.allow_staging_migration/);
    assert.match(sql, /independently verified CurePulse-Staging/);
    assert.doesNotMatch(sql, /\b(GRANT|REVOKE|ALTER TABLE|CREATE POLICY|DROP POLICY)\b/i);
    assert.doesNotMatch(sql, /\bINSERT\s+INTO\b/i);
    assert.doesNotMatch(sql, /\bUPDATE\s+public\./i);
    assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
});

test("supabase rollback is a no-op until exact staging objects are approved", () => {
    const sql = read(
        "supabase/rollback/202611290001_curepulse_staging_permission_rollback.sql"
    );

    assert.match(sql, /REVIEW ONLY/);
    assert.match(sql, /No database mutation was performed/);
    assert.doesNotMatch(sql, /\b(GRANT|REVOKE|ALTER TABLE|CREATE POLICY|DROP POLICY)\b/i);
    assert.doesNotMatch(sql, /\bINSERT\s+INTO\b/i);
    assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
});

test("RLS review drafts are explicitly marked review-only", () => {
    const rlsProposal = read(
        "supabase/migrations/202607110001_curepulse_rls_proposal.sql"
    );
    const rlsDraft = read(
        "security/review/rls_remediation_draft.sql"
    );
    const registrationDraft = read(
        "supabase/migrations/202611280001_registration_service_role_grants.sql"
    );

    assert.match(rlsProposal, /REVIEW ONLY/i);
    assert.match(rlsDraft, /DO NOT APPLY/i);
    assert.match(registrationDraft, /REVIEW DRAFT ONLY/i);
});

test("canonical backend roles do not silently include nurse or lab technician", () => {
    const roles = read("backend/src/middleware/roles.js");

    assert.match(roles, /laboratory_staff/);
    assert.match(roles, /department_head/);
    assert.doesNotMatch(roles, /nurse/);
    assert.doesNotMatch(roles, /lab_technician/);
});

test("registration and staff provisioning remain limited to users and patients", () => {
    const auth = read("backend/src/controllers/authController.js");
    const staff = read("backend/src/controllers/staffController.js");

    assert.match(auth, /\.from\("users"\)/);
    assert.match(auth, /\.from\("patients"\)/);
    assert.match(auth, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.match(staff, /\.from\("users"\)/);
    assert.doesNotMatch(
        staff,
        /\.from\("(?:patients|appointments|medical_records|billing)"\)/
    );
});
