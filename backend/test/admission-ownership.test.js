const test = require("node:test");
const assert = require("node:assert/strict");
const {
    createAdmission,
    getAdmissions,
    getAdmissionById,
    updateAdmission
} = require("../src/controllers/admissionController");

const createResponse = () => ({
    statusCode: null,
    body: null,
    status(code) {
        this.statusCode = code;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    }
});

const createDatabase = ({
    doctorId = "30",
    doctorProfileMissing = false,
    errors = {},
    assignments = [{
        patient_id: "10",
        doctor_id: "30",
        appointment_id: "70",
        status: "scheduled"
    }],
    admissions = [{
        admission_id: "50",
        patient_id: "10",
        doctor_id: "30",
        bed_id: "2",
        status: "admitted"
    }]
} = {}) => {
    const state = {
        insertedAdmission: null,
        updateValues: null,
        updateCalled: false,
        queries: []
    };

    const matches = (row, filters) => Object.entries(filters).every(
        ([key, value]) => Array.isArray(value)
            ? value.includes(String(row[key]).toLowerCase())
            : String(row[key]) === value
    );

    const supabase = {
        from(table) {
            const query = {
                table,
                filters: {},
                operation: "select",
                select() { return this; },
                order() { return this; },
                limit() { return this; },
                eq(column, value) {
                    this.filters[column] = String(value);
                    return this;
                },
                in(column, values) {
                    this.filters[column] = values.map((value) =>
                        String(value).toLowerCase()
                    );
                    return this;
                },
                insert(values) {
                    this.operation = "insert";
                    state.insertedAdmission = Array.isArray(values) ? values[0] : values;
                    return this;
                },
                update(values) {
                    this.operation = "update";
                    state.updateValues = values;
                    state.updateCalled = true;
                    return this;
                },
                async maybeSingle() {
                    if (errors[table]) {
                        return { data: null, error: errors[table] };
                    }
                    if (table === "doctors") {
                        return {
                            data: !doctorProfileMissing && this.filters.user_id === "20"
                                ? { doctor_id: doctorId }
                                : null,
                            error: null
                        };
                    }
                    if (table === "appointments") {
                        return {
                            data: assignments.find((row) => matches(row, this.filters)) || null,
                            error: null
                        };
                    }
                    if (table === "admissions") {
                        const row = admissions.find((item) => matches(item, this.filters));
                        return {
                            data: row
                                ? { ...row, ...(this.operation === "update" ? state.updateValues : {}) }
                                : null,
                            error: null
                        };
                    }
                    return { data: null, error: null };
                },
                async single() {
                    if (errors[table]) {
                        return { data: null, error: errors[table] };
                    }
                    if (table === "admissions" && this.operation === "insert") {
                        return {
                            data: { admission_id: "51", ...state.insertedAdmission },
                            error: null
                        };
                    }
                    return { data: null, error: null };
                },
                then(resolve, reject) {
                    if (errors[table]) {
                        return Promise.resolve({ data: null, error: errors[table] })
                            .then(resolve, reject);
                    }
                    const rows = table === "admissions"
                        ? admissions.filter((row) => matches(row, this.filters))
                        : [];
                    return Promise.resolve({ data: rows, error: null })
                        .then(resolve, reject);
                }
            };
            state.queries.push(query);
            return query;
        }
    };

    return { state, supabase };
};

const createRequest = ({
    role = "doctor",
    body = {},
    admissionId = "50",
    db
}) => ({
    params: { id: admissionId },
    body,
    auth: { role, profile: { user_id: "20" } },
    supabase: db.supabase
});

test("doctor creates an admission for an assigned patient using the linked doctor ID", async () => {
    const db = createDatabase();
    const req = createRequest({
        body: { patient_id: "10", bed_id: "2" },
        db
    });
    const res = createResponse();

    await createAdmission(req, res);

    assert.equal(res.statusCode, 201);
    assert.equal(db.state.insertedAdmission.patient_id, 10);
    assert.equal(db.state.insertedAdmission.doctor_id, 30);
});

test("doctor cannot create an admission for an unrelated patient", async () => {
    const db = createDatabase();
    const req = createRequest({
        body: { patient_id: "11", bed_id: "2" },
        db
    });
    const res = createResponse();

    await createAdmission(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(db.state.insertedAdmission, null);
});

test("doctor cannot supply another doctor ID during admission creation", async () => {
    const db = createDatabase();
    const req = createRequest({
        body: { patient_id: "10", doctor_id: "31", bed_id: "2" },
        db
    });
    const res = createResponse();

    await createAdmission(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(db.state.insertedAdmission, null);
});

for (const status of ["scheduled", "confirmed", "completed"]) {
    test(`doctor assignment with ${status} appointment authorizes admission operations`, async () => {
        const db = createDatabase({
            assignments: [{
                patient_id: "10",
                doctor_id: "30",
                appointment_id: "70",
                status
            }]
        });
        const createReq = createRequest({
            body: { patient_id: "10", bed_id: "2" },
            db
        });
        const createRes = createResponse();
        await createAdmission(createReq, createRes);
        assert.equal(createRes.statusCode, 201);

        const readReq = createRequest({ db });
        const readRes = createResponse();
        await getAdmissionById(readReq, readRes);
        assert.equal(readRes.statusCode, 200);

        const updateReq = createRequest({ body: { reason: "Follow-up" }, db });
        const updateRes = createResponse();
        await updateAdmission(updateReq, updateRes);
        assert.equal(updateRes.statusCode, 200);
        assert.equal(db.state.updateValues.reason, "Follow-up");
    });
}

for (const status of ["cancelled", "no_show"]) {
    test(`${status} appointment does not authorize doctor admission operations`, async () => {
        const db = createDatabase({
            assignments: [{
                patient_id: "10",
                doctor_id: "30",
                appointment_id: "70",
                status
            }]
        });
        const createRes = createResponse();
        await createAdmission(createRequest({
            body: { patient_id: "10", bed_id: "2" }, db
        }), createRes);
        assert.equal(createRes.statusCode, 403);
        assert.equal(db.state.insertedAdmission, null);

        const readRes = createResponse();
        await getAdmissionById(createRequest({ db }), readRes);
        assert.equal(readRes.statusCode, 404);

        const updateRes = createResponse();
        await updateAdmission(createRequest({ body: { reason: "Change" }, db }), updateRes);
        assert.equal(updateRes.statusCode, 403);
        assert.equal(db.state.updateCalled, false);
    });
}

test("doctor can read an admission for an assigned patient", async () => {
    const db = createDatabase();
    const req = createRequest({ db });
    const res = createResponse();

    await getAdmissionById(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(db.state.queries.some((query) =>
        query.table === "admissions" && query.filters.doctor_id === "30"
    ), true);
});

test("doctor cannot read an admission for an unrelated patient", async () => {
    const db = createDatabase({
        assignments: [],
        admissions: [{
            admission_id: "50",
            patient_id: "11",
            doctor_id: "30",
            bed_id: "2"
        }]
    });
    const req = createRequest({ db });
    const res = createResponse();

    await getAdmissionById(req, res);

    assert.equal(res.statusCode, 404);
});

test("doctor admission list excludes patients without an appointment assignment", async () => {
    const db = createDatabase({
        admissions: [
            { admission_id: "50", patient_id: "10", doctor_id: "30" },
            { admission_id: "52", patient_id: "11", doctor_id: "30" }
        ]
    });
    const req = createRequest({ db });
    const res = createResponse();

    await getAdmissions(req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.map((item) => item.admission_id), ["50"]);
});

test("doctor cannot change admission patient_id", async () => {
    const db = createDatabase();
    const req = createRequest({ body: { patient_id: "11" }, db });
    const res = createResponse();

    await updateAdmission(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(db.state.updateCalled, false);
});

test("doctor cannot change admission doctor_id", async () => {
    const db = createDatabase();
    const req = createRequest({ body: { doctor_id: "31" }, db });
    const res = createResponse();

    await updateAdmission(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(db.state.updateCalled, false);
});

test("doctor cannot submit admission ownership fields even when values match", async () => {
    for (const fieldValue of [
        { patient_id: "10" },
        { doctor_id: "30" }
    ]) {
        const db = createDatabase();
        const res = createResponse();
        await updateAdmission(createRequest({ body: fieldValue, db }), res);
        assert.equal(res.statusCode, 403);
        assert.equal(db.state.updateCalled, false);
    }
});

test("doctor cannot change admission bed_id", async () => {
    const db = createDatabase();
    const res = createResponse();
    await updateAdmission(createRequest({ body: { bed_id: "3" }, db }), res);
    assert.equal(res.statusCode, 403);
    assert.equal(db.state.updateCalled, false);
});

test("doctor cannot change admission_date", async () => {
    const db = createDatabase();
    const res = createResponse();
    await updateAdmission(createRequest({ body: { admission_date: "2026-01-01" }, db }), res);
    assert.equal(res.statusCode, 403);
    assert.equal(db.state.updateCalled, false);
});

test("doctor cannot change admission status because no doctor transition is defined", async () => {
    const db = createDatabase();
    const res = createResponse();
    await updateAdmission(createRequest({ body: { status: "discharged" }, db }), res);
    assert.equal(res.statusCode, 403);
    assert.equal(db.state.updateCalled, false);
});

test("doctor cannot update an admission owned by another doctor", async () => {
    const db = createDatabase({
        admissions: [{
            admission_id: "50",
            patient_id: "10",
            doctor_id: "31",
            bed_id: "2",
            status: "admitted"
        }]
    });
    const res = createResponse();
    await updateAdmission(createRequest({ body: { reason: "Change" }, db }), res);
    assert.equal(res.statusCode, 404);
    assert.equal(db.state.updateCalled, false);
});

test("doctor with no linked doctor profile is denied", async () => {
    const db = createDatabase({ doctorProfileMissing: true });
    const res = createResponse();
    await createAdmission(createRequest({
        body: { patient_id: "10", bed_id: "2" }, db
    }), res);
    assert.equal(res.statusCode, 403);
    assert.equal(db.state.insertedAdmission, null);
});

test("doctor profile lookup failures fail closed", async () => {
    const db = createDatabase({ errors: { doctors: { message: "lookup failed" } } });
    const res = createResponse();
    await createAdmission(createRequest({
        body: { patient_id: "10", bed_id: "2" }, db
    }), res);
    assert.equal(res.statusCode, 500);
    assert.equal(db.state.insertedAdmission, null);
});

test("appointment lookup failures fail closed", async () => {
    const db = createDatabase({ errors: { appointments: { message: "lookup failed" } } });
    const res = createResponse();
    await createAdmission(createRequest({
        body: { patient_id: "10", bed_id: "2" }, db
    }), res);
    assert.equal(res.statusCode, 500);
    assert.equal(db.state.insertedAdmission, null);
});

test("admission lookup failures fail closed before update", async () => {
    const db = createDatabase({ errors: { admissions: { message: "lookup failed" } } });
    const res = createResponse();
    await updateAdmission(createRequest({ body: { reason: "Change" }, db }), res);
    assert.equal(res.statusCode, 500);
    assert.equal(db.state.updateCalled, false);
});

test("admin and receptionist can change only supported admission statuses", async () => {
    for (const role of ["admin", "receptionist"]) {
        const db = createDatabase();
        const res = createResponse();
        await updateAdmission(createRequest({ role, body: { status: "DISCHARGED" }, db }), res);
        assert.equal(res.statusCode, 200);
        assert.equal(db.state.updateValues.status, "discharged");

        const invalidDb = createDatabase();
        const invalidRes = createResponse();
        await updateAdmission(createRequest({ role, body: { status: "unknown" }, db: invalidDb }), invalidRes);
        assert.equal(invalidRes.statusCode, 400);
        assert.equal(invalidDb.state.updateCalled, false);
    }
});

test("admin retains admission creation and reassignment workflow", async () => {
    const db = createDatabase();
    const createReq = createRequest({
        role: "admin",
        body: { patient_id: "11", doctor_id: "31", bed_id: "2" },
        db
    });
    const createRes = createResponse();

    await createAdmission(createReq, createRes);
    assert.equal(createRes.statusCode, 201);
    assert.equal(db.state.insertedAdmission.doctor_id, 31);

    const updateReq = createRequest({
        role: "admin",
        body: { patient_id: "11", doctor_id: "31" },
        db
    });
    const updateRes = createResponse();

    await updateAdmission(updateReq, updateRes);
    assert.equal(updateRes.statusCode, 200);
    assert.equal(db.state.updateValues.patient_id, 11);
    assert.equal(db.state.updateValues.doctor_id, 31);
});

test("receptionist retains admission creation and status update workflow", async () => {
    const db = createDatabase();
    const createReq = createRequest({
        role: "receptionist",
        body: { patient_id: "11", doctor_id: "31", bed_id: "2" },
        db
    });
    const createRes = createResponse();

    await createAdmission(createReq, createRes);
    assert.equal(createRes.statusCode, 201);
    assert.equal(db.state.insertedAdmission.doctor_id, 31);

    const updateReq = createRequest({
        role: "receptionist",
        body: { status: "discharged" },
        db
    });
    const updateRes = createResponse();

    await updateAdmission(updateReq, updateRes);
    assert.equal(updateRes.statusCode, 200);
    assert.equal(db.state.updateValues.status, "discharged");
});
