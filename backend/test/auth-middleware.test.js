const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const supabasePath = require.resolve("../src/config/supabase");
const packagePath = require.resolve("@supabase/supabase-js");
const middlewarePath = require.resolve("../src/middleware/authMiddleware");
const previousModules = {
    supabase: require.cache[supabasePath],
    package: require.cache[packagePath],
    middleware: require.cache[middlewarePath]
};

const state = {};
const resetState = () => Object.assign(state, {
    userResult: { data: { user: { id: "synthetic-auth-user" } }, error: null },
    profileResult: {
        data: {
            user_id: 101,
            auth_user_id: "synthetic-auth-user",
            role: "patient",
            status: "active"
        },
        error: null
    },
    receivedTokens: [],
    profileQueries: []
});
resetState();

const tokenClient = {
    from(table) {
        assert.equal(table, "users");
        return {
            select() { return this; },
            eq(column, value) {
                state.profileQueries.push({ column, value });
                return this;
            },
            async maybeSingle() {
                return state.profileResult;
            }
        };
    }
};

const fakeSupabase = {
    auth: {
        async getUser(token) {
            state.receivedTokens.push(token);
            return state.userResult;
        }
    }
};

const packageStub = new Module(packagePath);
packageStub.filename = packagePath;
packageStub.loaded = true;
packageStub.exports = { createClient: () => tokenClient };
require.cache[packagePath] = packageStub;

const supabaseStub = new Module(supabasePath);
supabaseStub.filename = supabasePath;
supabaseStub.loaded = true;
supabaseStub.exports = { supabase: fakeSupabase };
require.cache[supabasePath] = supabaseStub;

delete require.cache[middlewarePath];
const authMiddleware = require("../src/middleware/authMiddleware");

test.after(() => {
    if (previousModules.middleware) require.cache[middlewarePath] = previousModules.middleware;
    else delete require.cache[middlewarePath];
    if (previousModules.supabase) require.cache[supabasePath] = previousModules.supabase;
    else delete require.cache[supabasePath];
    if (previousModules.package) require.cache[packagePath] = previousModules.package;
    else delete require.cache[packagePath];
});

test.beforeEach(() => resetState());

const invoke = async (authorization) => {
    const req = { headers: authorization ? { authorization } : {} };
    const res = {
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; }
    };
    let nextCalled = false;
    await authMiddleware(req, res, () => { nextCalled = true; });
    return { req, res, nextCalled };
};

test("active known-role account is authorized after token and profile verification", async () => {
    const { req, res, nextCalled } = await invoke("Bearer synthetic-access-token");

    assert.equal(res.statusCode, null);
    assert.equal(nextCalled, true);
    assert.equal(req.auth.userId, "synthetic-auth-user");
    assert.equal(req.auth.role, "patient");
    assert.deepEqual(state.profileQueries[0], {
        column: "auth_user_id",
        value: "synthetic-auth-user"
    });
});

test("inactive account cannot use a valid Auth token on protected routes", async () => {
    state.profileResult.data.status = "pending";
    const { res, nextCalled } = await invoke("Bearer synthetic-access-token");

    assert.equal(res.statusCode, 403);
    assert.equal(res.body.message, "Your account is inactive.");
    assert.equal(nextCalled, false);
});

test("missing application profile cannot use an otherwise valid Auth token", async () => {
    state.profileResult = { data: null, error: null };
    const { res, nextCalled } = await invoke("Bearer synthetic-access-token");

    assert.equal(res.statusCode, 403);
    assert.equal(res.body.message, "Application profile not found.");
    assert.equal(nextCalled, false);
});

test("unknown application role cannot use a valid Auth token", async () => {
    state.profileResult.data.role = "unrecognized_role";
    const { res, nextCalled } = await invoke("Bearer synthetic-access-token");

    assert.equal(res.statusCode, 403);
    assert.equal(res.body.message, "The account role is not authorized.");
    assert.equal(nextCalled, false);
});

test("missing or invalid authorization token is rejected", async () => {
    const missing = await invoke();
    assert.equal(missing.res.statusCode, 401);
    assert.equal(missing.nextCalled, false);
    assert.equal(state.receivedTokens.length, 0);

    state.userResult = {
        data: { user: null },
        error: { message: "synthetic invalid token" }
    };
    const invalid = await invoke("Bearer synthetic-access-token");
    assert.equal(invalid.res.statusCode, 401);
    assert.equal(invalid.res.body.message, "Authentication failed.");
    assert.equal(invalid.nextCalled, false);
});

test("profile lookup failure fails closed without authorizing the request", async () => {
    state.profileResult = {
        data: null,
        error: { message: "synthetic profile lookup failure" }
    };
    const { res, nextCalled } = await invoke("Bearer synthetic-access-token");

    assert.equal(res.statusCode, 503);
    assert.equal(res.body.message, "Unable to verify application access.");
    assert.equal(nextCalled, false);
});
