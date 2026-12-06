const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const express = require("express");
const cors = require("cors");
const http = require("node:http");

const supabasePath = require.resolve("../src/config/supabase");
const packagePath = require.resolve("@supabase/supabase-js");
const controllerPath = require.resolve("../src/controllers/authController");
const routesPath = require.resolve("../src/routes/authRoutes");
const captchaPath = require.resolve("../src/services/captchaService");
const createCorsOptions = require("../src/config/cors");
const previousModules = {
    supabase: require.cache[supabasePath],
    package: require.cache[packagePath],
    controller: require.cache[controllerPath],
    routes: require.cache[routesPath],
    captcha: require.cache[captchaPath]
};

const state = {};
const resetState = () => Object.assign(state, {
    signInResult: {
        data: {
            session: {
                access_token: "mock-access-token",
                refresh_token: "mock-refresh-token"
            },
            user: { id: "synthetic-auth-user", email: "synthetic@example.test" }
        },
        error: null
    },
    signInError: null,
    profileResult: {
        data: {
            user_id: 101,
            auth_user_id: "synthetic-auth-user",
            full_name: "Synthetic User",
            email: "synthetic@example.test",
            role: "patient",
            status: "active"
        },
        error: null
    },
    profileQueries: [],
    signInCalls: [],
    createClientCalls: [],
    setSessionCalls: [],
    signOutCalls: 0,
    setSessionResult: {
        data: { session: { user: { id: "synthetic-auth-user" } } },
        error: null
    },
    signOutResult: { error: null }
});
resetState();

const tokenClient = {
    auth: {
        async setSession(session) {
            state.setSessionCalls.push(session);
            return state.setSessionResult;
        },
        async signOut() {
            state.signOutCalls += 1;
            return state.signOutResult;
        }
    },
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
        async signInWithPassword(payload) {
            state.signInCalls.push(payload);
            if (state.signInError) throw state.signInError;
            return state.signInResult;
        }
    }
};

const packageStub = new Module(packagePath);
packageStub.filename = packagePath;
packageStub.loaded = true;
packageStub.exports = {
    createClient: (url, key, options) => {
        state.createClientCalls.push({ url, key, options });
        return tokenClient;
    }
};
require.cache[packagePath] = packageStub;

const supabaseStub = new Module(supabasePath);
supabaseStub.filename = supabasePath;
supabaseStub.loaded = true;
supabaseStub.exports = { supabase: fakeSupabase };
require.cache[supabasePath] = supabaseStub;

const captchaStub = new Module(captchaPath);
captchaStub.filename = captchaPath;
captchaStub.loaded = true;
captchaStub.exports = {
    createCaptchaChallenge: () => ({ captchaId: "cap-login", imageDataUrl: "data:image/svg+xml;base64,test", expiresInSeconds: 300 }),
    extractCaptchaFields: (body) => ({
        captchaId: typeof body?.captchaId === "string" ? body.captchaId.trim() : "",
        captchaAnswer: typeof body?.captchaAnswer === "string" ? body.captchaAnswer.trim() : ""
    }),
    getClientIp: () => "127.0.0.1",
    verifyCaptchaChallenge: ({ captchaId, captchaAnswer }) => (captchaId && captchaAnswer)
        ? { ok: true, statusCode: 200 }
        : { ok: false, statusCode: 400, code: "CAPTCHA_REQUIRED", message: "Please enter the characters shown in the security CAPTCHA image." }
};
require.cache[captchaPath] = captchaStub;

delete require.cache[controllerPath];
const { login, logout } = require("../src/controllers/authController");
const authRoutes = require("../src/routes/authRoutes");

test.after(() => {
    if (previousModules.routes) require.cache[routesPath] = previousModules.routes;
    else delete require.cache[routesPath];
    if (previousModules.controller) require.cache[controllerPath] = previousModules.controller;
    else delete require.cache[controllerPath];
    if (previousModules.captcha) require.cache[captchaPath] = previousModules.captcha;
    else delete require.cache[captchaPath];
    if (previousModules.supabase) require.cache[supabasePath] = previousModules.supabase;
    else delete require.cache[supabasePath];
    if (previousModules.package) require.cache[packagePath] = previousModules.package;
    else delete require.cache[packagePath];
});

test.beforeEach(() => resetState());

const invoke = async (handler, req) => {
    const res = {
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; }
    };
    await handler(req, res);
    return res;
};

const captureErrors = async (operation) => {
    const original = console.error;
    const entries = [];
    console.error = (...args) => entries.push(args.join(" "));
    try {
        return { result: await operation(), entries };
    } finally {
        console.error = original;
    }
};

test("POST /api/auth/login reaches the mounted route and mocked login controller", async () => {
    const app = express();
    app.use(cors(createCorsOptions({ NODE_ENV: "development" })));
    app.use(express.json({ limit: "1mb" }));
    app.use("/api/auth", authRoutes);
    app.use((req, res) => {
        res.status(404).json({
            success: false,
            message: "API endpoint not found.",
            path: req.originalUrl
        });
    });

    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));

    try {
        const body = Buffer.from(JSON.stringify({
            email: "synthetic@example.test",
            password: "synthetic-test-password",
            captchaId: "cap-login", captchaAnswer: "ABC234"
        }));
        const response = await new Promise((resolve, reject) => {
            const request = http.request({
                hostname: "127.0.0.1",
                port: server.address().port,
                path: "/api/auth/login",
                method: "POST",
                headers: {
                    Origin: "http://127.0.0.1:8080",
                    "Content-Type": "application/json",
                    "Content-Length": body.length
                }
            }, (res) => {
                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => resolve({
                    statusCode: res.statusCode,
                    headers: res.headers,
                    body: Buffer.concat(chunks).toString()
                }));
            });
            request.on("error", reject);
            request.end(body);
        });

        assert.equal(response.statusCode, 200);
        assert.equal(
            response.headers["access-control-allow-origin"],
            "http://127.0.0.1:8080"
        );
        assert.equal(JSON.parse(response.body).success, true);
        assert.equal(JSON.parse(response.body).user.role, "patient");
        assert.equal(state.signInCalls.length, 1);
    } finally {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        });
    }
});

test("valid synthetic login verifies an active profile and returns the Auth session", async () => {
    const response = await invoke(login, {
        body: {
            email: "  SYNTHETIC@example.test ",
            password: "synthetic-test-password",
            captchaId: "cap-login", captchaAnswer: "ABC234"
        }
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.user.role, "patient");
    assert.equal(response.body.user.status, "active");
    assert.deepEqual(response.body.session, state.signInResult.data.session);
    assert.deepEqual(state.signInCalls[0], {
        email: "synthetic@example.test",
        password: "synthetic-test-password"
    });
    assert.deepEqual(state.profileQueries[0], {
        column: "auth_user_id",
        value: "synthetic-auth-user"
    });
    assert.equal(state.createClientCalls.length, 1);
    assert.equal(
        state.createClientCalls[0].options.global.headers.Authorization,
        "Bearer mock-access-token"
    );
    assert.doesNotMatch(JSON.stringify(response.body), /synthetic-test-password/);
});

test("missing email or password is rejected before Supabase Auth is called", async () => {
    for (const body of [
        { password: "synthetic-test-password" },
        { email: "synthetic@example.test" },
        { email: " ", password: "synthetic-test-password" },
        { email: "synthetic@example.test", password: "" }
    ]) {
        const response = await invoke(login, { body });
        assert.equal(response.statusCode, 400);
        assert.equal(response.body.message, "Email or mobile number and password are required.");
    }
    assert.equal(state.signInCalls.length, 0);
});

test("invalid Supabase credentials return a generic rejection without a session", async () => {
    state.signInResult = {
        data: { session: null, user: null },
        error: { code: "invalid_credentials" }
    };
    const response = await invoke(login, {
        body: {
            email: "synthetic@example.test",
            password: "synthetic-test-password",
            captchaId: "cap-login", captchaAnswer: "ABC234"
        }
    });

    assert.equal(response.statusCode, 401);
    assert.equal(response.body.message, "Invalid credentials or email not verified.");
    assert.equal(response.body.session, undefined);
    assert.equal(state.profileQueries.length, 0);
});

test("inactive, pending, and rejected profiles are denied without returning the created Auth session", async () => {
    for (const [status, expectedPattern] of [
        ["inactive", /^Your account is inactive\.$/],
        ["pending", /awaiting administrator approval/i],
        ["rejected", /rejected/i]
    ]) {
        state.profileResult.data.status = status;
        const response = await invoke(login, {
            body: {
                email: "synthetic@example.test",
                password: "synthetic-test-password",
                captchaId: "cap-login", captchaAnswer: "ABC234"
            }
        });

        assert.equal(response.statusCode, 403);
        assert.match(response.body.message, expectedPattern);
        assert.equal(response.body.session, undefined);
    }
});

test("unknown application role is denied without returning a session", async () => {
    state.profileResult.data.role = "unrecognized_role";
    const response = await invoke(login, {
        body: {
            email: "synthetic@example.test",
            password: "synthetic-test-password",
            captchaId: "cap-login", captchaAnswer: "ABC234"
        }
    });

    assert.equal(response.statusCode, 403);
    assert.equal(response.body.message, "The account role is not authorized.");
    assert.equal(response.body.session, undefined);
});

test("missing application profile is denied without returning a session", async () => {
    state.profileResult = { data: null, error: null };
    const response = await invoke(login, {
        body: {
            email: "synthetic@example.test",
            password: "synthetic-test-password",
            captchaId: "cap-login", captchaAnswer: "ABC234"
        }
    });

    assert.equal(response.statusCode, 403);
    assert.equal(response.body.message, "Application profile not found.");
    assert.equal(response.body.session, undefined);
});

test("Supabase Auth and profile lookup service failures return safe errors", async () => {
    state.signInError = new Error("synthetic transport failure");
    const authFailure = await captureErrors(() => invoke(login, {
        body: {
            email: "synthetic@example.test",
            password: "synthetic-test-password",
            captchaId: "cap-login", captchaAnswer: "ABC234"
        }
    }));

    assert.equal(authFailure.result.statusCode, 500);
    assert.equal(authFailure.result.body.message, "Login failed.");
    assert.doesNotMatch(authFailure.entries.join(" "), /synthetic-test-password|mock-access-token|mock-refresh-token/);

    resetState();
    state.profileResult = {
        data: null,
        error: { message: "synthetic profile lookup failure" }
    };
    const profileFailure = await captureErrors(() => invoke(login, {
        body: {
            email: "synthetic@example.test",
            password: "synthetic-test-password",
            captchaId: "cap-login", captchaAnswer: "ABC234"
        }
    }));

    assert.equal(profileFailure.result.statusCode, 500);
    assert.equal(profileFailure.result.body.message, "Unable to load user profile.");
    assert.doesNotMatch(profileFailure.entries.join(" "), /synthetic-test-password|mock-access-token|mock-refresh-token/);
});

test("logout rejects missing session data and revokes a valid mocked session", async () => {
    const missing = await invoke(logout, {
        headers: {},
        body: {}
    });
    assert.equal(missing.statusCode, 400);
    assert.equal(state.createClientCalls.length, 0);

    const response = await invoke(logout, {
        headers: { authorization: "Bearer mock-access-token" },
        body: { refresh_token: "mock-refresh-token" }
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.message, "Logout successful.");
    assert.equal(state.setSessionCalls.length, 1);
    assert.equal(state.signOutCalls, 1);
    assert.equal(response.body.session, undefined);
    assert.doesNotMatch(JSON.stringify(response.body), /mock-access-token|mock-refresh-token/);
});
