const test = require("node:test");
const assert = require("node:assert/strict");
const {
    getPatients,
    getPatientById,
    getMyPatientProfile
} = require("../src/controllers/patientController");
const {
    getAppointments,
    getAppointmentById
} = require("../src/controllers/appointmentController");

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

const defaultPatient = (patient_id, user_id) => ({
    patient_id: String(patient_id),
    user_id: String(user_id),
    date_of_birth: "1990-01-01",
    gender: "Other",
    blood_group: "O+",
    address: "Private address",
    emergency_contact: "Private contact"
});

const createDatabase = ({
    patients = [defaultPatient(10, 20)],
    users = [{ user_id: "20", full_name: "Patient One", email: "p@example.test", phone: "5550000", role: "patient", status: "active", created_at: "2026-01-02T03:04:05.000Z" }],
    doctors = [{ doctor_id: "30", user_id: "20", department_id: "5" }],
    appointments = [{ appointment_id: "70", patient_id: "10", doctor_id: "30", status: "scheduled" }],
    errors = {}
} = {}) => {
    const queries = [];
    const state = { insertedPatient: null, updateValues: null };
    const matches = (row, filters) => Object.entries(filters).every(([key, value]) =>
        Array.isArray(value)
            ? value.includes(String(row[key]).toLowerCase())
            : String(row[key]) === value
    );

    const db = {
        from(table) {
            const query = {
                table,
                filters: {},
                selection: null,
                select(columns) {
                    this.selection = columns;
                    return this;
                },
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
                    this.operation = "insert";
                    state.insertedPatient = Array.isArray(values) ? values[0] : values;
                    return this;
                },
                update(values) {
                    this.operation = "update";
                    state.updateValues = values;
                    return this;
                },
                async maybeSingle() {
                    if (errors[table]) return { data: null, error: errors[table] };
                    if (table === "patients" && this.operation === "update") {
                        const existing = patients.find((row) => matches(row, this.filters));
                        return {
                            data: existing ? { ...existing, ...state.updateValues } : null,
                            error: null
                        };
                    }
                    const rows = { patients, users, doctors, appointments }[table] || [];
                    return {
                        data: rows.find((row) => matches(row, this.filters)) || null,
                        error: null
                    };
                },
                then(resolve, reject) {
                    if (errors[table]) {
                        return Promise.resolve({ data: null, error: errors[table] })
                            .then(resolve, reject);
                    }
                    const rows = { patients, users, doctors, appointments }[table] || [];
                    return Promise.resolve({
                        data: rows.filter((row) => matches(row, this.filters)),
                        error: null
                    }).then(resolve, reject);
                },
                async single() {
                    if (table === "patients" && this.operation === "insert") {
                        const inserted = { patient_id: "99", ...state.insertedPatient };
                        patients.push(inserted);
                        return {
                            data: inserted,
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

    return { supabase: db, queries, state };
};

const patientRequest = (db, role = "doctor", options = {}) => ({
    params: { id: options.patientId || "10" },
    query: { doctor_id: "999", user_id: "999" },
    body: { doctor_id: "999", user_id: "999" },
    auth: {
        role,
        profile: { user_id: options.userId || "20" }
    },
    supabase: db.supabase
});

const appointmentRowsFor = (statuses, patientId = "10", doctorId = "30") =>
    statuses.map((status, index) => ({
        appointment_id: String(70 + index),
        patient_id: patientId,
        doctor_id: doctorId,
        status
    }));

test("doctor directory includes scheduled and confirmed patients only", async () => {
    const patients = [10, 11, 12, 13, 14].map((id) => defaultPatient(id, id + 10));
    const users = patients.map((patient) => ({
        user_id: patient.user_id,
        full_name: `Patient ${patient.patient_id}`
    }));
    const appointments = [
        ...appointmentRowsFor(["scheduled"], "10"),
        ...appointmentRowsFor(["confirmed"], "11"),
        ...appointmentRowsFor(["completed"], "12"),
        ...appointmentRowsFor(["cancelled"], "13"),
        ...appointmentRowsFor(["no_show"], "14")
    ];
    const db = createDatabase({ patients, users, appointments });
    const res = createResponse();

    await getPatients(patientRequest(db), res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.patients.map((patient) => patient.patient_id), ["10", "11"]);
    assert.deepEqual(Object.keys(res.body.patients[0]).sort(), ["full_name", "patient_id"]);
    assert.equal(db.queries.find((query) => query.table === "doctors").filters.user_id, "20");
});

for (const status of ["scheduled", "confirmed", "completed"]) {
    test(`doctor can retrieve an individual profile with a ${status} appointment`, async () => {
        const db = createDatabase({ appointments: appointmentRowsFor([status]) });
        const res = createResponse();

        await getPatientById(patientRequest(db), res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.patient.patient_id, "10");
        assert.deepEqual(Object.keys(res.body.patient).sort(), [
            "blood_group", "date_of_birth", "full_name", "gender", "patient_id"
        ]);
    });
}

for (const status of ["cancelled", "no_show"]) {
    test(`doctor cannot retrieve a profile with only a ${status} appointment`, async () => {
        const db = createDatabase({ appointments: appointmentRowsFor([status]) });
        const res = createResponse();

        await getPatientById(patientRequest(db), res);

        assert.equal(res.statusCode, 404);
        assert.equal(res.body.message, "Patient not found.");
    });
}

test("a cancelled appointment does not invalidate another eligible appointment", async () => {
    const db = createDatabase({
        appointments: appointmentRowsFor(["cancelled", "completed"])
    });
    const res = createResponse();

    await getPatientById(patientRequest(db), res);

    assert.equal(res.statusCode, 200);
});

test("doctor cannot retrieve an unrelated patient by changing the patient ID", async () => {
    const db = createDatabase({
        patients: [defaultPatient(11, 21)],
        users: [{ user_id: "21", full_name: "Other patient" }],
        appointments: appointmentRowsFor(["scheduled"], "10")
    });
    const res = createResponse();

    await getPatientById(patientRequest(db, "doctor", { patientId: "11" }), res);

    assert.equal(res.statusCode, 404);
    assert.equal(res.body.message, "Patient not found.");
});

test("missing doctor profile blocks patient list and individual access", async () => {
    const db = createDatabase({ doctors: [] });
    const listRes = createResponse();
    const detailRes = createResponse();

    await getPatients(patientRequest(db), listRes);
    await getPatientById(patientRequest(db), detailRes);

    assert.equal(listRes.statusCode, 403);
    assert.equal(detailRes.statusCode, 403);
});

test("appointment relationship lookup failure fails closed", async () => {
    const db = createDatabase({
        errors: { appointments: { message: "lookup failed" } }
    });
    const res = createResponse();

    await getPatientById(patientRequest(db), res);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.patient, undefined);
});

test("doctor profile lookup failure blocks patient access", async () => {
    const db = createDatabase({ errors: { doctors: { message: "doctor lookup failed" } } });
    const res = createResponse();

    await getPatients(patientRequest(db), res);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.patients, undefined);
});

test("doctor identity comes from the linked profile, not request parameters", async () => {
    const db = createDatabase({
        doctors: [{ doctor_id: "31", user_id: "20" }],
        appointments: appointmentRowsFor(["scheduled"], "10", "31")
    });
    const res = createResponse();

    await getPatients(patientRequest(db), res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.patients.map((patient) => patient.patient_id), ["10"]);
    assert.equal(db.queries.find((query) => query.table === "doctors").filters.user_id, "20");
    const userQuery = db.queries.find((query) => query.table === "users");
    assert.equal(userQuery.selection, "user_id, full_name");
    assert.equal("registered_at" in res.body.patients[0], false);
});

test("admin and receptionist patient directory workflows remain available with limited list fields", async () => {
    for (const role of ["admin", "receptionist"]) {
        const db = createDatabase();
        const res = createResponse();

        await getPatients(patientRequest(db, role), res);

        assert.equal(res.statusCode, 200);
        assert.deepEqual(Object.keys(res.body.patients[0]).sort(), [
            "email", "full_name", "patient_id", "phone", "registered_at", "status"
        ]);
        assert.equal(res.body.patients[0].registered_at, "2026-01-02T03:04:05.000Z");
    }
});

test("admin and receptionist can still create and update patient profiles", async () => {
    for (const role of ["admin", "receptionist"]) {
        const db = createDatabase({ patients: [] });
        const createRes = createResponse();
        const createReq = patientRequest(db, role);
        createReq.body = {
            user_id: "20",
            date_of_birth: "1990-01-01",
            gender: "Other",
            address: "Address"
        };
        const patientController = require("../src/controllers/patientController");
        await patientController.createPatient(createReq, createRes);
        assert.equal(createRes.statusCode, 201);
        assert.equal(db.state.insertedPatient.user_id, "20");

        const updateRes = createResponse();
        const updateReq = patientRequest(db, role);
        updateReq.params.id = "99";
        updateReq.body = { address: "Updated address" };
        await patientController.updatePatient(updateReq, updateRes);
        assert.equal(updateRes.statusCode, 200);
        assert.equal(db.state.updateValues.address, "Updated address");
    }
});

test("patient self-profile uses only the authenticated linked user ID", async () => {
    const db = createDatabase({
        patients: [defaultPatient(10, 20), defaultPatient(11, 21)],
        users: [
            { user_id: "20", full_name: "Own profile", email: "own@example.test" },
            { user_id: "21", full_name: "Other profile", email: "other@example.test" }
        ]
    });
    const req = patientRequest(db, "patient", { userId: "20" });
    const res = createResponse();

    await getMyPatientProfile(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.patient.patient_id, "10");
    assert.equal(res.body.patient.full_name, "Own profile");
    assert.equal(db.queries.find((query) => query.table === "patients").filters.user_id, "20");
    assert.equal(JSON.stringify(res.body).includes("password_hash"), false);
});

test("patient self-profile denies non-patient roles", async () => {
    const db = createDatabase();
    const res = createResponse();

    await getMyPatientProfile(patientRequest(db, "doctor"), res);

    assert.equal(res.statusCode, 403);
});

test("appointment detail response contains only the patient summary fields", async () => {
    const queries = [];
    const appointment = {
        appointment_id: "70",
        patient_id: "10",
        doctor_id: "30",
        department_id: "5",
        appointment_date: "2026-05-02",
        appointment_time: "09:30",
        status: "scheduled"
    };
    const rows = {
        doctors: [
            { doctor_id: "30", user_id: "20", department_id: "5", specialization: "General Medicine" }
        ],
        appointments: [appointment],
        patients: [defaultPatient(10, 21)],
        departments: [{ department_id: "5", department_name: "General" }],
        users: [
            { user_id: "20", full_name: "Doctor One" },
            { user_id: "21", full_name: "Patient One", email: "patient@example.test" }
        ]
    };
    const supabase = {
        from(table) {
            const query = {
                table,
                filters: {},
                selection: null,
                select(columns) { this.selection = columns; return this; },
                order() { return this; },
                eq(column, value) { this.filters[column] = String(value); return this; },
                in(column, values) { this.filters[column] = values.map(String); return this; },
                async maybeSingle() {
                    const data = (rows[table] || []).find((row) =>
                        Object.entries(this.filters).every(([key, value]) => String(row[key]) === value)
                    ) || null;
                    return { data, error: null };
                },
                then(resolve, reject) {
                    const data = (rows[table] || []).filter((row) =>
                        Object.entries(this.filters).every(([key, value]) =>
                            Array.isArray(value) ? value.includes(String(row[key])) : String(row[key]) === value
                        )
                    );
                    return Promise.resolve({ data, error: null }).then(resolve, reject);
                }
            };
            queries.push(query);
            return query;
        }
    };
    const req = {
        params: { id: "70" },
        auth: { role: "doctor", profile: { user_id: "20" } },
        supabase
    };
    const res = createResponse();

    await getAppointmentById(req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.appointment.patient, {
        patient_id: "10",
        full_name: "Patient One"
    });
    assert.equal("address" in res.body.appointment.patient, false);
    assert.equal("email" in res.body.appointment.patient, false);
    assert.equal(queries.find((query) => query.table === "patients").selection, "patient_id, user_id");
});

test("appointment list response also contains only the patient summary fields", async () => {
    const queries = [];
    const appointment = {
        appointment_id: "70",
        patient_id: "10",
        doctor_id: "30",
        department_id: "5",
        appointment_date: "2026-05-02",
        appointment_time: "09:30",
        status: "scheduled"
    };
    const rows = {
        doctors: [
            { doctor_id: "30", user_id: "20", department_id: "5", specialization: "General Medicine" }
        ],
        appointments: [appointment],
        patients: [defaultPatient(10, 21)],
        departments: [{ department_id: "5", department_name: "General" }],
        users: [
            { user_id: "20", full_name: "Doctor One" },
            { user_id: "21", full_name: "Patient One", email: "patient@example.test" }
        ]
    };
    const supabase = {
        from(table) {
            const query = {
                table,
                filters: {},
                selection: null,
                select(columns) { this.selection = columns; return this; },
                order() { return this; },
                eq(column, value) { this.filters[column] = String(value); return this; },
                in(column, values) { this.filters[column] = values.map(String); return this; },
                async maybeSingle() {
                    const data = (rows[table] || []).find((row) =>
                        Object.entries(this.filters).every(([key, value]) => String(row[key]) === value)
                    ) || null;
                    return { data, error: null };
                },
                then(resolve, reject) {
                    const data = (rows[table] || []).filter((row) =>
                        Object.entries(this.filters).every(([key, value]) =>
                            Array.isArray(value) ? value.includes(String(row[key])) : String(row[key]) === value
                        )
                    );
                    return Promise.resolve({ data, error: null }).then(resolve, reject);
                }
            };
            queries.push(query);
            return query;
        }
    };
    const req = {
        auth: { role: "doctor", profile: { user_id: "20" } },
        supabase
    };
    const res = createResponse();

    await getAppointments(req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.appointments[0].patient, {
        patient_id: "10",
        full_name: "Patient One"
    });
    assert.equal("address" in res.body.appointments[0].patient, false);
    assert.equal("email" in res.body.appointments[0].patient, false);
    assert.equal(queries.find((query) => query.table === "patients").selection, "patient_id, user_id");
});
