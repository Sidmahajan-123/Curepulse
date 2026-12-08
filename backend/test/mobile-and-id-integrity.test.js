const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const express = require("express");

const projectRoot = path.resolve(__dirname, "../..");
const frontendRoot = path.join(projectRoot, "Frontend");

const { normalizeIndianMobile, formatPhoneForStorage } = require("../src/utils/validation");

test("formatPhoneForStorage normalizes supported Indian and E.164 numbers consistently", () => {
    assert.equal(formatPhoneForStorage("9876543210"), "+919876543210");
    assert.equal(formatPhoneForStorage("09876543210"), "+919876543210");
    assert.equal(formatPhoneForStorage("+91 98765-43210"), "+919876543210");
    assert.equal(formatPhoneForStorage("91 9876543210"), "+919876543210");
    assert.equal(formatPhoneForStorage("1234567890"), null);
    assert.equal(formatPhoneForStorage("invalid-phone"), null);
    assert.equal(formatPhoneForStorage(""), null);
});

test("Public booking normalizes mobile number, links invited accounts without generating or exposing a password", async () => {
    const authCtrlPath = require.resolve("../src/controllers/authController");
    const apptCtrlPath = require.resolve("../src/controllers/appointmentController");
    const apptRoutesPath = require.resolve("../src/routes/appointmentRoutes");
    const authMwPath = require.resolve("../src/middleware/authMiddleware");
    const auditPath = require.resolve("../src/services/auditLogService");
    const captchaPath = require.resolve("../src/services/captchaService");
    const supabaseCfgPath = require.resolve("../src/config/supabase");

    const prev = {
        authCtrl: require.cache[authCtrlPath],
        apptCtrl: require.cache[apptCtrlPath],
        apptRoutes: require.cache[apptRoutesPath],
        authMw: require.cache[authMwPath],
        audit: require.cache[auditPath],
        captcha: require.cache[captchaPath],
        supabaseCfg: require.cache[supabaseCfgPath]
    };

    const nextMonday = (() => {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() + ((1 - d.getUTCDay() + 7) % 7 || 7));
        return d.toISOString().slice(0, 10);
    })();

    const db = {
        nextId: 500,
        invites: [],
        resetEmails: [],
        authUsers: new Map(),
        inviteFailure: false,
        linkFailure: false,
        passwordUpdateCalls: 0,
        users: [
            { user_id: 1, full_name: "Dr. Cardiologist", email: "doc@hospital.test", role: "doctor", status: "active" },
            { user_id: 2, full_name: "Legacy Unformatted Patient", email: "legacy@example.test", phone: null, role: "patient", status: "active", auth_user_id: "auth-legacy" }
        ],
        departments: [{ department_id: 1, department_name: "Cardiology", status: "active" }],
        doctors: [{ doctor_id: 11, user_id: 1, department_id: 1, specialization: "Cardiology" }],
        patients: [{ patient_id: 22, user_id: 2 }],
        doctor_schedules: [],
        hospital_settings: [],
        appointments: []
    };

    const makeMockClient = () => ({
        auth: {
            admin: {
                async inviteUserByEmail(email, opts) {
                    if (db.inviteFailure) return { data: { user: null }, error: { code: "email_delivery_failed", status: 500 } };
                    const clean = String(email).trim().toLowerCase();
                    if (db.authUsers.has(clean)) return { data: { user: null }, error: { code: "email_exists", status: 422 } };
                    const id = `auth-inv-${++db.nextId}`;
                    const user = {
                        id,
                        email: clean,
                        user_metadata: opts.data,
                        app_metadata: { provider: "email", providers: ["email"] },
                        email_confirmed_at: null
                    };
                    db.authUsers.set(clean, user);
                    db.invites.push({ email: clean, opts });
                    return { data: { user }, error: null };
                },
                async updateUserById(id, updates) {
                    db.passwordUpdateCalls++;
                    const user = [...db.authUsers.values()].find((item) => item.id === id);
                    if (!user) return { error: { message: "user missing" } };
                    Object.assign(user, updates);
                    return { data: { user }, error: null };
                },
                async createUser({ email, password, email_confirm, user_metadata, app_metadata }) {
                    if (db.inviteFailure) return { data: { user: null }, error: { code: "auth_create_failed", status: 500 } };
                    const clean = String(email).trim().toLowerCase();
                    if (db.authUsers.has(clean)) return { data: { user: null }, error: { code: "email_exists", status: 422 } };
                    const id = `auth-${++db.nextId}`;
                    db.authUsers.set(clean, {
                        id,
                        email: clean,
                        password,
                        user_metadata,
                        app_metadata: app_metadata || { provider: "email", providers: ["email"] },
                        email_confirmed_at: email_confirm ? "2026-12-08T00:00:00.000Z" : null
                    });
                    return { data: { user: { id, email: clean } }, error: null };
                },
                async deleteUser(id) {
                    for (const [k, v] of db.authUsers.entries()) if (v.id === id) db.authUsers.delete(k);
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
                is(col, val) { filters.push((r) => (val === null ? r[col] == null : r[col] === val)); return b; },
                in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return b; },
                order() { return b; },
                async maybeSingle() {
                    if (op === "update") {
                        if (table === "users" && db.linkFailure) {
                            return { data: null, error: { message: "patient account link failed" } };
                        }
                        const list = db[table].filter((r) => filters.every((f) => f(r)));
                        list.forEach((r) => Object.assign(r, payload));
                        return { data: list[0] || null, error: null };
                    }
                    return { data: db[table].filter((r) => filters.every((f) => f(r)))[0] || null, error: null };
                },
                async single() {
                    if (op === "insert") {
                        const row = { ...payload };
                        if (table === "users") row.user_id = ++db.nextId;
                        if (table === "patients") row.patient_id = ++db.nextId;
                        if (table === "appointments") {
                            const dup = db.appointments.some((a) =>
                                String(a.doctor_id) === String(row.doctor_id) &&
                                a.appointment_date === row.appointment_date &&
                                String(a.appointment_time).slice(0, 5) === String(row.appointment_time).slice(0, 5) &&
                                ["scheduled", "confirmed"].includes(a.status)
                            );
                            if (dup) return { data: null, error: { code: "23505" } };
                            row.appointment_id = ++db.nextId;
                        }
                        db[table].push(row);
                        return { data: row, error: null };
                    }
                    return b.maybeSingle();
                },
                then(resolve, reject) {
                    if (op === "update") {
                        const list = db[table].filter((r) => filters.every((f) => f(r)));
                        list.forEach((r) => Object.assign(r, payload));
                        return Promise.resolve({ data: list, error: null }).then(resolve, reject);
                    }
                    const list = db[table].filter((r) => filters.every((f) => f(r)));
                    return Promise.resolve({ data: list, error: null }).then(resolve, reject);
                }
            };
            return b;
        }
    });

    try {
        require.cache[authCtrlPath] = { id: authCtrlPath, filename: authCtrlPath, loaded: true, exports: { createServiceClient: makeMockClient } };
        require.cache[auditPath] = { id: auditPath, filename: auditPath, loaded: true, exports: { recordAuditLog: async () => {} } };
        require.cache[authMwPath] = { id: authMwPath, filename: authMwPath, loaded: true, exports: (_req, res) => res.status(401).json({ success: false }) };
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
        require.cache[supabaseCfgPath] = {
            id: supabaseCfgPath,
            filename: supabaseCfgPath,
            loaded: true,
            exports: {
                supabase: { auth: { async resetPasswordForEmail(email) { db.resetEmails.push(email); return { error: null }; } } }
            }
        };

        delete require.cache[apptCtrlPath];
        delete require.cache[apptRoutesPath];
        const app = express();
        app.use(express.json());
        app.use("/api/appointments", require("../src/routes/appointmentRoutes"));
        const server = app.listen(0, "127.0.0.1");
        await new Promise((r) => server.once("listening", r));
        const base = `http://127.0.0.1:${server.address().port}`;

        try {
            // 1. New patient booking with spaces & 10 digits -> stored & returned as canonical +91
            const bookNew = await fetch(`${base}/api/appointments/public`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    patient_name: "Aarav Kulkarni",
                    patient_email: "aarav@example.test",
                    patient_phone: "098765 43210",
                    department_id: 1,
                    doctor_id: 11,
                    appointment_date: nextMonday,
                    appointment_time: "09:30"
                })
            });
            assert.equal(bookNew.status, 201);
            const newJson = await bookNew.json();
            assert.equal(newJson.appointment.patient_phone, "+919876543210");
            assert.match(newJson.appointment.patient_code, /^PAT-\d+$/);
            assert.match(newJson.appointment.appointment_code, /^APT-\d+$/);

            const savedUser = db.users.find((u) => u.email === "aarav@example.test");
            assert.equal(savedUser.phone, "+919876543210");

            // 2. Booking same patient again with another slot reuses exact patient_id (no duplicate user/patient)
            const bookAgain = await fetch(`${base}/api/appointments/public`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    patient_name: "Aarav Kulkarni",
                    patient_email: "aarav@example.test",
                    patient_phone: "9876543210",
                    department_id: 1,
                    doctor_id: 11,
                    appointment_date: nextMonday,
                    appointment_time: "10:00"
                })
            });
            assert.equal(bookAgain.status, 201);
            const againJson = await bookAgain.json();
            assert.equal(againJson.appointment.patient_id, newJson.appointment.patient_id);
            assert.notEqual(againJson.appointment.appointment_id, newJson.appointment.appointment_id);
            assert.equal(db.users.filter((u) => u.email === "aarav@example.test").length, 1);

            // 3. Different email trying to reuse existing patient's phone is rejected cleanly (409)
            const hijackAttempt = await fetch(`${base}/api/appointments/public`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    patient_name: "Stranger",
                    patient_email: "stranger@example.test",
                    patient_phone: "+919876543210",
                    department_id: 1,
                    doctor_id: 11,
                    appointment_date: nextMonday,
                    appointment_time: "10:30"
                })
            });
            assert.equal(hijackAttempt.status, 409);

            // 4. Existing patient with null phone populates canonical phone without duplicating patient
            const legacyRes = await fetch(`${base}/api/appointments/public`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    patient_name: "Legacy Unformatted Patient",
                    patient_email: "legacy@example.test",
                    patient_phone: "9123456789",
                    department_id: 1,
                    doctor_id: 11,
                    appointment_date: nextMonday,
                    appointment_time: "11:00"
                })
            });
            assert.equal(legacyRes.status, 201);
            const legacyJson = await legacyRes.json();
            assert.equal(legacyJson.appointment.patient_id, 22);
            assert.equal(db.users.find((u) => u.user_id === 2).phone, "+919123456789");

            // 5. Post-booking account generates one-time strong password without emailing it and links existing guest.
            const activateRes = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: newJson.appointment.appointment_id,
                    email: "aarav@example.test",
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            assert.equal(activateRes.status, 201);
            const activateJson = await activateRes.json();
            assert.equal(activateJson.accountCreated, true);
            assert.equal(activateJson.credentialsGenerated, true);
            assert.equal(activateJson.passwordEmailed, false);
            assert.equal(activateJson.emailConfirmationRequired, false);
            assert.equal(activateJson.credentials.email, "aarav@example.test");
            assert.ok(typeof activateJson.credentials.password === "string" && activateJson.credentials.password.length >= 12);
            assert.equal(db.invites.length, 0);
            assert.equal(db.users.find((u) => u.email === "aarav@example.test").auth_user_id?.startsWith("auth-"), true);
            const createdUser = db.authUsers.get("aarav@example.test");
            assert.equal(createdUser.password, activateJson.credentials.password);
            assert.ok(createdUser.email_confirmed_at);
            assert.equal(createdUser.app_metadata.must_change_password, true);
            assert.equal(createdUser.user_metadata.full_name, "Aarav Kulkarni");
            assert.equal(createdUser.user_metadata.phone, "+919876543210");
            assert.equal(db.passwordUpdateCalls, 0);
            assert.equal(db.patients.filter((p) => p.user_id === db.users.find((u) => u.email === "aarav@example.test").user_id).length, 1);
            assert.equal("password" in db.users.find((u) => u.email === "aarav@example.test"), false);
            assert.equal("password" in db.patients[0], false);

            const duplicateAccountRes = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: newJson.appointment.appointment_id,
                    email: "aarav@example.test",
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            assert.equal(duplicateAccountRes.status, 409);
            const duplicateAccountJson = await duplicateAccountRes.json();
            assert.equal("credentials" in duplicateAccountJson, false);
            assert.equal("password" in duplicateAccountJson, false);

            const failedInviteBooking = await fetch(`${base}/api/appointments/public`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    patient_name: "Mira Shah",
                    patient_email: "mira@example.test",
                    patient_phone: "9876543211",
                    department_id: 1,
                    doctor_id: 11,
                    appointment_date: nextMonday,
                    appointment_time: "12:00"
                })
            });
            assert.equal(failedInviteBooking.status, 201);
            const failedInviteAppointment = await failedInviteBooking.json();
            db.inviteFailure = true;
            const failedInviteAccount = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: failedInviteAppointment.appointment.appointment_id,
                    email: "mira@example.test",
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            db.inviteFailure = false;
            assert.equal(failedInviteAccount.status, 502);
            assert.equal(db.authUsers.has("mira@example.test"), false);
            assert.equal(db.users.find((u) => u.email === "mira@example.test").auth_user_id ?? null, null);
            assert.ok(db.appointments.some((a) => a.appointment_id === failedInviteAppointment.appointment.appointment_id));

            const failedLinkBooking = await fetch(`${base}/api/appointments/public`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    patient_name: "Riya Patel",
                    patient_email: "riya@example.test",
                    patient_phone: "9876543212",
                    department_id: 1,
                    doctor_id: 11,
                    appointment_date: nextMonday,
                    appointment_time: "12:30"
                })
            });
            assert.equal(failedLinkBooking.status, 201);
            const failedLinkAppointment = await failedLinkBooking.json();
            db.linkFailure = true;
            const failedLinkAccount = await fetch(`${base}/api/appointments/public/create-account`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: failedLinkAppointment.appointment.appointment_id,
                    email: "riya@example.test",
                    captchaId: "c1",
                    captchaAnswer: "OK"
                })
            });
            db.linkFailure = false;
            assert.equal(failedLinkAccount.status, 500);
            assert.equal(db.authUsers.has("riya@example.test"), false);
            assert.equal(db.users.find((u) => u.email === "riya@example.test").auth_user_id ?? null, null);
            assert.ok(db.appointments.some((a) => a.appointment_id === failedLinkAppointment.appointment.appointment_id));
        } finally {
            await new Promise((r) => server.close(r));
        }
    } finally {
        for (const [k, v] of Object.entries({
            [authCtrlPath]: prev.authCtrl,
            [apptCtrlPath]: prev.apptCtrl,
            [apptRoutesPath]: prev.apptRoutes,
            [authMwPath]: prev.authMw,
            [auditPath]: prev.audit,
            [captchaPath]: prev.captcha,
            [supabaseCfgPath]: prev.supabaseCfg
        })) {
            if (v) require.cache[k] = v;
            else delete require.cache[k];
        }
    }
});

test("staffController creates linked doctors row with doctor_id upon approval/activation and normalizes mobile numbers", async () => {
    const authCtrlPath = require.resolve("../src/controllers/authController");
    const staffCtrlPath = require.resolve("../src/controllers/staffController");
    const auditPath = require.resolve("../src/services/auditLogService");
    const prev = { authCtrl: require.cache[authCtrlPath], staffCtrl: require.cache[staffCtrlPath], audit: require.cache[auditPath] };

    const state = {
        nextDocId: 100,
        users: [{ user_id: 77, full_name: "Dr. New", email: "drnew@cp.test", phone: "9876543210", role: "doctor", status: "pending", department_id: 3 }],
        doctors: []
    };

    const mockClient = {
        from(table) {
            const filters = [];
            let op = "select";
            let payload = null;
            const b = {
                select() { return b; },
                update(v) { op = "update"; payload = v; return b; },
                insert(r) { op = "insert"; payload = Array.isArray(r) ? r[0] : r; return b; },
                eq(c, v) { filters.push((r) => String(r[c]) === String(v)); return b; },
                neq(c, v) { filters.push((r) => String(r[c]) !== String(v)); return b; },
                async maybeSingle() {
                    const list = state[table].filter((r) => filters.every((f) => f(r)));
                    if (op === "update") { list.forEach((r) => Object.assign(r, payload)); return { data: list[0] || null, error: null }; }
                    if (op === "insert") { const row = { ...payload }; if (table === "doctors") row.doctor_id = ++state.nextDocId; state[table].push(row); return { data: row, error: null }; }
                    return { data: list[0] || null, error: null };
                },
                then(resolve, reject) {
                    if (op === "insert") { const row = { ...payload }; if (table === "doctors") row.doctor_id = ++state.nextDocId; state[table].push(row); return Promise.resolve({ data: row, error: null }).then(resolve, reject); }
                    return Promise.resolve({ data: state[table].filter((r) => filters.every((f) => f(r))), error: null }).then(resolve, reject);
                }
            };
            return b;
        }
    };

    try {
        require.cache[authCtrlPath] = { id: authCtrlPath, filename: authCtrlPath, loaded: true, exports: { createServiceClient: () => mockClient } };
        require.cache[auditPath] = { id: auditPath, filename: auditPath, loaded: true, exports: { recordAuditLog: async () => {} } };
        delete require.cache[staffCtrlPath];
        const { reviewRegistration, updateStaff } = require("../src/controllers/staffController");

        const makeRes = () => ({ statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(v) { this.body = v; return this; } });
        const appRes = makeRes();
        await reviewRegistration({
            params: { id: "77" },
            body: { decision: "approve" },
            auth: { role: "administrator", profile: { user_id: 1 } }
        }, appRes);

        assert.equal(appRes.statusCode, 200);
        assert.equal(state.doctors.length, 1);
        assert.equal(state.doctors[0].user_id, 77);
        assert.equal(state.doctors[0].department_id, 3);
        assert.ok(state.doctors[0].doctor_id >= 101);

        const updRes = makeRes();
        await updateStaff({
            params: { id: "77" },
            body: { phone: "098765-43210" },
            auth: { role: "administrator", profile: { user_id: 1 } }
        }, updRes);
        assert.equal(updRes.statusCode, 200);
        assert.equal(state.users[0].phone, "+919876543210");
    } finally {
        for (const [k, v] of Object.entries({ [authCtrlPath]: prev.authCtrl, [staffCtrlPath]: prev.staffCtrl, [auditPath]: prev.audit })) {
            if (v) require.cache[k] = v;
            else delete require.cache[k];
        }
    }
});

test("Frontend confirmation card displays Mobile Number and dashboards display formatted IDs cleanly", () => {
    const publicHtml = fs.readFileSync(path.join(frontendRoot, "public-appointment.html"), "utf8");
    assert.match(publicHtml, /id="publicPatientPhone"[^>]*required/);
    assert.match(publicHtml, /Mobile Number \*/);

    const doctorHtml = fs.readFileSync(path.join(frontendRoot, "dashboards/doctor.html"), "utf8");
    assert.match(doctorHtml, /id="doctorIdDisplay"/);
    assert.match(doctorHtml, /id="doctorIdBadge"/);

    const dashJs = fs.readFileSync(path.join(frontendRoot, "assets/js/dashboard.js"), "utf8");
    assert.match(dashJs, /"PAT"/);
    assert.match(dashJs, /"DOC"/);
    assert.match(dashJs, /"APT"/);
    assert.match(dashJs, /"STF"/);
    assert.match(dashJs, /"INV"/);
    assert.match(dashJs, /"RX"/);
    assert.match(dashJs, /"LAB"/);
    assert.match(dashJs, /"MED"/);

    const apptJs = fs.readFileSync(path.join(frontendRoot, "assets/js/appointments.js"), "utf8");
    assert.match(apptJs, /\["Mobile Number"/);
    assert.match(apptJs, /\$\("postBookingAccountEmail"\)/);
    assert.match(apptJs, /\$\("postBookingGeneratedPassword"\)/);
    assert.match(apptJs, /\$\("copyPostBookingPasswordBtn"\)/);
    assert.doesNotMatch(apptJs, /localStorage\.setItem|sessionStorage\.setItem/);
});
