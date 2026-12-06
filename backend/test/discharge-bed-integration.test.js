const test = require("node:test");
const assert = require("node:assert/strict");
const { createDischarge } = require("../src/controllers/dischargeController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

test("admin discharge frees the bed linked to the admission", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [
                { admission_id: 50, patient_id: 10, doctor_id: 30, bed_id: 2, status: "admitted" }
            ],
            beds: [{ bed_id: 2, status: "occupied" }],
            discharges: []
        }
    });
    const res = createResponse();

    await createDischarge(
        createRequest({
            role: "admin",
            body: { admission_id: 50, discharge_summary: "Recovered" },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.beds[0].status, "available");
    assert.equal(state.tables.discharges.length, 1);
});

test("doctor discharge frees the bed for an authorized admission", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            doctors: [{ user_id: 20, doctor_id: 30 }],
            appointments: [{ patient_id: 10, doctor_id: 30, status: "completed" }],
            admissions: [
                { admission_id: 50, patient_id: 10, doctor_id: 30, bed_id: 2, status: "admitted" }
            ],
            beds: [{ bed_id: 2, status: "occupied" }],
            discharges: []
        }
    });
    const res = createResponse();

    await createDischarge(
        createRequest({
            role: "doctor",
            body: { admission_id: 50, discharge_summary: "Recovered" },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.beds[0].status, "available");
});

test("a failed bed update rolls back the created discharge", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [
                { admission_id: 50, patient_id: 10, doctor_id: 30, bed_id: 2, status: "admitted" }
            ],
            beds: [{ bed_id: 2, status: "occupied" }],
            discharges: []
        },
        updateErrors: { beds: new Error("bed update failed") }
    });
    const res = createResponse();

    await createDischarge(
        createRequest({
            role: "admin",
            body: { admission_id: 50, discharge_summary: "Recovered" },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 500);
    assert.equal(state.tables.discharges.length, 0);
    assert.equal(state.tables.beds[0].status, "occupied");
});

test("a discharge for an admission without a linked bed still succeeds", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [
                { admission_id: 50, patient_id: 10, doctor_id: 30, status: "admitted" }
            ],
            beds: [],
            discharges: []
        }
    });
    const res = createResponse();

    await createDischarge(
        createRequest({
            role: "admin",
            body: { admission_id: 50, discharge_summary: "Recovered" },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.discharges.length, 1);
});