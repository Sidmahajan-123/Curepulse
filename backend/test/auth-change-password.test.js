const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const supabasePath = require.resolve("../src/config/supabase");
const packagePath = require.resolve("@supabase/supabase-js");
const controllerPath = require.resolve("../src/controllers/authController");
const previousModules = {
    supabase: require.cache[supabasePath],
    package: require.cache[packagePath],
    controller: require.cache[controllerPath]
};
const originalEnv = {
    url: process.env.SUPABASE_URL,
    publishable: process.env.SUPABASE_PUBLISHABLE_KEY
};

const state = { signIn: [], sessions: [], updates: [], signInError: null, sessionError: null, updateError: null };
const passwordClient = {
    auth: {
        async setSession(session) {
            state.sessions.push(session);
            return { data: { session: { user: { id: "synthetic-user" } } }, error: state.sessionError };
        },
        async updateUser(payload) {
            state.updates.push(payload);
            return { data: { user: { id: "synthetic-user" } }, error: state.updateError };
        }
    }
};
const auth = {
    async signInWithPassword(payload) {
        state.signIn.push(payload);
        if (state.signInError) return { data: null, error: state.signInError };
        return { data: { session: { access_token: "synthetic-access", refresh_token: "synthetic-refresh" } }, error: null };
    }
};

const supabaseModule = new Module(supabasePath);
supabaseModule.filename = supabasePath;
supabaseModule.loaded = true;
supabaseModule.exports = { supabase: { auth } };
require.cache[supabasePath] = supabaseModule;
const packageModule = new Module(packagePath);
packageModule.filename = packagePath;
packageModule.loaded = true;
packageModule.exports = { createClient: () => passwordClient };
require.cache[packagePath] = packageModule;
process.env.SUPABASE_URL = "https://unit-test.invalid";
process.env.SUPABASE_PUBLISHABLE_KEY = "unit-test-placeholder";
delete require.cache[controllerPath];
const { changePassword, updateProfile } = require("../src/controllers/authController");

const invoke = async (body = {}) => {
    const res = {
        statusCode: null, body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
    };
    await changePassword({ body, user: { email: "synthetic@example.test" } }, res);
    return res;
};

test.beforeEach(() => {
    state.signIn.length = 0; state.sessions.length = 0; state.updates.length = 0;
    state.signInError = null; state.sessionError = null; state.updateError = null;
});

test.after(() => {
    if (previousModules.controller) require.cache[controllerPath] = previousModules.controller;
    else delete require.cache[controllerPath];
    if (previousModules.supabase) require.cache[supabasePath] = previousModules.supabase;
    else delete require.cache[supabasePath];
    if (previousModules.package) require.cache[packagePath] = previousModules.package;
    else delete require.cache[packagePath];
    if (originalEnv.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = originalEnv.url;
    if (originalEnv.publishable === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY; else process.env.SUPABASE_PUBLISHABLE_KEY = originalEnv.publishable;
});

test("password change requires an eight-character new password", async () => {
    const response = await invoke({ current_password: "current-pass", new_password: "short" });
    assert.equal(response.statusCode, 400);
    assert.equal(state.signIn.length, 0);
});

test("incorrect current password is rejected before updating Auth", async () => {
    state.signInError = { code: "invalid_credentials" };
    const response = await invoke({ current_password: "wrong-pass", new_password: "new-password-1" });
    assert.equal(response.statusCode, 401);
    assert.equal(state.updates.length, 0);
    assert.equal(response.body.message, "Current password is incorrect.");
});

test("password change reauthenticates and updates via publishable Auth client", async () => {
    const response = await invoke({ current_password: "current-pass", new_password: "new-password-1" });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(state.signIn[0], { email: "synthetic@example.test", password: "current-pass" });
    assert.equal(state.sessions.length, 1);
    assert.deepEqual(state.updates[0], { password: "new-password-1" });
    assert.doesNotMatch(JSON.stringify(response.body), /token|secret/i);
});

test("Auth password policy errors are returned safely", async () => {
    state.updateError = { code: "weak_password", message: "private Auth detail" };
    const response = await invoke({ current_password: "current-pass", new_password: "new-password-1" });
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.message, "The new password was rejected. Check the password requirements and try again.");
    assert.doesNotMatch(JSON.stringify(response.body), /private Auth detail/);
});

const invokeProfile = async (body, dbError = null) => {
    const state = { updates: null, filter: null };
    const query = {
        update(values) { state.updates = values; return this; },
        eq(column, value) { state.filter = { column, value }; return this; },
        select() { return this; },
        async maybeSingle() {
            return dbError
                ? { data: null, error: dbError }
            : { data: { user_id: 5, full_name: "Synthetic Name", phone: "+919876543210", role: "patient", email: "synthetic@example.test" }, error: null };
        }
    };
    const req = { body, auth: { userId: "verified-auth-id", role: "patient" }, supabase: { from: (table) => { state.table = table; return query; } } };
    const res = { statusCode: null, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await updateProfile(req, res);
    return { state, res };
};

test("profile updates are limited to own name and phone columns", async () => {
    const { state, res } = await invokeProfile({ full_name: "  Synthetic Name  ", phone: "+919876543210" });
    assert.equal(res.statusCode, 200);
    assert.equal(state.table, "users");
    assert.deepEqual(state.filter, { column: "auth_user_id", value: "verified-auth-id" });
    assert.deepEqual(state.updates, { full_name: "Synthetic Name", phone: "+919876543210" });
    assert.doesNotMatch(JSON.stringify(res.body), /verified-auth-id/);
});

test("profile update rejects attempts to set role or identity fields", async () => {
    const { state, res } = await invokeProfile({ role: "admin", user_id: 1 });
    assert.equal(res.statusCode, 400);
    assert.equal(state.updates, null);
});

test("profile update fails closed when database policy denies the write", async () => {
    const { res } = await invokeProfile({ full_name: "Synthetic Name" }, { code: "42501" });
    assert.equal(res.statusCode, 403);
    assert.match(res.body.message, /database policy/);
});
