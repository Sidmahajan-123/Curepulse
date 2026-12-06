const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

const {
    ROLES,
    STAFF_ROLES,
    STAFF_REGISTRATION_ROLES,
    isKnownRole,
    isAdminRole,
    isAccountActive,
    normalizeRole
} = require("../src/middleware/roles");
const authorizeRoles = require("../src/middleware/authorizeRoles");

const projectRoot = path.resolve(__dirname, "../..");
const frontendRoot = path.join(projectRoot, "Frontend");

const EXPECTED_EIGHT_ROLES = [
    ["Patient", "patient"],
    ["Doctor", "doctor"],
    ["Administrator", "administrator"],
    ["Receptionist", "receptionist"],
    ["Pharmacist", "pharmacist"],
    ["Laboratory Staff", "laboratory_staff"],
    ["Department Head", "department_head"],
    ["Billing Staff", "billing_staff"]
];

test("canonical 8 roles match required values and legacy admin alias normalizes cleanly", () => {
    assert.deepEqual(
        [...ROLES].sort(),
        EXPECTED_EIGHT_ROLES.map(([, val]) => val).sort()
    );
    assert.equal(ROLES.length, 8);
    assert.equal(STAFF_ROLES.length, 7);
    assert.equal(STAFF_REGISTRATION_ROLES.length, 6);
    assert.equal(STAFF_REGISTRATION_ROLES.includes("patient"), false);
    assert.equal(STAFF_REGISTRATION_ROLES.includes("administrator"), false);
    assert.equal(normalizeRole("admin"), "administrator");
    assert.equal(isAdminRole("admin"), true);
    assert.equal(isAdminRole("administrator"), true);
    assert.equal(isKnownRole("administrator"), true);
    assert.equal(isAccountActive("active"), true);
    assert.equal(isAccountActive("approved"), true);
    assert.equal(isAccountActive("pending"), false);
    assert.equal(isAccountActive("rejected"), false);
    assert.equal(isAccountActive("inactive"), false);
});

test("register.html, staff.html, and login.html enforce updated role selection rules", () => {
    const loginHtml = fs.readFileSync(path.join(frontendRoot, "login.html"), "utf8");
    const registerHtml = fs.readFileSync(path.join(frontendRoot, "pages/register.html"), "utf8");
    const staffHtml = fs.readFileSync(path.join(frontendRoot, "pages/staff.html"), "utf8");

    assert.doesNotMatch(loginHtml, /<select[^>]*id="role"/, "login.html must identify role from DB without role selector");

    for (const [label, internal] of EXPECTED_EIGHT_ROLES) {
        const optionRe = new RegExp(`<option[^>]*value="${internal}"[^>]*>${label}</option>`);
        if (internal === "administrator") {
            assert.doesNotMatch(registerHtml, /<option[^>]*value="administrator"/, "register.html must not allow public administrator selection");
        } else {
            assert.match(registerHtml, optionRe, `register.html missing ${internal}`);
        }
        if (internal !== "patient") {
            assert.match(staffHtml, optionRe, `staff.html missing ${internal}`);
        }
    }
    assert.doesNotMatch(loginHtml, /value="admin"/);
    assert.doesNotMatch(registerHtml, /value="admin"/);
    assert.doesNotMatch(staffHtml, /value="admin"/);
});

test("all 8 role dashboards include a clearly visible top-right Logout button with icon", () => {
    const dashboards = [
        "admin.html",
        "billing.html",
        "department-head.html",
        "doctor.html",
        "laboratory.html",
        "patient.html",
        "pharmacist.html",
        "receptionist.html"
    ];
    for (const file of dashboards) {
        const html = fs.readFileSync(path.join(frontendRoot, "dashboards", file), "utf8");
        assert.match(
            html,
            /<div class="header-actions">[\s\S]*?<button[^>]*class="[^"]*header-logout-btn[^"]*"[^>]*data-logout[^>]*>[\s\S]*?<svg[\s\S]*?<span>Logout<\/span><\/button><\/div>/,
            `${file} must render top-right Logout button with SVG icon in .header-actions`
        );
    }
});

test("registration, approval, login restrictions, and anti-escalation workflows enforce security", async () => {
    const supabasePath = require.resolve("../src/config/supabase");
    const packagePath = require.resolve("@supabase/supabase-js");
    const authControllerPath = require.resolve("../src/controllers/authController");
    const staffControllerPath = require.resolve("../src/controllers/staffController");
    const captchaPath = require.resolve("../src/services/captchaService");

    const prevModules = {
        supabase: require.cache[supabasePath],
        package: require.cache[packagePath],
        authController: require.cache[authControllerPath],
        staffController: require.cache[staffControllerPath],
        captcha: require.cache[captchaPath]
    };
    const prevEnv = {
        url: process.env.SUPABASE_URL,
        pub: process.env.SUPABASE_PUBLISHABLE_KEY,
        srv: process.env.SUPABASE_SERVICE_ROLE_KEY,
        adminKey: process.env.ADMIN_REGISTRATION_KEY
    };

    const db = {
        nextUserId: 10,
        nextPatientId: 20,
        users: [
            {
                user_id: 1,
                auth_user_id: "auth-existing-admin",
                full_name: "Legacy Admin",
                email: "legacy-admin@example.test",
                phone: "9999999999",
                role: "admin",
                status: "active",
                created_at: "2026-01-01T00:00:00Z"
            }
        ],
        patients: [],
        departments: [{ department_id: 1, department_name: "Cardiology", status: "active" }],
        doctors: [],
        authAccounts: new Map([
            ["legacy-admin@example.test", { id: "auth-existing-admin", email: "legacy-admin@example.test", password: "admin-password" }]
        ]),
        signOutCalls: 0
    };

    const makeUsersTable = () => {
        const filters = [];
        let op = "select";
        let payload = null;
        return {
            select() { return this; },
            insert(values) {
                op = "insert";
                payload = Array.isArray(values) ? values : [values];
                return this;
            },
            update(values) {
                op = "update";
                payload = values;
                return this;
            },
            delete() { op = "delete"; return this; },
            eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return this; },
            neq(col, val) { filters.push((r) => String(r[col]) !== String(val)); return this; },
            in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return this; },
            or() { return this; },
            order() { return this; },
            range(from, to) { this._range = { from, to }; return this; },
            async exec() {
                if (op === "insert") {
                    const created = payload.map((row) => {
                        if (db.users.some((u) => u.email === row.email)) {
                            const err = { code: "23505", message: "duplicate email" };
                            throw err;
                        }
                        const rec = { user_id: db.nextUserId++, created_at: "2026-11-29T18:00:00Z", ...row };
                        db.users.push(rec);
                        return rec;
                    });
                    return { data: created, error: null, count: created.length };
                }
                const matched = db.users.filter((r) => filters.every((fn) => fn(r)));
                if (op === "update") {
                    matched.forEach((r) => Object.assign(r, payload));
                    return { data: matched, error: null, count: matched.length };
                }
                if (op === "delete") {
                    db.users = db.users.filter((r) => !filters.every((fn) => fn(r)));
                    return { data: null, error: null };
                }
                const sliced = this._range ? matched.slice(this._range.from, this._range.to + 1) : matched;
                return { data: sliced, error: null, count: matched.length };
            },
            async single() {
                try {
                    const res = await this.exec();
                    return { data: res.data[0] || null, error: null };
                } catch (err) {
                    return { data: null, error: err };
                }
            },
            async maybeSingle() {
                const res = await this.exec();
                return { data: res.data[0] || null, error: res.error };
            },
            then(resolve, reject) {
                return this.exec().then(resolve, reject);
            }
        };
    };

    const makePatientsTable = () => {
        let payload = null;
        let op = "select";
        const filters = [];
        return {
            select() { return this; },
            insert(values) { op = "insert"; payload = Array.isArray(values) ? values : [values]; return this; },
            delete() { op = "delete"; return this; },
            eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return this; },
            async single() {
                if (op === "insert") {
                    const rec = { patient_id: db.nextPatientId++, ...payload[0] };
                    db.patients.push(rec);
                    return { data: rec, error: null };
                }
                return { data: null, error: null };
            },
            then(resolve) {
                if (op === "delete") {
                    db.patients = db.patients.filter((r) => !filters.every((fn) => fn(r)));
                }
                return Promise.resolve({ data: null, error: null }).then(resolve);
            }
        };
    };

    const mockClient = {
        auth: {
            async signOut() { db.signOutCalls += 1; return { error: null }; },
            admin: {
                async deleteUser(id) {
                    for (const [email, acct] of db.authAccounts.entries()) {
                        if (acct.id === id) db.authAccounts.delete(email);
                    }
                    return { error: null };
                }
            }
        },
        from(table) {
            if (table === "users") return makeUsersTable();
            if (table === "patients") return makePatientsTable();
            if (table === "departments" || table === "doctors") {
                const list = db[table];
                const filters = [];
                let op = "select";
                let payload = null;
                return {
                    select() { return this; },
                    insert(rows) { op = "insert"; payload = Array.isArray(rows) ? rows : [rows]; return this; },
                    update(values) { op = "update"; payload = values; return this; },
                    eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return this; },
                    in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return this; },
                    async maybeSingle() {
                        const matched = list.filter((r) => filters.every((fn) => fn(r)));
                        return { data: matched[0] || null, error: null };
                    },
                    then(resolve, reject) {
                        if (op === "insert") {
                            const created = payload.map((row, idx) => {
                                const rec = table === "doctors" ? { doctor_id: list.length + idx + 1, ...row } : { ...row };
                                list.push(rec);
                                return rec;
                            });
                            return Promise.resolve({ data: created, error: null }).then(resolve, reject);
                        }
                        if (op === "update") {
                            const matched = list.filter((r) => filters.every((fn) => fn(r)));
                            matched.forEach((r) => Object.assign(r, payload));
                            return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
                        }
                        const matched = list.filter((r) => filters.every((fn) => fn(r)));
                        return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
                    }
                };
            }
            throw new Error(`Unexpected table ${table}`);
        }
    };

    const fakeSupabase = {
        auth: {
            async signUp({ email, password }) {
                const norm = String(email).trim().toLowerCase();
                if (db.authAccounts.has(norm)) {
                    return { data: { user: null }, error: { code: "user_already_exists", message: "already exists" } };
                }
                const authUser = { id: `auth-${db.nextUserId}-${norm}`, email: norm, password };
                db.authAccounts.set(norm, authUser);
                return { data: { user: authUser, session: { access_token: `tok-${authUser.id}`, refresh_token: `ref-${authUser.id}` } }, error: null };
            },
            async signInWithPassword({ email, password }) {
                const acct = db.authAccounts.get(String(email).trim().toLowerCase());
                if (!acct || acct.password !== password) {
                    return { data: {}, error: { message: "Invalid login credentials" } };
                }
                return {
                    data: {
                        user: { id: acct.id, email: acct.email },
                        session: { access_token: `tok-${acct.id}`, refresh_token: `ref-${acct.id}` }
                    },
                    error: null
                };
            },
            async getUser(token) {
                if (token === "admin-token") {
                    return { data: { user: { id: "auth-existing-admin", email: "legacy-admin@example.test" } }, error: null };
                }
                if (token === "patient-token") {
                    return { data: { user: { id: "auth-non-admin" } }, error: null };
                }
                return { data: { user: null }, error: { message: "bad token" } };
            }
        }
    };

    require.cache[packagePath] = {
        id: packagePath,
        filename: packagePath,
        loaded: true,
        exports: { createClient: () => mockClient }
    };
    require.cache[supabasePath] = {
        id: supabasePath,
        filename: supabasePath,
        loaded: true,
        exports: { supabase: fakeSupabase }
    };

    process.env.SUPABASE_URL = "https://unit-test.invalid";
    process.env.SUPABASE_PUBLISHABLE_KEY = "unit-pub";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-srv";
    process.env.ADMIN_REGISTRATION_KEY = "super-secret-provisioning-key-2026";

    require.cache[captchaPath] = {
        id: captchaPath,
        filename: captchaPath,
        loaded: true,
        exports: {
            createCaptchaChallenge: () => ({ captchaId: "cap-roles", imageDataUrl: "data:image/svg+xml;base64,test", expiresInSeconds: 300 }),
            extractCaptchaFields: () => ({ captchaId: "cap-roles", captchaAnswer: "ABC234" }),
            getClientIp: () => "127.0.0.1",
            verifyCaptchaChallenge: () => ({ ok: true, statusCode: 200 })
        }
    };

    delete require.cache[authControllerPath];
    delete require.cache[staffControllerPath];
    const { register, registerAdministrator, login, updateProfile } = require("../src/controllers/authController");
    const {
        listPendingRegistrations,
        approveRegistration,
        rejectRegistration,
        updateStaff
    } = require("../src/controllers/staffController");

    const resObj = () => ({
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(val) { this.body = val; return this; }
    });

    try {
        // 1. Direct Patient registration works
        const patRes = resObj();
        await register({ body: { name: "Pat One", email: "pat@example.test", phone: "+919876543210", password: "password123", role: "patient" } }, patRes);
        assert.equal(patRes.statusCode, 201);
        assert.equal(patRes.body.user.role, "patient");
        assert.equal(patRes.body.user.status, "active");
        assert.equal(db.patients.length, 1);

        // 2. Unauthenticated Administrator registration rejected & wrong key rejected
        const unauthAdminRes = resObj();
        await register({ body: { name: "Bad Admin", email: "badadmin@example.test", password: "password123", role: "administrator" } }, unauthAdminRes);
        assert.equal(unauthAdminRes.statusCode, 403);
        assert.equal(db.authAccounts.has("badadmin@example.test"), false);

        const badKeyRes = resObj();
        await registerAdministrator({ body: { name: "Bad Key Admin", email: "badkey@example.test", password: "password123", admin_registration_key: "wrong-key" } }, badKeyRes);
        assert.equal(badKeyRes.statusCode, 403);

        // 3. Authorized Administrator registration succeeds with provisioning key and via admin session
        const keyAdminRes = resObj();
        await register({
            body: {
                name: "Key Admin",
                email: "keyadmin@example.test",
                password: "password123",
                role: "administrator",
                admin_registration_key: "super-secret-provisioning-key-2026"
            }
        }, keyAdminRes);
        assert.equal(keyAdminRes.statusCode, 201);
        assert.equal(keyAdminRes.body.user.role, "administrator");
        assert.equal(keyAdminRes.body.user.status, "active");

        const sessionAdminRes = resObj();
        await registerAdministrator({
            headers: { authorization: "Bearer admin-token" },
            body: { name: "Session Admin", email: "sessadmin@example.test", password: "password123" }
        }, sessionAdminRes);
        assert.equal(sessionAdminRes.statusCode, 201);
        assert.equal(sessionAdminRes.body.user.role, "administrator");

        // 4. All 6 staff roles create pending requests and ignore client status tampering
        for (const staffRole of STAFF_REGISTRATION_ROLES) {
            const staffRes = resObj();
            await register({
                body: {
                    name: `Staff ${staffRole}`,
                    email: `${staffRole}@example.test`,
                    phone: "+919876543211",
                    password: "password123",
                    role: staffRole,
                    ...(staffRole === "doctor" ? { department_id: 1 } : {}),
                    status: "active",
                    approval_status: "approved"
                }
            }, staffRes);
            assert.equal(staffRes.statusCode, 201, `Expected 201 for ${staffRole}`);
            assert.equal(staffRes.body.pendingApproval, true);
            assert.equal(
                staffRes.body.message,
                "Your registration request has been submitted successfully. Your account is awaiting administrator approval. You will be able to log in once your registration is approved."
            );
            assert.equal(staffRes.body.session, undefined);
            const stored = db.users.find((u) => u.email === `${staffRole}@example.test`);
            assert.equal(stored.status, "pending");
            assert.equal(stored.role, staffRole);
        }
        assert.equal(db.patients.length, 1);

        // 5. Pending staff cannot log in
        const pendingLoginRes = resObj();
        await login({ body: { email: "doctor@example.test", password: "password123", captchaId: "cap-roles", captchaAnswer: "ABC234" } }, pendingLoginRes);
        assert.equal(pendingLoginRes.statusCode, 403);
        assert.match(pendingLoginRes.body.message, /awaiting administrator approval/i);
        assert.equal(pendingLoginRes.body.session, undefined);

        // 6. Non-administrator roles are blocked by authorizeRoles("administrator")
        const approveMiddleware = authorizeRoles("administrator");
        for (const nonAdminRole of ["patient", "doctor", "receptionist", "pharmacist", "laboratory_staff", "department_head", "billing_staff"]) {
            const denyRes = resObj();
            let nextHit = false;
            approveMiddleware({ auth: { profile: { role: nonAdminRole } } }, denyRes, () => { nextHit = true; });
            assert.equal(denyRes.statusCode, 403);
            assert.equal(nextHit, false);
        }

        // 7. Pending list returns only pending non-patient accounts
        const pendingListRes = resObj();
        await listPendingRegistrations({ auth: { role: "administrator", profile: { user_id: 1 } }, query: {} }, pendingListRes);
        assert.equal(pendingListRes.statusCode, 200);
        assert.equal(pendingListRes.body.data.length, 6);

        // 8. Admin cannot self-approve or self-modify role via updateStaff; user cannot tamper role/status via updateProfile
        const selfApproveRes = resObj();
        await approveRegistration({ auth: { role: "administrator", profile: { user_id: 1 } }, params: { id: "1" }, body: {} }, selfApproveRes);
        assert.equal(selfApproveRes.statusCode, 403);

        const selfProfileEscRes = resObj();
        await updateProfile({ auth: { userId: "auth-existing-admin", role: "doctor" }, body: { role: "administrator", status: "active" }, supabase: mockClient }, selfProfileEscRes);
        assert.equal(selfProfileEscRes.statusCode, 400);

        const selfRoleChangeRes = resObj();
        await updateStaff({ auth: { role: "administrator", profile: { user_id: 1 } }, params: { id: "1" }, body: { role: "doctor" } }, selfRoleChangeRes);
        assert.equal(selfRoleChangeRes.statusCode, 400);

        // 9. Approve doctor -> login succeeds; re-approval returns 409; reject pharmacist -> login blocked
        const doctorRow = db.users.find((u) => u.email === "doctor@example.test");
        const approveRes = resObj();
        await approveRegistration({ auth: { role: "administrator", profile: { user_id: 1 } }, params: { id: String(doctorRow.user_id) }, body: {} }, approveRes);
        assert.equal(approveRes.statusCode, 200);
        assert.equal(approveRes.body.data.status, "active");

        const reApproveRes = resObj();
        await approveRegistration({ auth: { role: "administrator", profile: { user_id: 1 } }, params: { id: String(doctorRow.user_id) }, body: {} }, reApproveRes);
        assert.equal(reApproveRes.statusCode, 409);

        const approvedLoginRes = resObj();
        await login({ body: { email: "doctor@example.test", password: "password123", captchaId: "cap-roles", captchaAnswer: "ABC234" } }, approvedLoginRes);
        assert.equal(approvedLoginRes.statusCode, 200);
        assert.equal(approvedLoginRes.body.user.role, "doctor");
        assert.ok(approvedLoginRes.body.session.access_token);

        const pharmRow = db.users.find((u) => u.email === "pharmacist@example.test");
        const rejectRes = resObj();
        await rejectRegistration({ auth: { role: "administrator", profile: { user_id: 1 } }, params: { id: String(pharmRow.user_id) }, body: { reason: "Incomplete license" } }, rejectRes);
        assert.equal(rejectRes.statusCode, 200);
        assert.equal(rejectRes.body.data.status, "rejected");

        const rejectedLoginRes = resObj();
        await login({ body: { email: "pharmacist@example.test", password: "password123", captchaId: "cap-roles", captchaAnswer: "ABC234" } }, rejectedLoginRes);
        assert.equal(rejectedLoginRes.statusCode, 403);
        assert.match(rejectedLoginRes.body.message, /rejected/i);
        assert.equal(rejectedLoginRes.body.session, undefined);

        // 10. Existing legacy 'admin' account logs in seamlessly and normalizes role to 'administrator'
        const legacyLoginRes = resObj();
        await login({ body: { email: "legacy-admin@example.test", password: "admin-password", captchaId: "cap-roles", captchaAnswer: "ABC234" } }, legacyLoginRes);
        assert.equal(legacyLoginRes.statusCode, 200);
        assert.equal(legacyLoginRes.body.user.role, "administrator");
    } finally {
        if (prevModules.captcha) require.cache[captchaPath] = prevModules.captcha;
        else delete require.cache[captchaPath];
        if (prevModules.authController) require.cache[authControllerPath] = prevModules.authController;
        else delete require.cache[authControllerPath];
        if (prevModules.staffController) require.cache[staffControllerPath] = prevModules.staffController;
        else delete require.cache[staffControllerPath];
        if (prevModules.supabase) require.cache[supabasePath] = prevModules.supabase;
        else delete require.cache[supabasePath];
        if (prevModules.package) require.cache[packagePath] = prevModules.package;
        else delete require.cache[packagePath];
        for (const [k, v] of [
            ["SUPABASE_URL", prevEnv.url],
            ["SUPABASE_PUBLISHABLE_KEY", prevEnv.pub],
            ["SUPABASE_SERVICE_ROLE_KEY", prevEnv.srv],
            ["ADMIN_REGISTRATION_KEY", prevEnv.adminKey]
        ]) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
});

test("frontend logout clears session even on network failure and protects back navigation via pageshow", async () => {
    const windowListeners = {};
    const makeStorage = () => {
        const map = new Map();
        return {
            getItem: (k) => (map.has(k) ? map.get(k) : null),
            setItem: (k, v) => map.set(k, String(v)),
            removeItem: (k) => map.delete(k)
        };
    };
    const localStorage = makeStorage();
    const sessionStorage = makeStorage();
    const replaceCalls = [];
    const window = {
        location: {
            hostname: "localhost",
            origin: "http://localhost:5500",
            pathname: "/dashboards/admin.html",
            href: "",
            replace: (url) => replaceCalls.push(url)
        },
        addEventListener: (name, fn) => { windowListeners[name] = fn; }
    };
    const body = { dataset: { protected: "true", allowedRoles: "administrator" }, style: { visibility: "" } };
    const document = {
        body,
        addEventListener() {},
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ className: "", setAttribute() {}, remove() {}, style: {} })
    };
    const context = {
        window,
        document,
        localStorage,
        sessionStorage,
        console,
        AbortController,
        FormData,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        fetch: async () => { throw new Error("network down"); }
    };
    vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js/app.js"), "utf8"), context, { filename: "app.js" });
    vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js/auth.js"), "utf8"), context, { filename: "auth.js" });

    context.window.CurePulse.saveSession({ access_token: "acc", refresh_token: "ref" }, { role: "administrator" }, true);
    await context.window.CurePulse.logout();

    assert.equal(localStorage.getItem("curepulse_token"), null);
    assert.equal(sessionStorage.getItem("curepulse_token"), null);
    assert.equal(body.style.visibility, "hidden");
    assert.equal(replaceCalls[0], "../index.html");

    // Simulate browser back navigation (bfcache pageshow) after logout
    body.style.visibility = "";
    windowListeners.pageshow({ persisted: true });
    assert.equal(body.style.visibility, "hidden");
    assert.equal(replaceCalls[1], "../login.html");
});

test("frontend register.js enforces role validation and allows only public non-admin roles", async () => {
    const handlers = {};
    const roleHandlers = {};
    const feedback = { className: "", textContent: "", setAttribute() {} };
    const button = { textContent: "Create Account", disabled: false, dataset: {} };
    const form = {
        parentElement: { querySelector: () => feedback, insertBefore() {} },
        querySelector: () => button,
        addEventListener: (name, fn) => { handlers[name] = fn; },
        reset() {}
    };
    const roleNotice = { textContent: "" };
    const elements = {
        registerForm: form,
        role: { value: "doctor", addEventListener: (n, fn) => { roleHandlers[n] = fn; } },
        registerDepartment: { value: "1", children: [], replaceChildren() {}, appendChild() {} },
        doctorDepartmentGroup: { hidden: false },
        roleApprovalNotice: roleNotice,
        fullName: { value: "Dr. Synthetic" },
        email: { value: "doc@example.test" },
        phone: { value: "+919876543210" },
        password: { value: "StrongPass1!" },
        confirmPassword: { value: "StrongPass1!" },
        terms: { checked: true },
        captchaImage: { src: "" },
        captchaId: { value: "cap-reg-fe" },
        captchaCode: { value: "ABC234" },
        captchaStatus: { textContent: "", className: "" }
    };

    const requests = [];
    const makeStorage = () => {
        const m = new Map();
        return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    };
    const context = {
        window: { location: { hostname: "localhost", origin: "http://localhost:5500", pathname: "/pages/register.html", href: "" }, addEventListener() {} },
        document: {
            body: { dataset: {} },
            addEventListener() {},
            getElementById: (id) => elements[id] || null,
            querySelector: () => null,
            createElement: () => ({ className: "", setAttribute() {}, remove() {}, style: {} })
        },
        localStorage: makeStorage(),
        sessionStorage: makeStorage(),
        console,
        AbortController,
        FormData,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        fetch: async (url, options) => {
            if (url.endsWith("/public/departments")) {
                return {
                    status: 200,
                    ok: true,
                    headers: { get: () => "application/json" },
                    json: async () => ({ success: true, departments: [{ department_id: 1, department_name: "Cardiology" }] })
                };
            }
            if (url.endsWith("/auth/captcha")) {
                return {
                    status: 200,
                    ok: true,
                    headers: { get: () => "application/json" },
                    json: async () => ({ captchaId: "cap-reg-fe", imageDataUrl: "data:image/svg+xml;base64,test", expiresInSeconds: 300 })
                };
            }
            requests.push({ url, body: JSON.parse(options.body) });
            return {
                status: 201,
                ok: true,
                headers: { get: () => "application/json" },
                json: async () => ({
                    success: true,
                    pendingApproval: true,
                    message: "Your registration request has been submitted successfully. Your account is awaiting administrator approval. You will be able to log in once your registration is approved."
                })
            };
        }
    };

    vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js/app.js"), "utf8"), context, { filename: "app.js" });
    vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js/auth.js"), "utf8"), context, { filename: "auth.js" });
    vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js/register.js"), "utf8"), context, { filename: "register.js" });

    await Promise.resolve();
    elements.captchaCode.value = "ABC234";
    assert.match(roleNotice.textContent, /administrator approval/i);
    await handlers.submit({ preventDefault() {} });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.role, "doctor");
    assert.equal(requests[0].body.department_id, 1);
    assert.equal(requests[0].body.captchaAnswer, "ABC234");
    assert.match(feedback.textContent, /awaiting administrator approval/i);

    // Tampered administrator role value is rejected client-side without calling API
    elements.role.value = "administrator";
    elements.captchaCode.value = "XYZ789";
    await handlers.submit({ preventDefault() {} });
    assert.equal(requests.length, 1);
    assert.match(feedback.textContent, /supported account role/i);
});
