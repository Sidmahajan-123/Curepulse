const test = require("node:test");
const assert = require("node:assert/strict");
const {
    createAdmission,
    updateAdmission
} = require("../src/controllers/admissionController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

test("admin admission creation marks the assigned bed as occupied", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [],
            beds: [{ bed_id: 2, status: "available" }]
        }
    });
    const res = createResponse();

    await createAdmission(
        createRequest({
            role: "admin",
            body: { patient_id: 10, doctor_id: 30, bed_id: 2 },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.beds[0].status, "occupied");
    assert.equal(state.tables.admissions.length, 1);
});

test("doctor admission creation marks the assigned bed as occupied", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            doctors: [{ user_id: 20, doctor_id: 30 }],
            appointments: [{ patient_id: 10, doctor_id: 30, status: "scheduled" }],
            admissions: [],
            beds: [{ bed_id: 2, status: "available" }]
        }
    });
    const res = createResponse();

    await createAdmission(
        createRequest({
            role: "doctor",
            body: { patient_id: 10, bed_id: 2 },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.beds[0].status, "occupied");
});

test("a failed bed update rolls back the created admission", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [],
            beds: [{ bed_id: 2, status: "available" }]
        },
        updateErrors: { beds: new Error("bed update failed") }
    });
    const res = createResponse();

    await createAdmission(
        createRequest({
            role: "admin",
            body: { patient_id: 10, doctor_id: 30, bed_id: 2 },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 500);
    assert.equal(state.tables.admissions.length, 0);
    assert.equal(state.tables.beds[0].status, "available");
});

test("changing admission status to discharged frees the bed", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [
                { admission_id: 50, patient_id: 10, doctor_id: 30, bed_id: 2, status: "admitted" }
            ],
            beds: [{ bed_id: 2, status: "occupied" }]
        }
    });
    const res = createResponse();

    await updateAdmission(
        createRequest({ role: "admin", params: { id: "50" }, body: { status: "discharged" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(state.tables.admissions[0].status, "discharged");
    assert.equal(state.tables.beds[0].status, "available");
});

test("changing the bed reassigns occupancy from the old bed to the new bed", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [
                { admission_id: 50, patient_id: 10, doctor_id: 30, bed_id: 2, status: "admitted" }
            ],
            beds: [
                { bed_id: 2, status: "occupied" },
                { bed_id: 3, status: "available" }
            ]
        }
    });
    const res = createResponse();

    await updateAdmission(
        createRequest({ role: "admin", params: { id: "50" }, body: { bed_id: 3 }, supabase }),
        res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(state.tables.admissions[0].bed_id, 3);
    assert.equal(state.tables.beds.find((bed) => bed.bed_id === 2).status, "available");
    assert.equal(state.tables.beds.find((bed) => bed.bed_id === 3).status, "occupied");
});

test("a failed admission update reverts the bed change", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            admissions: [
                { admission_id: 50, patient_id: 10, doctor_id: 30, bed_id: 2, status: "admitted" }
            ],
            beds: [{ bed_id: 2, status: "occupied" }]
        },
        updateErrors: { admissions: new Error("admission update failed") }
    });
    const res = createResponse();

    await updateAdmission(
        createRequest({ role: "admin", params: { id: "50" }, body: { status: "discharged" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 500);
    assert.equal(state.tables.beds[0].status, "occupied");
    assert.equal(state.tables.admissions[0].status, "admitted");
});