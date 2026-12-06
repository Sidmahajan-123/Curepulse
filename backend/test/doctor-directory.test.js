const test = require("node:test");
const assert = require("node:assert/strict");
const { getDoctors, getDoctorById } = require("../src/controllers/doctorController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

const tables = () => ({
    doctors: [
        {
            doctor_id: 3,
            user_id: 33,
            department_id: 2,
            specialization: "Family Medicine",
            qualification: "MBBS",
            experience_years: 5,
            consultation_fee: 100
        }
    ],
    users: [
        {
            user_id: 33,
            full_name: "Dr Public",
            email: "private@example.test",
            phone: "9999999999",
            role: "doctor",
            status: "active"
        }
    ],
    departments: [{ department_id: 2, department_name: "General" }]
});

test("patient doctor directory omits email, phone, role and status", async () => {
    const { supabase } = createMockSupabase({ tables: tables() });
    const res = createResponse();

    await getDoctors(createRequest({ role: "patient", supabase }), res);

    assert.equal(res.statusCode, 200);
    const doctor = res.body.doctors[0];
    assert.equal(doctor.full_name, "Dr Public");
    assert.equal(doctor.department_name, "General");
    assert.equal(Object.hasOwn(doctor, "email"), false);
    assert.equal(Object.hasOwn(doctor, "phone"), false);
    assert.equal(Object.hasOwn(doctor, "role"), false);
    assert.equal(Object.hasOwn(doctor, "status"), false);
});

test("admin doctor directory still includes contact and status fields", async () => {
    const { supabase } = createMockSupabase({ tables: tables() });
    const res = createResponse();

    await getDoctors(createRequest({ role: "admin", supabase }), res);

    assert.equal(res.statusCode, 200);
    const doctor = res.body.doctors[0];
    assert.equal(doctor.email, "private@example.test");
    assert.equal(doctor.phone, "9999999999");
    assert.equal(doctor.role, "doctor");
    assert.equal(doctor.status, "active");
});

test("patient doctor detail omits contact and status fields", async () => {
    const { supabase } = createMockSupabase({ tables: tables() });
    const res = createResponse();

    await getDoctorById(
        createRequest({ role: "patient", params: { id: "3" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 200);
    const doctor = res.body.doctor;
    assert.equal(doctor.full_name, "Dr Public");
    assert.equal(Object.hasOwn(doctor, "email"), false);
    assert.equal(Object.hasOwn(doctor, "phone"), false);
    assert.equal(Object.hasOwn(doctor, "role"), false);
    assert.equal(Object.hasOwn(doctor, "status"), false);
});

test("admin doctor detail still includes contact and status fields", async () => {
    const { supabase } = createMockSupabase({ tables: tables() });
    const res = createResponse();

    await getDoctorById(
        createRequest({ role: "admin", params: { id: "3" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 200);
    const doctor = res.body.doctor;
    assert.equal(doctor.email, "private@example.test");
    assert.equal(doctor.phone, "9999999999");
    assert.equal(doctor.status, "active");
});