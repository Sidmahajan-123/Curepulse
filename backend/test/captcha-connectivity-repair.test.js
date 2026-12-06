const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const backendRoot = path.resolve(__dirname, "..");
const frontendJsRoot = path.resolve(__dirname, "../../Frontend/assets/js");

const requestHttp = (url, method = "GET", headers = {}, body = null) => new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
            resolve({
                statusCode: res.statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks).toString("utf8")
            });
        });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
});

test("no duplicate Turnstile CAPTCHA service remains in backend", () => {
    const turnstilePath = path.join(backendRoot, "src/services/turnstileService.js");
    assert.equal(fs.existsSync(turnstilePath), false, "turnstileService.js should be removed");

    const walk = (dir) => {
        const out = [];
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, entry.name);
            if (entry.isDirectory()) out.push(...walk(p));
            else if (entry.name.endsWith(".js")) out.push(p);
        }
        return out;
    };

    for (const file of walk(path.join(backendRoot, "src"))) {
        const content = fs.readFileSync(file, "utf8");
        assert.doesNotMatch(content, /turnstileService/i, `${file} must not import turnstileService`);
    }
});

test("Express authRoutes registers each expected auth route cleanly without duplicates", () => {
    const prevEnv = { ...process.env };
    process.env.NODE_ENV = "test";
    process.env.SUPABASE_URL = process.env.SUPABASE_URL || "https://unit-test.invalid";
    process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "unit-pub";
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "unit-srv";

    try {
        const authRouter = require("../src/routes/authRoutes");
        const routes = [];
        for (const layer of authRouter.stack) {
            if (layer.route) {
                for (const method of Object.keys(layer.route.methods)) {
                    routes.push(`${method.toUpperCase()} ${layer.route.path}`);
                }
            }
        }
        const unique = new Set(routes);
        assert.equal(unique.size, routes.length, `Duplicate route entries found: ${routes.join(", ")}`);
        for (const expected of [
            "GET /captcha",
            "POST /register",
            "POST /register-administrator",
            "POST /login",
            "POST /forgot-password",
            "POST /reset-password",
            "GET /profile",
            "PUT /profile",
            "POST /change-password",
            "POST /logout",
            "POST /refresh"
        ]) {
            assert.ok(unique.has(expected), `Missing auth route: ${expected}`);
        }
    } finally {
        process.env = prevEnv;
    }
});

test("GET /api/health and GET /api/auth/captcha enforce anti-cache headers, CORS for 127.0.0.1:5500 & localhost:5500, and zero answer leaks", async () => {
    const prevEnv = {
        NODE_ENV: process.env.NODE_ENV,
        SUPABASE_URL: process.env.SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY
    };
    process.env.NODE_ENV = "test";
    process.env.SUPABASE_URL = "https://unit-test.invalid";
    process.env.SUPABASE_PUBLISHABLE_KEY = "unit-pub";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-srv";

    const serverPath = require.resolve("../src/server");
    delete require.cache[serverPath];
    const app = require("../src/server");
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://localhost:${server.address().port}`;

    try {
        for (const origin of ["http://127.0.0.1:5500", "http://localhost:5500"]) {
            const healthRes = await requestHttp(`${baseUrl}/api/health`, "GET", { Origin: origin });
            assert.equal(healthRes.statusCode, 200);
            assert.equal(healthRes.headers["access-control-allow-origin"], origin);
            assert.match(String(healthRes.headers["cache-control"] || ""), /no-store/i);
            const healthBody = JSON.parse(healthRes.body);
            assert.equal(healthBody.success, true);
            assert.equal(healthBody.status, "ok");
            assert.equal(healthBody.dependencies.supabase.configured, true);
            assert.equal(healthBody.dependencies.captcha.ready, true);
            assert.doesNotMatch(healthRes.body, /unit-pub|unit-srv|unit-test\.invalid/i);

            const preflight = await requestHttp(`${baseUrl}/api/auth/captcha`, "OPTIONS", {
                Origin: origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "Accept"
            });
            assert.equal(preflight.statusCode, 204);
            assert.equal(preflight.headers["access-control-allow-origin"], origin);

            const cap1 = await requestHttp(`${baseUrl}/api/auth/captcha`, "GET", { Origin: origin });
            const cap2 = await requestHttp(`${baseUrl}/api/auth/captcha`, "GET", { Origin: origin });
            assert.equal(cap1.statusCode, 200);
            assert.equal(cap2.statusCode, 200);
            assert.equal(cap1.headers["access-control-allow-origin"], origin);
            assert.match(String(cap1.headers["cache-control"] || ""), /no-store/i);
            assert.match(String(cap1.headers["cache-control"] || ""), /no-cache/i);
            assert.equal(cap1.headers.pragma, "no-cache");
            assert.equal(cap1.headers.expires, "0");

            const body1 = JSON.parse(cap1.body);
            const body2 = JSON.parse(cap2.body);
            assert.deepEqual(Object.keys(body1).sort(), ["captchaId", "expiresInSeconds", "imageDataUrl", "success"]);
            assert.equal(body1.success, true);
            assert.notEqual(body1.captchaId, body2.captchaId);
            assert.match(body1.imageDataUrl, /^data:image\/svg\+xml;base64,/);
        }

        const blocked = await requestHttp(`${baseUrl}/api/auth/captcha`, "GET", { Origin: "null" });
        assert.equal(blocked.statusCode, 403);
        assert.equal(blocked.headers["access-control-allow-origin"], undefined);
    } finally {
        await new Promise((resolve) => server.close(resolve));
        for (const [k, v] of Object.entries(prevEnv)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
});

test("captchaService challenges persist safely across simulated backend restarts and enforce single-use replay prevention", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-captcha-persist-"));
    const storeFile = path.join(tmpDir, "store.json");
    const prevStorePath = process.env.CAPTCHA_STORE_PATH;
    const origRandomInt = crypto.randomInt;

    process.env.CAPTCHA_STORE_PATH = storeFile;
    const seq = [0, 1, 2, 3, 4, 5]; // "ABCDEF"
    let idx = 0;
    crypto.randomInt = (min, max) => {
        if (min === 0 && max === 32 && idx < seq.length) return seq[idx++];
        return origRandomInt(min, max);
    };

    try {
        const captchaPath = require.resolve("../src/services/captchaService");
        delete require.cache[captchaPath];
        let service = require("../src/services/captchaService");
        service.clearCaptchaStore();

        const challenge = service.createCaptchaChallenge({ ip: "127.0.0.1" });
        const diskContent = fs.readFileSync(storeFile, "utf8");
        assert.doesNotMatch(diskContent, /ABCDEF/, "Persisted CAPTCHA file must never store plaintext answers");

        // Simulate full backend process restart by clearing module cache and re-requiring
        delete require.cache[captchaPath];
        service = require("../src/services/captchaService");

        const verifyResult = service.verifyCaptchaChallenge({
            captchaId: challenge.captchaId,
            captchaAnswer: "abcdef"
        });
        assert.equal(verifyResult.ok, true);

        // Simulate second restart and verify replay stays rejected
        delete require.cache[captchaPath];
        service = require("../src/services/captchaService");
        const replayResult = service.verifyCaptchaChallenge({
            captchaId: challenge.captchaId,
            captchaAnswer: "ABCDEF"
        });
        assert.equal(replayResult.ok, false);
        assert.equal(replayResult.code, "CAPTCHA_INVALID");
        service.clearCaptchaStore();
    } finally {
        crypto.randomInt = origRandomInt;
        if (prevStorePath === undefined) delete process.env.CAPTCHA_STORE_PATH;
        else process.env.CAPTCHA_STORE_PATH = prevStorePath;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test("appointmentController passes captchaAnswer cleanly to verifyCaptchaChallenge for post-booking signup", async () => {
    const appointmentCtrlSource = fs.readFileSync(
        path.join(backendRoot, "src/controllers/appointmentController.js"),
        "utf8"
    );
    assert.match(appointmentCtrlSource, /verifyCaptchaChallenge\(\{\s*captchaId,\s*captchaAnswer,/);
    assert.doesNotMatch(appointmentCtrlSource, /verifyCaptchaChallenge\(\{\s*captchaId,\s*answer:/);
});

test("frontend app.js & auth.js recover across loopback host mismatch and keep Retry enabled after outage", async () => {
    const storage = () => {
        const m = new Map();
        return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    };

    const form = {
        parentElement: { querySelector: () => null, insertBefore() {} },
        querySelector: () => ({ textContent: "Login", disabled: false, dataset: {} }),
        addEventListener() {}
    };
    const refreshHandlers = {};
    const refreshBtn = {
        textContent: "Refresh",
        disabled: false,
        addEventListener: (ev, fn) => { refreshHandlers[ev] = fn; }
    };
    const imageEl = {
        src: "",
        alt: "Security CAPTCHA characters",
        removeAttribute(attr) { if (attr === "src") this.src = ""; }
    };
    const elements = {
        loginForm: form,
        captchaImage: imageEl,
        refreshCaptchaBtn: refreshBtn,
        captchaId: { value: "" },
        captchaCode: { value: "", addEventListener() {} },
        captchaStatus: { textContent: "", className: "" }
    };

    // Case 1: localhost:5000 fails with TypeError (e.g. IPv6 mismatch), 127.0.0.1:5000 succeeds
    const fetchLog = [];
    const ctx1 = {
        window: { location: { protocol: "http:", hostname: "127.0.0.1", origin: "http://127.0.0.1:5500", pathname: "/login.html", href: "" }, history: { replaceState() {} }, addEventListener() {} },
        document: { body: { dataset: {} }, addEventListener() {}, getElementById: (id) => elements[id] || null, querySelector: () => null, createElement: () => ({ className: "", setAttribute() {}, remove() {}, style: {} }) },
        localStorage: storage(),
        sessionStorage: storage(),
        console: { error() {}, log() {} },
        AbortController,
        FormData,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        fetch: async (url, opts) => {
            fetchLog.push({ url, cache: opts?.cache });
            if (url.startsWith("http://localhost:5000")) {
                throw new TypeError("Failed to fetch");
            }
            return {
                status: 200,
                ok: true,
                headers: { get: () => "application/json" },
                json: async () => ({
                    success: true,
                    captchaId: "cap-peer-1",
                    imageDataUrl: "data:image/svg+xml;base64,cGVlcg==",
                    expiresInSeconds: 300
                })
            };
        }
    };

    vm.runInNewContext(fs.readFileSync(path.join(frontendJsRoot, "config.js"), "utf8"), ctx1, { filename: "config.js" });
    vm.runInNewContext(fs.readFileSync(path.join(frontendJsRoot, "app.js"), "utf8"), ctx1, { filename: "app.js" });
    vm.runInNewContext(fs.readFileSync(path.join(frontendJsRoot, "auth.js"), "utf8"), ctx1, { filename: "auth.js" });

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ctx1.window.CurePulse.CONFIG.API_BASE_URL, "http://127.0.0.1:5000/api");
    assert.equal(elements.captchaId.value, "cap-peer-1");
    assert.equal(refreshBtn.textContent, "Refresh");
    assert.equal(refreshBtn.disabled, false);
    assert.equal(fetchLog.some((f) => f.cache === "no-store"), true);

    // Case 2: Total outage switches Refresh -> Retry (enabled), then Retry recovers when backend returns
    let offline = true;
    const ctx2 = {
        ...ctx1,
        window: { location: { protocol: "http:", hostname: "localhost", origin: "http://localhost:5500", pathname: "/login.html", href: "" }, history: { replaceState() {} }, addEventListener() {} },
        fetch: async () => {
            if (offline) throw new TypeError("Failed to fetch");
            return {
                status: 200,
                ok: true,
                headers: { get: () => "application/json" },
                json: async () => ({
                    success: true,
                    captchaId: "cap-recovered-2",
                    imageDataUrl: "data:image/svg+xml;base64,cmVjb3ZlcmVk",
                    expiresInSeconds: 300
                })
            };
        }
    };
    vm.runInNewContext(fs.readFileSync(path.join(frontendJsRoot, "config.js"), "utf8"), ctx2, { filename: "config.js" });
    vm.runInNewContext(fs.readFileSync(path.join(frontendJsRoot, "app.js"), "utf8"), ctx2, { filename: "app.js" });
    vm.runInNewContext(fs.readFileSync(path.join(frontendJsRoot, "auth.js"), "utf8"), ctx2, { filename: "auth.js" });

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(elements.captchaId.value, "");
    assert.equal(refreshBtn.textContent, "Retry");
    assert.equal(refreshBtn.disabled, false);
    assert.match(elements.captchaStatus.textContent, /Unable to reach the API/);

    offline = false;
    await refreshHandlers.click({ preventDefault() {} });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(elements.captchaId.value, "cap-recovered-2");
    assert.equal(refreshBtn.textContent, "Refresh");
    assert.equal(refreshBtn.disabled, false);
});
