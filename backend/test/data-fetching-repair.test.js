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

const { getAdmissions, getAdmissionById } = require("../src/controllers/admissionController");
const { createPrescription, listPrescriptions, updatePrescription } = require("../src/controllers/prescriptionController");
const { getAllLabReports } = require("../src/controllers/laboratoryController");
const { createBatch, stockIn, adjustStock, listMovements } = require("../src/controllers/inventoryController");
const { getMyPatientProfile } = require("../src/controllers/patientController");
const { getAllBeds } = require("../src/controllers/wardController");
const authorizeRoles = require("../src/middleware/authorizeRoles");
const { recordAuditLog } = require("../src/services/auditLogService");
const { listAuditLogs } = require("../src/controllers/auditLogController");
const { classifyResult } = require("../scripts/db-diagnostic");

test("GET /api/admissions and /api/admissions/:id succeed when req.body is undefined (Express 5 GET)", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            admissions: [{ admission_id: 1, patient_id: 10, doctor_id: 30, bed_id: 5, status: "admitted" }]
        }
    });

    const listReq = createRequest({ role: "admin", profile: { user_id: 1 }, supabase });
    listReq.body = undefined;
    const listRes = createResponse();
    await getAdmissions(listReq, listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.length, 1);

    const detailReq = createRequest({ role: "admin", params: { id: "1" }, profile: { user_id: 1 }, supabase });
    detailReq.body = undefined;
    const detailRes = createResponse();
    await getAdmissionById(detailReq, detailRes);
    assert.equal(detailRes.statusCode, 200);
    assert.equal(detailRes.body.data.admission_id, 1);
});

test("GET /api/wards/beds returns the bulk bed list for dashboard summaries", async () => {
    const sourceBeds = [
        { bed_id: 1, ward_id: 2, status: "available", patient_id: null },
        { bed_id: 2, ward_id: 2, status: "occupied", patient_id: 12 }
    ];
    let selectedColumns = null;
    const query = {
        select(columns) { selectedColumns = columns; return this; },
        order() { return this; },
        then(resolve, reject) {
            const data = sourceBeds.map(({ bed_id, status }) => ({ bed_id, status }));
            return Promise.resolve({ data, error: null }).then(resolve, reject);
        }
    };
    const supabase = { from: (table) => {
        assert.equal(table, "beds");
        return query;
    }};
    const res = createResponse();

    await getAllBeds(createRequest({ role: "admin", profile: { user_id: 1 }, supabase }), res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.count, 2);
    assert.deepEqual(res.body.data.map((bed) => bed.bed_id), [1, 2]);
    assert.equal(selectedColumns, "bed_id, status");
    assert.equal("patient_id" in res.body.data[1], false);
});

test("GET /api/wards/beds requires authentication and only allows receptionist or admin", async () => {
    const source = fs.readFileSync(path.resolve(__dirname, "../src/routes/wardRoutes.js"), "utf8");
    const authenticationPosition = source.indexOf("router.use(authMiddleware)");
    const bedsRoutePosition = source.indexOf('router.get("/beds", authorizeRoles("receptionist", "admin"), getAllBeds)');
    assert.ok(authenticationPosition >= 0);
    assert.ok(bedsRoutePosition > authenticationPosition);

    const authorize = authorizeRoles("receptionist", "admin");
    for (const role of ["admin", "receptionist"]) {
        const req = { auth: { profile: { role } } };
        const res = createResponse();
        let nextCalled = false;
        authorize(req, res, () => { nextCalled = true; });
        assert.equal(nextCalled, true, role);
        assert.equal(res.statusCode, null, role);
    }

    for (const role of ["patient", "doctor"]) {
        const req = { auth: { profile: { role } } };
        const res = createResponse();
        let nextCalled = false;
        authorize(req, res, () => { nextCalled = true; });
        assert.equal(nextCalled, false, role);
        assert.equal(res.statusCode, 403, role);
    }
});

test("createPrescription writes live instructions and quantity=1 and serializes notes/created_at", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            doctors: [{ doctor_id: 30, user_id: 20 }],
            patients: [{ patient_id: 10, user_id: 40 }],
            medicines: [{ medicine_id: 7, medicine_name: "Amoxicillin" }],
            prescriptions: [],
            prescription_items: []
        }
    });

    const res = createResponse();
    await createPrescription(
        createRequest({
            role: "doctor",
            profile: { user_id: 20 },
            body: {
                patient_id: 10,
                notes: "After meals",
                items: [{ medicine_name: "Amoxicillin", dosage: "500mg", frequency: "BD" }]
            },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.prescriptions[0].instructions, "After meals");
    assert.equal(state.tables.prescription_items[0].quantity, 1);
    assert.equal(state.tables.prescription_items[0].medicine_id, 7);
    assert.equal(res.body.data.notes, "After meals");
    assert.equal(res.body.data.instructions, "After meals");

    const listRes = createResponse();
    await listPrescriptions(createRequest({ role: "admin", profile: { user_id: 1 }, supabase }), listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data[0].notes, "After meals");
});

test("updatePrescription restores previous items stripping prescription_item_id when replacement fails", async () => {
    let insertCalls = 0;
    const restoredPayloads = [];
    const supabase = {
        from(table) {
            return {
                _op: "select",
                _data: null,
                select() { return this; },
                eq() { return this; },
                ilike() { return this; },
                limit() { return this; },
                update() { this._op = "update"; return this; },
                delete() { this._op = "delete"; return this; },
                insert(rows) {
                    this._op = "insert";
                    this._data = rows;
                    return this;
                },
                async maybeSingle() {
                    if (table === "prescriptions") {
                        return { data: { prescription_id: 5, patient_id: 10, doctor_id: 30, instructions: "Old" }, error: null };
                    }
                    return { data: null, error: null };
                },
                then(resolve) {
                    if (table === "prescription_items" && this._op === "select") {
                        return resolve({
                            data: [{ prescription_item_id: 99, prescription_id: 5, medicine_id: 2, dosage: "1", frequency: "OD", quantity: 1 }],
                            error: null
                        });
                    }
                    if (table === "prescription_items" && this._op === "insert") {
                        insertCalls += 1;
                        if (insertCalls === 1) {
                            return resolve({ data: null, error: new Error("insert failed") });
                        }
                        restoredPayloads.push(...this._data);
                        return resolve({ data: this._data, error: null });
                    }
                    return resolve({ data: [], error: null });
                }
            };
        }
    };

    const res = createResponse();
    await updatePrescription(
        createRequest({
            role: "admin",
            params: { id: "5" },
            body: { items: [{ medicine_id: 3, dosage: "2", frequency: "BD" }] },
            supabase
        }),
        res
    );
    assert.equal(res.statusCode, 500);
    assert.equal(restoredPayloads.length, 1);
    assert.equal(restoredPayloads[0].prescription_item_id, undefined);
    assert.equal(restoredPayloads[0].medicine_id, 2);
});

test("auditLogService and auditLogController fall back to live table_name/record_id/new_values columns", async () => {
    const inserted = [];
    const serviceSupabase = {
        from() {
            return {
                async insert(row) {
                    if (Object.prototype.hasOwnProperty.call(row, "resource")) {
                        return { error: { code: "PGRST204", message: "column resource not found" } };
                    }
                    inserted.push(row);
                    return { error: null };
                }
            };
        }
    };

    const ok = await recordAuditLog({
        supabase: serviceSupabase,
        userId: 4,
        actorRole: "admin",
        action: "PATIENT_UPDATED",
        resource: "patients",
        resourceId: 12,
        metadata: { token: "secret", field: "address" }
    });
    assert.equal(ok, true);
    assert.equal(inserted[0].table_name, "patients");
    assert.equal(inserted[0].record_id, 12);
    assert.equal(inserted[0].new_values.token, "[REDACTED]");

    let triedTableName = false;
    const readSupabase = {
        from() {
            const q = {
                _col: null,
                select() { return this; },
                eq(c) { this._col = c; return this; },
                gte() { return this; },
                lte() { return this; },
                or() { return this; },
                order() { return this; },
                range() { return this; },
                then(resolve) {
                    if (this._col === "resource") {
                        return resolve({ data: null, error: { code: "42703", message: "column resource does not exist" }, count: null });
                    }
                    triedTableName = true;
                    return resolve({
                        data: [{ log_id: 1, user_id: 4, action: "PATIENT_UPDATED", table_name: "patients", record_id: 12, new_values: { field: "address" }, created_at: "2026-11-29T10:00:00Z" }],
                        error: null,
                        count: 1
                    });
                }
            };
            return q;
        }
    };
    const req = createRequest({ role: "admin", query: { resource: "patients" }, supabase: readSupabase });
    const res = createResponse();
    await listAuditLogs(req, res);
    assert.equal(triedTableName, true);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data[0].resource, "patients");
    assert.equal(res.body.data[0].resource_id, "12");
    assert.equal(res.body.data[0].metadata.field, "address");
});

test("laboratoryController enriches test_name and normalizes live test_date/report_status/result/remarks", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            lab_reports: [
                { report_id: 11, patient_id: 5, test_id: 3, test_date: "2026-11-28T09:00:00Z", result: "Normal", remarks: "Clear", report_status: "completed" }
            ],
            lab_tests: [
                { test_id: 3, test_name: "Complete Blood Count" }
            ]
        }
    });

    const res = createResponse();
    await getAllLabReports(createRequest({ role: "admin", profile: { user_id: 1 }, supabase }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data[0].test_name, "Complete Blood Count");
    assert.equal(res.body.data[0].report_date, "2026-11-28T09:00:00Z");
    assert.equal(res.body.data[0].status, "completed");
    assert.equal(res.body.data[0].result_summary, "Normal — Clear");
});

test("inventoryController requires batch_number and expiry_date and normalizes movement_date", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            medicine_batches: [],
            stock_movements: [{ movement_id: 1, batch_id: 1, movement_type: "stock_in", quantity: 5, movement_date: "2026-11-29T08:00:00Z" }]
        }
    });

    const missingExpiry = createResponse();
    await createBatch(
        createRequest({ role: "pharmacist", profile: { user_id: 2 }, body: { medicine_id: 1, batch_number: "B-1", quantity: 5 }, supabase }),
        missingExpiry
    );
    assert.equal(missingExpiry.statusCode, 400);
    assert.match(missingExpiry.body.message, /Expiry date/i);

    const movRes = createResponse();
    await listMovements(createRequest({ role: "pharmacist", profile: { user_id: 2 }, supabase }), movRes);
    assert.equal(movRes.statusCode, 200);
    assert.equal(movRes.body.data[0].created_at, "2026-11-29T08:00:00Z");
});

test("GET /api/patients/me returns 404 PATIENT_PROFILE_MISSING when patient row is absent", async () => {
    const { supabase } = createMockSupabase({ tables: { patients: [], users: [{ user_id: 20, full_name: "Test" }] } });
    const res = createResponse();
    await getMyPatientProfile(createRequest({ role: "patient", profile: { user_id: 20 }, supabase }), res);
    assert.equal(res.statusCode, 404);
    assert.equal(res.body.code, "PATIENT_PROFILE_MISSING");
});

test("db-diagnostic classifyResult distinguishes connection, 42501 permission, PGRST205 missing table, and ok", () => {
    assert.equal(classifyResult({ error: { message: "TypeError: fetch failed ENOTFOUND" } }), "connection_error");
    assert.equal(classifyResult({ error: { code: "42501", message: "permission denied for table users" } }), "permission_denied");
    assert.equal(classifyResult({ error: { code: "PGRST205", message: "Could not find the table 'public.notifications'" } }), "missing_table");
    assert.equal(classifyResult({ error: null, data: [] }), "ok");
});

test("frontend dashboard.js renders live lab_reports test_date, result, remarks and staff pagination.total", async () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../Frontend/assets/js/dashboard.js"), "utf8");
    const makeEl = () => ({
        hidden: false, disabled: false, value: "", textContent: "", title: "", className: "",
        rows: [], children: [], dataset: {}, style: {},
        setAttribute() {}, removeAttribute() {},
        replaceChildren() { this.rows = []; this.children = []; },
        insertBefore() {}, appendChild() {}, addEventListener() {},
        insertRow() { const r = { cells: [], insertCell() { const c = { textContent: "" }; this.cells.push(c); return c; } }; this.rows.push(r); return r; }
    });
    const map = new Map([
        ["labReportsTableBody", makeEl()],
        ["dashboardLabReportCount", makeEl()],
        ["dashboardLabTestCount", makeEl()],
        ["totalDepartments", makeEl()],
        ["totalDoctors", makeEl()],
        ["totalStaff", makeEl()],
        ["totalAppointments", makeEl()],
        ["departmentTableBody", makeEl()]
    ]);
    const CP = {
        API: {
            LABORATORY: { REPORTS: "/laboratory/reports", TESTS: "/laboratory/tests" },
            DEPARTMENTS: "/departments",
            DOCTORS: "/doctors",
            STAFF: "/staff",
            APPOINTMENTS: "/appointments"
        },
        normalizeRole: (r) => String(r || "").toLowerCase(),
        formatDate: (v) => (v ? `FMT:${String(v).slice(0, 10)}` : "—"),
        toIsoDate: (v) => (v ? String(v).slice(0, 10) : ""),
        today: () => "2026-11-25",
        async get(u) {
            if (u === "/laboratory/reports") {
                return {
                    data: [{ report_id: 9, patient_id: 3, test_id: 2, test_date: "2026-11-25T10:00:00Z", result: "4.8", remarks: "Normal", report_status: "completed" }]
                };
            }
            if (u === "/laboratory/tests") return { data: [{ test_id: 2 }] };
            if (u === "/staff") return { data: new Array(20).fill({ user_id: 1 }), pagination: { total: 42 } };
            return { data: [] };
        }
    };
    vm.runInNewContext(src, {
        window: { CurePulse: CP, location: { pathname: "/pages/lab-reports.html" } },
        document: {
            body: { dataset: {} },
            getElementById: (id) => map.get(id) || null,
            querySelector: () => makeEl(),
            querySelectorAll: () => [],
            createElement: makeEl
        },
        console
    });
    await CP.loadDashboard({ role: "admin" });
    const row = map.get("labReportsTableBody").rows[0];
    assert.equal(row.cells[3].textContent, "FMT:2026-11-25");
    assert.equal(row.cells[4].textContent, "completed");
    assert.equal(row.cells[5].textContent, "4.8 — Normal");

    vm.runInNewContext(src, {
        window: { CurePulse: CP, location: { pathname: "/dashboards/department-head.html" } },
        document: {
            body: { dataset: {} },
            getElementById: (id) => map.get(id) || null,
            querySelector: () => makeEl(),
            querySelectorAll: () => [],
            createElement: makeEl
        },
        console
    });
    await CP.loadDashboard({ role: "department_head", department_id: 1 });
    assert.equal(map.get("totalStaff").textContent, "42");
});

test("inventoryController uses schema-valid movement_type (IN/ADJUSTMENT) and positive quantity", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            medicine_batches: [{ batch_id: 1, medicine_id: 2, batch_number: "INIT-1", quantity: 10, expiry_date: "2027-01-01" }],
            stock_movements: []
        }
    });

    const createRes = createResponse();
    await createBatch(
        createRequest({
            role: "pharmacist",
            profile: { user_id: 17 },
            body: { medicine_id: 2, batch_number: "NEW-1", quantity: 8, expiry_date: "2027-06-01" },
            supabase
        }),
        createRes
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(state.tables.stock_movements[0].movement_type, "IN");
    assert.equal(state.tables.stock_movements[0].quantity, 8);

    const stockInRes = createResponse();
    await stockIn(
        createRequest({ role: "pharmacist", params: { id: "1" }, profile: { user_id: 17 }, body: { quantity: 5 }, supabase }),
        stockInRes
    );
    assert.equal(stockInRes.statusCode, 200);
    assert.equal(state.tables.stock_movements[1].movement_type, "IN");
    assert.equal(state.tables.stock_movements[1].quantity, 5);

    const adjustDownRes = createResponse();
    await adjustStock(
        createRequest({ role: "pharmacist", params: { id: "1" }, profile: { user_id: 17 }, body: { quantity: 4 }, supabase }),
        adjustDownRes
    );
    assert.equal(adjustDownRes.statusCode, 200);
    assert.equal(state.tables.stock_movements[2].movement_type, "ADJUSTMENT");
    assert.equal(state.tables.stock_movements[2].quantity, 11);
});
