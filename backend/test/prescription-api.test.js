const test = require("node:test");
const assert = require("node:assert/strict");
const {
    createPrescription,
    listPrescriptions,
    getPrescription,
    updatePrescription
} = require("../src/controllers/prescriptionController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

const doctorProfile = { user_id: "20" };
const patientProfile = { user_id: "20" };

test("doctor can create a prescription with items", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            doctors: [{ doctor_id: 30, user_id: 20 }],
            patients: [{ patient_id: 10 }],
            prescriptions: [],
            prescription_items: []
        }
    });
    const res = createResponse();
    await createPrescription(
        createRequest({
            role: "doctor",
            profile: doctorProfile,
            body: { patient_id: 10, items: [{ medicine_name: "Med", dosage: "1 tab", frequency: "OD" }] },
            supabase
        }),
        res
    );
    assert.equal(res.statusCode, 201);
    assert.equal(state.tables.prescriptions.length, 1);
    assert.equal(state.tables.prescription_items.length, 1);
});

test("doctor cannot prescribe under another doctor", async () => {
    const { supabase } = createMockSupabase({
        tables: { doctors: [{ doctor_id: 30, user_id: 20 }], patients: [{ patient_id: 10 }], prescriptions: [], prescription_items: [] }
    });
    const res = createResponse();
    await createPrescription(
        createRequest({
            role: "doctor",
            profile: doctorProfile,
            body: { patient_id: 10, doctor_id: 31, items: [{ medicine_name: "Med", dosage: "1", frequency: "OD" }] },
            supabase
        }),
        res
    );
    assert.equal(res.statusCode, 403);
});

test("prescription without valid items is rejected", async () => {
    const { state, supabase } = createMockSupabase({
        tables: { doctors: [{ doctor_id: 30, user_id: 20 }], patients: [{ patient_id: 10 }], prescriptions: [], prescription_items: [] }
    });
    const res = createResponse();
    await createPrescription(
        createRequest({ role: "doctor", profile: doctorProfile, body: { patient_id: 10, items: [] }, supabase }),
        res
    );
    assert.equal(res.statusCode, 400);
    assert.equal(state.tables.prescriptions.length, 0);
});

test("patient list is scoped to the patient's own records", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            patients: [{ patient_id: 10, user_id: 20 }],
            prescriptions: [
                { prescription_id: 1, patient_id: 10, doctor_id: 30 },
                { prescription_id: 2, patient_id: 11, doctor_id: 30 }
            ]
        }
    });
    const res = createResponse();
    await listPrescriptions(createRequest({ role: "patient", profile: patientProfile, supabase }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].patient_id, 10);
});

test("doctor list is scoped to the doctor's own records", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            doctors: [{ doctor_id: 30, user_id: 20 }],
            prescriptions: [
                { prescription_id: 1, patient_id: 10, doctor_id: 30 },
                { prescription_id: 2, patient_id: 10, doctor_id: 31 }
            ]
        }
    });
    const res = createResponse();
    await listPrescriptions(createRequest({ role: "doctor", profile: doctorProfile, supabase }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].doctor_id, 30);
});

test("patient cannot read another patient's prescription", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            patients: [{ patient_id: 10, user_id: 20 }],
            prescriptions: [{ prescription_id: 1, patient_id: 11, doctor_id: 30 }],
            prescription_items: []
        }
    });
    const res = createResponse();
    await getPrescription(
        createRequest({ role: "patient", profile: patientProfile, params: { id: "1" }, supabase }),
        res
    );
    assert.equal(res.statusCode, 403);
});

test("doctor can update their own prescription", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            doctors: [{ doctor_id: 30, user_id: 20 }],
            prescriptions: [{ prescription_id: 1, patient_id: 10, doctor_id: 30, notes: null }],
            prescription_items: []
        }
    });
    const res = createResponse();
    await updatePrescription(
        createRequest({ role: "doctor", profile: doctorProfile, params: { id: "1" }, body: { notes: "Updated" }, supabase }),
        res
    );
    assert.equal(res.statusCode, 200);
    assert.equal(state.tables.prescriptions[0].notes, "Updated");
});