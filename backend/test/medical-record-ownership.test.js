const test = require("node:test");
const assert = require("node:assert/strict");
const {
    createMedicalRecord,
    updateMedicalRecord,
    getMedicalRecordById
} = require("../src/controllers/medicalRecordController");
const billingController = require("../src/controllers/billingController");
const { getAllLabReports } = require("../src/controllers/laboratoryController");
const { CLINICAL_APPOINTMENT_STATUSES } = require("../src/services/doctorPatientAccess");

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

const createSupabase = ({
    doctorId = "30",
    doctorMissing = false,
    appointments = [{ appointment_id: "70", patient_id: "10", doctor_id: "30", status: "scheduled" }],
    record = {
        record_id: "90",
        patient_id: "10",
        doctor_id: "30",
        appointment_id: "70"
    },
    labReports = [],
    errors = {}
} = {}) => {
    const queries = [];
    const state = { inserted: null, updateValues: null, updateCalled: false };

    const supabase = {
        from(table) {
            const query = {
                table,
                filters: {},
                select() { return this; },
                order() { return this; },
                limit() { return this; },
                eq(column, value) {
                    this.filters[column] = String(value);
                    return this;
                },
                in(column, values) {
                    this.filters[column] = values.map((value) => String(value).toLowerCase());
                    return this;
                },
                insert(values) {
                    state.inserted = Array.isArray(values) ? values[0] : values;
                    return this;
                },
                update(values) {
                    state.updateValues = values;
                    state.updateCalled = true;
                    return this;
                },
                async maybeSingle() {
                    if (errors[table]) return { data: null, error: errors[table] };
                    if (table === "doctors") {
                        return {
                            data: !doctorMissing && this.filters.user_id === "20"
                                ? { doctor_id: doctorId }
                                : null,
                            error: null
                        };
                    }

                    if (table === "appointments") {
                        const match = appointments.find((item) =>
                            Object.entries(this.filters).every(
                                ([key, value]) => Array.isArray(value)
                                    ? value.includes(String(item[key]).toLowerCase())
                                    : String(item[key]) === value
                            )
                        );
                        return { data: match || null, error: null };
                    }

                    if (table === "medical_records") {
                        const match = record && Object.entries(this.filters).every(
                            ([key, value]) => String(record[key]) === value
                        );
                        return {
                            data: match
                                ? { ...record, ...(state.updateValues || {}) }
                                : null,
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
                    const source = table === "lab_reports"
                        ? labReports
                        : table === "medical_records" && record
                            ? [record]
                            : [];
                    const data = source.filter((item) =>
                        Object.entries(this.filters).every(([key, value]) =>
                            Array.isArray(value)
                                ? value.includes(String(item[key]).toLowerCase())
                                : String(item[key]) === value
                        )
                    );
                    return Promise.resolve({ data, error: null }).then(resolve, reject);
                },
                async single() {
                    if (table === "medical_records" && state.inserted) {
                        return {
                            data: { record_id: "91", ...state.inserted },
                            error: null
                        };
                    }
                    return { data: null, error: null };
                }
            };
            queries.push(query);
            return query;
        }
    };

    return { supabase, queries, state };
};

const createRequest = ({ role = "doctor", body = {}, recordId = "90", patientId = "10", db }) => ({
    params: { id: recordId },
    body,
    auth: { role, patientId, profile: { user_id: "20" } },
    supabase: db.supabase
});

test("patient role cannot create a medical record through the controller", async () => {
    const db = createSupabase();
    const req = createRequest({ role: "patient", body: { patient_id: "10" }, db });
    const res = createResponse();

    await createMedicalRecord(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(db.state.inserted, null);
});

test("doctor cannot create a record for a patient without an assignment", async () => {
    const db = createSupabase();
    const req = createRequest({
        body: { patient_id: "11", doctor_id: "30", diagnosis: "test" },
        db
    });
    const res = createResponse();

    await createMedicalRecord(req, res);

    assert.equal(res.statusCode, 403);
    assert.match(res.body.message, /not assigned/i);
    assert.equal(db.state.inserted, null);
});

test("doctor identity is derived from the authenticated profile on create", async () => {
    const db = createSupabase();
    const req = createRequest({
        body: { patient_id: "10", diagnosis: "verified" },
        db
    });
    const res = createResponse();

    await createMedicalRecord(req, res);

    assert.equal(res.statusCode, 201);
    assert.equal(db.state.inserted.doctor_id, 30);
    assert.equal(db.state.inserted.patient_id, 10);
});

test("doctor cannot spoof another doctor_id when creating a record", async () => {
    const db = createSupabase();
    const req = createRequest({
        body: { patient_id: "10", doctor_id: "31" },
        db
    });
    const res = createResponse();

    await createMedicalRecord(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(db.state.inserted, null);
});

test("doctor cannot reassign a medical record to another patient", async () => {
    const db = createSupabase();
    const req = createRequest({
        body: { patient_id: "11", diagnosis: "changed" },
        db
    });
    const res = createResponse();

    await updateMedicalRecord(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(db.state.updateCalled, false);
});

test("doctor cannot update a record owned by another doctor", async () => {
    const db = createSupabase({ doctorId: "31" });
    const req = createRequest({ body: { diagnosis: "changed" }, db });
    const res = createResponse();

    await updateMedicalRecord(req, res);

    assert.equal(res.statusCode, 404);
    assert.equal(db.state.updateCalled, false);
});

test("patient cannot read another patient's medical record by record ID", async () => {
    const db = createSupabase();
    const req = createRequest({ role: "patient", patientId: "11", db });
    const res = createResponse();

    await getMedicalRecordById(req, res);

    assert.equal(res.statusCode, 404);
});

test("doctor cannot read a medical record for an unassigned patient", async () => {
    const db = createSupabase({ appointments: [] });
    const req = createRequest({ body: {}, db });
    const res = createResponse();

    await getMedicalRecordById(req, res);

    assert.equal(res.statusCode, 404);
});

test("admin can retain medical-record patient reassignment access", async () => {
    const db = createSupabase();
    const req = createRequest({
        role: "admin",
        body: { patient_id: "11", appointment_id: null },
        db
    });
    const res = createResponse();

    await updateMedicalRecord(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(db.state.updateValues.patient_id, 11);
});

test("doctor laboratory report reads are scoped to the linked doctor profile and assignment", async () => {
    const db = createSupabase({
        labReports: [{ report_id: "1", patient_id: "10", doctor_id: "30" }]
    });
    const req = {
        auth: { role: "doctor", profile: { user_id: "20" } },
        supabase: db.supabase
    };
    const res = createResponse();

    await getAllLabReports(req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(
        db.queries.find((query) => query.table === "lab_reports").filters,
        { doctor_id: "30" }
    );
    assert.equal(res.body.data.length, 1);
});

for (const status of [...CLINICAL_APPOINTMENT_STATUSES, "cancelled", "no_show"]) {
    test(`medical record reads ${status === "cancelled" || status === "no_show" ? "deny" : "allow"} ${status} appointment access`, async () => {
        const db = createSupabase({
            appointments: [{
                appointment_id: "70",
                patient_id: "10",
                doctor_id: "30",
                status
            }]
        });
        const req = createRequest({ db });
        const res = createResponse();

        await getMedicalRecordById(req, res);

        assert.equal(res.statusCode, status === "cancelled" || status === "no_show" ? 404 : 200);
    });
}

for (const status of [...CLINICAL_APPOINTMENT_STATUSES, "cancelled", "no_show"]) {
    test(`medical record creation ${status === "cancelled" || status === "no_show" ? "denies" : "allows"} ${status} appointment access`, async () => {
        const db = createSupabase({
            appointments: [{
                appointment_id: "70",
                patient_id: "10",
                doctor_id: "30",
                status
            }]
        });
        const req = createRequest({
            body: { patient_id: "10", diagnosis: "clinical note" },
            db
        });
        const res = createResponse();

        await createMedicalRecord(req, res);

        assert.equal(res.statusCode, status === "cancelled" || status === "no_show" ? 403 : 201);
    });
}

for (const status of [...CLINICAL_APPOINTMENT_STATUSES, "cancelled", "no_show"]) {
    test(`medical record update ${status === "cancelled" || status === "no_show" ? "denies" : "allows"} ${status} appointment access`, async () => {
        const db = createSupabase({
            appointments: [{
                appointment_id: "70",
                patient_id: "10",
                doctor_id: "30",
                status
            }]
        });
        const req = createRequest({ body: { diagnosis: "updated note" }, db });
        const res = createResponse();

        await updateMedicalRecord(req, res);

        assert.equal(res.statusCode, status === "cancelled" || status === "no_show" ? 403 : 200);
    });
}

test("eligible historical appointment remains valid beside a cancelled appointment for medical records", async () => {
    const db = createSupabase({
        appointments: [
            { appointment_id: "70", patient_id: "10", doctor_id: "30", status: "cancelled" },
            { appointment_id: "71", patient_id: "10", doctor_id: "30", status: "completed" }
        ]
    });
    const res = createResponse();

    await getMedicalRecordById(createRequest({ db }), res);

    assert.equal(res.statusCode, 200);
});

for (const status of [...CLINICAL_APPOINTMENT_STATUSES, "cancelled", "no_show"]) {
    test(`laboratory report reads ${status === "cancelled" || status === "no_show" ? "deny" : "allow"} ${status} appointment access`, async () => {
        const db = createSupabase({
            appointments: [{
                appointment_id: "70",
                patient_id: "10",
                doctor_id: "30",
                status
            }],
            labReports: [{ report_id: "1", patient_id: "10", doctor_id: "30" }]
        });
        const req = {
            auth: { role: "doctor", profile: { user_id: "20" } },
            supabase: db.supabase
        };
        const res = createResponse();

        await getAllLabReports(req, res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.data.length, status === "cancelled" || status === "no_show" ? 0 : 1);
    });
}

test("eligible historical appointment remains valid beside a cancelled appointment for lab reports", async () => {
    const db = createSupabase({
        appointments: [
            { appointment_id: "70", patient_id: "10", doctor_id: "30", status: "cancelled" },
            { appointment_id: "71", patient_id: "10", doctor_id: "30", status: "completed" }
        ],
        labReports: [{ report_id: "1", patient_id: "10", doctor_id: "30" }]
    });
    const res = createResponse();

    await getAllLabReports({
        auth: { role: "doctor", profile: { user_id: "20" } },
        supabase: db.supabase
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.length, 1);
});

test("medical record access fails closed when doctor relationship lookup fails", async () => {
    const db = createSupabase({
        errors: { appointments: { message: "relationship lookup failed" } }
    });
    const res = createResponse();

    await getMedicalRecordById(createRequest({ db }), res);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.data, undefined);
});

test("laboratory report access fails closed when doctor relationship lookup fails", async () => {
    const db = createSupabase({
        labReports: [{ report_id: "1", patient_id: "10", doctor_id: "30" }],
        errors: { appointments: { message: "relationship lookup failed" } }
    });
    const res = createResponse();

    await getAllLabReports({
        auth: { role: "doctor", profile: { user_id: "20" } },
        supabase: db.supabase
    }, res);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.data, undefined);
});

test("patient laboratory report reads are scoped to their patient profile", async () => {
    let reportFilters = {};
    const req = {
        auth: { role: "patient", patientId: "10", profile: { user_id: "20" } },
        supabase: {
            from(table) {
                return {
                    select() { return this; },
                    order() { return this; },
                    eq(column, value) {
                        reportFilters[column] = String(value);
                        return this;
                    },
                    then(resolve, reject) {
                        return Promise.resolve({ data: [], error: null })
                            .then(resolve, reject);
                    }
                };
            }
        }
    };
    const res = createResponse();

    await getAllLabReports(req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(reportFilters, { patient_id: "10" });
});

test("billing staff cannot change an invoice patient foreign key", async () => {
    let queryStarted = false;
    const req = {
        params: { id: "5" },
        body: { patient_id: "11" },
        auth: { role: "billing_staff" },
        supabase: {
            from() {
                queryStarted = true;
                throw new Error("Database query should not run");
            }
        }
    };
    const res = createResponse();

    await billingController.updateInvoice(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(queryStarted, false);
});
