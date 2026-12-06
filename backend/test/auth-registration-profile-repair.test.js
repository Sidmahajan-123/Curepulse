const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

const createMockRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    set(name, value) { this.headers[name] = value; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    json(payload) { this.body = payload; return this; }
});

const loadAuthControllerWithMocks = ({
    signUpResult,
    existingUsersByEmail = [],
    existingUsersByAuthId = [],
    departmentsRow = { department_id: 1, department_name: "Cardiology", status: "active" },
    profileInsertResult = { data: null, error: null },
    profileUpdateResult = { data: null, error: null },
    patientLookupResult = { data: null, error: null },
    patientInsertResult = { data: { patient_id: 501, user_id: 901 }, error: null }
}) => {
    const calls = [];
    const authDeleted = [];

    const serviceClient = {
        auth: {
            admin: {
                deleteUser: async (id) => {
                    authDeleted.push(id);
                    return { error: null };
                }
            }
        },
        from(table) {
            return {
                insert(values) {
                    calls.push({ operation: "insert", table, values });
                    const builder = {
                        select(columns) {
                            calls.push({ operation: "returning", table, columns });
                            return builder;
                        },
                        single: async () => (table === "users" ? profileInsertResult : patientInsertResult)
                    };
                    return builder;
                },
                update(values) {
                    calls.push({ operation: "update", table, values });
                    const builder = {
                        eq() { return builder; },
                        is() { return builder; },
                        select() { return builder; },
                        maybeSingle: async () => profileUpdateResult
                    };
                    return builder;
                },
                select(columns) {
                    const filters = [];
                    calls.push({ operation: "select", table, columns });
                    const resolveQuery = async () => {
                        if (table === "departments") {
                            return { data: departmentsRow, error: null };
                        }
                        if (table === "patients") {
                            return patientLookupResult;
                        }
                        if (table === "users") {
                            const hasAuthFilter = filters.some((f) => f.column === "auth_user_id");
                            if (hasAuthFilter) {
                                return { data: existingUsersByAuthId, error: null };
                            }
                            return { data: existingUsersByEmail, error: null };
                        }
                        return { data: [], error: null };
                    };
                    const builder = {
                        eq(column, value) {
                            filters.push({ column, value });
                            return builder;
                        },
                        is(column, value) {
                            filters.push({ column, value });
                            return builder;
                        },
                        maybeSingle: async () => {
                            const res = await resolveQuery();
                            if (Array.isArray(res.data)) {
                                return { data: res.data[0] || null, error: res.error };
                            }
                            return res;
                        },
                        then(resolve, reject) {
                            return resolveQuery().then(resolve, reject);
                        }
                    };
                    return builder;
                },
                delete() {
                    const builder = {
                        eq(column, value) {
                            calls.push({ operation: "delete", table, column, value });
                            return builder;
                        },
                        then(resolve, reject) {
                            return Promise.resolve({ data: null, error: null }).then(resolve, reject);
                        }
                    };
                    return builder;
                }
            };
        }
    };

    const fakeSupabase = {
        auth: {
            signUp: async (payload) => {
                calls.push({ operation: "signUp", payload });
                return signUpResult;
            }
        }
    };

    const supabasePackagePath = require.resolve("@supabase/supabase-js");
    const configPath = require.resolve("../src/config/supabase");
    const captchaPath = require.resolve("../src/services/captchaService");
    const controllerPath = require.resolve("../src/controllers/authController");

    const origPkg = require.cache[supabasePackagePath];
    const origCfg = require.cache[configPath];
    const origCaptcha = require.cache[captchaPath];
    const origCtrl = require.cache[controllerPath];

    const pkgStub = new Module(supabasePackagePath);
    pkgStub.exports = { createClient: () => serviceClient };
    pkgStub.loaded = true;
    require.cache[supabasePackagePath] = pkgStub;

    const cfgStub = new Module(configPath);
    cfgStub.exports = { supabase: fakeSupabase };
    cfgStub.loaded = true;
    require.cache[configPath] = cfgStub;

    const captchaStub = new Module(captchaPath);
    captchaStub.exports = {
        createCaptchaChallenge: () => ({ captchaId: "cap-1", imageDataUrl: "data:image/svg+xml;base64,x", expiresInSeconds: 300 }),
        extractCaptchaFields: (body) => ({ captchaId: body?.captchaId, captchaAnswer: body?.captchaAnswer }),
        getClientIp: () => "127.0.0.1",
        verifyCaptchaChallenge: () => ({ ok: true })
    };
    captchaStub.loaded = true;
    require.cache[captchaPath] = captchaStub;

    delete require.cache[controllerPath];
    process.env.SUPABASE_URL = process.env.SUPABASE_URL || "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "anon-test-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "service-role-test-key";

    const controller = require("../src/controllers/authController");

    const cleanup = () => {
        delete require.cache[controllerPath];
        if (origCtrl) require.cache[controllerPath] = origCtrl;
        if (origPkg) require.cache[supabasePackagePath] = origPkg; else delete require.cache[supabasePackagePath];
        if (origCfg) require.cache[configPath] = origCfg; else delete require.cache[configPath];
        if (origCaptcha) require.cache[captchaPath] = origCaptcha; else delete require.cache[captchaPath];
    };

    return { controller, calls, authDeleted, cleanup };
};

test("register reconciles auth-trigger auto-created public.users row for patient without deleting new Auth user", async () => {
    const { controller, calls, authDeleted, cleanup } = loadAuthControllerWithMocks({
        signUpResult: {
            data: { user: { id: "auth-trig-1", email: "trig.patient@example.test", identities: [{}] }, session: null },
            error: null
        },
        profileInsertResult: { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } },
        existingUsersByEmail: [{ user_id: 901, auth_user_id: "auth-trig-1", role: "patient", status: "active" }],
        existingUsersByAuthId: [{ user_id: 901, auth_user_id: "auth-trig-1", role: "patient", status: "active" }],
        profileUpdateResult: { data: { user_id: 901, auth_user_id: "auth-trig-1", role: "patient", status: "active" }, error: null },
        patientLookupResult: { data: null, error: null },
        patientInsertResult: { data: { patient_id: 501, user_id: 901 }, error: null }
    });

    try {
        const req = {
            headers: { "x-request-id": "corr-trig-patient" },
            body: {
                name: "Trigger Patient",
                email: "trig.patient@example.test",
                phone: "9876543210",
                password: "StrongPassword1!",
                role: "patient",
                captchaId: "cap-1",
                captchaAnswer: "ABC123"
            }
        };
        const res = createMockRes();
        await controller.register(req, res);

        assert.equal(res.statusCode, 201);
        assert.equal(res.body.success, true);
        assert.equal(authDeleted.length, 0);
        const patientInsert = calls.find((c) => c.operation === "insert" && c.table === "patients");
        assert.ok(patientInsert, "expected patients row insert for trigger-created user");
        assert.equal(patientInsert.values.user_id, 901);
    } finally {
        cleanup();
    }
});

test("register reconciles auth-trigger auto-created public.users row for doctor with pending status and department_id", async () => {
    const { controller, calls, authDeleted, cleanup } = loadAuthControllerWithMocks({
        signUpResult: {
            data: { user: { id: "auth-trig-doc", email: "trig.doctor@example.test", identities: [{}] }, session: null },
            error: null
        },
        profileInsertResult: { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } },
        existingUsersByEmail: [{ user_id: 902, auth_user_id: "auth-trig-doc", role: "patient", status: "active" }],
        existingUsersByAuthId: [{ user_id: 902, auth_user_id: "auth-trig-doc", role: "patient", status: "active" }],
        profileUpdateResult: {
            data: { user_id: 902, auth_user_id: "auth-trig-doc", role: "doctor", status: "pending", department_id: 1 },
            error: null
        }
    });

    try {
        const req = {
            headers: { "x-request-id": "corr-trig-doc" },
            body: {
                name: "Dr. Trigger",
                email: "trig.doctor@example.test",
                phone: "+91 9876543210",
                password: "StrongPassword1!",
                role: "doctor",
                department_id: 1,
                captchaId: "cap-1",
                captchaAnswer: "ABC123"
            }
        };
        const res = createMockRes();
        await controller.register(req, res);

        assert.equal(res.statusCode, 201);
        assert.equal(res.body.pendingApproval, true);
        assert.equal(res.body.user.role, "doctor");
        assert.equal(res.body.user.status, "pending");
        assert.equal(authDeleted.length, 0);
        const userUpdate = calls.find((c) => c.operation === "update" && c.table === "users");
        assert.ok(userUpdate);
        assert.equal(userUpdate.values.role, "doctor");
        assert.equal(userUpdate.values.status, "pending");
        assert.equal(userUpdate.values.department_id, 1);
        assert.equal(userUpdate.values.phone, "+919876543210");
    } finally {
        cleanup();
    }
});

test("register returns 409 EMAIL_EXISTS on duplicate email belonging to another user and never deletes existing Auth user", async () => {
    const { controller, authDeleted, cleanup } = loadAuthControllerWithMocks({
        signUpResult: {
            data: { user: { id: "auth-new-duplicate", email: "taken@example.test", identities: [] }, session: null },
            error: { code: "user_already_exists", status: 422, message: "User already registered" }
        },
        existingUsersByEmail: [{ user_id: 777, auth_user_id: "auth-existing-owner", role: "patient", status: "active" }]
    });

    try {
        const req = {
            headers: { "x-request-id": "corr-dup-email" },
            body: {
                name: "Dup User",
                email: "taken@example.test",
                phone: "9876543210",
                password: "StrongPassword1!",
                role: "patient",
                captchaId: "cap-1",
                captchaAnswer: "ABC123"
            }
        };
        const res = createMockRes();
        await controller.register(req, res);

        assert.equal(res.statusCode, 409);
        assert.equal(res.body.code, "EMAIL_EXISTS");
        assert.equal(res.body.field, "email");
        assert.equal(authDeleted.length, 0);
    } finally {
        cleanup();
    }
});

test("register classifies signUp provider errors cleanly and logs diagnostics without exposing passwords", async () => {
    const logged = [];
    const origError = console.error;
    console.error = (...args) => logged.push(args.join(" "));

    const cases = [
        { error: { code: "email_address_invalid", status: 400, message: "Email address is invalid" }, status: 400, code: "INVALID_EMAIL", field: "email" },
        { error: { code: "weak_password", status: 422, message: "Password should be at least 8 characters" }, status: 400, code: "WEAK_PASSWORD", field: "password" },
        { error: { code: "over_email_send_rate_limit", status: 429, message: "Email rate limit exceeded" }, status: 429, code: "RATE_LIMITED", field: null },
        { error: { code: "signup_disabled", status: 403, message: "Signups not allowed" }, status: 503, code: "AUTH_UNAVAILABLE", field: null },
        { error: { code: "unexpected_failure", status: 500, message: "Database error saving new user" }, status: 500, code: "PROFILE_SYNC_FAILED", field: null }
    ];

    try {
        for (const c of cases) {
            const { controller, cleanup } = loadAuthControllerWithMocks({
                signUpResult: { data: { user: null, session: null }, error: c.error }
            });
            try {
                const res = createMockRes();
                await controller.register({
                    headers: { "x-request-id": `corr-${c.code}` },
                    body: {
                        name: "Test User",
                        email: "user@example.test",
                        phone: "9876543210",
                        password: "SecretPassword#999",
                        role: "patient",
                        captchaId: "cap-1",
                        captchaAnswer: "ABC123"
                    }
                }, res);
                assert.equal(res.statusCode, c.status);
                assert.equal(res.body.code, c.code);
                assert.equal(res.body.field ?? null, c.field);
                assert.equal(res.body.correlationId, `corr-${c.code}`);
            } finally {
                cleanup();
            }
        }
        const combinedLogs = logged.join("\n");
        assert.match(combinedLogs, /\[AuthDiagnostic\]/);
        assert.doesNotMatch(combinedLogs, /SecretPassword#999/);
    } finally {
        console.error = origError;
    }
});

test("authMiddleware logs safe structured diagnostics on profile recursion/DB error without leaking bearer tokens", async () => {
    const middlewarePath = require.resolve("../src/middleware/authMiddleware");
    const supabasePkgPath = require.resolve("@supabase/supabase-js");
    const configPath = require.resolve("../src/config/supabase");

    const origMiddleware = require.cache[middlewarePath];
    const origPkg = require.cache[supabasePkgPath];
    const origCfg = require.cache[configPath];

    const pkgStub = new Module(supabasePkgPath);
    pkgStub.exports = {
        createClient: () => ({
            from: () => ({
                select: () => ({
                    eq: () => ({
                        maybeSingle: async () => ({
                            data: null,
                            error: { code: "42P17", message: 'infinite recursion detected in policy for relation "users"' }
                        })
                    })
                })
            })
        })
    };
    pkgStub.loaded = true;
    require.cache[supabasePkgPath] = pkgStub;

    const cfgStub = new Module(configPath);
    cfgStub.exports = {
        supabase: {
            auth: {
                getUser: async () => ({ data: { user: { id: "auth-user-1" } }, error: null })
            }
        }
    };
    cfgStub.loaded = true;
    require.cache[configPath] = cfgStub;

    delete require.cache[middlewarePath];
    const authMiddleware = require("../src/middleware/authMiddleware");

    const logged = [];
    const origError = console.error;
    console.error = (...args) => logged.push(args.join(" "));

    try {
        const res = createMockRes();
        let nextCalled = false;
        await authMiddleware(
            { headers: { authorization: "Bearer super-secret-jwt-value", "x-request-id": "corr-42p17" } },
            res,
            () => { nextCalled = true; }
        );
        assert.equal(nextCalled, false);
        assert.equal(res.statusCode, 503);
        const logText = logged.join("\n");
        assert.match(logText, /42P17/);
        assert.match(logText, /corr-42p17/);
        assert.doesNotMatch(logText, /super-secret-jwt-value/);
    } finally {
        console.error = origError;
        delete require.cache[middlewarePath];
        if (origMiddleware) require.cache[middlewarePath] = origMiddleware;
        if (origPkg) require.cache[supabasePkgPath] = origPkg; else delete require.cache[supabasePkgPath];
        if (origCfg) require.cache[configPath] = origCfg; else delete require.cache[configPath];
    }
});

test("frontend register.js highlights matching field errors and app.js requireLogin shows accessible recovery overlay on 503", async () => {
    const jsRoot = path.resolve(__dirname, "../../Frontend/assets/js");
    const makeEl = (id, value = "") => ({
        id,
        value,
        checked: false,
        textContent: "",
        className: "",
        style: {},
        attrs: {},
        children: [],
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(child) { this.children.push(child); },
        addEventListener() {},
        focus() { this.focused = true; },
        remove() { this.removed = true; }
    });

    const formHandlers = {};
    const fieldErrorTargets = [];
    const elements = {
        registerForm: {
            parentElement: { querySelector: () => makeEl("feedback"), insertBefore() {} },
            querySelector: () => ({ textContent: "Create Account", disabled: false, dataset: {} }),
            querySelectorAll: () => [],
            addEventListener: (name, fn) => { formHandlers[name] = fn; },
            reset() {}
        },
        role: makeEl("role", "patient"),
        fullName: makeEl("fullName", "Asha Rao"),
        email: makeEl("email", "asha@example.test"),
        phone: makeEl("phone", "9876543210"),
        password: makeEl("password", "StrongPassword1!"),
        confirmPassword: makeEl("confirmPassword", "StrongPassword1!"),
        terms: Object.assign(makeEl("terms"), { checked: true }),
        captchaImage: { src: "" },
        captchaId: makeEl("captchaId", "cap-1"),
        captchaCode: makeEl("captchaCode", "ABC123"),
        captchaStatus: makeEl("captchaStatus")
    };

    const storage = new Map();
    const localStorage = {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k)
    };
    const sessionStorage = new Map();
    const sStorage = {
        getItem: (k) => (sessionStorage.has(k) ? sessionStorage.get(k) : null),
        setItem: (k, v) => sessionStorage.set(k, String(v)),
        removeItem: (k) => sessionStorage.delete(k)
    };

    const docListeners = {};
    const bodyChildren = [];
    const document = {
        body: { dataset: { protected: "true" }, style: { visibility: "hidden" }, appendChild: (el) => bodyChildren.push(el) },
        addEventListener: (n, h) => { docListeners[n] = h; },
        getElementById: (id) => elements[id] || null,
        querySelector: () => null,
        createElement: (tag) => makeEl(tag)
    };

    const context = {
        window: { location: { hostname: "localhost", origin: "http://localhost:5500", pathname: "/pages/register.html", href: "", reload() {} } },
        document,
        localStorage,
        sessionStorage: sStorage,
        console,
        AbortController,
        FormData,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        fetch: async (url) => {
            if (url.endsWith("/auth/captcha")) {
                return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ captchaId: "cap-1", imageDataUrl: "data:image/svg+xml;base64,x" }) };
            }
            if (url.endsWith("/departments")) {
                return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ departments: [{ department_id: 1, department_name: "Cardiology", status: "active" }] }) };
            }
            if (url.endsWith("/auth/register")) {
                return {
                    ok: false,
                    status: 409,
                    headers: { get: () => "application/json" },
                    json: async () => ({
                        success: false,
                        code: "EMAIL_EXISTS",
                        field: "email",
                        correlationId: "corr-ui-1",
                        message: "An account with this email already exists."
                    })
                };
            }
            if (url.endsWith("/auth/profile")) {
                return {
                    ok: false,
                    status: 503,
                    headers: { get: () => "application/json" },
                    json: async () => ({
                        success: false,
                        correlationId: "corr-503",
                        message: "Unable to verify application access."
                    })
                };
            }
            return { ok: false, status: 404, headers: { get: () => "application/json" }, json: async () => ({}) };
        }
    };

    vm.runInNewContext(fs.readFileSync(path.join(jsRoot, "app.js"), "utf8"), context, { filename: "app.js" });
    vm.runInNewContext(fs.readFileSync(path.join(jsRoot, "auth.js"), "utf8"), context, { filename: "auth.js" });

    const origSetFieldError = context.window.CurePulseAuth.setFieldError;
    context.window.CurePulseAuth.setFieldError = (el, msg) => {
        fieldErrorTargets.push({ id: el?.id, msg });
        return origSetFieldError?.(el, msg);
    };

    vm.runInNewContext(fs.readFileSync(path.join(jsRoot, "register.js"), "utf8"), context, { filename: "register.js" });
    await Promise.resolve();
    await Promise.resolve();

    await formHandlers.submit({ preventDefault() {} });
    assert.deepEqual(fieldErrorTargets, [{ id: "email", msg: "An account with this email already exists." }]);
    assert.equal(elements.email.focused, true);

    context.window.CurePulse.saveSession({ access_token: "tok-alive", refresh_token: "rt-alive" }, { role: "patient" }, true);
    const profileUser = await context.window.CurePulse.requireLogin(["patient"]);
    assert.equal(profileUser, null);
    assert.equal(localStorage.getItem("curepulse_token"), "tok-alive", "503 error must NOT log the user out");
    const recoveryOverlay = bodyChildren.find((el) => el.id === "cp-session-recovery");
    assert.ok(recoveryOverlay, "expected visible recovery overlay on 503 profile failure");
    assert.equal(recoveryOverlay.attrs.role, "alert");
});
