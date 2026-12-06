const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const express = require("express");
const http = require("node:http");

const projectRoot = path.resolve(__dirname, "../..");
const frontendRoot = path.join(projectRoot, "Frontend");

test("index.html and public-appointment.html allow public booking without data-protected or login redirects", () => {
    const indexHtml = fs.readFileSync(path.join(frontendRoot, "index.html"), "utf8");
    const publicHtml = fs.readFileSync(path.join(frontendRoot, "public-appointment.html"), "utf8");

    assert.match(indexHtml, /href="public-appointment\.html"[^>]*>\s*Book Appointment\s*<\/a>/);
    assert.match(indexHtml, /href="public-appointment\.html"[^>]*>\s*Book an Appointment/);
    assert.doesNotMatch(publicHtml, /data-protected="true"/);
    assert.doesNotMatch(publicHtml, /data-allowed-roles/);
    assert.match(publicHtml, /id="publicAppointmentForm"/);
    assert.match(publicHtml, /id="publicPatientName"/);
    assert.match(publicHtml, /id="publicPatientEmail"/);
    assert.match(publicHtml, /id="publicPatientPhone"/);
    assert.match(publicHtml, /id="appointmentDepartment"/);
    assert.match(publicHtml, /id="appointmentDoctor"/);
    assert.match(publicHtml, /id="appointmentDate"/);
    assert.match(publicHtml, /id="appointmentTime"/);
});

test("public-appointment frontend works without redirects for logged-out visitor, logged-in patient, and logged-in admin", async () => {
    class MemoryStorage {
        constructor() { this.map = new Map(); }
        getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
        setItem(k, v) { this.map.set(k, String(v)); }
        removeItem(k) { this.map.delete(k); }
    }

    const runPublicPage = async (storedSession = null) => {
        const makeEl = (extra = {}) => ({
            value: "",
            hidden: false,
            disabled: false,
            textContent: "",
            className: "",
            min: "",
            children: [],
            dataset: {},
            style: {},
            handlers: {},
            setAttribute() {},
            removeAttribute() {},
            remove() {},
            appendChild(child) { this.children.push(child); },
            append(...nodes) { this.children.push(...nodes); },
            querySelectorAll() { return []; },
            replaceChildren() { this.children = []; },
            addEventListener(n, fn) { this.handlers[n] = fn; },
            reset() { this.wasReset = true; },
            ...extra
        });

        const formHandlers = {};
        const submitBtn = makeEl({ textContent: "Book Appointment" });
        const publicForm = makeEl({
            handlers: formHandlers,
            querySelector: (sel) => (sel === '[type="submit"]' ? submitBtn : null),
            addEventListener: (n, fn) => { formHandlers[n] = fn; }
        });
        const elements = {
            publicAppointmentForm: publicForm,
            publicPatientName: makeEl(),
            publicPatientEmail: makeEl(),
            publicPatientPhone: makeEl(),
            appointmentDepartment: makeEl(),
            appointmentDoctor: makeEl(),
            appointmentDate: makeEl(),
            appointmentTime: makeEl(),
            appointmentReason: makeEl(),
            appointmentMessage: makeEl({ hidden: true }),
            appointmentSlotGrid: makeEl(),
            publicDateStrip: makeEl(),
            dateHorizonNote: makeEl(),
            bookingConfirmationPanel: makeEl({ hidden: true }),
            confirmedAppointmentDetails: makeEl(),
            postBookingAccountSection: makeEl({ hidden: true }),
            postBookingName: makeEl(),
            postBookingEmail: makeEl(),
            postBookingPassword: makeEl(),
            postBookingConfirmPassword: makeEl(),
            postBookingTerms: makeEl({ checked: false }),
            postBookingAccountMessage: makeEl({ hidden: true })
        };

        const localStorage = new MemoryStorage();
        const sessionStorage = new MemoryStorage();
        if (storedSession) {
            sessionStorage.setItem("curepulse_token", storedSession.token);
            sessionStorage.setItem("curepulse_user", JSON.stringify(storedSession.user));
        }

        const windowListeners = {};
        const window = {
            location: {
                hostname: "127.0.0.1",
                origin: "http://127.0.0.1:5500",
                pathname: "/public-appointment.html",
                href: "http://127.0.0.1:5500/public-appointment.html",
                replace(url) { this.href = url; }
            },
            addEventListener: (name, fn) => { windowListeners[name] = fn; }
        };
        const document = {
            readyState: "complete",
            body: { dataset: { publicPage: "public-appointment" }, style: {}, appendChild() {} },
            addEventListener() {},
            getElementById: (id) => elements[id] || null,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: () => makeEl()
        };

        const fetchCalls = [];
        const context = {
            window,
            document,
            localStorage,
            sessionStorage,
            console,
            AbortController,
            URLSearchParams,
            setTimeout,
            clearTimeout,
            FormData: class FakeFormData {
                entries() {
                    return [
                        ["patient_name", elements.publicPatientName.value],
                        ["patient_email", elements.publicPatientEmail.value],
                        ["patient_phone", elements.publicPatientPhone.value],
                        ["department_id", elements.appointmentDepartment.value],
                        ["doctor_id", elements.appointmentDoctor.value],
                        ["appointment_date", elements.appointmentDate.value],
                        ["appointment_time", elements.appointmentTime.value],
                        ["reason", elements.appointmentReason.value]
                    ];
                }
            },
            fetch: async (url, opts) => {
                fetchCalls.push({ url, opts });
                if (url.endsWith("/appointments/public/options")) {
                    return {
                        status: 200,
                        ok: true,
                        headers: { get: () => "application/json" },
                        json: async () => ({
                            success: true,
                            departments: [{ department_id: 2, department_name: "Cardiology" }],
                            doctors: [{ doctor_id: 10, department_id: 2, full_name: "Dr. Heart", specialization: "Cardiology" }]
                        })
                    };
                }
                if (url.includes("/appointments/public/slots")) {
                    return {
                        status: 200,
                        ok: true,
                        headers: { get: () => "application/json" },
                        json: async () => ({
                            success: true,
                            isDayAvailable: true,
                            slots: [
                                { time: "09:00", label: "09:00 AM", status: "Booked" },
                                { time: "10:00", label: "10:00 AM", status: "Available" }
                            ]
                        })
                    };
                }
                if (url.endsWith("/appointments/public")) {
                    return {
                        status: 201,
                        ok: true,
                        headers: { get: () => "application/json" },
                        json: async () => ({
                            success: true,
                            canCreateAccount: true,
                            message: "Appointment request submitted successfully.",
                            appointment: {
                                appointment_id: 55,
                                patient_name: "Guest Visitor",
                                patient_email: "guest@example.test",
                                doctor_name: "Dr. Heart",
                                department_name: "Cardiology",
                                appointment_date: "2027-01-15",
                                appointment_time: "10:00",
                                status: "scheduled"
                            }
                        })
                    };
                }
                throw new Error(`Unexpected URL: ${url}`);
            }
        };

        for (const f of ["config.js", "app.js", "auth.js", "appointments.js"]) {
            vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js", f), "utf8"), context, { filename: f });
        }
        await new Promise((r) => setTimeout(r, 20));
        windowListeners.pageshow?.({ persisted: false });

        assert.equal(window.location.href, "http://127.0.0.1:5500/public-appointment.html");
        assert.equal(elements.appointmentDepartment.children.length, 2);
        assert.equal(elements.appointmentDoctor.children.length, 2);

        return { window, elements, formHandlers, fetchCalls };
    };

    // 1. Logged-out visitor opens & submits without login redirect
    const guest = await runPublicPage(null);
    guest.elements.publicPatientName.value = "Guest Visitor";
    guest.elements.publicPatientEmail.value = "guest@example.test";
    guest.elements.publicPatientPhone.value = "+919876543210";
    guest.elements.appointmentDepartment.value = "2";
    guest.elements.appointmentDoctor.value = "10";
    guest.elements.appointmentDate.value = "2027-01-15";
    guest.elements.appointmentTime.value = "10:00";
    await guest.formHandlers.submit({ preventDefault() {} });
    const postCall = guest.fetchCalls.find((c) => c.url.endsWith("/appointments/public"));
    assert.ok(postCall);
    assert.equal(postCall.opts.headers.Authorization, undefined);
    assert.equal(guest.elements.bookingConfirmationPanel.hidden, false);
    assert.equal(guest.elements.postBookingAccountSection.hidden, false);
    assert.equal(guest.elements.postBookingEmail.value, "guest@example.test");
    assert.ok(guest.elements.confirmedAppointmentDetails.children.some((node) => /#55/.test(node.textContent || "")));

    // 2. Logged-in patient opens with prefilled contact fields and no redirect
    const patient = await runPublicPage({
        token: "patient-jwt",
        user: { role: "patient", full_name: "Pat One", email: "pat@example.test", phone: "9876543211" }
    });
    assert.equal(patient.elements.publicPatientName.value, "Pat One");
    assert.equal(patient.elements.publicPatientEmail.value, "pat@example.test");

    // 3. Logged-in admin opens without being forced back to dashboards/admin.html
    const admin = await runPublicPage({
        token: "admin-jwt",
        user: { role: "administrator", full_name: "Admin User", email: "admin@example.test" }
    });
    assert.equal(admin.window.location.href, "http://127.0.0.1:5500/public-appointment.html");

    // 4. Backend 503 failure surfaces exact error message and updates dateHorizonNote instead of hanging on "Loading..."
    const failElements = {
        publicAppointmentForm: { addEventListener() {}, querySelector: () => null },
        appointmentDepartment: { replaceChildren() {}, appendChild() {}, addEventListener() {}, value: "", children: [] },
        appointmentDoctor: { replaceChildren() {}, appendChild() {}, addEventListener() {}, value: "", children: [] },
        appointmentDate: { min: "", value: "", addEventListener() {} },
        appointmentMessage: { hidden: true, textContent: "", className: "" },
        dateHorizonNote: { textContent: "Loading bookable date range..." }
    };
    const failContext = {
        window: { location: { hostname: "127.0.0.1", origin: "http://127.0.0.1:5500", pathname: "/public-appointment.html" } },
        document: {
            readyState: "complete",
            body: { dataset: { publicPage: "public-appointment" }, style: {}, appendChild() {} },
            addEventListener() {},
            getElementById: (id) => failElements[id] || null,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: () => ({ value: "", textContent: "" })
        },
        localStorage: new MemoryStorage(),
        sessionStorage: new MemoryStorage(),
        console,
        AbortController,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        fetch: async () => ({
            status: 503,
            ok: false,
            headers: { get: () => "application/json" },
            json: async () => ({ success: false, message: "Appointment options are temporarily unavailable." })
        })
    };
    for (const f of ["config.js", "app.js", "auth.js", "appointments.js"]) {
        vm.runInNewContext(fs.readFileSync(path.join(frontendRoot, "assets/js", f), "utf8"), failContext, { filename: f });
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(failElements.appointmentMessage.hidden, false);
    assert.equal(failElements.appointmentMessage.textContent, "Appointment options are temporarily unavailable.");
    assert.equal(failElements.dateHorizonNote.textContent, "Bookable date range is currently unavailable.");
});

test("backend /api/appointments/public routes allow unauthenticated booking while protected appointment routes remain locked", async () => {
    const authCtrlPath = require.resolve("../src/controllers/authController");
    const apptCtrlPath = require.resolve("../src/controllers/appointmentController");
    const apptRoutesPath = require.resolve("../src/routes/appointmentRoutes");
    const authMwPath = require.resolve("../src/middleware/authMiddleware");
    const auditPath = require.resolve("../src/services/auditLogService");
    const prev = {
        authCtrl: require.cache[authCtrlPath],
        apptCtrl: require.cache[apptCtrlPath],
        apptRoutes: require.cache[apptRoutesPath],
        authMw: require.cache[authMwPath],
        audit: require.cache[auditPath]
    };

    const db = {
        nextId: 100,
        users: [
            { user_id: 5, full_name: "Dr. Heart", email: "dr@hospital.test", role: "doctor", status: "active" },
            { user_id: 6, full_name: "Dr. Inactive", email: "dr.inactive@hospital.test", role: "doctor", status: "inactive" }
        ],
        patients: [],
        doctors: [
            { doctor_id: 10, user_id: 5, department_id: 2, specialization: "Cardiology" },
            { doctor_id: 11, user_id: 6, department_id: 2, specialization: "Cardiology" },
            { doctor_id: 12, user_id: 5, department_id: 3, specialization: "Archived Unit" }
        ],
        departments: [
            { department_id: 2, department_name: "Cardiology", status: "active" },
            { department_id: 3, department_name: "Archived", status: "inactive" }
        ],
        appointments: [],
        hospital_settings: [],
        doctor_schedules: [],
        contact_messages: []
    };

    const makeMockDb = () => ({
        from(table) {
            const filters = [];
            let op = "select";
            let payload = null;
            const builder = {
                select() { return builder; },
                insert(rows) { op = "insert"; payload = Array.isArray(rows) ? rows[0] : rows; return builder; },
                delete() { op = "delete"; return builder; },
                eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return builder; },
                in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return builder; },
                order() { return builder; },
                async maybeSingle() {
                    const list = db[table].filter((r) => filters.every((f) => f(r)));
                    return { data: list[0] || null, error: null };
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
                            if (dup) {
                                return { data: null, error: { code: "23505", message: "duplicate slot" } };
                            }
                            row.appointment_id = ++db.nextId;
                        }
                        if (table === "contact_messages") row.message_id = ++db.nextId;
                        db[table].push(row);
                        return { data: row, error: null };
                    }
                    return builder.maybeSingle();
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
            return builder;
        }
    });

    const m1 = new Module(authCtrlPath);
    m1.filename = authCtrlPath;
    m1.loaded = true;
    m1.exports = { createServiceClient: () => makeMockDb() };
    require.cache[authCtrlPath] = m1;

    const m2 = new Module(auditPath);
    m2.filename = auditPath;
    m2.loaded = true;
    m2.exports = { recordAuditLog: async () => {} };
    require.cache[auditPath] = m2;

    const m3 = new Module(authMwPath);
    m3.filename = authMwPath;
    m3.loaded = true;
    m3.exports = (req, res, next) => {
        if (!req.headers.authorization) {
            return res.status(401).json({ success: false, message: "Authorization token is missing." });
        }
        return next();
    };
    require.cache[authMwPath] = m3;

    delete require.cache[apptCtrlPath];
    delete require.cache[apptRoutesPath];
    const appointmentRoutes = require("../src/routes/appointmentRoutes");
    const publicRoutes = require("../src/routes/publicRoutes");

    const app = express();
    app.use(express.json());
    app.use("/api/appointments", appointmentRoutes);
    app.use("/api/public", publicRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
        const optsRes = await fetch(`${base}/api/appointments/public/options`);
        assert.equal(optsRes.status, 200);
        const optsJson = await optsRes.json();
        assert.equal(optsJson.departments.length, 1);
        assert.equal(optsJson.departments[0].department_name, "Cardiology");
        assert.equal(optsJson.doctors.length, 1);
        assert.equal(optsJson.doctors[0].full_name, "Dr. Heart");
        assert.ok(Array.isArray(optsJson.availableDates) && optsJson.availableDates.length > 0);
        const openDay = optsJson.availableDates.find((d) => d.available && !d.isToday)?.date || optsJson.availableDates[0].date;

        // Slots endpoint shows 11:00 as Available before booking
        const slotsBefore = await fetch(`${base}/api/appointments/public/slots?doctor_id=10&date=${encodeURIComponent(openDay)}`);
        assert.equal(slotsBefore.status, 200);
        const slotsBeforeJson = await slotsBefore.json();
        assert.equal(slotsBeforeJson.slots.find((s) => s.time === "11:00")?.status, "Available");

        // Protected endpoint still rejects unauthenticated users
        const privRes = await fetch(`${base}/api/appointments`);
        assert.equal(privRes.status, 401);

        // Public booking succeeds without auth
        const bookRes = await fetch(`${base}/api/appointments/public`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                patient_name: "Walk In Patient",
                patient_email: "walkin@example.test",
                patient_phone: "+919876543210",
                department_id: 2,
                doctor_id: 10,
                appointment_date: openDay,
                appointment_time: "11:00",
                reason: "Routine checkup"
            })
        });
        assert.equal(bookRes.status, 201);
        const bookJson = await bookRes.json();
        assert.equal(bookJson.appointment.status, "scheduled");
        assert.equal(bookJson.canCreateAccount, true);
        assert.equal(db.appointments.length, 1);

        // Slots endpoint reflects 11:00 as Booked immediately after booking
        const slotsAfter = await fetch(`${base}/api/appointments/public/slots?doctor_id=10&date=${encodeURIComponent(openDay)}`);
        assert.equal(slotsAfter.status, 200);
        const slotsAfterJson = await slotsAfter.json();
        assert.equal(slotsAfterJson.slots.find((s) => s.time === "11:00")?.status, "Booked");

        // Overlapping public booking rejects with 409
        const conflictRes = await fetch(`${base}/api/appointments/public`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                patient_name: "Second Visitor",
                patient_email: "second@example.test",
                patient_phone: "+919876543219",
                department_id: 2,
                doctor_id: 10,
                appointment_date: openDay,
                appointment_time: "11:00"
            })
        });
        assert.equal(conflictRes.status, 409);

        // Staff email collision rejects cleanly without leaking data
        const staffRes = await fetch(`${base}/api/appointments/public`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                patient_name: "Doctor Self",
                patient_email: "dr@hospital.test",
                patient_phone: "+919876543210",
                doctor_id: 10,
                appointment_date: openDay,
                appointment_time: "12:00"
            })
        });
        assert.equal(staffRes.status, 409);

        // Public contact form validates and persists message cleanly
        const contactBad = await fetch(`${base}/api/public/contact`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ full_name: "A", email: "bad", subject: "Hi", message: "short" })
        });
        assert.equal(contactBad.status, 400);

        const contactOk = await fetch(`${base}/api/public/contact`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                full_name: "Patient Inquiry",
                email: "inquiry@example.test",
                phone: "9876543210",
                subject: "OPD Timings",
                message: "Could you confirm cardiology OPD visiting hours for Saturday?"
            })
        });
        assert.equal(contactOk.status, 201);
        assert.equal(db.contact_messages.length, 1);
    } finally {
        await new Promise((r) => server.close(r));
        for (const [k, v] of [[authCtrlPath, prev.authCtrl], [apptCtrlPath, prev.apptCtrl], [apptRoutesPath, prev.apptRoutes], [authMwPath, prev.authMw], [auditPath, prev.audit]]) {
            if (v) require.cache[k] = v;
            else delete require.cache[k];
        }
    }
});

test("202612040001 public appointment migration keeps BEGIN before guard and keeps RLS enabled", () => {
    const sql = fs.readFileSync(path.join(projectRoot, "supabase/migrations/202612040001_public_appointment_booking_review_only.sql"), "utf8");
    const rb = fs.readFileSync(path.join(projectRoot, "supabase/rollback/202612040001_public_appointment_booking_rollback.sql"), "utf8");
    assert.equal(sql.search(/^\s*BEGIN;\s*$/m) < sql.indexOf("current_setting('curepulse.allow_public_appointment_migration'"), true);
    assert.doesNotMatch(sql, /DISABLE ROW LEVEL SECURITY/i);
    assert.match(sql, /REVOKE ALL ON TABLE public\.departments, public\.doctors, public\.appointments FROM PUBLIC, anon/);
    assert.equal(rb.search(/^\s*BEGIN;\s*$/m) < rb.indexOf("current_setting('curepulse.allow_public_appointment_migration'"), true);
});
