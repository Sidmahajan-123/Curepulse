const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const express = require("express");

const projectRoot = path.resolve(__dirname, "../..");
const frontendRoot = path.join(projectRoot, "Frontend");

const { normalizeIndianMobile, generateSecureTempPassword } = require("../src/utils/validation");

test("normalizeIndianMobile normalizes supported Indian formats and rejects invalid numbers", () => {
    const plain = normalizeIndianMobile("9876543210");
    assert.equal(plain.canonical, "+919876543210");
    assert.equal(plain.local10, "9876543210");
    assert.ok(plain.candidates.includes("+919876543210"));
    assert.ok(plain.candidates.includes("09876543210"));

    const formatted = normalizeIndianMobile("+91 98765-43210");
    assert.equal(formatted.canonical, "+919876543210");

    const zeroPrefix = normalizeIndianMobile("07890123456");
    assert.equal(zeroPrefix.canonical, "+917890123456");

    assert.equal(normalizeIndianMobile("1234567890"), null);
    assert.equal(normalizeIndianMobile("98765"), null);
    assert.equal(normalizeIndianMobile("abc@example.com"), null);

    const tempPwd = generateSecureTempPassword(12);
    assert.equal(tempPwd.length, 12);
    assert.match(tempPwd, /[A-Z]/);
    assert.match(tempPwd, /[a-z]/);
    assert.match(tempPwd, /\d/);
});

test("Frontend CP.formatDate formats dates cleanly as DD-MM-YYYY without UTC timezone drift", () => {
    const context = {
        window: { location: { hostname: "localhost", origin: "http://localhost:5500", pathname: "/index.html" } },
        document: {
            body: { dataset: {} },
            addEventListener() {},
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: () => ({ style: {}, setAttribute() {}, remove() {} })
        },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        console,
        setTimeout,
        clearTimeout
    };
    vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js/app.js"), "utf8"), context);
    const CP = context.window.CurePulse;

    assert.equal(CP.formatDate("2026-12-01"), "01-12-2026");
    assert.equal(CP.formatDate("2027-01-15"), "15-01-2027");
    assert.equal(CP.formatDate("2026-03-05T00:00:00.000Z"), "05-03-2026");
    assert.equal(CP.formatDate(null), "—");
    assert.match(CP.formatDateTime("2026-12-01T14:35:00+05:30"), /^01-12-2026, /);
});

test("Public appointment HTML removes duplicate date strip and keeps blank patient name input", () => {
    const html = fs.readFileSync(path.join(frontendRoot, "public-appointment.html"), "utf8");
    assert.doesNotMatch(html, /id="publicDateStrip"/);
    assert.match(html, /id="appointmentDate"/);
    assert.match(html, /id="publicPatientName"[^>]*placeholder="Enter your full name"/);
    assert.match(html, /Would you like to create a patient account/i);
    assert.match(html, /id="acceptPostBookingAccountBtn"/);
    assert.match(html, /id="postBookingAccountEmail"/);
    assert.match(html, /id="postBookingGeneratedPassword"/);
    assert.match(html, /id="copyPostBookingPasswordBtn"/);
    assert.match(html, /Save this password securely\. It will not be displayed again after leaving this page\./i);
    assert.doesNotMatch(html, /id="postBookingPassword"/);
    assert.doesNotMatch(html, /id="postBookingConfirmPassword"/);

    const registerHtml = fs.readFileSync(path.join(frontendRoot, "pages/register.html"), "utf8");
    assert.match(registerHtml, /id="registerDepartment"/);
    assert.match(registerHtml, /id="doctorDepartmentGroup"/);

    const loginHtml = fs.readFileSync(path.join(frontendRoot, "login.html"), "utf8");
    assert.match(loginHtml, /Email Address or Mobile Number/i);
});

test("Public booking endpoints hide empty departments, honor schedules, prevent double booking, and invite patients safely", async () => {
    const authCtrlPath = require.resolve("../src/controllers/authController");
    const apptCtrlPath = require.resolve("../src/controllers/appointmentController");
    const apptRoutesPath = require.resolve("../src/routes/appointmentRoutes");
    const publicCtrlPath = require.resolve("../src/controllers/publicController");
    const publicRoutesPath = require.resolve("../src/routes/publicRoutes");
    const authMwPath = require.resolve("../src/middleware/authMiddleware");
    const auditPath = require.resolve("../src/services/auditLogService");
    const captchaPath = require.resolve("../src/services/captchaService");

    const prev = {
        authCtrl: require.cache[authCtrlPath],
        apptCtrl: require.cache[apptCtrlPath],
        apptRoutes: require.cache[apptRoutesPath],
        publicCtrl: require.cache[publicCtrlPath],
        publicRoutes: require.cache[publicRoutesPath],
        authMw: require.cache[authMwPath],
        audit: require.cache[auditPath],
        captcha: require.cache[captchaPath]
    };

    const nextMonday = (() => {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() + ((1 - d.getUTCDay() + 7) % 7 || 7));
        return d.toISOString().slice(0, 10);
    })();
    const blockedDay = (() => {
        const d = new Date(`${nextMonday}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 1);
        return d.toISOString().slice(0, 10);
    })();

    const db = {
        nextId: 200,
        authUsers: new Map(),
        users: [
            { user_id: 1, full_name: "Dr. Active", email: "doc1@cp.test", role: "doctor", status: "active" },
            { user_id: 2, full_name: "Dr. Pending", email: "doc2@cp.test", role: "doctor", status: "pending" }
        ],
        departments: [
            { department_id: 10, department_name: "Cardiology", status: "active" },
            { department_id: 11, department_name: "Empty Neurology", status: "active" },
            { department_id: 12, department_name: "Closed Unit", status: "inactive" }
        ],
        doctors: [
            { doctor_id: 21, user_id: 1, department_id: 10, specialization: "Cardiology" },
            { doctor_id: 22, user_id: 2, department_id: 11, specialization: "Neurology" }
        ],
        doctor_schedules: [
            {
                schedule_id: 1,
                doctor_id: 21,
                day_of_week: null,
                is_available: true,
                start_time: "09:00",
                end_time: "14:00",
                break_start: "13:00",
                break_end: "14:00",
                slot_minutes: 30,
                blocked_dates: [blockedDay]
            }
        ],
        hospital_settings: [],
        patients: [],
        appointments: [],
        contact_messages: []
    };

    const makeDbClient = () => ({
        auth: {
            admin: {
                async createUser({ email, password, email_confirm, user_metadata, app_metadata }) {
                    const clean = String(email).trim().toLowerCase();
                    if (db.authUsers.has(clean)) {
                        return { data: { user: null }, error: { code: "email_exists", status: 422 } };
                    }
                    const id = `auth-${++db.nextId}`;
                    const user = {
                        id,
                        email: clean,
                        password,
                        user_metadata,
                        app_metadata: app_metadata || { provider: "email", providers: ["email"] },
                        email_confirmed_at: email_confirm ? "2026-12-08T00:00:00.000Z" : null
                    };
                    db.authUsers.set(clean, user);
                    return { data: { user }, error: null };
                },
                async inviteUserByEmail(email, options) {
                    const clean = String(email).trim().toLowerCase();
                    if (db.authUsers.has(clean)) {
                        return { data: { user: null }, error: { code: "email_exists", status: 422 } };
                    }
                    const id = `auth-${++db.nextId}`;
                    const user = {
                        id,
                        email: clean,
                        user_metadata: options.data,
                        app_metadata: { provider: "email", providers: ["email"] },
                        email_confirmed_at: null
                    };
                    db.authUsers.set(clean, user);
                    return { data: { user }, error: null };
                },
                async updateUserById(id, updates) {
                    const user = [...db.authUsers.values()].find((item) => item.id === id);
                    if (!user) return { error: { message: "user missing" } };
                    Object.assign(user, updates);
                    return { data: { user }, error: null };
                },
                async deleteUser(id) {
                    for (const [k, v] of db.authUsers.entries()) {
                        if (v.id === id) db.authUsers.delete(k);
                    }
                    return { error: null };
                }
            }
        },
        from(table) {
            const filters = [];
            let op = "select";
            let payload = null;
            const b = {
                select() { return b; },
                insert(rows) { op = "insert"; payload = Array.isArray(rows) ? rows[0] : rows; return b; },
                update(vals) { op = "update"; payload = vals; return b; },
                delete() { op = "delete"; return b; },
                eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return b; },
                is(col, val) { filters.push((r) => (val === null ? r[col] === null : r[col] === val)); return b; },
                in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return b; },
                order() { return b; },
                async maybeSingle() {
                    if (op === "update") {
                        const list = db[table].filter((r) => filters.every((f) => f(r)));
                        list.forEach((r) => Object.assign(r, payload));
                        return { data: list[0] || null, error: null };
                    }
                    const list = db[table].filter((r) => filters.every((f) => f(r)));
                    return { data: list[0] || null, error: null };
                },
                async single() {
                    if (op === "insert") {
                        const row = { ...payload };
                        if (table === "users") row.user_id = ++db.nextId;
                        if (table === "patients") row.patient_id = ++db.nextId;
                        if (table === "appointments") {
                            const conflict = db.appointments.some((a) =>
                                String(a.doctor_id) === String(row.doctor_id) &&
                                a.appointment_date === row.appointment_date &&
                                String(a.appointment_time).slice(0, 5) === String(row.appointment_time).slice(0, 5) &&
                                ["scheduled", "confirmed"].includes(a.status)
                            );
                            if (conflict) {
                                return { data: null, error: { code: "23505", message: "duplicate slot" } };
                            }
                            row.appointment_id = ++db.nextId;
                        }
                        db[table].push(row);
                        return { data: row, error: null };
                    }
                    return b.maybeSingle();
                },
                then(resolve, reject) {
                    if (op === "delete") {
                        db[table] = db[table].filter((r) => !filters.every((f) => f(r)));
                        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
                    }
                    const list = db[table].filter((r) => filters.every((f) => f(r)));
                    return Promise.resolve({ data: list, error: null }).then(resolve, reject);
                }
            };
            return b;
        }
    });

    try {
        require.cache[authCtrlPath] = { id: authCtrlPath, filename: authCtrlPath, loaded: true, exports: { createServiceClient: makeDbClient } };
        require.cache[auditPath] = { id: auditPath, filename: auditPath, loaded: true, exports: { recordAuditLog: async () => {} } };
        require.cache[authMwPath] = { id: authMwPath, filename: authMwPath, loaded: true, exports: (_req, res) => res.status(401).json({ success: false }) };
        require.cache[captchaPath] = {
            id: captchaPath,
            filename: captchaPath,
            loaded: true,
            exports: {
                createCaptchaChallenge: () => ({ captchaId: "c1", imageDataUrl: "", expiresInSeconds: 300 }),
                extractCaptchaFields: () => ({ captchaId: "c1", captchaAnswer: "OK" }),
                getClientIp: () => "127.0.0.1",
                verifyCaptchaChallenge: () => ({ ok: true })
            }
        };

        delete require.cache[apptCtrlPath];
        delete require.cache[apptRoutesPath];
        delete require.cache[publicCtrlPath];
        delete require.cache[publicRoutesPath];

        const app = express();
        app.use(express.json());
        app.use("/api/appointments", require("../src/routes/appointmentRoutes"));
        app.use("/api/public", require("../src/routes/publicRoutes"));
        const server = app.listen(0, "127.0.0.1");
        await new Promise((r) => server.once("listening", r));
        const base = `http://127.0.0.1:${server.address().port}`;

        try {
            // 1. /api/public/departments exposes ALL active departments for doctor registration
            const pubDeptRes = await fetch(`${base}/api/public/departments`);
            assert.equal(pubDeptRes.status, 200);
            const pubDeptJson = await pubDeptRes.json();
            assert.equal(pubDeptJson.departments.length, 2);

            // 2. /api/appointments/public/options hides Empty Neurology & pending doctors
            const optRes = await fetch(`${base}/api/appointments/public/options`);
            assert.equal(optRes.status, 200);
            const optJson = await optRes.json();
            assert.deepEqual(optJson.departments.map((d) => d.department_name), ["Cardiology"]);
            assert.deepEqual(optJson.doctors.map((d) => d.doctor_id), [21]);

            // 3. Date filtering excludes doctor blocked on blockedDay
            const blockedOptRes = await fetch(`${base}/api/appointments/public/options?date=${blockedDay}`);
            const blockedOptJson = await blockedOptRes.json();
            assert.equal(blockedOptJson.departments.length, 0);
            assert.equal(blockedOptJson.doctors.length, 0);

            // 4. Slots for blockedDay report isDayAvailable: false and zero availableSlots
            const blockedSlotsRes = await fetch(`${base}/api/appointments/public/slots?doctor_id=21&date=${blockedDay}&only_available=true`);
            const blockedSlotsJson = await blockedSlotsRes.json();
            assert.equal(blockedSlotsJson.isDayAvailable, false);
            assert.equal(blockedSlotsJson.availableSlots.length, 0);
            assert.equal(blockedSlotsJson.slots.length, 0);

            // 5. Pending/unapproved doctor slot lookup fails cleanly with 404
            const pendingDocSlots = await fetch(`${base}/api/appointments/public/slots?doctor_id=22&date=${nextMonday}`);
            assert.equal(pendingDocSlots.status, 404);

            // 6. Break slot 13:00 cannot be booked (409)
            const breakBook = await fetch(`${base}/api/appointments/public`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    patient_name: "Guest One",
                    patient_email: "guest1@cp.test",
                    patient_phone: "+919876543210",
                    department_id: 10,
                    doctor_id: 21,
                    appointment_date: nextMonday,
                    appointment_time: "13:00"
                })
            });
            assert.equal(breakBook.status, 409);
            const failedBookingAccount = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: 999999,
                    email: "guest1@cp.test",
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            assert.notEqual(failedBookingAccount.status, 201);
            assert.equal(db.authUsers.size, 0);

            // 7. Concurrent booking attempts for the exact same open slot (10:00) -> 1 succeeds (201), 1 conflicts (409)
            const [raceA, raceB] = await Promise.all([
                fetch(`${base}/api/appointments/public`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        patient_name: "Visitor Alpha",
                        patient_email: "alpha@cp.test",
                        patient_phone: "+919876543211",
                        department_id: 10,
                        doctor_id: 21,
                        appointment_date: nextMonday,
                        appointment_time: "10:00"
                    })
                }),
                fetch(`${base}/api/appointments/public`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        patient_name: "Visitor Beta",
                        patient_email: "beta@cp.test",
                        patient_phone: "+919876543212",
                        department_id: 10,
                        doctor_id: 21,
                        appointment_date: nextMonday,
                        appointment_time: "10:00"
                    })
                })
            ]);
            const statuses = [raceA.status, raceB.status].sort();
            assert.deepEqual(statuses, [201, 409]);
            const winnerBody = raceA.status === 201 ? await raceA.json() : await raceB.json();
            assert.equal("canCreateAccount" in winnerBody, false);

            // 8. ?only_available=true hides booked 10:00 slot completely
            const postRaceSlots = await fetch(`${base}/api/appointments/public/slots?doctor_id=21&date=${nextMonday}&only_available=true`);
            const postRaceJson = await postRaceSlots.json();
            assert.equal(postRaceJson.slots.some((s) => s.time === "10:00"), false);

            // 9. Accounts require a real appointment reference and the matching patient booking.
            const missingAppointmentRes = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: winnerBody.appointment.patient_email, captchaId: "c1", captchaAnswer: "OK" })
            });
            assert.equal(missingAppointmentRes.status, 400);
            const mismatchedAppointmentRes = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: winnerBody.appointment.appointment_id + 9999,
                    email: winnerBody.appointment.patient_email,
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            assert.equal(mismatchedAppointmentRes.status, 403);
            const mismatchedAppointmentJson = await mismatchedAppointmentRes.json();
            const unknownEmailRes = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: winnerBody.appointment.appointment_id,
                    email: "not-booked@cp.test",
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            assert.equal(unknownEmailRes.status, mismatchedAppointmentRes.status);
            assert.deepEqual(await unknownEmailRes.json(), mismatchedAppointmentJson);
            const clientPasswordRes = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: winnerBody.appointment.appointment_id,
                    email: winnerBody.appointment.patient_email,
                    password: "PersonalInfo123!",
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            assert.equal(clientPasswordRes.status, 400);
            assert.equal(db.authUsers.size, 0);

            // 10. Post-booking account generates one-time strong password without emailing it and prevents duplicates.
            const acctRes = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: winnerBody.appointment.appointment_id,
                    email: winnerBody.appointment.patient_email,
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            assert.equal(acctRes.status, 201);
            const acctJson = await acctRes.json();
            assert.equal(acctJson.accountCreated, true);
            assert.equal(acctJson.credentialsGenerated, true);
            assert.equal(acctJson.passwordEmailed, false);
            assert.equal(acctJson.emailConfirmationRequired, false);
            assert.equal(acctJson.credentials.email, winnerBody.appointment.patient_email);
            assert.ok(typeof acctJson.credentials.password === "string" && acctJson.credentials.password.length >= 12);
            const authRec = db.authUsers.get(winnerBody.appointment.patient_email);
            assert.equal(authRec.app_metadata.provider, "email");
            assert.equal(authRec.app_metadata.must_change_password, true);
            assert.ok(authRec.email_confirmed_at);
            assert.equal(authRec.password, acctJson.credentials.password);
            assert.equal(authRec.user_metadata.full_name, winnerBody.appointment.patient_name);
            assert.equal(authRec.user_metadata.phone, winnerBody.appointment.patient_phone);
            assert.equal("password" in db.users.find((u) => u.email === winnerBody.appointment.patient_email), false);
            assert.equal("password" in db.patients.find((p) => p.patient_id === winnerBody.appointment.patient_id), false);

            // A linked account cannot be probed without its matching appointment.
            const dupAcctRes = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: winnerBody.appointment.appointment_id + 9999,
                    email: winnerBody.appointment.patient_email,
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            assert.equal(dupAcctRes.status, 403);
            const dupAcctJson = await dupAcctRes.json();
            assert.deepEqual(dupAcctJson, mismatchedAppointmentJson);
            assert.equal("credentials" in dupAcctJson, false);
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        process.env.SUPABASE_SERVICE_ROLE_KEY = prev.srvKey;
        process.env.SUPABASE_URL = prev.url;
        process.env.SUPABASE_PUBLISHABLE_KEY = prev.pubKey;
        for (const [k, v] of Object.entries({
            [authCtrlPath]: prev.authCtrl,
            [apptCtrlPath]: prev.apptCtrl,
            [apptRoutesPath]: prev.apptRoutes,
            [publicCtrlPath]: prev.publicCtrl,
            [publicRoutesPath]: prev.publicRoutes,
            [authMwPath]: prev.authMw,
            [auditPath]: prev.audit,
            [captchaPath]: prev.captcha
        })) {
            if (v) require.cache[k] = v;
            else delete require.cache[k];
        }
    }
});

test("Auth controller supports Indian mobile login, rejects unapproved doctor registration without active department, and clears temporary password flag on changePassword", async () => {
    const supabasePath = require.resolve("../src/config/supabase");
    const pkgPath = require.resolve("@supabase/supabase-js");
    const ctrlPath = require.resolve("../src/controllers/authController");
    const captchaPath = require.resolve("../src/services/captchaService");
    const auditPath = require.resolve("../src/services/auditLogService");

    const prev = {
        supabase: require.cache[supabasePath],
        pkg: require.cache[pkgPath],
        ctrl: require.cache[ctrlPath],
        captcha: require.cache[captchaPath],
        audit: require.cache[auditPath],
        srvKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        url: process.env.SUPABASE_URL,
        pubKey: process.env.SUPABASE_PUBLISHABLE_KEY
    };
    process.env.SUPABASE_URL = process.env.SUPABASE_URL || "https://example.supabase.co";
    process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "sb_secret_test";

    const state = {
        users: [
            {
                user_id: 50,
                auth_user_id: "auth-mob-50",
                full_name: "Mobile Patient",
                email: "mobile.patient@cp.test",
                phone: "+919876501234",
                role: "patient",
                status: "active"
            }
        ],
        departments: [
            { department_id: 5, department_name: "Cardiology", status: "active" },
            { department_id: 6, department_name: "Archived", status: "inactive" }
        ],
        signInCalls: [],
        clearedMustChangeFor: []
    };

    const client = {
        auth: {
            async setSession() { return { data: { session: { user: { id: "auth-mob-50" } } }, error: null }; },
            async updateUser() { return { error: null }; },
            async signOut() { return { error: null }; },
            admin: {
                async updateUserById(uid, attrs) {
                    state.clearedMustChangeFor.push({ uid, attrs });
                    return { error: null };
                },
                async deleteUser() { return { error: null }; }
            }
        },
        from(table) {
            const filters = [];
            let limitN = null;
            const b = {
                select() { return b; },
                insert(row) {
                    const item = Array.isArray(row) ? row[0] : row;
                    const created = { user_id: 99, ...item };
                    state[table].push(created);
                    b._created = created;
                    return b;
                },
                eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return b; },
                in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return b; },
                ilike(col, pat) {
                    const needle = pat.replace(/%/g, "").toLowerCase();
                    filters.push((r) => String(r[col] || "").toLowerCase().includes(needle));
                    return b;
                },
                limit(n) { limitN = n; return b; },
                async single() { return { data: b._created || null, error: null }; },
                async maybeSingle() {
                    const list = (state[table] || []).filter((r) => filters.every((f) => f(r)));
                    return { data: list[0] || null, error: null };
                },
                then(resolve, reject) {
                    let list = (state[table] || []).filter((r) => filters.every((f) => f(r)));
                    if (limitN != null) list = list.slice(0, limitN);
                    return Promise.resolve({ data: list, error: null }).then(resolve, reject);
                }
            };
            return b;
        }
    };

    try {
        require.cache[pkgPath] = { id: pkgPath, filename: pkgPath, loaded: true, exports: { createClient: () => client } };
        require.cache[supabasePath] = {
            id: supabasePath,
            filename: supabasePath,
            loaded: true,
            exports: {
                supabase: {
                    auth: {
                        async signInWithPassword({ email, password }) {
                            state.signInCalls.push({ email, password });
                            return {
                                data: {
                                    session: { access_token: "tok", refresh_token: "ref" },
                                    user: { id: "auth-mob-50", email, app_metadata: { must_change_password: true } }
                                },
                                error: null
                            };
                        },
                        async signUp({ email }) {
                            return { data: { user: { id: "auth-new-doc", email }, session: null }, error: null };
                        }
                    }
                }
            }
        };
        require.cache[captchaPath] = {
            id: captchaPath,
            filename: captchaPath,
            loaded: true,
            exports: {
                createCaptchaChallenge: () => ({ captchaId: "c1" }),
                extractCaptchaFields: () => ({ captchaId: "c1", captchaAnswer: "OK" }),
                getClientIp: () => "127.0.0.1",
                verifyCaptchaChallenge: () => ({ ok: true })
            }
        };
        require.cache[auditPath] = { id: auditPath, filename: auditPath, loaded: true, exports: { recordAuditLog: async () => {} } };

        delete require.cache[ctrlPath];
        const { login, register, changePassword } = require("../src/controllers/authController");
        const makeRes = () => ({ statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(v) { this.body = v; return this; } });

        // 1. Mobile login with 10 digits resolves canonical +91 user email and propagates mustChangePassword
        const mobRes = makeRes();
        await login({ body: { email: "98765-01234", password: "TempPass!123", captchaId: "c1", captchaAnswer: "OK" }, headers: {}, ip: "127.0.0.1" }, mobRes);
        assert.equal(mobRes.statusCode, 200);
        assert.equal(state.signInCalls[0].email, "mobile.patient@cp.test");
        assert.equal(mobRes.body.user.mustChangePassword, true);

        // 2. Doctor self-registration missing department or using inactive/arbitrary department is rejected (400)
        for (const badBody of [
            { name: "Doc A", email: "doca@cp.test", password: "password123", role: "doctor" },
            { name: "Doc B", email: "docb@cp.test", password: "password123", role: "doctor", department_id: 6 },
            { name: "Doc C", email: "docc@cp.test", password: "password123", role: "doctor", department_id: 5, new_department: "Hack" }
        ]) {
            const badDocRes = makeRes();
            await register({ body: badBody, headers: {}, ip: "127.0.0.1" }, badDocRes);
            assert.equal(badDocRes.statusCode, 400);
        }

        // 3. changePassword clears app_metadata.must_change_password
        const cpRes = makeRes();
        await changePassword({
            body: { current_password: "TempPass!123", new_password: "NewStrongPassword!9" },
            user: { id: "auth-mob-50", email: "mobile.patient@cp.test", app_metadata: { must_change_password: true } },
            auth: { userId: "auth-mob-50", profile: { user_id: 50 } }
        }, cpRes);
        assert.equal(cpRes.statusCode, 200);
        assert.equal(state.clearedMustChangeFor.length, 1);
        assert.equal(state.clearedMustChangeFor[0].attrs.app_metadata.must_change_password, false);
    } finally {
        process.env.SUPABASE_SERVICE_ROLE_KEY = prev.srvKey;
        process.env.SUPABASE_URL = prev.url;
        process.env.SUPABASE_PUBLISHABLE_KEY = prev.pubKey;
        for (const [k, v] of Object.entries({
            [supabasePath]: prev.supabase,
            [pkgPath]: prev.pkg,
            [ctrlPath]: prev.ctrl,
            [captchaPath]: prev.captcha,
            [auditPath]: prev.audit
        })) {
            if (v) require.cache[k] = v;
            else delete require.cache[k];
        }
    }
});

test("Index optimization migration and rollback enforce manual BEGIN + SET LOCAL review-only guard", () => {
    const migPath = path.join(projectRoot, "supabase/migrations/202612050001_curepulse_index_optimization_review_only.sql");
    const rbPath = path.join(projectRoot, "supabase/rollback/202612050001_curepulse_index_optimization_rollback.sql");
    const mig = fs.readFileSync(migPath, "utf8");
    const rb = fs.readFileSync(rbPath, "utf8");

    assert.equal(mig.search(/^\s*BEGIN;\s*$/m) < mig.indexOf("current_setting('curepulse.allow_index_optimization_migration'"), true);
    assert.equal(rb.search(/^\s*BEGIN;\s*$/m) < rb.indexOf("current_setting('curepulse.allow_index_optimization_migration'"), true);
    assert.match(mig, /idx_appointments_doctor_date_active/);
    assert.match(mig, /idx_users_phone_lookup/);
    assert.doesNotMatch(mig, /CREATE\s+(?:UNIQUE\s+)?INDEX[^;]*uq_appointments_active_doctor_slot/i);
});
