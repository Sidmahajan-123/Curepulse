const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

const projectRoot = path.resolve(__dirname, "../..");
const jsRoot = path.join(projectRoot, "Frontend/assets/js");

const readProjectFile = (relPath) =>
    fs.readFileSync(path.join(projectRoot, relPath), "utf8");

test("all four active SQL migration and rollback scripts open BEGIN before the DO guard and require explicit SET LOCAL opt-in", () => {
    const scripts = [
        {
            file: "supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql",
            setting: "curepulse.allow_repair_migration"
        },
        {
            file: "supabase/rollback/202612020001_curepulse_complete_repair_rollback.sql",
            setting: "curepulse.allow_repair_rollback"
        },
        {
            file: "supabase/migrations/202612030001_roles_administrator_and_approval_review_only.sql",
            setting: "curepulse.allow_role_approval_migration"
        },
        {
            file: "supabase/rollback/202612030001_roles_administrator_and_approval_rollback.sql",
            setting: "curepulse.allow_role_approval_migration"
        }
    ];

    for (const { file, setting } of scripts) {
        const sql = readProjectFile(file);
        const beginIdx = sql.search(/^\s*BEGIN;\s*$/m);
        const guardIdx = sql.indexOf(`current_setting('${setting}'`);
        assert.notEqual(beginIdx, -1, `${file} missing BEGIN;`);
        assert.notEqual(guardIdx, -1, `${file} missing ${setting} guard`);
        assert.equal(beginIdx < guardIdx, true, `${file} must open BEGIN; before evaluating DO guard`);

        // Ensure manual authorization flag is never silently enabled uncommented.
        const activeSetLocal = new RegExp(`^\\s*SET\\s+LOCAL\\s+${setting.replace(".", "\\.")}`, "mi");
        assert.doesNotMatch(sql, activeSetLocal, `${file} must keep SET LOCAL commented until approved`);
    }
});

test("migration and rollback scripts avoid indiscriminate sequence grants/revokes and keep RLS intact", () => {
    const repairSql = readProjectFile("supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql");
    const repairRollback = readProjectFile("supabase/rollback/202612020001_curepulse_complete_repair_rollback.sql");
    const roleSql = readProjectFile("supabase/migrations/202612030001_roles_administrator_and_approval_review_only.sql");
    const roleRollback = readProjectFile("supabase/rollback/202612030001_roles_administrator_and_approval_rollback.sql");

    assert.doesNotMatch(repairSql, /GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public/i);
    assert.match(repairSql, /pg_get_serial_sequence/);
    assert.match(repairSql, /CREATE POLICY curepulse_users_own_select/);
    assert.match(repairSql, /CREATE POLICY curepulse_admissions_dept_head_select/);
    assert.match(repairSql, /CREATE POLICY curepulse_invoices_dept_head_select/);
    assert.match(repairSql, /CREATE POLICY curepulse_payments_dept_head_select/);
    assert.doesNotMatch(repairSql, /DISABLE ROW LEVEL SECURITY/i);

    assert.doesNotMatch(repairRollback, /REVOKE ALL ON ALL SEQUENCES IN SCHEMA public/i);
    assert.match(repairRollback, /REVOKE SELECT \(department_id\), UPDATE \(full_name, phone\) ON TABLE public\.users FROM authenticated/);
    assert.match(repairRollback, /pg_get_serial_sequence/);

    assert.match(roleSql, /CREATE OR REPLACE FUNCTION curepulse_private\.current_app_raw_role\(\)/);
    assert.match(roleSql, /CREATE OR REPLACE FUNCTION curepulse_private\.current_app_raw_status\(\)/);
    assert.match(roleSql, /DROP POLICY IF EXISTS curepulse_users_own_update ON public\.users/);
    assert.match(roleSql, /CREATE POLICY curepulse_users_admin_all ON public\.users[\s\S]*?'administrator'/);
    assert.doesNotMatch(roleSql, /DISABLE ROW LEVEL SECURITY/i);

    assert.match(roleRollback, /IRREVERSIBLE EFFECTS/i);
    assert.match(roleRollback, /approved_by[\s\S]*?rejected_by/);
    assert.match(roleRollback, /SET role = 'admin'/);
});

test("db-diagnostic scopes service_role to required tables, verifies anon denial, and evaluates RLS probes", async () => {
    const diag = require("../scripts/db-diagnostic");
    assert.deepEqual([...diag.SERVICE_ROLE_REQUIRED_TABLES], [
        "users",
        "patients",
        "doctors",
        "departments",
        "appointments",
        "notifications",
        "audit_logs",
        "hospital_settings",
        "doctor_schedules",
        "contact_messages"
    ]);

    const anonDeniedClient = {
        from() {
            return {
                select() { return this; },
                async limit() {
                    return { data: null, error: { code: "42501", message: "permission denied" } };
                }
            };
        }
    };
    const anonExposedClient = {
        from(table) {
            return {
                select() { return this; },
                async limit() {
                    if (table === "patients") return { data: [], error: null };
                    return { data: null, error: { code: "42501", message: "permission denied" } };
                }
            };
        }
    };
    const okSvcClient = {
        from() {
            return {
                select() { return this; },
                async limit() { return { data: [], error: null }; }
            };
        }
    };

    const secureAnon = await diag.probeAnonTables(anonDeniedClient, diag.EXPECTED_TABLES);
    const exposedAnon = await diag.probeAnonTables(anonExposedClient, ["users", "patients"]);
    const svc = await diag.probeServiceRoleRequiredTables(okSvcClient);

    const patientJwtClient = () => ({
        from(table) {
            return {
                select() { return this; },
                async limit() {
                    if (table === "users") return { data: [{ user_id: 5, role: "patient", status: "active" }], error: null };
                    if (table === "audit_logs") return { data: null, error: { code: "42501", message: "permission denied" } };
                    return { data: [], error: null };
                }
            };
        }
    });

    const skippedRls = await diag.probeAuthenticatedRls(patientJwtClient, []);
    assert.equal(skippedRls.status, "skipped_no_jwt");

    const passedRls = await diag.probeAuthenticatedRls(patientJwtClient, [{ label: "patient", jwt: "synthetic-jwt" }]);
    assert.equal(passedRls.status, "ok");
    assert.equal(passedRls.passed, 1);

    const summaryOk = diag.evaluateDiagnosticSummary({ anonResults: secureAnon, serviceRoleResults: svc, rlsResult: passedRls });
    assert.equal(summaryOk.anonExposedCount, 0);
    assert.equal(summaryOk.serviceRoleTablesChecked, 10);
    assert.equal(summaryOk.serviceRoleReadyCount, 10);

    const summaryExposed = diag.evaluateDiagnosticSummary({ anonResults: exposedAnon, serviceRoleResults: svc, rlsResult: passedRls });
    assert.equal(summaryExposed.anonExposedCount, 1);
    assert.deepEqual(summaryExposed.anonExposedTables, ["patients"]);
});

test("backend authController blocks obfuscated duplicate signUp, validates reset redirect URL, and verifies token_hash recovery", async () => {
    const supabasePath = require.resolve("../src/config/supabase");
    const packagePath = require.resolve("@supabase/supabase-js");
    const controllerPath = require.resolve("../src/controllers/authController");
    const captchaPath = require.resolve("../src/services/captchaService");
    const savedModules = {
        supabase: require.cache[supabasePath],
        package: require.cache[packagePath],
        controller: require.cache[controllerPath],
        captcha: require.cache[captchaPath]
    };
    const savedEnv = {
        url: process.env.SUPABASE_URL,
        key: process.env.SUPABASE_PUBLISHABLE_KEY,
        svc: process.env.SUPABASE_SERVICE_ROLE_KEY,
        redirect: process.env.PASSWORD_RESET_REDIRECT_URL
    };

    const state = {
        signUpResult: { data: { user: { id: "existing-id", email: "dup@example.test", identities: [] }, session: null }, error: null },
        deletedUsers: [],
        dbInserts: [],
        resetCalls: [],
        verifyOtpCalls: [],
        updateUserCalls: [],
        verifyOtpResult: { data: { session: { access_token: "a" } }, error: null },
        updateUserResult: { data: { user: { id: "u1", email: "u@example.test" } }, error: null }
    };

    const mockClient = {
        auth: {
            admin: {
                async deleteUser(id) { state.deletedUsers.push(id); return { error: null }; }
            },
            async verifyOtp(payload) {
                state.verifyOtpCalls.push(payload);
                return state.verifyOtpResult;
            },
            async updateUser(payload) {
                state.updateUserCalls.push(payload);
                return state.updateUserResult;
            }
        },
        from(table) {
            return {
                insert(values) {
                    state.dbInserts.push({ table, values });
                    return {
                        select() { return this; },
                        async single() { return { data: { user_id: 1, auth_user_id: "u1" }, error: null }; }
                    };
                }
            };
        }
    };

    const pkgStub = new Module(packagePath);
    pkgStub.filename = packagePath;
    pkgStub.loaded = true;
    pkgStub.exports = { createClient: () => mockClient };
    require.cache[packagePath] = pkgStub;

    const cfgStub = new Module(supabasePath);
    cfgStub.filename = supabasePath;
    cfgStub.loaded = true;
    cfgStub.exports = {
        supabase: {
            auth: {
                async signUp() { return state.signUpResult; },
                async resetPasswordForEmail(email, opts) { state.resetCalls.push({ email, opts }); return { error: null }; }
            }
        }
    };
    require.cache[supabasePath] = cfgStub;

    const captchaStub = new Module(captchaPath);
    captchaStub.filename = captchaPath;
    captchaStub.loaded = true;
    captchaStub.exports = {
        createCaptchaChallenge: () => ({ captchaId: "cap-mig", imageDataUrl: "data:image/svg+xml;base64,test", expiresInSeconds: 300 }),
        extractCaptchaFields: () => ({ captchaId: "cap-mig", captchaAnswer: "ABC234" }),
        getClientIp: () => "127.0.0.1",
        verifyCaptchaChallenge: () => ({ ok: true, statusCode: 200 })
    };
    require.cache[captchaPath] = captchaStub;

    process.env.SUPABASE_URL = "https://unit-test.invalid";
    process.env.SUPABASE_PUBLISHABLE_KEY = "unit-test-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-svc";
    delete require.cache[controllerPath];
    const { register, forgotPassword, resetPassword } = require("../src/controllers/authController");

    const invoke = async (fn, body) => {
        const res = {
            statusCode: null,
            body: null,
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; return this; }
        };
        await fn({ body, headers: {} }, res);
        return res;
    };

    try {
        // 1. Obfuscated duplicate signUp returns 409 without DB insert or deleteUser
        const dupRes = await invoke(register, {
            name: "Existing User",
            email: "dup@example.test",
            phone: "+919876543210",
            password: "strong-password"
        });
        assert.equal(dupRes.statusCode, 409);
        assert.equal(state.dbInserts.length, 0);
        assert.equal(state.deletedUsers.length, 0);

        // 2. Malformed redirect URL is ignored cleanly with warning; valid trimmed URL is forwarded
        process.env.PASSWORD_RESET_REDIRECT_URL = "javascript:alert(1)";
        const origErr = console.error;
        console.error = () => {};
        try {
            const badRedirectRes = await invoke(forgotPassword, { email: "patient@example.test" });
            assert.equal(badRedirectRes.statusCode, 200);
            assert.deepEqual(state.resetCalls[0].opts, {});
        } finally {
            console.error = origErr;
        }

        process.env.PASSWORD_RESET_REDIRECT_URL = " http://127.0.0.1:5500/pages/reset-password.html ";
        const goodRedirectRes = await invoke(forgotPassword, { email: "patient@example.test" });
        assert.equal(goodRedirectRes.statusCode, 200);
        assert.deepEqual(state.resetCalls[1].opts, { redirectTo: "http://127.0.0.1:5500/pages/reset-password.html" });

        // 3. token_hash recovery works cleanly and rejects non-recovery types
        const badTypeRes = await invoke(resetPassword, { token_hash: "tok-123", type: "signup", password: "new-password-123" });
        assert.equal(badTypeRes.statusCode, 400);

        const hashRes = await invoke(resetPassword, { token_hash: "tok-123", type: "recovery", password: "new-password-123" });
        assert.equal(hashRes.statusCode, 200);
        assert.deepEqual(state.verifyOtpCalls[0], { token_hash: "tok-123", type: "recovery" });
        assert.deepEqual(state.updateUserCalls[0], { password: "new-password-123" });
    } finally {
        if (savedModules.supabase) require.cache[supabasePath] = savedModules.supabase;
        else delete require.cache[supabasePath];
        if (savedModules.package) require.cache[packagePath] = savedModules.package;
        else delete require.cache[packagePath];
        if (savedModules.controller) require.cache[controllerPath] = savedModules.controller;
        else delete require.cache[controllerPath];
        if (savedModules.captcha) require.cache[captchaPath] = savedModules.captcha;
        else delete require.cache[captchaPath];
        for (const [k, v] of [["SUPABASE_URL", savedEnv.url], ["SUPABASE_PUBLISHABLE_KEY", savedEnv.key], ["SUPABASE_SERVICE_ROLE_KEY", savedEnv.svc], ["PASSWORD_RESET_REDIRECT_URL", savedEnv.redirect]]) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
});

test("frontend reset-password handles token_hash & expired hash errors and app skips stale Bearer tokens on public auth endpoints", async () => {
    class MemoryStorage {
        constructor() { this.values = new Map(); }
        getItem(k) { return this.values.has(k) ? this.values.get(k) : null; }
        setItem(k, v) { this.values.set(k, String(v)); }
        removeItem(k) { this.values.delete(k); }
    }
    const makeResponse = (status, value) => ({
        status,
        ok: status >= 200 && status < 300,
        headers: { get: () => "application/json" },
        json: async () => value
    });
    const makeForm = () => {
        const handlers = {};
        const button = { textContent: "Update Password", disabled: false, dataset: {} };
        const feedback = { className: "", textContent: "", setAttribute() {} };
        const form = {
            handlers,
            parentElement: { querySelector: () => feedback, insertBefore() {} },
            querySelector: () => button,
            addEventListener: (n, h) => { handlers[n] = h; },
            reset() {}
        };
        return { form, button, feedback };
    };

    const runScenario = ({ search = "", hash = "", fetchImpl = async () => makeResponse(200, { success: true }), staleToken = null } = {}) => {
        const resetForm = makeForm();
        const elements = {
            resetPasswordForm: resetForm.form,
            newPassword: { value: "new-password-123" },
            confirmPassword: { value: "new-password-123" }
        };
        const localStorage = new MemoryStorage();
        const sessionStorage = new MemoryStorage();
        if (staleToken) sessionStorage.setItem("curepulse_token", staleToken);
        const historyCalls = [];
        const context = {
            window: {
                location: { hostname: "127.0.0.1", origin: "http://127.0.0.1:5500", pathname: "/pages/reset-password.html", search, hash, href: "" },
                history: { replaceState: (...args) => historyCalls.push(args) }
            },
            document: {
                body: { dataset: {} },
                addEventListener() {},
                getElementById: (id) => elements[id] || null,
                querySelector: () => null,
                createElement: () => ({ className: "", setAttribute() {}, remove() {}, style: {} })
            },
            localStorage,
            sessionStorage,
            console,
            AbortController,
            FormData,
            URLSearchParams,
            setTimeout,
            clearTimeout,
            fetch: fetchImpl
        };
        const run = (f) => vm.runInNewContext(fs.readFileSync(path.join(jsRoot, f), "utf8"), context, { filename: f });
        run("app.js");
        run("auth.js");
        run("reset-password.js");
        return { context, resetForm, historyCalls, sessionStorage };
    };

    // 1. Expired OTP hash disables submit button, clears hash, and shows expiry guidance
    const expired = runScenario({ hash: "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired" });
    assert.equal(expired.resetForm.button.disabled, true);
    assert.equal(expired.historyCalls[0][2], "/pages/reset-password.html");
    assert.match(expired.resetForm.feedback.textContent, /expired/i);

    // 2. token_hash recovery link submits token_hash without attaching stale Bearer token
    const calls = [];
    const tokenHashRun = runScenario({
        search: "?token_hash=pkce-hash-123&type=recovery",
        staleToken: "stale-jwt",
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return makeResponse(200, { success: true });
        }
    });
    assert.equal(tokenHashRun.historyCalls[0][2], "/pages/reset-password.html");
    await tokenHashRun.resetForm.form.handlers.submit({ preventDefault() {} });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(calls[0].options.body), {
        token_hash: "pkce-hash-123",
        type: "recovery",
        password: "new-password-123",
        captchaId: "",
        captchaAnswer: ""
    });
    assert.equal(tokenHashRun.sessionStorage.getItem("curepulse_token"), null);
    assert.equal(tokenHashRun.resetForm.button.disabled, true);
});

test("consolidated review-only repair and verification SQL enforce safety guards, constraint ordering, nurse preservation, and RLS integrity", () => {
    const repairSql = readProjectFile("security/review/CUREPULSE_DATABASE_REPAIR_REVIEW_ONLY.sql");
    const verifySql = readProjectFile("security/review/CUREPULSE_DATABASE_VERIFICATION.sql");

    // Repair SQL opens BEGIN before evaluating guard and keeps opt-in flags commented
    const beginIdx = repairSql.search(/^\s*BEGIN;\s*$/m);
    const guardIdx = repairSql.indexOf("current_setting('curepulse.allow_database_repair_review_only'");
    assert.notEqual(beginIdx, -1);
    assert.notEqual(guardIdx, -1);
    assert.equal(beginIdx < guardIdx, true);
    assert.doesNotMatch(repairSql, /^\s*SET\s+LOCAL\s+curepulse\.allow_database_repair_review_only/mi);
    assert.doesNotMatch(repairSql, /^\s*SET\s+LOCAL\s+curepulse\.migrate_nurse_to_receptionist/mi);

    // Must drop users_role_check BEFORE running role normalization updates
    const dropRoleCheckIdx = repairSql.indexOf("DROP CONSTRAINT users_role_check;");
    const updateAdminIdx = repairSql.indexOf("SET role = 'administrator'");
    assert.notEqual(dropRoleCheckIdx, -1);
    assert.notEqual(updateAdminIdx, -1);
    assert.equal(dropRoleCheckIdx < updateAdminIdx, true);

    // Preserves 'nurse' in CHECK constraint unless explicit operator flag is set, and normalizes lab_technician
    assert.match(repairSql, /'nurse'/);
    assert.match(repairSql, /'lab_technician'/);
    assert.match(repairSql, /'laboratory_staff'/);
    assert.match(repairSql, /curepulse_users_self_update/);
    assert.match(repairSql, /doctor_schedules_read_authenticated[\s\S]*?curepulse_private\.current_app_role\(\) IS NOT NULL/);
    assert.match(repairSql, /pg_get_serial_sequence/);
    assert.doesNotMatch(repairSql, /DISABLE ROW LEVEL SECURITY/i);
    assert.doesNotMatch(repairSql, /GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public/i);

    // Verification SQL must stay strictly read-only outside comments and string literals
    const verifySqlCodeOnly = verifySql
        .replace(/--.*$/gm, "")
        .replace(/'(?:[^']|'')*'/g, "''");
    assert.doesNotMatch(verifySqlCodeOnly, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|REVOKE|TRUNCATE)\b/i);
    assert.match(verifySql, /uq_appointments_active_doctor_slot/);

    // Corrected sequential migrations must drop constraint BEFORE role normalization and preserve 'nurse'
    const mig202 = readProjectFile("supabase/migrations/202612020001_curepulse_complete_repair_review_only.sql");
    const mig203 = readProjectFile("supabase/migrations/202612030001_roles_administrator_and_approval_review_only.sql");
    const mig204 = readProjectFile("supabase/migrations/202612040001_public_appointment_booking_review_only.sql");

    assert.equal(mig202.indexOf("DROP CONSTRAINT users_role_check") < mig202.indexOf("SET role = 'laboratory_staff'"), true);
    assert.match(mig202, /'nurse'/);
    assert.equal(mig203.indexOf("DROP CONSTRAINT users_role_check") < mig203.indexOf("SET role = 'administrator'"), true);
    assert.doesNotMatch(mig203, /^\s*SET\s+LOCAL\s+curepulse\.migrate_nurse_to_receptionist/mi);
    assert.match(mig204, /doctor_schedules_read_authenticated[\s\S]*?curepulse_private\.current_app_role\(\) IS NOT NULL/);
    assert.doesNotMatch(mig204, /CREATE POLICY curepulse_settings_schedule_receptionist_write ON public\.hospital_settings\s+FOR ALL/i);

    // Consolidated rollback and sequential rollbacks must remain non-destructive to user data & approval history
    const consolidatedRollback = readProjectFile("security/review/CUREPULSE_DATABASE_ROLLBACK_REVIEW_ONLY.sql");
    const rb203 = readProjectFile("supabase/rollback/202612030001_roles_administrator_and_approval_rollback.sql");
    const rb204 = readProjectFile("supabase/rollback/202612040001_public_appointment_booking_rollback.sql");
    assert.doesNotMatch(consolidatedRollback, /^\s*SET\s+LOCAL\s+curepulse\.allow_database_rollback_review_only/mi);
    assert.doesNotMatch(consolidatedRollback, /DROP\s+(?:TABLE|COLUMN)\b/i);
    assert.doesNotMatch(rb203, /DROP\s+COLUMN\s+IF\s+EXISTS\s+approved_by/i);
    assert.doesNotMatch(rb204, /DROP\s+TABLE\s+IF\s+EXISTS\s+public\.(?:contact_messages|doctor_schedules)/i);
    assert.doesNotMatch(rb204, /REVOKE[\s\S]*FROM\s+service_role/i);
});
