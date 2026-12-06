const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

const projectRoot = path.resolve(__dirname, "../..");
const jsRoot = path.join(projectRoot, "Frontend/assets/js");

const {
    createSupabaseFetch,
    isUpstreamTimeoutError
} = require("../src/config/supabaseTimeoutFetch");

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

const loadFrontendApp = ({ fetchImpl }) => {
    const localStorage = new MemoryStorage();
    const sessionStorage = new MemoryStorage();
    const toasts = [];
    let container = null;
    const context = {
        window: {
            location: { protocol: "http:", hostname: "127.0.0.1", origin: "http://127.0.0.1:5500", pathname: "/dashboards/patient.html", href: "" },
            addEventListener() {}
        },
        document: {
            body: { dataset: { protected: "true" }, style: { visibility: "hidden" }, appendChild(el) { container = el; } },
            head: { appendChild() {} },
            addEventListener() {},
            querySelector: () => null,
            querySelectorAll: () => [],
            getElementById: (id) => (id === "toastContainer" ? container : null),
            createElement: () => {
                const el = {
                    style: {},
                    textContent: "",
                    appendChild(child) { toasts.push(child); },
                    remove() {}
                };
                return el;
            }
        },
        localStorage,
        sessionStorage,
        console: { log() {}, error() {} },
        AbortController,
        FormData,
        setTimeout,
        clearTimeout,
        fetch: fetchImpl
    };
    vm.runInNewContext(fs.readFileSync(path.join(jsRoot, "app.js"), "utf8"), context, { filename: "app.js" });
    return { CP: context.window.CurePulse, context, localStorage, sessionStorage, getContainer: () => container, toasts };
};

test("createSupabaseFetch aborts slow upstream fetches and classifies TimeoutError cleanly", async () => {
    const hangingFetch = (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
        }, { once: true });
    });

    const wrapped = createSupabaseFetch(1000, hangingFetch);
    await assert.rejects(
        wrapped("https://unit-test.invalid/rest/v1/users"),
        (err) => err.isTimeout === true && err.status === 504 && err.name === "TimeoutError"
    );

    assert.equal(isUpstreamTimeoutError({ name: "AbortError" }), true);
    assert.equal(isUpstreamTimeoutError({ message: "UND_ERR_HEADERS_TIMEOUT" }), true);
    assert.equal(isUpstreamTimeoutError({ message: "Invalid JWT" }), false);
});

test("authMiddleware returns 504 Gateway Timeout instead of 401/500 when Supabase auth or profile times out", async () => {
    const supabasePath = require.resolve("../src/config/supabase");
    const pkgPath = require.resolve("@supabase/supabase-js");
    const mwPath = require.resolve("../src/middleware/authMiddleware");
    const saved = { supabase: require.cache[supabasePath], pkg: require.cache[pkgPath], mw: require.cache[mwPath] };

    let profileError = null;
    let getUserError = { name: "TimeoutError", message: "Supabase upstream request timed out after 10000ms.", isTimeout: true };

    const cfgStub = new Module(supabasePath);
    cfgStub.filename = supabasePath;
    cfgStub.loaded = true;
    cfgStub.exports = {
        supabase: {
            auth: {
                async getUser() {
                    return getUserError
                        ? { data: { user: null }, error: getUserError }
                        : { data: { user: { id: "auth-1" } }, error: null };
                }
            }
        }
    };
    require.cache[supabasePath] = cfgStub;

    const pkgStub = new Module(pkgPath);
    pkgStub.filename = pkgPath;
    pkgStub.loaded = true;
    pkgStub.exports = {
        createClient: () => ({
            from() {
                return {
                    select() { return this; },
                    eq() { return this; },
                    async maybeSingle() {
                        return profileError ? { data: null, error: profileError } : { data: null, error: null };
                    }
                };
            }
        })
    };
    require.cache[pkgPath] = pkgStub;
    process.env.SUPABASE_URL = "https://unit-test.invalid";
    process.env.SUPABASE_PUBLISHABLE_KEY = "unit-test-key";
    delete require.cache[mwPath];
    const authMiddleware = require("../src/middleware/authMiddleware");

    const runMw = async () => {
        const res = { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
        let calledNext = false;
        await authMiddleware({ headers: { authorization: "Bearer token-123" } }, res, () => { calledNext = true; });
        return { res, calledNext };
    };

    try {
        const authTimeout = await runMw();
        assert.equal(authTimeout.calledNext, false);
        assert.equal(authTimeout.res.statusCode, 504);
        assert.match(authTimeout.res.body.message, /timed out/i);

        getUserError = null;
        profileError = { name: "TimeoutError", message: "Supabase upstream request timed out after 10000ms.", isTimeout: true };
        const profileTimeout = await runMw();
        assert.equal(profileTimeout.calledNext, false);
        assert.equal(profileTimeout.res.statusCode, 504);
        assert.match(profileTimeout.res.body.message, /timed out/i);
    } finally {
        for (const [k, v] of [[supabasePath, saved.supabase], [pkgPath, saved.pkg], [mwPath, saved.mw]]) {
            if (v) require.cache[k] = v;
            else delete require.cache[k];
        }
    }
});

test("authController.refreshToken returns 504 on upstream timeout instead of clearing session with 401", async () => {
    const supabasePath = require.resolve("../src/config/supabase");
    const controllerPath = require.resolve("../src/controllers/authController");
    const saved = { supabase: require.cache[supabasePath], ctrl: require.cache[controllerPath] };

    const cfgStub = new Module(supabasePath);
    cfgStub.filename = supabasePath;
    cfgStub.loaded = true;
    cfgStub.exports = {
        supabase: {
            auth: {
                async refreshSession() {
                    return {
                        data: { session: null, user: null },
                        error: { name: "TimeoutError", message: "Supabase upstream request timed out", isTimeout: true }
                    };
                }
            }
        }
    };
    require.cache[supabasePath] = cfgStub;
    process.env.SUPABASE_URL = "https://unit-test.invalid";
    process.env.SUPABASE_PUBLISHABLE_KEY = "unit-test-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-svc";
    delete require.cache[controllerPath];
    const { refreshToken } = require("../src/controllers/authController");

    try {
        const res = { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
        await refreshToken({ body: { refresh_token: "rt-123" } }, res);
        assert.equal(res.statusCode, 504);
        assert.match(res.body.message, /timed out/i);
    } finally {
        for (const [k, v] of [[supabasePath, saved.supabase], [controllerPath, saved.ctrl]]) {
            if (v) require.cache[k] = v;
            else delete require.cache[k];
        }
    }
});

test("reportController bounds queries with MAX_REPORT_ROWS limit and maps timeout to 504", async () => {
    const { getAppointmentStatistics } = require("../src/controllers/reportController");
    let capturedLimit = null;
    const req = {
        auth: { role: "administrator", profile: { user_id: 1 } },
        query: {},
        supabase: {
            from() {
                return {
                    select() { return this; },
                    limit(n) { capturedLimit = n; return this; },
                    then(resolve) {
                        resolve({
                            data: null,
                            error: { name: "TimeoutError", message: "Supabase upstream request timed out", isTimeout: true }
                        });
                    }
                };
            }
        }
    };
    const res = { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await getAppointmentStatistics(req, res);
    assert.equal(capturedLimit, 5000);
    assert.equal(res.statusCode, 504);
    assert.match(res.body.message, /timed out/i);
});

test("frontend app.js identifies timed-out endpoint, deduplicates concurrent GETs, and keeps timeout errors visible on protected pages", async () => {
    let fetchCount = 0;
    const dedupeApp = loadFrontendApp({
        fetchImpl: async () => {
            fetchCount += 1;
            await new Promise((r) => setTimeout(r, 20));
            return {
                ok: true,
                status: 200,
                headers: { get: () => "application/json" },
                json: async () => ({ success: true, departments: [] })
            };
        }
    });
    dedupeApp.CP.saveSession({ access_token: "tok-1", refresh_token: "rt-1" }, { role: "patient" }, true);

    const [a, b] = await Promise.all([
        dedupeApp.CP.get("/departments"),
        dedupeApp.CP.get("/departments")
    ]);
    assert.equal(fetchCount, 1);
    assert.deepEqual(a, b);
    await dedupeApp.CP.get("/departments");
    assert.equal(fetchCount, 2);

    const timeoutApp = loadFrontendApp({
        fetchImpl: async () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            throw err;
        }
    });
    timeoutApp.CP.saveSession({ access_token: "tok-1", refresh_token: "rt-1" }, { role: "patient" }, true);
    const verified = await timeoutApp.CP.requireLogin(["patient"]);
    assert.equal(verified, null);
    assert.equal(timeoutApp.localStorage.getItem("curepulse_token"), "tok-1");
    assert.equal(timeoutApp.getContainer()?.style.visibility, "visible");
    assert.match(timeoutApp.toasts[0]?.textContent || "", /GET \/auth\/profile/i);
});
