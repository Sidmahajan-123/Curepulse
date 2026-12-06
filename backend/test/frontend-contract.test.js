const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const frontendRoot = path.resolve(__dirname, "../../Frontend/assets/js");

const createBrowserContext = () => {
    const storage = {
        getItem() {
            return null;
        },
        setItem() {},
        removeItem() {}
    };

    const window = {
        location: {
            hostname: "localhost",
            origin: "http://localhost:5500",
            pathname: "/login.html",
            href: ""
        }
    };

    const document = {
        addEventListener() {},
        getElementById() {
            return null;
        },
        querySelector() {
            return null;
        }
    };

    return {
        window,
        document,
        localStorage: storage,
        sessionStorage: storage,
        console,
        setTimeout,
        clearTimeout
    };
};

test("API response normalization accepts named controller collections", () => {
    const context = createBrowserContext();
    const appSource = fs.readFileSync(
        path.join(frontendRoot, "app.js"),
        "utf8"
    );

    vm.runInNewContext(appSource, context);

    const cp = context.window.CurePulse;
    const appointments = [{ appointment_id: "1" }];
    const patients = [{ patient_id: "2" }];

    assert.deepEqual(
        cp.getArray({ success: true, appointments }),
        appointments
    );
    assert.deepEqual(
        cp.getArray({ data: { patients } }),
        patients
    );
});

test("auth module preserves the shared toast API while adding auth methods", () => {
    const context = createBrowserContext();
    const appSource = fs.readFileSync(
        path.join(frontendRoot, "app.js"),
        "utf8"
    );
    const authSource = fs.readFileSync(
        path.join(frontendRoot, "auth.js"),
        "utf8"
    );

    vm.runInNewContext(appSource, context);
    const toast = context.window.CurePulse.showMessage;

    vm.runInNewContext(authSource, context);

    assert.equal(context.window.CurePulse.showMessage, toast);
    assert.equal(typeof context.window.CurePulse.requireLogin, "function");
    assert.equal(
        typeof context.window.CurePulseAuth.showAuthMessage,
        "function"
    );
});
