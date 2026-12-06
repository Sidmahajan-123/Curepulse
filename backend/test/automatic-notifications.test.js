const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const {
    emitNotification,
    emitNotificationsBatch,
    emitRoleNotifications,
    resolvePatientUserId,
    resolveDoctorUserId
} = require("../src/controllers/notificationController");

function createInMemoryNotificationDb() {
    let nextNotifId = 1;
    const state = {
        users: [
            { user_id: 1, full_name: "Admin User", role: "administrator", status: "active", department_id: null },
            { user_id: 2, full_name: "Doc User", role: "doctor", status: "active", department_id: 10 },
            { user_id: 3, full_name: "Pat User", role: "patient", status: "active", department_id: null },
            { user_id: 4, full_name: "Pharm User", role: "pharmacist", status: "active", department_id: null },
            { user_id: 5, full_name: "Billing User", role: "billing_staff", status: "active", department_id: null },
            { user_id: 6, full_name: "Recep User", role: "receptionist", status: "active", department_id: null },
            { user_id: 7, full_name: "Pending Staff", role: "doctor", status: "pending", department_id: 10 }
        ],
        patients: [{ patient_id: 11, user_id: 3 }],
        doctors: [{ doctor_id: 21, user_id: 2, department_id: 10 }],
        notifications: []
    };

    const db = {
        state,
        from(table) {
            const filters = [];
            let op = "select";
            let payload = null;
            const b = {
                select() { return b; },
                insert(rows) { op = "insert"; payload = Array.isArray(rows) ? rows[0] : rows; return b; },
                update(vals) { op = "update"; payload = vals; return b; },
                eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return b; },
                in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return b; },
                order() { return b; },
                limit() { return b; },
                async maybeSingle() {
                    if (op === "update") {
                        const list = state[table].filter((r) => filters.every((f) => f(r)));
                        list.forEach((r) => Object.assign(r, payload));
                        return { data: list[0] || null, error: null };
                    }
                    const list = state[table].filter((r) => filters.every((f) => f(r)));
                    return { data: list[0] || null, error: null };
                },
                then(resolve, reject) {
                    if (op === "insert") {
                        const row = { notification_id: nextNotifId++, created_at: new Date().toISOString(), ...payload };
                        state[table].push(row);
                        return Promise.resolve({ data: [row], error: null }).then(resolve, reject);
                    }
                    const list = state[table].filter((r) => filters.every((f) => f(r)));
                    return Promise.resolve({ data: list, error: null }).then(resolve, reject);
                }
            };
            return b;
        }
    };
    return db;
}

test("emitNotification and emitNotificationsBatch deduplicate identical unread messages and isolate recipients", async () => {
    const db = createInMemoryNotificationDb();
    const ok1 = await emitNotification({ userId: 3, title: "Appointment Booked", message: "APT-55 confirmed", type: "appointment", client: db });
    const dup = await emitNotification({ userId: 3, title: "Appointment Booked", message: "APT-55 confirmed", type: "appointment", client: db });
    assert.equal(ok1, true);
    assert.equal(dup, false);
    assert.equal(db.state.notifications.length, 1);

    const added = await emitNotificationsBatch({ userIds: [3, 2, 2, null], title: "Lab Released", message: "LAB-9 ready", type: "laboratory", client: db });
    assert.equal(added, 2);
    assert.equal(db.state.notifications.filter((n) => n.user_id === 2).length, 1);
    assert.equal(db.state.notifications.filter((n) => n.user_id === 5).length, 0);
});

test("emitRoleNotifications skips pending/inactive staff and resolves linked patient/doctor user IDs", async () => {
    const db = createInMemoryNotificationDb();
    assert.equal(await resolvePatientUserId(11, db), 3);
    assert.equal(await resolveDoctorUserId(21, db), 2);
    assert.equal(await resolvePatientUserId(999, db), null);

    const count = await emitRoleNotifications({
        roles: ["pharmacist", "administrator", "doctor"],
        excludeUserIds: [1],
        title: "Low Medicine Stock Alert",
        message: "Paracetamol low",
        type: "pharmacy",
        client: db
    });
    // User 2 (active doctor) + User 4 (active pharmacist); excludes User 1 and skips pending User 7
    assert.equal(count, 2);
    assert.equal(db.state.notifications.some((n) => n.user_id === 7), false);
    assert.equal(db.state.notifications.some((n) => n.user_id === 1), false);
});

test("laboratoryController emits release notifications to patient and doctor only when report status transitions to released/completed", async () => {
    const notifPath = require.resolve("../src/controllers/notificationController");
    const labPath = require.resolve("../src/controllers/laboratoryController");
    const auditPath = require.resolve("../src/services/auditLogService");

    const prev = { notif: require.cache[notifPath], lab: require.cache[labPath], audit: require.cache[auditPath] };
    const sent = [];

    try {
        require.cache[auditPath] = { id: auditPath, filename: auditPath, loaded: true, exports: { recordAuditLog: async () => {} } };
        require.cache[notifPath] = {
            id: notifPath,
            filename: notifPath,
            loaded: true,
            exports: {
                emitNotification: async (args) => { sent.push(args); return true; },
                resolvePatientUserId: async (id) => (id === 7 ? 103 : null),
                resolveDoctorUserId: async (id) => (id === 31 ? 202 : null)
            }
        };
        delete require.cache[labPath];
        const { createLabReport, updateLabReport } = require("../src/controllers/laboratoryController");

        const reports = [{ report_id: 1, patient_id: 7, doctor_id: 31, test_id: 2, report_status: "pending", result: null }];
        const fakeReqSupabase = {
            from() {
                const filters = [];
                let op = "select";
                let payload = null;
                const b = {
                    select() { return b; },
                    insert(rows) { op = "insert"; payload = Array.isArray(rows) ? rows[0] : rows; return b; },
                    update(vals) { op = "update"; payload = vals; return b; },
                    eq(c, v) { filters.push((r) => String(r[c]) === String(v)); return b; },
                    async maybeSingle() {
                        const list = reports.filter((r) => filters.every((f) => f(r)));
                        if (op === "update") { list.forEach((r) => Object.assign(r, payload)); return { data: list[0] ? { ...list[0] } : null, error: null }; }
                        return { data: list[0] ? { ...list[0] } : null, error: null };
                    },
                    async single() {
                        if (op === "insert") { const row = { report_id: reports.length + 1, ...payload }; reports.push(row); return { data: row, error: null }; }
                        return b.maybeSingle();
                    }
                };
                return b;
            }
        };
        const makeRes = () => ({ statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(v) { this.body = v; return this; } });

        // Creating a pending report should NOT notify release yet
        const pendingRes = makeRes();
        await createLabReport({ body: { patient_id: 7, test_id: 2, doctor_id: 31, report_status: "pending" }, auth: { profile: { user_id: 8 } }, supabase: fakeReqSupabase }, pendingRes);
        assert.equal(pendingRes.statusCode, 201);
        assert.equal(sent.length, 0);

        // Updating to completed/released notifies BOTH patient (103) and doctor (202)
        const relRes = makeRes();
        await updateLabReport({ params: { id: "2" }, body: { result: "Normal CBC", report_status: "completed" }, auth: { profile: { user_id: 8 } }, supabase: fakeReqSupabase }, relRes);
        assert.equal(relRes.statusCode, 200);
        assert.equal(sent.length, 2);
        assert.deepEqual(sent.map((n) => n.userId).sort(), [103, 202]);
        assert.ok(sent.every((n) => n.type === "laboratory"));
    } finally {
        for (const [k, v] of Object.entries({ [notifPath]: prev.notif, [labPath]: prev.lab, [auditPath]: prev.audit })) {
            if (v) require.cache[k] = v;
            else delete require.cache[k];
        }
    }
});

test("Notification triggers remain non-blocking when notification delivery throws or fails", async () => {
    const db = {
        from() {
            throw new Error("Simulated notification outage");
        }
    };
    const res = await emitNotification({ userId: 3, title: "Safe", message: "Should not throw", type: "general", client: db });
    assert.equal(res, false);
    const roleRes = await emitRoleNotifications({ roles: ["pharmacist"], title: "Safe", message: "Should not throw", type: "pharmacy", client: db });
    assert.equal(roleRes, 0);
});
