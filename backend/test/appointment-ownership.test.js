const test = require("node:test");
const assert = require("node:assert/strict");
const { updateAppointment } = require("../src/controllers/appointmentController");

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

const createRequest = ({ role, patientId, doctorId, appointment, body, appointmentId = "100" }) => {
    const queries = [];

    return {
        req: {
            params: { id: appointmentId },
            body,
            auth: {
                role,
                patientId,
                profile: { user_id: "20" }
            },
            supabase: {
                from(table) {
                    const filters = {};
                    const query = {
                        table,
                        filters,
                        select() {
                            return this;
                        },
                        update(values) {
                            this.updateValues = values;
                            return this;
                        },
                        eq(column, value) {
                            filters[column] = String(value);
                            return this;
                        },
                        async maybeSingle() {
                            if (table === "doctors") {
                                return {
                                    data: { doctor_id: doctorId },
                                    error: null
                                };
                            }

                            const belongsToRequest =
                                filters.appointment_id === String(appointment?.appointment_id) &&
                                (role !== "patient" ||
                                    filters.patient_id === String(patientId)) &&
                                (role !== "doctor" ||
                                    filters.doctor_id === String(doctorId));

                            if (!belongsToRequest) {
                                return { data: null, error: null };
                            }

                            return { data: appointment, error: null };
                        }
                    };

                    queries.push(query);
                    return query;
                }
            }
        },
        queries
    };
};

test("patient cancellation is scoped to the authenticated patient profile", async () => {
    const appointment = {
        appointment_id: "100",
        patient_id: "10",
        doctor_id: "30",
        status: "scheduled"
    };
    const { req, queries } = createRequest({
        role: "patient",
        patientId: "10",
        appointment,
        body: { status: "cancelled" }
    });
    const res = createResponse();

    await updateAppointment(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(queries[0].filters.patient_id, "10");
    assert.equal(queries[1].filters.patient_id, "10");
    assert.deepEqual(queries[1].updateValues, { status: "cancelled" });
});

test("patient cannot update another patient's appointment", async () => {
    const { req, queries } = createRequest({
        role: "patient",
        patientId: "10",
        appointment: null,
        body: { status: "cancelled" }
    });
    const res = createResponse();

    await updateAppointment(req, res);

    assert.equal(res.statusCode, 404);
    assert.equal(queries[0].filters.patient_id, "10");
});

test("patient cannot cancel an appointment by supplying another appointment ID", async () => {
    const { req, queries } = createRequest({
        role: "patient",
        patientId: "10",
        appointmentId: "101",
        appointment: {
            appointment_id: "100",
            patient_id: "10",
            doctor_id: "30",
            status: "scheduled"
        },
        body: { status: "cancelled" }
    });
    const res = createResponse();

    await updateAppointment(req, res);

    assert.equal(res.statusCode, 404);
    assert.equal(queries[0].filters.appointment_id, "101");
});

test("patient cannot override patient_id while cancelling", async () => {
    const { req, queries } = createRequest({
        role: "patient",
        patientId: "10",
        appointment: {
            appointment_id: "100",
            patient_id: "10",
            doctor_id: "30",
            status: "scheduled"
        },
        body: { status: "cancelled", patient_id: "11" }
    });
    const res = createResponse();

    await updateAppointment(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(queries.length, 1);
});

test("doctor cannot update an appointment assigned to another doctor", async () => {
    const { req, queries } = createRequest({
        role: "doctor",
        doctorId: "20",
        appointment: null,
        body: { status: "completed" }
    });
    const res = createResponse();

    await updateAppointment(req, res);

    assert.equal(res.statusCode, 404);
    assert.equal(queries[0].filters.user_id, "20");
    assert.equal(queries[1].filters.doctor_id, "20");
});

test("doctor cannot reassign an appointment while changing its status", async () => {
    const { req, queries } = createRequest({
        role: "doctor",
        doctorId: "30",
        appointment: {
            appointment_id: "100",
            patient_id: "10",
            doctor_id: "30",
            status: "scheduled"
        },
        body: { status: "completed", patient_id: "11", doctor_id: "31" }
    });
    const res = createResponse();

    await updateAppointment(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(queries.some((query) => query.updateValues), false);
});
