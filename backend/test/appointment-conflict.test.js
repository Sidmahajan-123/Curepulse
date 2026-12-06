const test = require("node:test");
const assert = require("node:assert/strict");
const { createAppointment } = require("../src/controllers/appointmentController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

const baseTables = (appointments = []) => ({
    patients: [{ patient_id: 10 }],
    doctors: [{ doctor_id: 30, department_id: 3 }],
    departments: [{ department_id: 3 }],
    appointments
});

const body = {
    patient_id: 10,
    doctor_id: 30,
    appointment_date: "2026-12-01",
    appointment_time: "09:00"
};

test("overlapping appointment for the same doctor is rejected with 409", async () => {
    const { state, supabase } = createMockSupabase({
        tables: baseTables([
            { appointment_id: 1, doctor_id: 30, appointment_date: "2026-12-01", appointment_time: "09:00:00", status: "scheduled" }
        ])
    });
    const res = createResponse();

    await createAppointment(createRequest({ role: "admin", body, supabase }), res);

    assert.equal(res.statusCode, 409);
    assert.equal(state.tables.appointments.length, 1);
});

test("a different time for the same doctor is allowed", async () => {
    const { state, supabase } = createMockSupabase({
        tables: baseTables([
            { appointment_id: 1, doctor_id: 30, appointment_date: "2026-12-01", appointment_time: "10:00:00", status: "scheduled" }
        ])
    });
    const res = createResponse();

    await createAppointment(createRequest({ role: "admin", body, supabase }), res);

    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.appointments.length, 2);
});

test("cancelled appointments do not block a new booking", async () => {
    const { state, supabase } = createMockSupabase({
        tables: baseTables([
            { appointment_id: 1, doctor_id: 30, appointment_date: "2026-12-01", appointment_time: "09:00", status: "cancelled" }
        ])
    });
    const res = createResponse();

    await createAppointment(createRequest({ role: "admin", body, supabase }), res);

    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.appointments.length, 2);
});

test("the same time on a different date is allowed", async () => {
    const { state, supabase } = createMockSupabase({
        tables: baseTables([
            { appointment_id: 1, doctor_id: 30, appointment_date: "2026-12-02", appointment_time: "09:00", status: "confirmed" }
        ])
    });
    const res = createResponse();

    await createAppointment(createRequest({ role: "admin", body, supabase }), res);

    assert.equal(res.statusCode, 201);
});

test("conflict-check failures fail closed with 500", async () => {
    const { state, supabase } = createMockSupabase({
        tables: baseTables([]),
        errors: { appointments: new Error("conflict check failed") }
    });
    const res = createResponse();

    await createAppointment(createRequest({ role: "admin", body, supabase }), res);

    assert.equal(res.statusCode, 500);
    assert.equal(state.tables.appointments.length, 0);
});