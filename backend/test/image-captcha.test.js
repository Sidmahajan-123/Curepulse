const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

const frontendRoot = path.resolve(__dirname, "../../Frontend");

const captchaService = require("../src/services/captchaService");

test("captchaService generates SVG challenges, enforces case-insensitive match, single-use replay prevention, and TTL expiry", () => {
    captchaService.clearCaptchaStore();

    const originalRandomInt = require("node:crypto").randomInt;
    const crypto = require("node:crypto");
    // Deterministic 6-char challenge via mocked randomInt for exact answer assertion without exposing answer in payload
    const mockSeq = [0, 1, 2, 3, 4, 5]; // maps to A, B, C, D, E, F
    let idx = 0;
    crypto.randomInt = (min, max) => {
        if (min === 0 && max === 32 && idx < mockSeq.length) {
            return mockSeq[idx++];
        }
        return originalRandomInt(min, max);
    };

    try {
        const challenge = captchaService.createCaptchaChallenge({ ip: "127.0.0.1" });
        assert.ok(challenge.captchaId);
        assert.match(challenge.imageDataUrl, /^data:image\/svg\+xml;base64,/);
        assert.equal(challenge.answer, undefined);
        assert.equal(challenge.code, undefined);
        assert.ok(challenge.expiresInSeconds >= 60);

        const decodedSvg = Buffer.from(challenge.imageDataUrl.split(",")[1], "base64").toString("utf8");
        assert.match(decodedSvg, /<svg/);

        // Wrong answer rejects and consumes the single-use challenge
        const mismatch = captchaService.verifyCaptchaChallenge({
            captchaId: challenge.captchaId,
            captchaAnswer: "ZZZZZZ"
        });
        assert.equal(mismatch.ok, false);
        assert.equal(mismatch.statusCode, 400);
        assert.equal(mismatch.code, "CAPTCHA_MISMATCH");

        // Replaying the same challenge ID even with the right code fails (single-use)
        const replayAfterFail = captchaService.verifyCaptchaChallenge({
            captchaId: challenge.captchaId,
            captchaAnswer: "ABCDEF"
        });
        assert.equal(replayAfterFail.ok, false);
        assert.equal(replayAfterFail.code, "CAPTCHA_INVALID");

        // Valid case-insensitive check succeeds once and rejects replay
        idx = 0;
        const challenge2 = captchaService.createCaptchaChallenge({ ip: "127.0.0.1" });
        const valid = captchaService.verifyCaptchaChallenge({
            captchaId: challenge2.captchaId,
            captchaAnswer: "abcdef"
        });
        assert.equal(valid.ok, true);

        const replayAfterSuccess = captchaService.verifyCaptchaChallenge({
            captchaId: challenge2.captchaId,
            captchaAnswer: "ABCDEF"
        });
        assert.equal(replayAfterSuccess.ok, false);
        assert.equal(replayAfterSuccess.code, "CAPTCHA_INVALID");
    } finally {
        crypto.randomInt = originalRandomInt;
        captchaService.clearCaptchaStore();
    }
});

test("captchaService rejects expired challenges cleanly", () => {
    const prevTtl = process.env.CAPTCHA_TTL_SECONDS;
    const origDateNow = Date.now;
    let fakeNow = 1_700_000_000_000;
    Date.now = () => fakeNow;
    process.env.CAPTCHA_TTL_SECONDS = "60";

    try {
        captchaService.clearCaptchaStore();
        const challenge = captchaService.createCaptchaChallenge({ ip: "127.0.0.1" });
        fakeNow += 61 * 1000;
        const result = captchaService.verifyCaptchaChallenge({
            captchaId: challenge.captchaId,
            captchaAnswer: "ABCDEF"
        });
        assert.equal(result.ok, false);
        assert.equal(result.code, "CAPTCHA_EXPIRED");
    } finally {
        Date.now = origDateNow;
        if (prevTtl === undefined) delete process.env.CAPTCHA_TTL_SECONDS;
        else process.env.CAPTCHA_TTL_SECONDS = prevTtl;
        captchaService.clearCaptchaStore();
    }
});

test("authController enforces CAPTCHA verification before Supabase Auth on login, register, forgotPassword, and resetPassword", async () => {
    const supabasePath = require.resolve("../src/config/supabase");
    const packagePath = require.resolve("@supabase/supabase-js");
    const controllerPath = require.resolve("../src/controllers/authController");

    const prev = {
        supabase: require.cache[supabasePath],
        package: require.cache[packagePath],
        controller: require.cache[controllerPath]
    };
    const prevEnv = {
        url: process.env.SUPABASE_URL,
        pub: process.env.SUPABASE_PUBLISHABLE_KEY,
        srv: process.env.SUPABASE_SERVICE_ROLE_KEY
    };

    let authCalls = 0;
    const fakeClient = {
        auth: {
            async verifyOtp() { authCalls += 1; return { data: { session: null }, error: { message: "bad" } }; },
            async setSession() { authCalls += 1; return { data: { session: null }, error: { message: "bad" } }; }
        }
    };
    require.cache[packagePath] = { id: packagePath, filename: packagePath, loaded: true, exports: { createClient: () => fakeClient } };
    require.cache[supabasePath] = {
        id: supabasePath,
        filename: supabasePath,
        loaded: true,
        exports: {
            supabase: {
                auth: {
                    async signInWithPassword() { authCalls += 1; return { data: {}, error: null }; },
                    async signUp() { authCalls += 1; return { data: {}, error: null }; },
                    async resetPasswordForEmail() { authCalls += 1; return { error: null }; }
                }
            }
        }
    };

    process.env.SUPABASE_URL = "https://unit-test.invalid";
    process.env.SUPABASE_PUBLISHABLE_KEY = "unit-pub";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-srv";
    delete require.cache[controllerPath];

    const ctrl = require("../src/controllers/authController");
    const invoke = async (fn, body = {}) => {
        const res = {
            statusCode: null,
            body: null,
            status(code) { this.statusCode = code; return this; },
            json(payload) { this.body = payload; return this; }
        };
        await fn({ body, headers: {}, ip: "127.0.0.1" }, res);
        return res;
    };

    try {
        const capRes = await invoke(ctrl.getCaptcha);
        assert.equal(capRes.statusCode, 200);
        assert.equal(capRes.body.success, true);
        assert.ok(capRes.body.captchaId);
        assert.match(capRes.body.imageDataUrl, /^data:image\/svg\+xml;base64,/);

        const loginFail = await invoke(ctrl.login, { email: "u@example.test", password: "password123" });
        assert.equal(loginFail.statusCode, 400);
        assert.equal(loginFail.body.code, "CAPTCHA_REQUIRED");

        const regFail = await invoke(ctrl.register, { name: "Pat", email: "u@example.test", phone: "+919876543210", password: "password123" });
        assert.equal(regFail.statusCode, 400);
        assert.equal(regFail.body.code, "CAPTCHA_REQUIRED");

        const forgotFail = await invoke(ctrl.forgotPassword, { email: "u@example.test" });
        assert.equal(forgotFail.statusCode, 400);
        assert.equal(forgotFail.body.code, "CAPTCHA_REQUIRED");

        const resetFail = await invoke(ctrl.resetPassword, { token_hash: "tok", type: "recovery", password: "password123" });
        assert.equal(resetFail.statusCode, 400);
        assert.equal(resetFail.body.code, "CAPTCHA_REQUIRED");

        assert.equal(authCalls, 0);
    } finally {
        if (prev.controller) require.cache[controllerPath] = prev.controller;
        else delete require.cache[controllerPath];
        if (prev.supabase) require.cache[supabasePath] = prev.supabase;
        else delete require.cache[supabasePath];
        if (prev.package) require.cache[packagePath] = prev.package;
        else delete require.cache[packagePath];
        for (const [k, v] of [["SUPABASE_URL", prevEnv.url], ["SUPABASE_PUBLISHABLE_KEY", prevEnv.pub], ["SUPABASE_SERVICE_ROLE_KEY", prevEnv.srv]]) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
});

test("all 4 auth pages render server image CAPTCHA without Turnstile or Show Password toggles", () => {
    const authPages = [
        "login.html",
        "pages/register.html",
        "pages/forgot-password.html",
        "pages/reset-password.html"
    ];

    for (const relPath of authPages) {
        const html = fs.readFileSync(path.join(frontendRoot, relPath), "utf8");
        assert.match(html, /id="captchaImage"/, `${relPath} missing #captchaImage`);
        assert.match(html, /id="refreshCaptchaBtn"/, `${relPath} missing #refreshCaptchaBtn`);
        assert.match(html, /id="captchaCode"/, `${relPath} missing #captchaCode`);
        assert.match(html, /id="captchaId"/, `${relPath} missing #captchaId`);
        assert.doesNotMatch(html, /challenges\.cloudflare\.com\/turnstile/, `${relPath} must not load Turnstile`);
        assert.doesNotMatch(html, /password-toggle|togglePassword\(/, `${relPath} must not include Show Password toggle`);
    }
});

test("frontend auth.js CAPTCHA controller prevents empty code submit, sends captchaId/captchaAnswer, and refreshes on failure", async () => {
    const handlers = {};
    const refreshHandlers = {};
    const submitButton = { textContent: "Login to CurePulse", disabled: false, dataset: {} };
    const feedback = { className: "", textContent: "", setAttribute() {} };
    const form = {
        parentElement: { querySelector: () => feedback, insertBefore() {} },
        querySelector: () => submitButton,
        addEventListener: (name, fn) => { handlers[name] = fn; },
        reset() {}
    };
    const elements = {
        loginForm: form,
        email: { value: "patient@example.test" },
        password: { value: "sample-password" },
        rememberMe: { checked: false },
        captchaImage: { src: "" },
        captchaId: { value: "" },
        captchaCode: { value: "", addEventListener() {} },
        captchaStatus: { textContent: "", className: "" },
        refreshCaptchaBtn: { disabled: false, addEventListener: (n, fn) => { refreshHandlers[n] = fn; } }
    };

    const storage = () => {
        const m = new Map();
        return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    };

    let captchaFetches = 0;
    const loginCalls = [];
    const context = {
        window: {
            location: { hostname: "localhost", origin: "http://localhost:5500", pathname: "/login.html", href: "" },
            history: { replaceState() {} },
            addEventListener() {}
        },
        document: {
            body: { dataset: {} },
            addEventListener() {},
            getElementById: (id) => elements[id] || null,
            querySelector: () => null,
            createElement: () => ({ className: "", setAttribute() {}, remove() {}, style: {} })
        },
        localStorage: storage(),
        sessionStorage: storage(),
        console,
        AbortController,
        FormData,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        fetch: async (url, options) => {
            if (url.endsWith("/auth/captcha")) {
                captchaFetches += 1;
                return {
                    status: 200,
                    ok: true,
                    headers: { get: () => "application/json" },
                    json: async () => ({
                        success: true,
                        captchaId: `cap-${captchaFetches}`,
                        imageDataUrl: `data:image/svg+xml;base64,img${captchaFetches}`,
                        expiresInSeconds: 300
                    })
                };
            }
            if (url.endsWith("/auth/login")) {
                loginCalls.push(JSON.parse(options.body));
                return {
                    status: 401,
                    ok: false,
                    headers: { get: () => "application/json" },
                    json: async () => ({ success: false, message: "Invalid credentials." })
                };
            }
            return { status: 404, ok: false, headers: { get: () => "application/json" }, json: async () => ({}) };
        }
    };

    vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js/app.js"), "utf8"), context, { filename: "app.js" });
    vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js/auth.js"), "utf8"), context, { filename: "auth.js" });

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(captchaFetches, 1);
    assert.equal(elements.captchaImage.src, "data:image/svg+xml;base64,img1");
    assert.equal(elements.captchaId.value, "cap-1");

    // Empty CAPTCHA answer blocks submit without calling /auth/login
    await handlers.submit({ preventDefault() {} });
    assert.equal(loginCalls.length, 0);
    assert.match(feedback.textContent, /CAPTCHA/i);

    // Entering CAPTCHA code submits and automatically refreshes after 401 failure
    elements.captchaCode.value = "aB34Xy";
    await handlers.submit({ preventDefault() {} });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(loginCalls.length, 1);
    assert.equal(loginCalls[0].captchaId, "cap-1");
    assert.equal(loginCalls[0].captchaAnswer, "AB34XY");
    assert.equal(captchaFetches, 2);
    assert.equal(elements.captchaId.value, "cap-2");
    assert.equal(elements.captchaCode.value, "");
});
