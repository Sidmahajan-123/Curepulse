const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const state = {};
const resetState = () => Object.assign(state, {
    authResult: { data: { user: { id: "auth-new", email: "new@example.test" }, session: null }, error: null },
    profileInsert: { data: { user_id: 101, auth_user_id: "auth-new" }, error: null },
    patientInsert: { data: { patient_id: 202, user_id: 101 }, error: null },
    lookupResult: { data: [], error: null },
    tableLookup: {
        departments: { data: { department_id: 1, department_name: "Cardiology", status: "active" }, error: null }
    },
    updateResult: { data: null, error: null },
    deleteErrors: {},
    authDelete: { error: null },
    calls: [],
    authSignUpCalls: [],
    deleted: [],
    authDeleted: []
});
resetState();

const resultForInsert = (table) => table === "users" ? state.profileInsert : state.patientInsert;
const thenableResult = (resolve, reject, result) => Promise.resolve(result).then(resolve, reject);
const serviceClient = {
    auth: { admin: { deleteUser: async (id) => { state.authDeleted.push(id); return state.authDelete; } } },
    from(table) {
        return {
            insert(values) {
                state.calls.push({ operation: "insert", table, values });
                const builder = {
                    select(columns) { state.calls.push({ operation: "returning", table, columns }); return builder; },
                    single: async () => resultForInsert(table)
                };
                return builder;
            },
            update(values) {
                state.calls.push({ operation: "update", table, values });
                const builder = {
                    eq() { return builder; },
                    is() { return builder; },
                    select() { return builder; },
                    maybeSingle: async () => state.updateResult
                };
                return builder;
            },
            select(columns) {
                state.calls.push({ operation: "select", table, columns });
                let filter = null;
                const lookup = () => state.tableLookup[table] || state.lookupResult;
                const builder = {
                    eq(column, value) { filter = { column, value }; return builder; },
                    is() { return builder; },
                    maybeSingle: async () => lookup(),
                    then(resolve, reject) { return thenableResult(resolve, reject, lookup()); }
                };
                Object.defineProperty(builder, "filter", { get: () => filter });
                return builder;
            },
            delete() {
                let filter = null;
                const builder = {
                    eq(column, value) {
                        filter = { column, value };
                        state.deleted.push({ table, filter });
                        return builder;
                    },
                    then(resolve, reject) {
                        return thenableResult(resolve, reject, { data: null, error: state.deleteErrors[table] || null });
                    }
                };
                return builder;
            }
        };
    }
};
const fakeSupabase = {
    auth: {
        signUp: async (payload) => { state.authSignUpCalls.push(payload); return state.authResult; }
    }
};

const supabasePackagePath = require.resolve("@supabase/supabase-js");
const configPath = require.resolve("../src/config/supabase");
const captchaPath = require.resolve("../src/services/captchaService");
const originalPackageModule = require.cache[supabasePackagePath];
const originalConfigModule = require.cache[configPath];
const originalCaptchaModule = require.cache[captchaPath];
const packageStub = new Module(supabasePackagePath);
packageStub.filename = supabasePackagePath;
packageStub.loaded = true;
packageStub.exports = { createClient: () => serviceClient };
require.cache[supabasePackagePath] = packageStub;
const configStub = new Module(configPath);
configStub.filename = configPath;
configStub.loaded = true;
configStub.exports = { supabase: fakeSupabase };
require.cache[configPath] = configStub;
const captchaStub = new Module(captchaPath);
captchaStub.filename = captchaPath;
captchaStub.loaded = true;
captchaStub.exports = {
    createCaptchaChallenge: () => ({ captchaId: "cap-reg", imageDataUrl: "data:image/svg+xml;base64,test", expiresInSeconds: 300 }),
    extractCaptchaFields: () => ({ captchaId: "cap-reg", captchaAnswer: "ABC234" }),
    getClientIp: () => "127.0.0.1",
    verifyCaptchaChallenge: () => ({ ok: true, statusCode: 200 })
};
require.cache[captchaPath] = captchaStub;

const previousEnv = {
    url: process.env.SUPABASE_URL,
    publishable: process.env.SUPABASE_PUBLISHABLE_KEY,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY
};
process.env.SUPABASE_URL = "https://unit-test.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY = "unit-test-publishable-placeholder";
process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-service-placeholder";

const controllerPath = require.resolve("../src/controllers/authController");
const originalControllerModule = require.cache[controllerPath];
delete require.cache[controllerPath];
const { register } = require("../src/controllers/authController");

test.after(() => {
    if (originalPackageModule) require.cache[supabasePackagePath] = originalPackageModule;
    else delete require.cache[supabasePackagePath];
    if (originalConfigModule) require.cache[configPath] = originalConfigModule;
    else delete require.cache[configPath];
    if (originalCaptchaModule) require.cache[captchaPath] = originalCaptchaModule;
    else delete require.cache[captchaPath];
    if (originalControllerModule) require.cache[controllerPath] = originalControllerModule;
    else delete require.cache[controllerPath];
    for (const [key, value] of [["SUPABASE_URL", previousEnv.url], ["SUPABASE_PUBLISHABLE_KEY", previousEnv.publishable], ["SUPABASE_SERVICE_ROLE_KEY", previousEnv.service]]) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
});

const invoke = async (body) => {
    const response = {
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
    };
    await register({ body }, response);
    return response;
};

test.beforeEach(() => resetState());

test("unauthenticated privileged administrator registration is rejected with 403", async () => {
    const response = await invoke({ name: "Attempted Admin", email: "NEW@example.test", phone: "+919876543210", password: "long-password", role: "administrator" });
    assert.equal(response.statusCode, 403);
    assert.equal(state.authSignUpCalls.length, 0);
    assert.equal(state.calls.filter((call) => call.table !== "audit_logs").length, 0);

    const legacyAdminAlias = await invoke({ name: "Attempted Admin", email: "NEW@example.test", phone: "+919876543210", password: "long-password", role: "admin" });
    assert.equal(legacyAdminAlias.statusCode, 403);
    assert.equal(state.authSignUpCalls.length, 0);
});

test("patient registration defaults cleanly and creates linked patient record", async () => {
    const response = await invoke({ name: "New Patient", email: "NEW@example.test", phone: "+919876543210", password: "long-password" });
    assert.equal(response.statusCode, 201);
    assert.equal(state.authSignUpCalls[0].email, "new@example.test");
    assert.equal(state.calls.find((call) => call.operation === "insert" && call.table === "users").values.role, "patient");
    assert.equal(state.calls.find((call) => call.operation === "insert" && call.table === "users").values.status, "active");
    assert.equal(state.calls.find((call) => call.operation === "insert" && call.table === "users").values.auth_user_id, "auth-new");
    assert.deepEqual(state.calls.find((call) => call.operation === "insert" && call.table === "patients").values, { user_id: 101 });
    assert.equal(response.body.emailConfirmationRequired, true);
});

test("staff registration creates a pending request without a patient profile", async () => {
    const response = await invoke({ name: "New Doctor", email: "doc@example.test", password: "long-password", role: "doctor", department_id: 1, status: "active" });
    assert.equal(response.statusCode, 201);
    assert.equal(response.body.pendingApproval, true);
    assert.match(response.body.message, /awaiting administrator approval/i);
    assert.equal(state.calls.find((call) => call.operation === "insert" && call.table === "users").values.role, "doctor");
    assert.equal(state.calls.find((call) => call.operation === "insert" && call.table === "users").values.status, "pending");
    assert.equal(state.calls.some((call) => call.operation === "insert" && call.table === "patients"), false);
});

test("duplicate Auth email returns a safe conflict without database inserts", async () => {
    state.authResult = { data: { user: null }, error: { code: "user_already_exists", message: "duplicate" } };
    const response = await invoke({ name: "New Patient", email: "new@example.test", password: "long-password" });
    assert.equal(response.statusCode, 409);
    assert.match(response.body.message, /already exists/i);
    assert.equal(state.calls.filter((call) => call.table !== "audit_logs").length, 0);
});

test("invalid email is rejected before Auth or database operations", async () => {
    const response = await invoke({ name: "New Patient", email: "not-an-email", password: "long-password" });
    assert.equal(response.statusCode, 400);
    assert.equal(state.authSignUpCalls.length, 0);
});

test("missing name is rejected", async () => {
    const response = await invoke({ email: "new@example.test", password: "long-password" });
    assert.equal(response.statusCode, 400);
});

test("missing password is rejected", async () => {
    const response = await invoke({ name: "New Patient", email: "new@example.test" });
    assert.equal(response.statusCode, 400);
});

test("short password is rejected", async () => {
    const response = await invoke({ name: "New Patient", email: "new@example.test", password: "short" });
    assert.equal(response.statusCode, 400);
});

test("Supabase Auth failure returns a safe client error", async () => {
    state.authResult = { data: { user: null }, error: { code: "weak_password", message: "internal auth detail" } };
    const response = await invoke({ name: "New Patient", email: "new@example.test", password: "long-password" });
    assert.equal(response.statusCode, 400);
    assert.doesNotMatch(JSON.stringify(response.body), /internal auth detail/);
});

test("profile insertion failure cleans up only the Auth-linked profile and Auth user", async () => {
    state.profileInsert = { data: null, error: { code: "42501", message: "permission denied: private database detail" } };
    state.lookupResult = { data: [{ user_id: 101 }], error: null };
    const response = await invoke({ name: "New Patient", email: "new@example.test", password: "long-password" });
    assert.equal(response.statusCode, 500);
    assert.doesNotMatch(JSON.stringify(response.body), /42501|private database detail/);
    assert.deepEqual(state.deleted, [
        { table: "patients", filter: { column: "user_id", value: 101 } },
        { table: "users", filter: { column: "user_id", value: 101 } }
    ]);
    assert.deepEqual(state.authDeleted, ["auth-new"]);
});

test("patient insertion failure removes only the newly linked patient, application profile and Auth user", async () => {
    state.patientInsert = { data: null, error: { code: "42501", message: "private database detail" } };
    const response = await invoke({ name: "New Patient", email: "new@example.test", password: "long-password" });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(state.deleted, [
        { table: "patients", filter: { column: "user_id", value: 101 } },
        { table: "users", filter: { column: "user_id", value: 101 } }
    ]);
    assert.deepEqual(state.authDeleted, ["auth-new"]);
});

test("cleanup failures are reported safely and cleanup is not retried", async () => {
    state.patientInsert = { data: null, error: { code: "42501", message: "private database detail" } };
    state.deleteErrors.patients = { message: "private cleanup detail" };
    state.authDelete = { error: { message: "private Auth cleanup detail" } };
    const response = await invoke({ name: "New Patient", email: "new@example.test", password: "long-password" });
    assert.equal(response.statusCode, 500);
    assert.match(response.body.message, /contact support/i);
    assert.equal(state.deleted.length, 2);
    assert.equal(state.authDeleted.length, 1);
    assert.doesNotMatch(JSON.stringify(response.body), /private|42501/);
});

test("patient registration links existing guest pre-booking profile without duplicating patients row", async () => {
    state.profileInsert = { data: null, error: { code: "23505", message: "duplicate email" } };
    state.tableLookup = {
        users: { data: { user_id: 77, auth_user_id: null, role: "patient", phone: "+919876543210" }, error: null },
        patients: { data: { patient_id: 88, user_id: 77 }, error: null }
    };
    state.updateResult = { data: { user_id: 77, auth_user_id: "auth-new" }, error: null };

    const response = await invoke({ name: "Guest Patient", email: "guest@example.test", phone: "+919876543210", password: "long-password" });
    assert.equal(response.statusCode, 201);
    assert.equal(response.body.linkedExistingAppointments, true);
    assert.match(response.body.message, /linked to your existing appointment/i);
    assert.equal(state.calls.filter((c) => c.operation === "update" && c.table === "users").length, 1);
    assert.equal(state.calls.some((c) => c.operation === "insert" && c.table === "patients"), false);
});
