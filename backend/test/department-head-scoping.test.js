const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

const {
    getDepartments,
    getDepartmentById,
    updateDepartment,
    deleteDepartment
} = require("../src/controllers/departmentController");
const { getDoctors, getDoctorById } = require("../src/controllers/doctorController");
const { getAppointments, getAppointmentById } = require("../src/controllers/appointmentController");
const { getDepartmentRevenue, getAppointmentStatistics } = require("../src/controllers/reportController");

const authControllerPath = require.resolve("../src/controllers/authController");
const staffControllerPath = require.resolve("../src/controllers/staffController");
const previousAuth = require.cache[authControllerPath];
const previousStaff = require.cache[staffControllerPath];

const loadStaffWithDb = (users) => {
    const { supabase } = createMockSupabase({ tables: { users } });
    // Add minimal neq/range/or compatibility to mock query builder
    const wrapped = {
        from(table) {
            const q = supabase.from(table);
            const filters = [];
            const origSelect = q.select.bind(q);
            q.select = (cols, opts) => {
                origSelect(cols, opts);
                return q;
            };
            q.neq = (k, v) => {
                filters.push((row) => String(row[k]) !== String(v));
                return q;
            };
            q.or = () => q;
            q.range = () => q;
            const origExec = q.execute.bind(q);
            q.execute = async () => {
                const res = await origExec();
                if (res.data && filters.length) {
                    const filtered = res.data.filter((r) => filters.every((fn) => fn(r)));
                    return { ...res, data: filtered, count: filtered.length };
                }
                return res;
            };
            return q;
        }
    };
    require.cache[authControllerPath] = {
        id: authControllerPath,
        filename: authControllerPath,
        loaded: true,
        exports: { createServiceClient: () => wrapped }
    };
    delete require.cache[staffControllerPath];
    return require("../src/controllers/staffController");
};

test.after(() => {
    if (previousAuth) require.cache[authControllerPath] = previousAuth;
    else delete require.cache[authControllerPath];
    if (previousStaff) require.cache[staffControllerPath] = previousStaff;
    else delete require.cache[staffControllerPath];
});

test("department_head can access own department and is denied cross-department access", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            departments: [
                { department_id: 2, department_name: "Cardiology", status: "active" },
                { department_id: 3, department_name: "Neurology", status: "active" }
            ]
        }
    });

    const listRes = createResponse();
    await getDepartments(
        createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, supabase }),
        listRes
    );
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.departments.length, 1);
    assert.equal(listRes.body.departments[0].department_id, 2);

    const ownRes = createResponse();
    await getDepartmentById(
        createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, params: { id: "2" }, supabase }),
        ownRes
    );
    assert.equal(ownRes.statusCode, 200);

    const crossRes = createResponse();
    await getDepartmentById(
        createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, params: { id: "3" }, supabase }),
        crossRes
    );
    assert.equal(crossRes.statusCode, 403);
});

test("department_head is blocked from modifying or deleting another department or manipulating query department_id", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            departments: [
                { department_id: 2, department_name: "Cardiology", status: "active" },
                { department_id: 3, department_name: "Neurology", status: "active" }
            ]
        }
    });

    const updRes = createResponse();
    await updateDepartment(
        createRequest({
            role: "department_head",
            profile: { user_id: 50, department_id: 2 },
            params: { id: "3" },
            body: { department_name: "Hacked" },
            supabase
        }),
        updRes
    );
    assert.equal(updRes.statusCode, 403);

    const delRes = createResponse();
    await deleteDepartment(
        createRequest({
            role: "department_head",
            profile: { user_id: 50, department_id: 2 },
            params: { id: "3" },
            supabase
        }),
        delRes
    );
    assert.equal(delRes.statusCode, 403);

    const manipReq = createRequest({
        role: "department_head",
        profile: { user_id: 50, department_id: 2 },
        supabase
    });
    manipReq.query = { department_id: "3" };
    const manipRes = createResponse();
    await getDepartments(manipReq, manipRes);
    assert.equal(manipRes.statusCode, 403);
});

test("department_head sees only same-department doctors and cannot fetch cross-department doctor", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            doctors: [
                { doctor_id: 10, user_id: 101, department_id: 2, specialization: "Cardio" },
                { doctor_id: 11, user_id: 102, department_id: 3, specialization: "Neuro" }
            ],
            users: [
                { user_id: 101, full_name: "Dr Cardio", email: "c@x.test", phone: "1", role: "doctor", status: "active" },
                { user_id: 102, full_name: "Dr Neuro", email: "n@x.test", phone: "2", role: "doctor", status: "active" }
            ],
            departments: [
                { department_id: 2, department_name: "Cardiology" },
                { department_id: 3, department_name: "Neurology" }
            ]
        }
    });

    const listRes = createResponse();
    await getDoctors(
        createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, supabase }),
        listRes
    );
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.doctors.length, 1);
    assert.equal(listRes.body.doctors[0].doctor_id, 10);

    const crossRes = createResponse();
    await getDoctorById(
        createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, params: { id: "11" }, supabase }),
        crossRes
    );
    assert.equal(crossRes.statusCode, 403);
});

test("department_head sees only same-department staff and cannot access other department staff", async () => {
    const { listStaff, getStaff } = loadStaffWithDb([
        { user_id: 1, full_name: "Staff Cardio", email: "s1@x.test", role: "doctor", status: "active", department_id: 2 },
        { user_id: 2, full_name: "Staff Neuro", email: "s2@x.test", role: "doctor", status: "active", department_id: 3 }
    ]);

    const listRes = createResponse();
    await listStaff(
        { auth: { role: "department_head", profile: { user_id: 50, department_id: 2 } }, query: {} },
        listRes
    );
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.length, 1);
    assert.equal(listRes.body.data[0].user_id, 1);

    const crossRes = createResponse();
    await getStaff(
        { auth: { role: "department_head", profile: { user_id: 50, department_id: 2 } }, params: { id: "2" } },
        crossRes
    );
    assert.equal(crossRes.statusCode, 403);

    const adminList = createResponse();
    await listStaff({ auth: { role: "admin", profile: { user_id: 99 } }, query: {} }, adminList);
    assert.equal(adminList.statusCode, 200);
    assert.equal(adminList.body.data.length, 2);
});

test("department_head sees only same-department appointments and reports; admin retains global access", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            appointments: [
                { appointment_id: 1, patient_id: 1, doctor_id: 10, department_id: 2, appointment_date: "2026-12-01", appointment_time: "09:00", status: "confirmed" },
                { appointment_id: 2, patient_id: 2, doctor_id: 11, department_id: 3, appointment_date: "2026-12-01", appointment_time: "10:00", status: "scheduled" }
            ],
            patients: [{ patient_id: 1, user_id: 201 }, { patient_id: 2, user_id: 202 }],
            doctors: [{ doctor_id: 10, user_id: 101, department_id: 2 }, { doctor_id: 11, user_id: 102, department_id: 3 }],
            departments: [{ department_id: 2, department_name: "Cardiology" }, { department_id: 3, department_name: "Neurology" }],
            users: [{ user_id: 201, full_name: "Pat 1" }, { user_id: 202, full_name: "Pat 2" }, { user_id: 101, full_name: "Doc 1" }, { user_id: 102, full_name: "Doc 2" }],
            payments: [
                { invoice_id: 1, amount: "100.00", payment_status: "completed", payment_date: "2026-12-01" },
                { invoice_id: 2, amount: "200.00", payment_status: "completed", payment_date: "2026-12-01" }
            ],
            invoices: [
                { invoice_id: 1, appointment_id: 1, admission_id: null },
                { invoice_id: 2, appointment_id: 2, admission_id: null }
            ]
        }
    });

    const apptList = createResponse();
    await getAppointments(createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, supabase }), apptList);
    assert.equal(apptList.statusCode, 200);
    assert.equal(apptList.body.appointments.length, 1);
    assert.equal(apptList.body.appointments[0].appointment_id, 1);

    const crossAppt = createResponse();
    await getAppointmentById(createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, params: { id: "2" }, supabase }), crossAppt);
    assert.equal(crossAppt.statusCode, 403);

    const revRes = createResponse();
    const revReq = createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, supabase });
    revReq.query = {};
    await getDepartmentRevenue(revReq, revRes);
    assert.equal(revRes.statusCode, 200);
    assert.equal(revRes.body.data.length, 1);
    assert.equal(revRes.body.data[0].department_id, 2);

    const statRes = createResponse();
    await getAppointmentStatistics(createRequest({ role: "department_head", profile: { user_id: 50, department_id: 2 }, supabase }), statRes);
    assert.equal(statRes.statusCode, 200);
    assert.equal(statRes.body.data.confirmed, 1);
    assert.equal(statRes.body.data.scheduled, 0);

    const adminAppt = createResponse();
    await getAppointments(createRequest({ role: "admin", profile: { user_id: 99 }, supabase }), adminAppt);
    assert.equal(adminAppt.statusCode, 200);
    assert.equal(adminAppt.body.appointments.length, 2);
});
