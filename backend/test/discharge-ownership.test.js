const test = require("node:test");
const assert = require("node:assert/strict");
const {
    createDischarge,
    getAllDischarges,
    getDischargeById,
    updateDischarge,
    deleteDischarge
} = require("../src/controllers/dischargeController");

const response = () => ({
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
});

const database = ({
    doctorProfile = { user_id: "20", doctor_id: "30" },
    admissions = [
        { admission_id: "50", patient_id: "10", doctor_id: "30" },
        { admission_id: "51", patient_id: "11", doctor_id: "31" },
        { admission_id: "52", patient_id: "12", doctor_id: "30" }
    ],
    appointments = [
        { appointment_id: "70", patient_id: "10", doctor_id: "30", status: "completed" },
        { appointment_id: "71", patient_id: "11", doctor_id: "31", status: "scheduled" },
        { appointment_id: "72", patient_id: "12", doctor_id: "30", status: "cancelled" }
    ],
    discharges = [
        { discharge_id: "80", admission_id: "50", discharge_date: "2026-11-20", discharge_summary: "authorized" },
        { discharge_id: "81", admission_id: "51", discharge_date: "2026-11-21", discharge_summary: "unrelated" },
        { discharge_id: "82", admission_id: "52", discharge_date: "2026-11-22", discharge_summary: "cancelled-only assignment" }
    ],
    errors = {}
} = {}) => {
    const state = { tables: { doctors: doctorProfile ? [doctorProfile] : [], admissions, appointments, discharges }, queries: [], writes: [] };
    const matches = (row, filters) => Object.entries(filters).every(([key, condition]) => {
        if (condition && typeof condition === "object" && condition.kind === "in") {
            return condition.values.some((value) => String(value) === String(row[key]));
        }
        return String(row[key]) === String(condition);
    });
    const supabase = {
        from(table) {
            const query = { table, filters: {}, operation: "select", values: null };
            query.select = function (columns) { this.columns = columns; return this; };
            query.eq = function (key, value) { this.filters[key] = value; return this; };
            query.in = function (key, values) { this.filters[key] = { kind: "in", values }; return this; };
            query.limit = function () { return this; };
            query.order = function () { return this; };
            query.insert = function (values) { this.operation = "insert"; this.values = Array.isArray(values) ? values[0] : values; return this; };
            query.update = function (values) { this.operation = "update"; this.values = values; return this; };
            query.delete = function () { this.operation = "delete"; return this; };
            query.execute = async function () {
                if (errors[table]) return { data: null, error: errors[table] };
                const rows = state.tables[table] || [];
                if (this.operation === "insert") {
                    const nextId = String(Math.max(0, ...rows.map((row) => Number(row[table === "discharges" ? "discharge_id" : "id"]) || 0)) + 1);
                    const inserted = { discharge_id: nextId, ...this.values };
                    rows.push(inserted);
                    state.writes.push({ table, operation: "insert", filters: { ...this.filters }, values: this.values });
                    return { data: [inserted], error: null };
                }
                const matched = rows.filter((row) => matches(row, this.filters));
                if (this.operation === "update") {
                    matched.forEach((row) => Object.assign(row, this.values));
                    state.writes.push({ table, operation: "update", filters: { ...this.filters }, values: this.values });
                    return { data: matched, error: null };
                }
                if (this.operation === "delete") {
                    const remaining = rows.filter((row) => !matches(row, this.filters));
                    state.tables[table] = remaining;
                    state.writes.push({ table, operation: "delete", filters: { ...this.filters } });
                    return { data: matched, error: null };
                }
                return { data: matched, error: null };
            };
            query.maybeSingle = async function () {
                const result = await this.execute();
                return { data: result.data?.[0] || null, error: result.error };
            };
            query.single = async function () {
                const result = await this.execute();
                return { data: result.data?.[0] || null, error: result.error };
            };
            query.then = function (resolve, reject) { return this.execute().then(resolve, reject); };
            state.queries.push(query);
            return query;
        }
    };
    return { state, supabase };
};

const request = ({ db, role = "doctor", body = {}, params = {}, profile = { user_id: "20" } }) => ({
    auth: { role, profile }, supabase: db.supabase, body, params
});

test("doctor can read a discharge linked to an eligible assigned admission", async () => {
    const db = database();
    const res = response();
    await getDischargeById(request({ db, params: { id: "80" } }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.discharge_id, "80");
    assert.ok(db.state.queries.some((query) => query.table === "admissions" && query.filters.doctor_id === "30"));
    assert.ok(db.state.queries.some((query) => query.table === "appointments" && query.filters.status?.kind === "in"));
});

test("doctor cannot read a discharge for another doctor's admission", async () => {
    const res = response();
    await getDischargeById(request({ db: database(), params: { id: "81" } }), res);
    assert.equal(res.statusCode, 404);
    assert.equal(res.body.data, undefined);
});

test("doctor list includes only discharges with a matching admission and eligible appointment", async () => {
    const db = database();
    const res = response();
    await getAllDischarges(request({ db }), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.map((item) => item.discharge_id), ["80"]);
    const dischargeQuery = db.state.queries.find((query) => query.table === "discharges");
    assert.deepEqual(dischargeQuery.filters.admission_id.values, ["50"]);
});

test("doctor cannot create a discharge for an unrelated admission", async () => {
    const db = database();
    const res = response();
    await createDischarge(request({ db, body: { admission_id: "51", discharge_summary: "x" } }), res);
    assert.equal(res.statusCode, 404);
    assert.equal(db.state.writes.some((write) => write.operation === "insert"), false);
});

test("doctor cannot create a discharge by spoofing doctor, patient or user identity", async () => {
    for (const field of ["doctor_id", "patient_id", "user_id"]) {
        const db = database();
        const res = response();
        await createDischarge(request({ db, body: { admission_id: "50", [field]: "31" } }), res);
        assert.equal(res.statusCode, 403, field);
        assert.equal(db.state.writes.some((write) => write.operation === "insert"), false, field);
    }
});

test("doctor can create a discharge for an authorized admission without supplying identity fields", async () => {
    const db = database({ discharges: [] });
    const res = response();
    await createDischarge(request({ db, body: { admission_id: "50", discharge_summary: "summary" } }), res);
    assert.equal(res.statusCode, 201);
    assert.deepEqual(db.state.writes[0].values, { admission_id: 50, discharge_summary: "summary" });
});

test("doctor cannot update an unrelated discharge", async () => {
    const db = database();
    const res = response();
    await updateDischarge(request({ db, params: { id: "81" }, body: { discharge_summary: "tampered" } }), res);
    assert.equal(res.statusCode, 404);
    assert.equal(db.state.writes.some((write) => write.operation === "update"), false);
});

test("doctor update stays scoped to the existing discharge admission", async () => {
    const db = database();
    const res = response();
    await updateDischarge(request({ db, params: { id: "80" }, body: { discharge_summary: "updated" } }), res);
    assert.equal(res.statusCode, 200);
    const update = db.state.writes.find((write) => write.operation === "update");
    assert.equal(update.filters.discharge_id, 80);
    assert.equal(update.filters.admission_id, "50");
    assert.deepEqual(update.values, { discharge_summary: "updated" });
});

test("doctor cannot reassign discharge admission or submit other ownership fields", async () => {
    for (const field of ["admission_id", "doctor_id", "patient_id", "user_id", "status"]) {
        const db = database();
        const res = response();
        await updateDischarge(request({ db, params: { id: "80" }, body: { discharge_summary: "update", [field]: "51" } }), res);
        assert.equal(res.statusCode, 403, field);
        assert.equal(db.state.writes.some((write) => write.operation === "update"), false, field);
    }
});

test("missing linked doctor profile denies doctor discharge list and create", async () => {
    const db = database({ doctorProfile: null });
    const listResponse = response();
    await getAllDischarges(request({ db }), listResponse);
    assert.equal(listResponse.statusCode, 403);
    const createResponse = response();
    await createDischarge(request({ db, body: { admission_id: "50" } }), createResponse);
    assert.equal(createResponse.statusCode, 403);
    assert.equal(db.state.writes.length, 0);
});

test("doctor access fails closed when profile, admission, appointment or discharge lookup errors", async () => {
    for (const table of ["doctors", "admissions", "appointments", "discharges"]) {
        const db = database({ errors: { [table]: new Error("lookup failed") } });
        const res = response();
        await getAllDischarges(request({ db }), res);
        assert.equal(res.statusCode, 500, table);
        assert.notEqual(res.statusCode, 200, table);
    }
});

test("admin workflows retain list, create, update and delete access", async () => {
    const db = database({ discharges: [] });
    const listResponse = response();
    await getAllDischarges(request({ db, role: "admin" }), listResponse);
    assert.equal(listResponse.statusCode, 200);
    const createResponse = response();
    await createDischarge(request({ db, role: "admin", body: { admission_id: "50", final_diagnosis: "diagnosis" } }), createResponse);
    assert.equal(createResponse.statusCode, 201);
    const id = createResponse.body.data.discharge_id;
    const updateResponse = response();
    await updateDischarge(request({ db, role: "admin", params: { id }, body: { discharge_summary: "edited" } }), updateResponse);
    assert.equal(updateResponse.statusCode, 200);
    const deleteResponse = response();
    await deleteDischarge(request({ db, role: "admin", params: { id } }), deleteResponse);
    assert.equal(deleteResponse.statusCode, 200);
});

test("receptionist workflows retain list, detail, create and update but cannot delete", async () => {
    const db = database();
    const listResponse = response();
    await getAllDischarges(request({ db, role: "receptionist" }), listResponse);
    assert.equal(listResponse.statusCode, 200);
    assert.equal(listResponse.body.count, 3);
    const detailResponse = response();
    await getDischargeById(request({ db, role: "receptionist", params: { id: "81" } }), detailResponse);
    assert.equal(detailResponse.statusCode, 200);
    const createResponse = response();
    await createDischarge(request({ db, role: "receptionist", body: { admission_id: "50" } }), createResponse);
    assert.equal(createResponse.statusCode, 409);
    const updateResponse = response();
    await updateDischarge(request({ db, role: "receptionist", params: { id: "81" }, body: { discharge_summary: "edited" } }), updateResponse);
    assert.equal(updateResponse.statusCode, 200);
    const deleteResponse = response();
    await deleteDischarge(request({ db, role: "receptionist", params: { id: "81" } }), deleteResponse);
    assert.equal(deleteResponse.statusCode, 403);
});

test("existing discharge validation and duplicate-admission behavior remain intact", async () => {
    const invalidDate = response();
    await createDischarge(request({ db: database(), role: "admin", body: { admission_id: "50", discharge_date: "not-a-date" } }), invalidDate);
    assert.equal(invalidDate.statusCode, 400);
    const duplicate = response();
    await createDischarge(request({ db: database(), role: "admin", body: { admission_id: "50" } }), duplicate);
    assert.equal(duplicate.statusCode, 409);
});
