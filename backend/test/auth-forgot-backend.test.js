const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const supabasePath = require.resolve("../src/config/supabase");
const packagePath = require.resolve("@supabase/supabase-js");
const controllerPath = require.resolve("../src/controllers/authController");
const captchaPath = require.resolve("../src/services/captchaService");

const previous = {
    supabase: require.cache[supabasePath],
    package: require.cache[packagePath],
    controller: require.cache[controllerPath],
    captcha: require.cache[captchaPath]
};

const state = { calls: [], error: null, captchaOk: true };

const fakeSupabase = {
    auth: {
        async resetPasswordForEmail(email, options) {
            state.calls.push({ email, options });
            return { error: state.error };
        }
    }
};

const packageStub = new Module(packagePath);
packageStub.filename = packagePath;
packageStub.loaded = true;
packageStub.exports = { createClient: () => ({ auth: {} }) };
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
    createCaptchaChallenge: () => ({ captchaId: "cap-1", imageDataUrl: "data:image/svg+xml;base64,test", expiresInSeconds: 300 }),
    extractCaptchaFields: (body = {}) => ({ captchaId: body.captchaId || "", captchaAnswer: body.captchaAnswer || "" }),
    getClientIp: () => "127.0.0.1",
    verifyCaptchaChallenge: () => state.captchaOk
        ? { ok: true, statusCode: 200 }
        : { ok: false, statusCode: 400, code: "CAPTCHA_REQUIRED", message: "Please enter the characters shown in the security CAPTCHA image." }
};
require.cache[captchaPath] = captchaStub;

delete require.cache[controllerPath];
const { forgotPassword } = require("../src/controllers/authController");

test.after(() => {
    if (previous.supabase) require.cache[supabasePath] = previous.supabase;
    else delete require.cache[supabasePath];
    if (previous.package) require.cache[packagePath] = previous.package;
    else delete require.cache[packagePath];
    if (previous.controller) require.cache[controllerPath] = previous.controller;
    else delete require.cache[controllerPath];
    if (previous.captcha) require.cache[captchaPath] = previous.captcha;
    else delete require.cache[captchaPath];
});

const invoke = async (body) => {
    const res = {
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; }
    };
    await forgotPassword({ body }, res);
    return res;
};

test("malformed email is rejected with 400 and no provider call", async () => {
    state.calls = [];
    state.error = null;
    const res = await invoke({ email: "not-an-email" });
    assert.equal(res.statusCode, 400);
    assert.equal(state.calls.length, 0);
});

test("valid email returns a generic non-enumerating 200 and calls the provider", async () => {
    state.calls = [];
    state.error = null;
    const res = await invoke({ email: "user@example.test" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.match(res.body.message, /If an account exists/i);
    assert.equal(state.calls.length, 1);
    assert.equal(state.calls[0].email, "user@example.test");
});

test("provider failure still returns the same non-enumerating 200", async () => {
    state.calls = [];
    state.error = new Error("synthetic provider failure");
    const original = console.error;
    console.error = () => {};
    try {
        const res = await invoke({ email: "user@example.test" });
        assert.equal(res.statusCode, 200);
        assert.match(res.body.message, /If an account exists/i);
    } finally {
        console.error = original;
    }
});