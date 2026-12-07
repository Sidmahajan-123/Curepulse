const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const jsRoot = path.resolve(__dirname, "../../Frontend/assets/js");

class MemoryStorage {
    constructor() { this.values = new Map(); }
    getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
    setItem(key, value) { this.values.set(key, String(value)); }
    removeItem(key) { this.values.delete(key); }
}

const makeResponse = (status, value, json = true) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => json ? "application/json" : "text/plain" },
    json: async () => value,
    text: async () => String(value)
});

const createHarness = ({ fetchImpl = async () => makeResponse(500, { message: "Unexpected request" }), elements = {}, pathname = "/login.html", search = "", hash = "", hostname = "localhost", origin = "http://localhost:5500", authRoot = null } = {}) => {
    const localStorage = new MemoryStorage();
    const sessionStorage = new MemoryStorage();
    const documentListeners = {};
    const historyCalls = [];
    const styles = [];
    const window = {
        location: { hostname, origin, pathname, search, hash, href: "" },
        history: { replaceState: (...args) => historyCalls.push(args) }
    };
    const document = {
        body: { dataset: {} },
        head: { appendChild: (element) => styles.push(element) },
        addEventListener: (name, handler) => { documentListeners[name] = handler; },
        getElementById: (id) => elements[id] || null,
        querySelector: (selector) => selector === ".auth-page" ? authRoot : null,
        createElement: (tagName) => ({ tagName, dataset: {}, className: "", setAttribute() {}, remove() {}, style: {} })
    };
    if (authRoot) {
        authRoot.querySelector = () => null;
        authRoot.insertBefore = (element) => { authRoot.navigation = element; };
    }
    const context = {
        window, document, localStorage, sessionStorage, console,
        AbortController, FormData, URLSearchParams, setTimeout, clearTimeout,
        fetch: fetchImpl
    };
    const run = (filename) => vm.runInNewContext(fs.readFileSync(path.join(jsRoot, filename), "utf8"), context, { filename });
    run("app.js");
    run("auth.js");
    return { context, window, document, localStorage, sessionStorage, documentListeners, historyCalls, styles, authRoot, run };
};

const fakeForm = () => {
    const handlers = {};
    const button = { textContent: "Submit", disabled: false, dataset: {} };
    const feedback = { className: "", textContent: "", setAttribute() {} };
    const form = {
        handlers, parentElement: { querySelector: () => feedback, insertBefore() {} },
        querySelector: () => button,
        addEventListener: (name, handler) => { handlers[name] = handler; },
        reset() { this.wasReset = true; }
    };
    return { form, button, feedback };
};

test("patient login stores the selected session and routes only after server profile verification", async () => {
    const loginForm = fakeForm();
    const fields = {
        loginForm: loginForm.form,
        email: { value: "patient@example.test" },
        password: { value: "sample-password" },
        rememberMe: { checked: true },
        captchaImage: { src: "" },
        captchaId: { value: "cap-login-1" },
        captchaCode: { value: "ABC234" },
        captchaStatus: { textContent: "", className: "" }
    };
    const calls = [];
    const h = createHarness({ elements: fields, fetchImpl: async (url, options) => {
        calls.push({ url, options });
        if (url.endsWith("/auth/captcha")) return makeResponse(200, { captchaId: "cap-login-1", imageDataUrl: "data:image/svg+xml;base64,test", expiresInSeconds: 300 });
        if (url.endsWith("/auth/login")) return makeResponse(200, { user: { role: "patient" }, session: { access_token: "access-test", refresh_token: "refresh-test" } });
        if (url.endsWith("/auth/profile")) return makeResponse(200, { user: { user_id: "p1", role: "patient" } });
        return makeResponse(404, {});
    }});

    await Promise.resolve();
    fields.captchaCode.value = "ABC234";
    await loginForm.form.handlers.submit({ preventDefault() {} });
    assert.equal(h.window.location.href, "dashboards/patient.html");
    assert.equal(h.localStorage.getItem("curepulse_token"), "access-test");
    assert.equal(h.localStorage.getItem("curepulse_refresh_token"), "refresh-test");
    assert.equal(h.sessionStorage.getItem("curepulse_token"), null);
    const loginCall = calls.find((c) => c.url.endsWith("/auth/login"));
    const profileCall = calls.find((c) => c.url.endsWith("/auth/profile"));
    assert.ok(loginCall);
    assert.ok(profileCall);
    assert.deepEqual(JSON.parse(loginCall.options.body), {
        email: "patient@example.test",
        password: "sample-password",
        captchaId: "cap-login-1",
        captchaAnswer: "ABC234"
    });

    test("auth pages share CurePulse navigation with paths relative to their page depth", () => {
        const loginRoot = {};
        const login = createHarness({ pathname: "/login.html", authRoot: loginRoot });
        assert.match(loginRoot.navigation.innerHTML, /CurePulse/);
        assert.match(loginRoot.navigation.innerHTML, /src="assets\/images\/branding\/curepulse-logo\.png"/);
        assert.match(loginRoot.navigation.innerHTML, /href="pages\/register\.html"/);
        assert.ok(login.styles.some((style) => style.href === "assets/css/auth-navigation.css"));
        assert.equal(login.styles.some((style) => style.href === "assets/css/auth-pages.css"), false);

        const registerRoot = {};
        const registration = createHarness({ pathname: "/pages/register.html", authRoot: registerRoot });
        assert.match(registerRoot.navigation.innerHTML, /src="\.\.\/assets\/images\/branding\/curepulse-logo\.png"/);
        assert.match(registerRoot.navigation.innerHTML, /href="\.\.\/pages\/register\.html"/);
        assert.ok(registration.styles.some((style) => style.href === "../assets/css/auth-navigation.css"));
        assert.ok(registration.styles.some((style) => style.href === "../assets/css/auth-pages.css"));

        for (const page of ["forgot-password", "reset-password"]) {
            const recoveryRoot = {};
            const recovery = createHarness({ pathname: `/pages/${page}.html`, authRoot: recoveryRoot });
            assert.match(recoveryRoot.navigation.innerHTML, /CurePulse/);
            assert.ok(recovery.styles.some((style) => style.href === "../assets/css/auth-navigation.css"));
        }
    });
    assert.equal(profileCall.options.headers.Authorization, "Bearer access-test");
});

test("email login automatically routes from verified server profile role without a role selector", async () => {
    const loginForm = fakeForm();
    const h = createHarness({
        elements: {
            loginForm: loginForm.form,
            email: { value: "doctor@example.test" },
            password: { value: "synthetic-test-password" },
            captchaImage: { src: "" },
            captchaId: { value: "cap-doc-1" },
            captchaCode: { value: "XYZ789" },
            captchaStatus: { textContent: "", className: "" }
        },
        fetchImpl: async (url) => {
            if (url.endsWith("/auth/captcha")) return makeResponse(200, { captchaId: "cap-doc-1", imageDataUrl: "data:image/svg+xml;base64,test", expiresInSeconds: 300 });
            if (url.endsWith("/auth/login")) return makeResponse(200, {
                user: { role: "doctor" },
                session: { access_token: "mock-access-token", refresh_token: "mock-refresh-token" }
            });
            if (url.endsWith("/auth/profile")) return makeResponse(200, { user: { user_id: "d1", role: "doctor" } });
            return makeResponse(404, {});
        }
    });

    await Promise.resolve();
    await loginForm.form.handlers.submit({ preventDefault() {} });

    assert.equal(h.window.location.href, "dashboards/doctor.html");
    assert.equal(h.sessionStorage.getItem("curepulse_token"), "mock-access-token");
});

test("invalid login is shown as a failure without saving a session", async () => {
    const loginForm = fakeForm();
    const h = createHarness({
        elements: { loginForm: loginForm.form, email: { value: "a@b.test" }, password: { value: "bad-pass" } },
        fetchImpl: async () => makeResponse(401, { message: "Invalid email or password." })
    });
    await loginForm.form.handlers.submit({ preventDefault() {} });
    assert.match(loginForm.feedback.textContent, /Invalid email or password/);
    assert.equal(h.window.location.href, "");
    assert.equal(h.localStorage.getItem("curepulse_token"), null);
});

test("login shows and clears its loading state around a failed request", async () => {
    const loginForm = fakeForm();
    let finishFetch;
    const pending = new Promise((resolve) => { finishFetch = resolve; });
    const h = createHarness({
        elements: {
            loginForm: loginForm.form,
            email: { value: "synthetic@example.test" },
            password: { value: "synthetic-test-password" }
        },
        fetchImpl: async () => {
            await pending;
            return makeResponse(401, { message: "Invalid email or password." });
        }
    });

    const submission = loginForm.form.handlers.submit({ preventDefault() {} });
    assert.equal(loginForm.button.disabled, true);
    assert.equal(loginForm.button.textContent, "Signing in...");

    finishFetch();
    await submission;

    assert.match(loginForm.feedback.textContent, /Invalid email or password/);
    assert.equal(loginForm.button.disabled, false);
    assert.equal(loginForm.button.textContent, "Submit");
    assert.equal(h.sessionStorage.getItem("curepulse_token"), null);
});

test("login API URL resolves to the configured Render backend for the production frontend", () => {
    const h = createHarness({
        hostname: "127.0.0.1",
        origin: "http://127.0.0.1:8080"
    });

    assert.equal(h.context.window.CurePulse.CONFIG.API_BASE_URL, "http://localhost:5000/api");
    assert.equal(
        h.context.window.CurePulse.buildURL("/auth/login"),
        "http://localhost:5000/api/auth/login"
    );
    assert.equal(
        h.context.window.CurePulse.buildURL("/api/patients"),
        "http://localhost:5000/api/patients"
    );

    // Production origin never leaks localhost:5000 from config.js
    const prod = createHarness({
        pathname: "/login.html",
        hostname: "curepulse-hms199.netlify.app",
        origin: "https://curepulse-hms199.netlify.app"
    });
    prod.run("config.js");
    prod.run("app.js");
    assert.equal(prod.context.window.API_BASE_URL, undefined);
    assert.equal(prod.context.window.CurePulse.CONFIG.API_BASE_URL, "https://curepulsehms.onrender.com/api");
    assert.equal(
        prod.context.window.CurePulse.buildURL("/auth/login"),
        "https://curepulsehms.onrender.com/api/auth/login"
    );
});

test("profile role mismatch prevents access and redirects to the server role dashboard", async () => {
    const h = createHarness({ pathname: "/dashboards/admin.html", fetchImpl: async () => makeResponse(200, { user: { role: "patient" } }) });
    h.context.window.CurePulse.saveSession({ access_token: "a", refresh_token: "r" }, { role: "admin" }, false);
    const user = await h.context.window.CurePulse.requireLogin(["admin"]);
    assert.equal(user, null);
    assert.equal(h.window.location.href, "../dashboards/patient.html");
});

test("remember-me choice keeps non-remembered sessions in tab storage", () => {
    const h = createHarness();
    h.context.window.CurePulse.saveSession({ access_token: "a", refresh_token: "r" }, { role: "patient" }, false);
    assert.equal(h.sessionStorage.getItem("curepulse_token"), "a");
    assert.equal(h.sessionStorage.getItem("curepulse_refresh_token"), "r");
    assert.equal(h.localStorage.getItem("curepulse_token"), null);
});

test("expired access token refreshes once and retries the protected request", async () => {
    const calls = [];
    const h = createHarness({ fetchImpl: async (url, options) => {
        calls.push({ url, options });
        if (url.endsWith("/auth/refresh")) return makeResponse(200, { session: { access_token: "new-access", refresh_token: "new-refresh" } });
        if (calls.filter((call) => call.url.endsWith("/patients/me")).length === 1) return makeResponse(401, { message: "Expired" });
        return makeResponse(200, { user: { role: "patient" } });
    }});
    h.context.window.CurePulse.saveSession({ access_token: "old-access", refresh_token: "old-refresh" }, { role: "patient" }, false);
    const result = await h.context.window.CurePulse.get("/patients/me");
    assert.equal(result.user.role, "patient");
    assert.equal(calls.filter((call) => call.url.endsWith("/patients/me")).length, 2);
    assert.equal(calls[1].options.body, JSON.stringify({ refresh_token: "old-refresh" }));
    assert.equal(h.sessionStorage.getItem("curepulse_token"), "new-access");
});

test("invalid refresh clears an expired session and protected route returns 401", async () => {
    const h = createHarness({ fetchImpl: async (url) => url.endsWith("/auth/refresh")
        ? makeResponse(400, { message: "Invalid refresh token." })
        : makeResponse(401, { message: "Expired" }) });
    h.context.window.CurePulse.saveSession({ access_token: "old", refresh_token: "bad" }, { role: "patient" }, false);
    await assert.rejects(h.context.window.CurePulse.get("/patients/me"), /Expired/);
    assert.equal(h.sessionStorage.getItem("curepulse_token"), null);
});

test("registration uses patient-only payload and reports duplicate email failures", async () => {
    const registration = fakeForm();
    const fields = {
        registerForm: registration.form,
        fullName: { value: "Test Patient" }, email: { value: "patient@example.test" },
        phone: { value: "+919876543210" }, password: { value: "sample-password" },
        confirmPassword: { value: "sample-password" }, terms: { checked: true }
    };
    const calls = [];
    const h = createHarness({ elements: fields, fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return makeResponse(409, { message: "An account with this email already exists." });
    }});
    h.run("register.js");
    await registration.form.handlers.submit({ preventDefault() {} });
    const body = JSON.parse(calls[0].options.body);
    assert.deepEqual(Object.keys(body).sort(), ["captchaAnswer", "captchaId", "email", "name", "password", "phone"]);
    assert.match(registration.feedback.textContent, /already exists/);
    assert.equal(h.sessionStorage.getItem("curepulse_token"), null);
});

test("successful registration honors the backend confirmation response without creating a frontend session", async () => {
    const registration = fakeForm();
    const fields = {
        registerForm: registration.form,
        fullName: { value: "Test Patient" }, email: { value: "patient@example.test" },
        phone: { value: "+919876543210" }, password: { value: "sample-password" },
        confirmPassword: { value: "sample-password" }, terms: { checked: true }
    };
    const h = createHarness({ elements: fields, fetchImpl: async () => makeResponse(201, {
        success: true, emailConfirmationRequired: true,
        message: "Registration successful. Please check your email to verify your account."
    }) });
    h.run("register.js");
    await registration.form.handlers.submit({ preventDefault() {} });
    assert.match(registration.feedback.textContent, /check your email/);
    assert.equal(registration.form.wasReset, true);
    assert.equal(h.localStorage.getItem("curepulse_token"), null);
    assert.equal(h.sessionStorage.getItem("curepulse_token"), null);
});

test("registration displays the safe backend response for HTTP 403", async () => {
    const registration = fakeForm();
    const fields = {
        registerForm: registration.form,
        fullName: { value: "Test Patient" }, email: { value: "patient@example.test" },
        phone: { value: "+919876543210" }, password: { value: "sample-password" },
        confirmPassword: { value: "sample-password" }, terms: { checked: true }
    };
    const h = createHarness({ elements: fields, fetchImpl: async () => makeResponse(403, {
        success: false, message: "Request blocked by CORS policy."
    }) });
    h.run("register.js");
    await registration.form.handlers.submit({ preventDefault() {} });
    assert.match(registration.feedback.textContent, /CORS policy/);
    assert.doesNotMatch(registration.feedback.textContent, /stack|secret|permission to perform this action/i);
});

test("HTTP 403 without a safe message uses a specific deployment fallback", async () => {
    const h = createHarness({ fetchImpl: async () => makeResponse(403, "", false) });
    await assert.rejects(h.context.window.CurePulse.post("/auth/register", {}), (error) => {
        assert.equal(error.status, 403);
        assert.match(error.message, /backend deployment and allowed frontend origin/i);
        return true;
    });
});

test("HTTP 401 on public registration is not mislabeled as a logged-in session expiry", async () => {
    const registration = fakeForm();
    const fields = {
        registerForm: registration.form,
        fullName: { value: "Test Patient" }, email: { value: "patient@example.test" },
        phone: { value: "+919876543210" }, password: { value: "sample-password" },
        confirmPassword: { value: "sample-password" }, terms: { checked: true }
    };
    const h = createHarness({ elements: fields, fetchImpl: async () => makeResponse(401, "", false) });
    h.run("register.js");
    await registration.form.handlers.submit({ preventDefault() {} });
    assert.match(registration.feedback.textContent, /public registration request/i);
    assert.doesNotMatch(registration.feedback.textContent, /session has expired/i);
});

test("HTTP 429 registration response is shown without losing the rate-limit message", async () => {
    const registration = fakeForm();
    const fields = {
        registerForm: registration.form,
        fullName: { value: "Test Patient" }, email: { value: "patient@example.test" },
        phone: { value: "+919876543210" }, password: { value: "sample-password" },
        confirmPassword: { value: "sample-password" }, terms: { checked: true }
    };
    const h = createHarness({ elements: fields, fetchImpl: async () => makeResponse(429, {
        success: false, message: "Too many registration attempts. Try again later."
    }) });
    h.run("register.js");
    await registration.form.handlers.submit({ preventDefault() {} });
    assert.match(registration.feedback.textContent, /Too many registration attempts/);
});

test("registration ignores repeated submit events while the first request is pending", async () => {
    const registration = fakeForm();
    const fields = {
        registerForm: registration.form,
        fullName: { value: "Test Patient" }, email: { value: "patient@example.test" },
        phone: { value: "+919876543210" }, password: { value: "sample-password" },
        confirmPassword: { value: "sample-password" }, terms: { checked: true }
    };
    let finishFetch;
    let requestCount = 0;
    const pending = new Promise((resolve) => { finishFetch = resolve; });
    const h = createHarness({ elements: fields, fetchImpl: async () => {
        requestCount++;
        await pending;
        return makeResponse(201, { success: true, emailConfirmationRequired: true, message: "Check your email." });
    }});
    h.run("register.js");
    const first = registration.form.handlers.submit({ preventDefault() {} });
    await Promise.resolve();
    await registration.form.handlers.submit({ preventDefault() {} });
    assert.equal(requestCount, 1);
    finishFetch();
    await first;
});

test("password recovery posts to the existing non-enumerating endpoint", async () => {
    const form = fakeForm();
    const calls = [];
    const h = createHarness({ elements: { forgotPasswordForm: form.form, email: { value: "patient@example.test" } }, fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return makeResponse(200, { success: true, message: "If the account exists..." });
    }});
    h.run("forgot-password.js");
    await form.form.handlers.submit({ preventDefault() {} });
    assert.equal(calls[0].url, "http://localhost:5000/api/auth/forgot-password");
    assert.deepEqual(JSON.parse(calls[0].options.body), { email: "patient@example.test", captchaId: "", captchaAnswer: "" });
    assert.match(form.feedback.textContent, /If an account exists/);
});

test("reset page removes token parameters from the address bar and posts to reset endpoint", async () => {
    const form = fakeForm();
    const calls = [];
    const h = createHarness({
        pathname: "/pages/reset-password.html", search: "?access_token=one&refresh_token=two", hash: "",
        elements: { resetPasswordForm: form.form, newPassword: { value: "new-password" }, confirmPassword: { value: "new-password" } },
        fetchImpl: async (url, options) => { calls.push({ url, options }); return makeResponse(200, { success: true }); }
    });
    h.run("reset-password.js");
    assert.equal(h.historyCalls[0][2], "/pages/reset-password.html");
    await form.form.handlers.submit({ preventDefault() {} });
    assert.equal(calls[0].url, "http://localhost:5000/api/auth/reset-password");
    assert.deepEqual(JSON.parse(calls[0].options.body), { accessToken: "one", refreshToken: "two", password: "new-password", captchaId: "", captchaAnswer: "" });
});

test("Supabase invite callback verifies email and submits a user-chosen password with the invite token pair", async () => {
    const form = fakeForm();
    const calls = [];
    const h = createHarness({
        pathname: "/pages/reset-password.html",
        search: "?type=invite",
        hash: "#access_token=invite-access&refresh_token=invite-refresh&type=invite",
        elements: {
            resetPasswordForm: form.form,
            resetFormFields: { hidden: true },
            newPassword: { value: "PatientChosen123!" },
            confirmPassword: { value: "PatientChosen123!" }
        },
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return makeResponse(200, { success: true, user: { user_id: 7, role: "patient" } });
        }
    });

    h.run("reset-password.js");
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(h.historyCalls[0][2], "/pages/reset-password.html");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "http://localhost:5000/api/auth/profile");
    assert.equal(calls[0].options.headers.Authorization, "Bearer invite-access");
    assert.match(form.feedback.textContent, /email is verified/i);
    assert.doesNotMatch(form.feedback.textContent, /temporary password/i);
    assert.equal(h.document.getElementById("resetFormFields").hidden, false);

    await form.form.handlers.submit({ preventDefault() {} });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, "http://localhost:5000/api/auth/reset-password");
    assert.deepEqual(JSON.parse(calls[1].options.body), {
        accessToken: "invite-access",
        refreshToken: "invite-refresh",
        password: "PatientChosen123!",
        captchaId: "",
        captchaAnswer: ""
    });
    assert.equal(h.localStorage.getItem("curepulse_token"), null);
    assert.equal(h.sessionStorage.getItem("curepulse_token"), null);
});

test("expired invite callbacks show invitation-specific recovery guidance", () => {
    const form = fakeForm();
    const fields = {
        resetPasswordForm: form.form,
        resetFormFields: { hidden: false },
        resetRecoveryExpiredPanel: { hidden: true }
    };
    const h = createHarness({
        pathname: "/pages/reset-password.html",
        search: "?type=invite&error=access_denied",
        elements: fields
    });

    h.run("reset-password.js");

    assert.match(form.feedback.textContent, /account invitation link is invalid or has expired/i);
    assert.equal(fields.resetFormFields.hidden, true);
    assert.equal(fields.resetRecoveryExpiredPanel.hidden, false);
});

test("backend or CORS outage returns an accurate network message and does not clear a remembered session", async () => {
    const h = createHarness({ fetchImpl: async () => { throw new TypeError("offline"); } });
    h.context.window.CurePulse.saveSession({ access_token: "a", refresh_token: "r" }, { role: "patient" }, true);
    await assert.rejects(h.context.window.CurePulse.get("/patients/me"), /Unable to reach the API/);
    assert.equal(h.localStorage.getItem("curepulse_token"), "a");
    assert.equal(h.localStorage.getItem("curepulse_refresh_token"), "r");
});

test("error classification distinguishes file:// CORS blocks, timeouts, 401, 404, and 500", async () => {
    const fileHarness = createHarness({ fetchImpl: async () => { throw new TypeError("Failed to fetch"); } });
    fileHarness.window.location.protocol = "file:";
    await assert.rejects(fileHarness.context.window.CurePulse.get("/health"), /file:\/\/.*CORS/i);

    const timeoutHarness = createHarness({ fetchImpl: async () => { const e = new Error("aborted"); e.name = "AbortError"; throw e; } });
    await assert.rejects(timeoutHarness.context.window.CurePulse.get("/health"), /timed out/i);

    for (const [status, expected] of [
        [401, /Authentication required/i],
        [404, /not found/i],
        [500, /internal error/i]
    ]) {
        const errHarness = createHarness({ fetchImpl: async () => makeResponse(status, "", false) });
        await assert.rejects(errHarness.context.window.CurePulse.get("/health"), expected);
    }

    const ipv6Harness = createHarness({ hostname: "[::1]", origin: "http://[::1]:5500", pathname: "/login.html" });
    ipv6Harness.run("config.js");
    ipv6Harness.run("app.js");
    assert.equal(ipv6Harness.context.window.CurePulse.CONFIG.API_BASE_URL, "http://localhost:5000/api");
});

test("logout calls the existing API and clears both browser storage locations", async () => {
    const calls = [];
    const h = createHarness({ pathname: "/dashboards/patient.html", fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return makeResponse(200, { success: true });
    }});
    h.context.window.CurePulse.saveSession({ access_token: "a", refresh_token: "r" }, { role: "patient" }, true);
    await h.context.window.CurePulseAuth.logout();
    assert.equal(calls[0].url, "http://localhost:5000/api/auth/logout");
    assert.deepEqual(JSON.parse(calls[0].options.body), { refresh_token: "r" });
    assert.equal(h.localStorage.getItem("curepulse_token"), null);
    assert.equal(h.window.location.href, "../index.html");
});

test("config.js sets API_BASE_URL and file protocol never produces file:///api", () => {
    const h = createHarness({
        pathname: "/C:/Frontend/login.html",
        hostname: "",
        origin: "file://"
    });
    h.window.location.protocol = "file:";
    h.run("config.js");
    h.run("app.js");

    assert.equal(h.context.window.API_BASE_URL, "http://localhost:5000");
    assert.equal(h.context.window.CurePulse.CONFIG.API_BASE_URL, "http://localhost:5000/api");
    assert.equal(
        h.context.window.CurePulse.buildURL("/auth/login"),
        "http://localhost:5000/api/auth/login"
    );
    assert.equal(
        h.context.window.CurePulse.buildURL("/api/patients"),
        "http://localhost:5000/api/patients"
    );

    // Production origin never leaks localhost:5000 from config.js
    const prod = createHarness({
        pathname: "/login.html",
        hostname: "curepulse-hms199.netlify.app",
        origin: "https://curepulse-hms199.netlify.app"
    });
    prod.run("config.js");
    prod.run("app.js");
    assert.equal(prod.context.window.API_BASE_URL, undefined);
    assert.equal(prod.context.window.CurePulse.CONFIG.API_BASE_URL, "https://curepulsehms.onrender.com/api");
    assert.equal(
        prod.context.window.CurePulse.buildURL("/auth/login"),
        "https://curepulsehms.onrender.com/api/auth/login"
    );
});

test("login and register validate inputs before calling fetch", async () => {
    const loginForm = fakeForm();
    let calls = 0;
    const h = createHarness({
        elements: {
            loginForm: loginForm.form,
            role: { value: "patient" },
            email: { value: "not-email" },
            password: { value: "123" }
        },
        fetchImpl: async () => {
            calls += 1;
            return makeResponse(200, {});
        }
    });
    await loginForm.form.handlers.submit({ preventDefault() {} });
    assert.equal(calls, 0);
    assert.match(loginForm.feedback.textContent, /valid email/i);

    const regForm = fakeForm();
    const h2 = createHarness({
        elements: {
            registerForm: regForm.form,
            fullName: { value: "Test" },
            email: { value: "patient@example.test" },
            phone: { value: "12345" },
            password: { value: "sample-password" },
            confirmPassword: { value: "sample-password" },
            terms: { checked: true }
        },
        fetchImpl: async () => {
            calls += 1;
            return makeResponse(201, {});
        }
    });
    h2.run("register.js");
    await regForm.form.handlers.submit({ preventDefault() {} });
    assert.equal(calls, 0);
    assert.match(regForm.feedback.textContent, /10-digit/i);
});
