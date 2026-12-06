const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

const Module = require("node:module");

const { requireBodyObject, isValidId, parseOptionalStrictNumber, isValidCalendarDate, escapeLikePattern } =
    require("../src/utils/validation");

const supabasePath = require.resolve("../src/config/supabase");
const authControllerPath = require.resolve("../src/controllers/authController");
const prevSupabase = require.cache[supabasePath];
const prevAuthCtrl = require.cache[authControllerPath];
const stubMod = new Module(supabasePath);
stubMod.filename = supabasePath;
stubMod.loaded = true;
stubMod.exports = { supabase: { auth: {} } };
require.cache[supabasePath] = stubMod;
delete require.cache[authControllerPath];
const { getProfile } = require("../src/controllers/authController");

test.after(() => {
    if (prevAuthCtrl) require.cache[authControllerPath] = prevAuthCtrl;
    else delete require.cache[authControllerPath];
    if (prevSupabase) require.cache[supabasePath] = prevSupabase;
    else delete require.cache[supabasePath];
});
const { createDepartment } = require("../src/controllers/departmentController");
const { createAppointment, updateAppointment } = require("../src/controllers/appointmentController");
const { createDischarge } = require("../src/controllers/dischargeController");
const { listAuditLogs } = require("../src/controllers/auditLogController");
const { getRevenueTrend } = require("../src/controllers/reportController");
const { createNotification } = require("../src/controllers/notificationController");
const { updatePrescription } = require("../src/controllers/prescriptionController");
const billingController = require("../src/controllers/billingController");
const { assertDepartmentAccess, getDepartmentScope } = require("../src/middleware/departmentScope");

test("validation helpers reject missing body, huge unsafe ints, booleans, blanks, and calendar-invalid dates", () => {
    const res = createResponse();
    assert.equal(requireBodyObject({ body: undefined }, res), null);
    assert.equal(res.statusCode, 400);

    assert.equal(isValidId("9007199254740993"), false);
    assert.equal(isValidId("42"), true);
    assert.equal(parseOptionalStrictNumber(null), null);
    assert.equal(parseOptionalStrictNumber(""), null);
    assert.equal(parseOptionalStrictNumber(false), null);
    assert.equal(parseOptionalStrictNumber("12.5"), 12.5);

    assert.equal(isValidCalendarDate("2026-02-31"), false);
    assert.equal(isValidCalendarDate("2024-02-29"), true);
    assert.equal(escapeLikePattern("Cardio_50%"), "Cardio\\_50\\%");
});

test("departmentScope safely handles blank and non-numeric department IDs", () => {
    assert.deepEqual(getDepartmentScope({ auth: { profile: { department_id: "" } } }), { departmentId: null });
    assert.deepEqual(getDepartmentScope({ auth: { profile: { department_id: "abc" } } }), { departmentId: null });
    assert.equal(
        assertDepartmentAccess({ auth: { role: "department_head", profile: { department_id: 2 } } }, "not-an-id")?.status,
        400
    );
});

test("getProfile forwards department_id when populated on req.auth.profile", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            users: [{ user_id: 7, auth_user_id: "auth-7", full_name: "Head", email: "h@x.test", role: "department_head", status: "active" }]
        }
    });
    const req = {
        supabase,
        auth: {
            userId: "auth-7",
            role: "department_head",
            profile: { user_id: 7, auth_user_id: "auth-7", role: "department_head", department_id: 4 }
        }
    };
    const res = createResponse();
    await getProfile(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.user.department_id, 4);
});

test("department ILIKE check escapes wildcards so % does not trigger false 409", async () => {
    let seenPattern = null;
    const supabase = {
        from() {
            return {
                select() { return this; },
                ilike(_col, pat) { seenPattern = pat; return this; },
                async maybeSingle() { return { data: null, error: null }; },
                insert() { return this; },
                async single() { return { data: { department_id: 99, department_name: "%" }, error: null }; }
            };
        }
    };
    const res = createResponse();
    await createDepartment(createRequest({ role: "admin", body: { department_name: "%", status: "active" }, supabase }), res);
    assert.equal(seenPattern, "\\%");
    assert.equal(res.statusCode, 201);
});

test("appointment creation inherits doctor department_id when omitted and updateAppointment blocks overlaps", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            patients: [{ patient_id: 1, user_id: 10 }],
            doctors: [{ doctor_id: 2, user_id: 20, department_id: 5 }],
            departments: [{ department_id: 5, department_name: "Cardiology" }],
            users: [
                { user_id: 10, full_name: "Patient", email: "p@x.test", phone: "111" },
                { user_id: 20, full_name: "Doctor", email: "d@x.test", phone: "222" }
            ],
            appointments: [
                { appointment_id: 100, patient_id: 1, doctor_id: 2, department_id: 5, appointment_date: "2026-12-10", appointment_time: "10:00", status: "scheduled" },
                { appointment_id: 101, patient_id: 1, doctor_id: 2, department_id: 5, appointment_date: "2026-12-10", appointment_time: "11:00", status: "scheduled" }
            ]
        }
    });

    const createRes = createResponse();
    await createAppointment(
        createRequest({
            role: "admin",
            body: { patient_id: 1, doctor_id: 2, appointment_date: "2026-12-10", appointment_time: "12:00" },
            supabase
        }),
        createRes
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(state.tables.appointments[2].department_id, 5);

    const conflictRes = createResponse();
    await updateAppointment(
        createRequest({
            role: "admin",
            params: { id: "101" },
            body: { appointment_time: "10:00" },
            supabase
        }),
        conflictRes
    );
    assert.equal(conflictRes.statusCode, 409);
});

test("createDischarge synchronizes admission status to discharged", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [{ admission_id: 50, patient_id: 10, doctor_id: 30, bed_id: 2, status: "admitted" }],
            beds: [{ bed_id: 2, status: "occupied" }],
            discharges: []
        }
    });
    const res = createResponse();
    await createDischarge(
        createRequest({ role: "admin", body: { admission_id: 50, discharge_summary: "Recovered" }, supabase }),
        res
    );
    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.beds[0].status, "available");
    assert.equal(state.tables.admissions[0].status, "discharged");
});

test("billing endpoints return 404 instead of 500 on missing records and validate payloads", async () => {
    const { supabase } = createMockSupabase({
        tables: { invoices: [], invoice_items: [], payments: [] }
    });
    const missingInv = createResponse();
    await billingController.getInvoiceById(
        createRequest({ role: "admin", params: { id: "999" }, supabase }),
        missingInv
    );
    assert.equal(missingInv.statusCode, 404);

    const bothLinks = createResponse();
    await billingController.createInvoice(
        createRequest({
            role: "admin",
            body: { patient_id: 1, appointment_id: 2, admission_id: 3, items: [{ item_description: "Test", quantity: 1, unit_price: 10 }] },
            supabase
        }),
        bothLinks
    );
    assert.equal(bothLinks.statusCode, 400);

    const objMethod = createResponse();
    await billingController.createPayment(
        createRequest({
            role: "admin",
            body: { invoice_id: 1, amount: 10, payment_method: { bad: true } },
            supabase
        }),
        objMethod
    );
    assert.equal(objMethod.statusCode, 400);
});

test("audit logs and reports reject calendar-invalid dates with 400", async () => {
    const { supabase } = createMockSupabase();
    const auditRes = createResponse();
    await listAuditLogs(
        createRequest({ role: "admin", query: { start_date: "2026-02-31" }, supabase }),
        auditRes
    );
    assert.equal(auditRes.statusCode, 400);

    const repRes = createResponse();
    await getRevenueTrend(
        createRequest({ role: "admin", query: { start_date: "2026-02-31" }, supabase }),
        repRes
    );
    assert.equal(repRes.statusCode, 400);
});

test("notifications reject invalid roles with 400 and nonexistent explicit user_id with 404", async () => {
    const { supabase } = createMockSupabase({ tables: { users: [], notifications: [] } });
    const badRole = createResponse();
    await createNotification(
        createRequest({ role: "admin", body: { title: "Hi", message: "Msg", role: "nonexistent_role" }, supabase }),
        badRole
    );
    assert.equal(badRole.statusCode, 400);

    const missingUser = createResponse();
    await createNotification(
        createRequest({ role: "admin", body: { title: "Hi", message: "Msg", user_id: 999 }, supabase }),
        missingUser
    );
    assert.equal(missingUser.statusCode, 404);
});

test("updatePrescription restores previous items if replacement insert fails", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            prescriptions: [{ prescription_id: 5, patient_id: 10, doctor_id: 30, notes: "Old" }],
            prescription_items: [{ item_id: 1, prescription_id: 5, medicine_name: "MedA", dosage: "1", frequency: "OD" }]
        },
        insertErrors: { prescription_items: new Error("FK error") }
    });
    const res = createResponse();
    await updatePrescription(
        createRequest({
            role: "admin",
            params: { id: "5" },
            body: { items: [{ medicine_name: "MedB", dosage: "2", frequency: "BD" }] },
            supabase
        }),
        res
    );
    assert.equal(res.statusCode, 500);
    assert.equal(state.tables.prescriptions[0].notes, "Old");
});

test("frontend settings.js handles HTMLCollection table.rows without TypeError", async () => {
    const settingsSrc = fs.readFileSync(
        path.resolve(__dirname, "../../Frontend/assets/js/settings.js"),
        "utf8"
    );
    const makeCell = () => ({ textContent: "", children: [], appendChild() {} });
    const row = { cells: [Object.assign(makeCell(), { textContent: "hospital_name" }), makeCell(), Object.assign(makeCell(), { textContent: '{"v":1}' }), makeCell()] };
    // Simulate real browser HTMLCollection: indexed length/items ONLY, NO .some() or .find() methods
    const htmlCollection = { 0: row, length: 1, [Symbol.iterator]: function* () { yield row; } };
    const tableNode = {
        rows: htmlCollection,
        handlers: {},
        replaceChildren() {},
        insertRow() { return { ...row, insertCell: makeCell }; },
        addEventListener(n, fn) { this.handlers[n] = fn; }
    };
    const elements = new Map([
        ["settingsRows", tableNode],
        ["settingKey", { value: "hospital_name", replaceChildren() {}, appendChild() {} }],
        ["settingValue", { value: '{"v":2}' }],
        ["settingDescription", { value: "Desc" }],
        ["settingsFormFeedback", { textContent: "", className: "" }],
        ["settingsForm", { handlers: {}, addEventListener(n, fn) { this.handlers[n] = fn; }, querySelector() { return { disabled: false, dataset: {}, textContent: "Save" }; } }]
    ]);
    const calls = [];
    const CP = {
        API: { SETTINGS: "/settings" },
        requireLogin: async () => ({ role: "admin" }),
        setLoading() {},
        async get() { return { data: [{ setting_key: "hospital_name", setting_value: { v: 1 }, description: "Old" }] }; },
        async put(url, body) { calls.push({ url, body }); return { success: true }; }
    };
    vm.runInNewContext(settingsSrc, {
        window: { CurePulse: CP, location: { href: "" } },
        document: { getElementById: (id) => elements.get(id) || null, createElement: makeCell },
        console,
        JSON,
        encodeURIComponent
    });
    await elements.get("settingsForm").handlers.submit({ preventDefault() {} });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/settings/hospital_name");
});

test("appointments.html authorizes department_head matching backend and sidebar", () => {
    const html = fs.readFileSync(
        path.resolve(__dirname, "../../Frontend/pages/appointments.html"),
        "utf8"
    );
    assert.match(html, /data-allowed-roles="[^"]*department_head[^"]*"/);
});
