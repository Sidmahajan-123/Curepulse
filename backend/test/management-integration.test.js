const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = (name) => fs.readFileSync(path.resolve(__dirname, `../../Frontend/assets/js/${name}`), "utf8");

const makeElement = () => ({
    textContent: "", value: "", hidden: false, disabled: false, required: false,
    className: "", title: "", dataset: {}, style: {}, attributes: {}, children: [], rows: [],
    addEventListener(name, handler) { this.handlers ||= {}; this.handlers[name] = handler; },
    setAttribute(name, value) { this.attributes[name] = value; },
    appendChild(child) { this.children.push(child); return child; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = [...children]; this.rows = []; },
    insertRow() {
        const row = makeElement();
        row.cells = [];
        row.insertCell = () => { const cell = makeElement(); row.cells.push(cell); return cell; };
        this.rows.push(row);
        return row;
    },
    focus() {},
    scrollIntoView() {},
    reset() {},
    querySelectorAll() { return this.rows.length ? this.rows : this.children; }
});

const harness = ({ file, role, responses = {}, requestErrors = {}, confirm = true, delayPost = false }) => {
    const calls = [];
    const elements = new Map();
    const user = { role, full_name: "Verified Account" };
    const location = { href: "" };
    const getEl = (id) => {
        if (!elements.has(id)) elements.set(id, makeElement());
        return elements.get(id);
    };
    const CP = {
        API: { PATIENTS: "/patients", DOCTORS: "/doctors", DEPARTMENTS: "/departments" },
        normalizeRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_"); },
        getArray(response) {
            if (Array.isArray(response)) return response;
            for (const key of ["data", "patients", "doctors", "departments"]) {
                if (Array.isArray(response?.[key])) return response[key];
            }
            return [];
        },
        formatCurrency(value) { return `₹${Number(value).toFixed(2)}`; },
        setLoading(button, loading) { button.disabled = loading; },
        clearSession() { this.cleared = true; },
        getRootPrefix() { return "../"; },
        async get(url) { return this.request(url, "GET"); },
        async post(url, body) { return this.request(url, "POST", body); },
        async put(url, body) { return this.request(url, "PUT", body); },
        async delete(url) { return this.request(url, "DELETE"); },
        async request(url, method, body) {
            calls.push({ url, method, body });
            if (requestErrors[url]) throw requestErrors[url];
            if (delayPost && method === "POST") await new Promise((resolve) => setTimeout(resolve, 15));
            if (!(url in responses)) throw Object.assign(new Error(`Unexpected endpoint ${url}`), { status: 404 });
            return responses[url];
        }
    };
    const document = {
        body: { dataset: {}, style: {} },
        getElementById: getEl,
        createElement: () => makeElement(),
        querySelector: () => null
    };
    const window = { CurePulse: CP, location, confirm: () => confirm };
    vm.runInNewContext(source(file), { window, document, console, encodeURIComponent, setTimeout });
    return { CP, document, window, calls, getEl, user, load: () => CP.loadManagementPage(user) };
};

test("patient directory loads the actual response and details by API ID", async () => {
    const h = harness({ file: "patients.js", role: "doctor", responses: {
        "/patients": { success: true, count: 1, patients: [{ patient_id: 6, full_name: "Assigned Patient" }] },
        "/patients/6": { success: true, patient: { patient_id: 6, full_name: "Assigned Patient", blood_group: "A+" } }
    }});
    await h.load();
    assert.deepEqual(h.calls.map((call) => call.url), ["/patients"]);
    assert.equal(h.getEl("patientsTableBody").rows[0].children[1].textContent, "Assigned Patient");
    await h.getEl("patientsTableBody").handlers.click({ target: { closest: () => ({ dataset: { action: "view", id: "6" } }) } });
    assert.equal(h.calls[1].url, "/patients/6");
    assert.equal(h.getEl("patientDetailPanel").hidden, false);
});

test("patient self-profile uses only /patients/me and exposes no directory action", async () => {
    const h = harness({ file: "patients.js", role: "patient", responses: {
        "/patients/me": { success: true, patient: { patient_id: 8, full_name: "Self", email: "self@example.test" } }
    }});
    await h.load();
    assert.deepEqual(h.calls.map((call) => call.url), ["/patients/me"]);
    assert.equal(h.getEl("patientRegistrationPanel").hidden, true);
    assert.equal(h.getEl("addPatientButton").hidden, true);
    assert.equal(h.getEl("patientsTableBody").rows[0].children[1].textContent, "Self");
});

test("patient creation links an existing user and sends only supported demographic fields", async () => {
    const h = harness({ file: "patients.js", role: "receptionist", responses: {
        "/patients": { patients: [] },
        "/patients": { success: true, patients: [] }
    }});
    // The same collection endpoint is read again after create; inspect the POST contract.
    await h.load();
    h.getEl("patientUserId").value = "22";
    h.getEl("patientDob").value = "2000-01-01";
    h.getEl("patientGender").value = "Female";
    h.getEl("patientAddress").value = "Test address";
    h.getEl("patientForm").handlers.submit; // Harness binds form listeners through the element stub.
    assert.equal(typeof h.getEl("patientForm").handlers.submit, "function");
    h.getEl("patientForm").handlers.submit = h.getEl("patientForm").handlers.submit;
    // API create response is configured dynamically by a request stub below.
    h.CP.request = async (url, method, body) => {
        h.calls.push({ url, method, body });
        if (method === "POST") return { success: true, message: "Patient created successfully.", patient: { patient_id: 11 } };
        return { success: true, patients: [] };
    };
    await h.getEl("patientForm").handlers.submit({ preventDefault() {} });
    const call = h.calls.find((item) => item.method === "POST");
    assert.equal(call.url, "/patients");
    assert.deepEqual(Object.keys(call.body).sort(), ["address", "date_of_birth", "gender", "user_id"]);
    assert.equal(call.body.user_id, 22);
});

test("patient receptionist update cannot change profile identity or admin-only fields", async () => {
    const h = harness({ file: "patients.js", role: "receptionist", responses: {
        "/patients": { patients: [{ patient_id: 4, full_name: "Person" }] },
        "/patients/4": { patient: { patient_id: 4, date_of_birth: "1990-05-03", gender: "Other", address: "Old" } }
    }});
    await h.load();
    await h.getEl("patientsTableBody").handlers.click({ target: { closest: () => ({ dataset: { action: "edit", id: "4" } }) } });
    h.getEl("patientAddress").value = "Updated";
    h.CP.request = async (url, method, body) => {
        h.calls.push({ url, method, body });
        if (method === "PUT") return { success: true, message: "Patient updated successfully." };
        return { success: true, patients: [] };
    };
    await h.getEl("patientForm").handlers.submit({ preventDefault() {} });
    const call = h.calls.find((item) => item.method === "PUT");
    assert.equal(call.url, "/patients/4");
    assert.deepEqual(Object.keys(call.body).sort(), ["address", "date_of_birth", "gender"]);
});

test("doctor page reads doctors and departments without rendering contact fields", async () => {
    const h = harness({ file: "doctors.js", role: "patient", responses: {
        "/doctors": { doctors: [{ doctor_id: 3, full_name: "Dr Public", specialization: "Family Medicine", department_name: "General", email: "private@example.test", phone: "123" }] }
    }});
    await h.load();
    assert.deepEqual(h.calls.map((call) => call.url), ["/doctors"]);
    const card = h.getEl("doctorsList").children[0];
    const cardText = card.children[0].children.map((child) => child.textContent).join(" ");
    assert.match(cardText, /Dr Public/);
    assert.doesNotMatch(cardText, /private@example|123/);
    assert.equal(h.getEl("doctorManagementPanel").hidden, true);
});

test("admin doctor create/update use only controller-supported fields", async () => {
    const h = harness({ file: "doctors.js", role: "admin", responses: {
        "/departments": { departments: [{ department_id: 2, department_name: "General" }] },
        "/doctors": { doctors: [] },
        "/doctors/5": { doctor: { doctor_id: 5, user_id: 33, department_id: 2, specialization: "Internal", qualification: "MBBS", experience_years: "4", consultation_fee: "100" } }
    }});
    await h.load();
    assert.equal(h.getEl("doctorManagementPanel").hidden, false);
    h.getEl("doctorUserId").value = "33";
    h.getEl("doctorDepartment").value = "2";
    h.getEl("doctorExperience").value = "4";
    h.getEl("doctorFee").value = "100";
    h.CP.request = async (url, method, body) => {
        h.calls.push({ url, method, body });
        if (method === "POST") return { message: "Doctor created successfully." };
        if (url === "/doctors") return { doctors: [] };
        return { doctor: { doctor_id: 5, user_id: 33, department_id: 2, experience_years: "4", consultation_fee: "100" } };
    };
    await h.getEl("doctorForm").handlers.submit({ preventDefault() {} });
    const create = h.calls.find((call) => call.method === "POST");
    assert.deepEqual(Object.keys(create.body).sort(), ["consultation_fee", "department_id", "experience_years", "qualification", "specialization", "user_id"]);
    await h.getEl("doctorsList").handlers.click({ target: { closest: () => ({ dataset: { action: "edit", id: "5" } }) } });
    h.getEl("doctorFee").value = "120";
    await h.getEl("doctorForm").handlers.submit({ preventDefault() {} });
    const update = h.calls.find((call) => call.method === "PUT");
    assert.equal(update?.url, "/doctors/5", h.getEl("doctorFormFeedback").textContent);
    assert.equal(Object.hasOwn(update.body, "user_id"), false);
});

test("department management uses list/detail/create/update/delete routes and confirms deletion", async () => {
    const h = harness({ file: "departments.js", role: "admin", responses: {
        "/departments": { departments: [{ department_id: 1, department_name: "General", description: "Care", status: "active" }] },
        "/departments/1": { department: { department_id: 1, department_name: "General", description: "Care", status: "active" } }
    }});
    await h.load();
    assert.deepEqual(h.calls.map((call) => call.url), ["/departments"]);
    h.getEl("departmentName").value = "Neurology";
    h.getEl("departmentDescription").value = "Neuro care";
    h.getEl("departmentStatus").value = "active";
    h.CP.request = async (url, method, body) => {
        h.calls.push({ url, method, body });
        if (method === "POST") return { message: "Department created successfully." };
        if (method === "PUT") return { message: "Department updated successfully." };
        if (method === "DELETE") return { message: "Department deleted successfully." };
        if (url === "/departments/1") return { department: { department_id: 1, department_name: "General", status: "active" } };
        return { departments: [] };
    };
    await h.getEl("departmentForm").handlers.submit({ preventDefault() {} });
    assert.deepEqual(JSON.parse(JSON.stringify(h.calls.find((call) => call.method === "POST").body)), {
        department_name: "Neurology", description: "Neuro care", status: "active"
    });
    await h.getEl("departmentsList").handlers.click({ target: { closest: () => ({ dataset: { action: "edit", id: "1" } }) } });
    await h.getEl("departmentForm").handlers.submit({ preventDefault() {} });
    assert.equal(h.calls.find((call) => call.method === "PUT").url, "/departments/1");
    await h.getEl("departmentsList").handlers.click({ target: { closest: () => ({ dataset: { action: "delete", id: "1" } }) } });
    assert.ok(h.calls.some((call) => call.method === "DELETE" && call.url === "/departments/1"));
});

test("non-admin department view has no write controls or write requests", async () => {
    const h = harness({ file: "departments.js", role: "department_head", responses: {
        "/departments": { departments: [] }
    }});
    await h.load();
    assert.equal(h.getEl("departmentManagementPanel").hidden, true);
    assert.equal(h.getEl("addDepartmentButton").hidden, true);
    assert.deepEqual(h.calls.map((call) => call.method), ["GET"]);
});

test("module API failures show errors and empty responses show empty states", async () => {
    const patient = harness({ file: "patients.js", role: "doctor", responses: { "/patients": { patients: [] } } });
    await patient.load();
    assert.match(patient.getEl("patientsTableBody").rows[0].cells[0].textContent, /No patient records/);

    const department = harness({ file: "departments.js", role: "admin", requestErrors: { "/departments": new Error("network unavailable") } });
    await department.load();
    assert.match(department.getEl("departmentDirectoryMessage").textContent, /network unavailable/);
});

test("repeated patient submissions while a request is pending are ignored", async () => {
    const h = harness({ file: "patients.js", role: "admin", delayPost: true, responses: { "/patients": { patients: [] } } });
    h.CP.request = async (url, method, body) => {
        h.calls.push({ url, method, body });
        if (method === "POST") await new Promise((resolve) => setTimeout(resolve, 15));
        return method === "POST" ? { message: "Patient created." } : { patients: [] };
    };
    await h.load();
    h.getEl("patientUserId").value = "42";
    const submit = h.getEl("patientForm").handlers.submit;
    const event = { preventDefault() {} };
    await Promise.all([submit(event), submit(event)]);
    assert.equal(h.calls.filter((call) => call.method === "POST").length, 1);
});

test("invalid patient, doctor, and department form values do not reach write APIs", async () => {
    const patient = harness({ file: "patients.js", role: "admin", responses: { "/patients": { patients: [] } } });
    await patient.load();
    patient.getEl("patientUserId").value = "not-an-id";
    await patient.getEl("patientForm").handlers.submit({ preventDefault() {} });
    assert.match(patient.getEl("patientFormFeedback").textContent, /valid existing patient user ID/);
    assert.equal(patient.calls.some((call) => call.method === "POST" || call.method === "PUT"), false);

    const doctor = harness({ file: "doctors.js", role: "admin", responses: {
        "/departments": { departments: [] }, "/doctors": { doctors: [] }
    }});
    await doctor.load();
    doctor.getEl("doctorUserId").value = "10";
    doctor.getEl("doctorExperience").value = "-1";
    doctor.getEl("doctorFee").value = "0";
    await doctor.getEl("doctorForm").handlers.submit({ preventDefault() {} });
    assert.match(doctor.getEl("doctorFormFeedback").textContent, /Experience must be/);
    assert.equal(doctor.calls.some((call) => call.method === "POST" || call.method === "PUT"), false);

    const department = harness({ file: "departments.js", role: "admin", responses: { "/departments": { departments: [] } } });
    await department.load();
    await department.getEl("departmentForm").handlers.submit({ preventDefault() {} });
    assert.match(department.getEl("departmentFormFeedback").textContent, /Department name is required/);
    assert.equal(department.calls.some((call) => call.method === "POST" || call.method === "PUT"), false);
});
