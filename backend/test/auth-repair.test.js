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
    headers: { get: () => (json ? "application/json" : "text/plain") },
    json: async () => value,
    text: async () => String(value)
});

const createHarness = ({ fetchImpl = async () => makeResponse(500, { message: "Unexpected request" }), elements = {}, pathname = "/login.html", search = "", hash = "" } = {}) => {
    const localStorage = new MemoryStorage();
    const sessionStorage = new MemoryStorage();
    const historyCalls = [];
    const window = {
        location: { hostname: "localhost", origin: "http://localhost:5500", pathname, search, hash, href: "" },
        history: { replaceState: (...args) => historyCalls.push(args) }
    };
    const document = {
        body: { dataset: {} },
        addEventListener() {},
        getElementById: (id) => elements[id] || null,
        querySelector: () => null,
        createElement: () => ({ className: "", setAttribute() {}, remove() {}, style: {} })
    };
    const context = {
        window, document, localStorage, sessionStorage, console,
        AbortController, FormData, URLSearchParams, setTimeout, clearTimeout,
        fetch: fetchImpl
    };
    const run = (filename) => vm.runInNewContext(fs.readFileSync(path.join(jsRoot, filename), "utf8"), context, { filename });
    run("app.js");
    run("auth.js");
    return { context, window, document, localStorage, sessionStorage, historyCalls, run };
};

const fakeForm = () => {
    const handlers = {};
    const button = { textContent: "Submit", disabled: false, dataset: {} };
    const feedback = { className: "", textContent: "", setAttribute() {} };
    const form = {
        handlers,
        parentElement: { querySelector: () => feedback, insertBefore() {} },
        querySelector: () => button,
        addEventListener: (name, handler) => { handlers[name] = handler; },
        reset() { this.wasReset = true; }
    };
    return { form, button, feedback };
};

test("requireLogin normalizes roles containing 's' and redirects to the correct dashboard", async () => {
    const h = createHarness({
        pathname: "/dashboards/admin.html",
        fetchImpl: async () => makeResponse(200, { user: { role: "receptionist" } })
    });
    h.context.window.CurePulse.saveSession({ access_token: "a", refresh_token: "r" }, { role: "receptionist" }, false);

    const user = await h.context.window.CurePulse.requireLogin(["admin"]);

    assert.equal(user, null);
    assert.equal(h.window.location.href, "../dashboards/receptionist.html");
    assert.equal(h.sessionStorage.getItem("curepulse_token"), "a");
});

test("requireLogin refreshes an expired access token instead of logging the user out", async () => {
    const calls = [];
    const h = createHarness({
        pathname: "/dashboards/patient.html",
        fetchImpl: async (url) => {
            calls.push({ url });
            if (url.endsWith("/auth/refresh")) {
                return makeResponse(200, { session: { access_token: "new-access", refresh_token: "new-refresh" } });
            }
            if (url.endsWith("/auth/profile")) {
                const profileCalls = calls.filter((call) => call.url.endsWith("/auth/profile")).length;
                if (profileCalls === 1) return makeResponse(401, { message: "Expired" });
                return makeResponse(200, { user: { user_id: "p1", role: "patient" } });
            }
            return makeResponse(404, {});
        }
    });
    h.context.window.CurePulse.saveSession({ access_token: "old-access", refresh_token: "old-refresh" }, { role: "patient" }, false);

    const user = await h.context.window.CurePulse.requireLogin(["patient"]);

    assert.equal(user.role, "patient");
    assert.equal(h.sessionStorage.getItem("curepulse_token"), "new-access");
    assert.equal(calls.some((call) => call.url.endsWith("/auth/refresh")), true);
    assert.equal(h.window.location.href, "");
});

test("forgot-password rejects an invalid email format before calling the API", async () => {
    const form = fakeForm();
    const calls = [];
    const h = createHarness({
        elements: { forgotPasswordForm: form.form, email: { value: "not-an-email" } },
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return makeResponse(200, { success: true });
        }
    });
    h.run("forgot-password.js");

    await form.form.handlers.submit({ preventDefault() {} });

    assert.equal(calls.length, 0);
    assert.match(form.feedback.textContent, /valid email/i);
});

test("successful registration redirects to login without creating a session", async () => {
    const registration = fakeForm();
    const fields = {
        registerForm: registration.form,
        fullName: { value: "Test Patient" },
        email: { value: "patient@example.test" },
        phone: { value: "+919876543210" },
        password: { value: "sample-password" },
        confirmPassword: { value: "sample-password" },
        terms: { checked: true }
    };
    const h = createHarness({
        elements: fields,
        fetchImpl: async () => makeResponse(201, { success: true, emailConfirmationRequired: true, message: "Check your email." })
    });
    h.run("register.js");

    await registration.form.handlers.submit({ preventDefault() {} });
    await new Promise((resolve) => setTimeout(resolve, 1600));

    assert.equal(h.window.location.href, "../login.html");
    assert.equal(h.sessionStorage.getItem("curepulse_token"), null);
    assert.equal(h.localStorage.getItem("curepulse_token"), null);
});