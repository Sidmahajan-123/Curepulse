const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const readScript = (name) => fs.readFileSync(path.resolve(__dirname, `../../Frontend/assets/js/${name}`), "utf8");

const element = () => ({
    textContent: "", value: "", hidden: false, disabled: false, className: "", dataset: {}, style: {}, children: [], rows: [],
    addEventListener(name, handler) { this.handlers ||= {}; this.handlers[name] = handler; },
    appendChild(child) { this.children.push(child); return child; }, append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = [...children]; this.rows = []; }, setAttribute() {}, scrollIntoView() {}, focus() {}, reset() {},
    insertRow() {
        const row = element(); row.cells = [];
        row.insertCell = () => { const cell = element(); row.cells.push(cell); row.children.push(cell); return cell; };
        this.rows.push(row); return row;
    },
    querySelectorAll(selector) {
        if (selector === "select[data-status-for]") return this.rows.flatMap((row) => row.cells.flatMap((cell) => cell.children.filter((child) => child.dataset.statusFor)));
        return this.rows.length ? this.rows : this.children;
    },
    querySelector(selector) { return selector === '[type="submit"]' ? element() : null; }
});

const setup = ({ file, role, userId = 90, responses = {}, confirm = true, errors = {} }) => {
    const calls = [];
    const elements = new Map();
    const getElement = (id) => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
    const CP = {
        API: { APPOINTMENTS: "/appointments", ADMISSIONS: "/admissions", DISCHARGES: "/discharges", PATIENTS: "/patients", DOCTORS: "/doctors", DEPARTMENTS: "/departments" },
        normalizeRole: (value) => String(value || "").toLowerCase().trim().replace(/[\s-]+/g, "_"),
        getArray(response) { if (Array.isArray(response)) return response; for (const key of ["data", "appointments", "patients", "doctors", "departments"]) if (Array.isArray(response?.[key])) return response[key]; return []; },
        formatDate: (date) => date || "—", today: () => "2026-11-28", setText: (id, value) => { getElement(id).textContent = String(value); },
        setLoading(button, loading) { if (button) button.disabled = loading; }, getToken: () => "verified-session", clearSession() { this.cleared = true; },
        getRootPrefix: () => "../", handleError(error) { this.lastError = error; }, showMessage(message) { this.lastMessage = message; },
        async get(url) { return this.request(url, "GET"); }, async post(url, body) { return this.request(url, "POST", body); },
        async put(url, body) { return this.request(url, "PUT", body); }, async delete(url) { return this.request(url, "DELETE"); },
        async request(url, method, body) {
            calls.push({ url, method, body });
            if (errors[url]) throw errors[url];
            if (!(url in responses)) throw new Error(`Unexpected endpoint ${url}`);
            return responses[url];
        }
    };
    const document = { getElementById: getElement, createElement: () => element(), body: { dataset: {}, style: {} } };
    const window = { CurePulse: CP, confirm: () => confirm, location: { href: "" } };
    vm.runInNewContext(readScript(file), { window, document, console, encodeURIComponent, Date });
    return { CP, calls, get: getElement, window, load: () => CP.loadManagementPage({ role, user_id: userId }) };
};

test("appointment list and detail use scoped API responses", async () => {
    const app = setup({ file: "appointments.js", role: "patient", responses: {
        "/appointments": { appointments: [{ appointment_id: 8, patient_id: 2, appointment_date: "2026-12-01", appointment_time: "09:00", status: "scheduled", patient: { full_name: "Patient A" }, doctor: { full_name: "Doctor B" } }] },
        "/appointments/8": { appointment: { appointment_id: 8, appointment_date: "2026-12-01", appointment_time: "09:00", status: "scheduled", patient: { full_name: "Patient A" }, doctor: { full_name: "Doctor B" } } }
    }});
    await app.load();
    assert.deepEqual(app.calls.map(({ url }) => url), ["/appointments"]);
    assert.equal(app.get("appointmentsTableBody").rows[0].cells[1].textContent, "Patient A");
    await app.get("appointmentsTableBody").handlers.click({ target: { closest: () => ({ dataset: { action: "view", id: "8" } }) } });
    assert.equal(app.calls.at(-1).url, "/appointments/8");
    assert.equal(app.get("appointmentDetailPanel").hidden, false);
});

test("patient cancellation sends only the cancelled status and patient cannot create from management page", async () => {
    const app = setup({ file: "appointments.js", role: "patient", responses: {
        "/appointments": { appointments: [{ appointment_id: 2, status: "confirmed", patient: { full_name: "Self" } }] },
        "/appointments/2": { message: "Appointment cancelled.", appointment: {} }
    }});
    await app.load();
    const actions = app.get("appointmentsTableBody").rows[0].cells[6];
    const cancel = actions.children.find((child) => child.dataset.action === "cancel");
    await app.get("appointmentsTableBody").handlers.click({ target: { closest: () => cancel } });
    const update = app.calls.find((call) => call.method === "PUT");
    assert.deepEqual(JSON.parse(JSON.stringify(update.body)), { status: "cancelled" });
    assert.equal(app.get("appointmentManagementPanel").hidden, true);
});

test("doctor booking selects only the doctor profile linked to the verified server profile", async () => {
    const app = setup({ file: "appointments.js", role: "doctor", userId: 90, responses: {
        "/patients": { patients: [{ patient_id: 7, full_name: "Assigned Patient" }] },
        "/doctors": { doctors: [{ doctor_id: 4, user_id: 91, full_name: "Other Doctor" }, { doctor_id: 5, user_id: 90, full_name: "Verified Doctor" }] },
        "/departments": { departments: [{ department_id: 3, department_name: "General" }] },
        "/appointments": { appointments: [] },
        "/appointments": { appointments: [] }
    }});
    await app.load();
    assert.equal(app.get("appointmentDoctorId").children.length, 2);
    assert.equal(app.get("appointmentDoctorId").value, "5");
    assert.equal(app.get("appointmentDoctorId").disabled, true);
    app.get("appointmentPatientId").value = "7";
    app.get("appointmentDateInput").value = "2026-12-01";
    app.get("appointmentTimeInput").value = "10:00";
    app.CP.request = async (url, method, body) => {
        app.calls.push({ url, method, body });
        return method === "POST" ? { message: "Created" } : { appointments: [] };
    };
    await app.get("appointmentForm").handlers.submit({ preventDefault() {} });
    const create = app.calls.find((call) => call.method === "POST");
    assert.equal(create.url, "/appointments");
    assert.equal(create.body.doctor_id, 5);
    assert.equal(Object.hasOwn(create.body, "user_id"), false);
});

test("doctor appointment status update sends status only through the scoped endpoint", async () => {
    const app = setup({ file: "appointments.js", role: "doctor", responses: {
        "/patients": { patients: [] }, "/doctors": { doctors: [] }, "/departments": { departments: [] },
        "/appointments": { appointments: [{ appointment_id: 5, status: "scheduled", patient: { full_name: "Assigned" } }] },
        "/appointments/5": { message: "Updated", appointment: {} }
    }});
    await app.load();
    const row = app.get("appointmentsTableBody").rows[0];
    const select = row.cells[6].children.find((child) => child.dataset.statusFor === "5");
    select.value = "completed";
    const button = row.cells[6].children.find((child) => child.dataset.action === "status");
    await app.get("appointmentsTableBody").handlers.click({ target: { closest: () => button } });
    const update = app.calls.find((call) => call.method === "PUT");
    assert.equal(update.url, "/appointments/5");
    assert.deepEqual(JSON.parse(JSON.stringify(update.body)), { status: "completed" });
});

test("appointment empty and API error responses render a visible state", async () => {
    const empty = setup({ file: "appointments.js", role: "admin", responses: {
        "/patients": { patients: [] }, "/doctors": { doctors: [] }, "/departments": { departments: [] }, "/appointments": { appointments: [] }
    }});
    await empty.load();
    assert.match(empty.get("appointmentsTableBody").rows[0].cells[0].textContent, /No appointments/);

    const failed = setup({ file: "appointments.js", role: "doctor", errors: { "/appointments": new Error("API unavailable") }, responses: {
        "/patients": { patients: [] }, "/doctors": { doctors: [] }, "/departments": { departments: [] }
    }});
    await failed.load();
    assert.match(failed.get("appointmentsTableBody").rows[0].cells[0].textContent, /API unavailable/);
});

test("appointment validation and repeated booking submissions are handled once", async () => {
    const app = setup({ file: "appointments.js", role: "admin", responses: {
        "/patients": { patients: [{ patient_id: 2, full_name: "Patient" }] },
        "/doctors": { doctors: [{ doctor_id: 3, full_name: "Doctor" }] },
        "/departments": { departments: [] }, "/appointments": { appointments: [] }
    }});
    await app.load();
    await app.get("appointmentForm").handlers.submit({ preventDefault() {} });
    assert.match(app.get("appointmentFormMessage").textContent, /Select a patient/);
    app.get("appointmentPatientId").value = "2";
    app.get("appointmentDoctorId").value = "3";
    app.get("appointmentDateInput").value = "2026-12-01";
    app.get("appointmentTimeInput").value = "10:00";
    app.CP.request = async (url, method, body) => {
        app.calls.push({ url, method, body });
        if (method === "POST") await new Promise((resolve) => setTimeout(resolve, 5));
        return { appointments: [] };
    };
    const submit = app.get("appointmentForm").handlers.submit;
    await Promise.all([submit({ preventDefault() {} }), submit({ preventDefault() {} })]);
    assert.equal(app.calls.filter((call) => call.method === "POST").length, 1);
});

test("admission doctor creation omits doctor identity and doctor update sends reason only", async () => {
    const app = setup({ file: "admissions.js", role: "doctor", responses: {
        "/appointments": { appointments: [
            { patient_id: 7, status: "scheduled", patient: { full_name: "Assigned" } },
            { patient_id: 8, status: "cancelled", patient: { full_name: "Cancelled only" } }
        ] },
        "/admissions": { data: [{ admission_id: 4, patient_id: 7, doctor_id: 3, bed_id: 5, admission_date: "2026-11-20", reason: "Initial" }] },
        "/admissions/4": { data: { admission_id: 4, patient_id: 7, doctor_id: 3, bed_id: 5, admission_date: "2026-11-20", reason: "Initial" } },
        "/admissions": { data: [{ admission_id: 4, patient_id: 7, doctor_id: 3, bed_id: 5, admission_date: "2026-11-20", reason: "Initial" }] }
    }});
    await app.load();
    assert.deepEqual(app.get("admissionPatientId").children.map((option) => option.value), ["", "7"]);
    app.get("admissionPatientId").value = "7";
    app.get("admissionBedId").value = "5";
    await app.get("admissionForm").handlers.submit({ preventDefault() {} });
    const create = app.calls.find((call) => call.method === "POST");
    assert.equal(create?.url, "/admissions", app.get("admissionFormFeedback").textContent);
    assert.equal(Object.hasOwn(create.body, "doctor_id"), false);
    await app.get("admissionsTableBody").handlers.click({ target: { closest: () => ({ dataset: { action: "edit", id: "4" } }) } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    app.get("admissionReasonInput").value = "Updated reason";
    await app.get("admissionForm").handlers.submit({ preventDefault() {} });
    const update = app.calls.find((call) => call.method === "PUT");
    assert.deepEqual(JSON.parse(JSON.stringify(update.body)), { reason: "Updated reason" });
});

test("admission admin and receptionist form submits supported fields and status values", async () => {
    const app = setup({ file: "admissions.js", role: "receptionist", responses: {
        "/patients": { patients: [{ patient_id: 2, full_name: "Name" }] },
        "/doctors": { doctors: [{ doctor_id: 3, full_name: "Doctor" }] },
        "/admissions": { data: [] }
    }});
    await app.load();
    app.get("admissionPatientId").value = "2";
    app.get("admissionDoctorId").value = "3";
    app.get("admissionBedId").value = "4";
    app.get("admissionStatusInput").value = "admitted";
    await app.get("admissionForm").handlers.submit({ preventDefault() {} });
    const create = app.calls.find((call) => call.method === "POST");
    assert.deepEqual(Object.keys(create.body).sort(), ["admission_date", "bed_id", "doctor_id", "patient_id", "reason"]);
});

test("admin admission update includes only controller-supported fields and status values", async () => {
    const app = setup({ file: "admissions.js", role: "admin", responses: {
        "/patients": { patients: [{ patient_id: 2, full_name: "Name" }] },
        "/doctors": { doctors: [{ doctor_id: 3, full_name: "Doctor" }] },
        "/admissions": { data: [{ admission_id: 4, patient_id: 2, doctor_id: 3, bed_id: 9, admission_date: "2026-11-20", reason: "Reason", status: "admitted" }] },
        "/admissions/4": { data: { admission_id: 4, patient_id: 2, doctor_id: 3, bed_id: 9, admission_date: "2026-11-20", reason: "Reason", status: "admitted" } }
    }});
    await app.load();
    app.get("admissionsTableBody").handlers.click({ target: { closest: () => ({ dataset: { action: "edit", id: "4" } }) } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    app.get("admissionStatusInput").value = "discharged";
    await app.get("admissionForm").handlers.submit({ preventDefault() {} });
    const update = app.calls.find((call) => call.method === "PUT");
    assert.equal(update.url, "/admissions/4");
    assert.equal(update.body.status, "discharged");
});

test("admission validation and lookup failures do not create unauthorized submissions", async () => {
    const invalid = setup({ file: "admissions.js", role: "admin", responses: {
        "/patients": { patients: [] }, "/doctors": { doctors: [] }, "/admissions": { data: [] }
    }});
    await invalid.load();
    invalid.get("admissionPatientId").value = "bad";
    invalid.get("admissionBedId").value = "0";
    await invalid.get("admissionForm").handlers.submit({ preventDefault() {} });
    assert.equal(invalid.calls.some((call) => call.method === "POST"), false);

    const failed = setup({ file: "admissions.js", role: "doctor", errors: { "/appointments": new Error("Assignment lookup failed") } });
    await failed.load();
    assert.match(failed.get("admissionFormFeedback").textContent, /Assignment lookup failed/);

    const apiFailure = setup({ file: "admissions.js", role: "receptionist", errors: { "/admissions": new Error("Admissions API failed") }, responses: {
        "/patients": { patients: [] }, "/doctors": { doctors: [] }
    }});
    await apiFailure.load();
    assert.match(apiFailure.get("admissionMessage").textContent, /Admissions API failed/);
});

test("discharge admin/reception workflows use existing endpoints and admin-only delete", async () => {
    const app = setup({ file: "discharges.js", role: "admin", responses: {
        "/admissions": { data: [{ admission_id: 10, patient_id: 2 }] },
        "/discharges": { data: [{ discharge_id: 6, admission_id: 10, discharge_date: "2026-11-25", final_diagnosis: "Diagnosis" }] },
        "/discharges/6": { data: { discharge_id: 6, admission_id: 10, discharge_date: "2026-11-25", final_diagnosis: "Diagnosis" } }
    }});
    await app.load();
    assert.equal(app.get("dischargeAdmissionId").children[1].value, "10");
    await app.get("dischargesTableBody").handlers.click({ target: { closest: () => ({ dataset: { action: "edit", id: "6" } }) } });
    app.get("dischargeSummaryInput").value = "Summary";
    app.CP.request = async (url, method, body) => {
        app.calls.push({ url, method, body });
        if (method === "DELETE") return { message: "Deleted" };
        if (url === "/discharges") return { data: [{ discharge_id: 6, admission_id: 10 }] };
        return { data: { discharge_id: 6, admission_id: 10 } };
    };
    await app.get("dischargeForm").handlers.submit({ preventDefault() {} });
    const update = app.calls.find((call) => call.method === "PUT");
    assert.equal(update.url, "/discharges/6");
    assert.equal(Object.hasOwn(update.body, "admission_id"), false);
    const deleteButton = app.get("dischargesTableBody").rows[0]?.cells[5]?.children.find((item) => item.dataset.action === "delete");
    if (deleteButton) await app.get("dischargesTableBody").handlers.click({ target: { closest: () => deleteButton } });
    assert.equal(app.calls.some((call) => call.method === "DELETE"), true);
});

test("discharge creation uses an existing admission reference and ignores duplicate submits", async () => {
    const app = setup({ file: "discharges.js", role: "receptionist", responses: {
        "/admissions": { data: [{ admission_id: 10, patient_id: 2 }] },
        "/discharges": { data: [] }
    }});
    await app.load();
    app.get("dischargeAdmissionId").value = "10";
    app.get("dischargeDateInput").value = "2026-11-28";
    app.get("dischargeDiagnosisInput").value = "Diagnosis";
    app.CP.request = async (url, method, body) => {
        app.calls.push({ url, method, body });
        if (method === "POST") await new Promise((resolve) => setTimeout(resolve, 5));
        return { message: "Saved", data: [] };
    };
    const submit = app.get("dischargeForm").handlers.submit;
    await Promise.all([submit({ preventDefault() {} }), submit({ preventDefault() {} })]);
    const creates = app.calls.filter((call) => call.method === "POST");
    assert.equal(creates.length, 1);
    assert.equal(creates[0].url, "/discharges");
    assert.equal(creates[0].body.admission_id, 10);
});

test("receptionist and doctor may update discharges without delete control; non-clinical roles are gated", async () => {
    const receptionist = setup({ file: "discharges.js", role: "receptionist", responses: {
        "/admissions": { data: [] }, "/discharges": { data: [{ discharge_id: 6, admission_id: 10 }] }
    }});
    await receptionist.load();
    const buttons = receptionist.get("dischargesTableBody").rows[0].cells[5].children;
    assert.equal(buttons.some((button) => button.dataset.action === "edit"), true);
    assert.equal(buttons.some((button) => button.dataset.action === "delete"), false);

    const doctor = setup({ file: "discharges.js", role: "doctor", responses: {
        "/admissions": { data: [] }, "/discharges": { data: [{ discharge_id: 6, admission_id: 10 }] }
    }});
    await doctor.load();
    const docButtons = doctor.get("dischargesTableBody").rows[0].cells[5].children;
    assert.equal(docButtons.some((button) => button.dataset.action === "edit"), true);
    assert.equal(docButtons.some((button) => button.dataset.action === "delete"), false);

    const pharmacist = setup({ file: "discharges.js", role: "pharmacist" });
    await pharmacist.load();
    assert.equal(pharmacist.calls.length, 0);
});

test("discharge validation, empty state and API errors are surfaced", async () => {
    const empty = setup({ file: "discharges.js", role: "admin", responses: { "/admissions": { data: [] }, "/discharges": { data: [] } } });
    await empty.load();
    assert.match(empty.get("dischargesTableBody").rows[0].cells[0].textContent, /No discharge/);
    await empty.get("dischargeForm").handlers.submit({ preventDefault() {} });
    assert.match(empty.get("dischargeFormFeedback").textContent, /valid admission/);

    const failed = setup({ file: "discharges.js", role: "admin", errors: { "/discharges": new Error("Discharge API failed") }, responses: { "/admissions": { data: [] } } });
    await failed.load();
    assert.match(failed.get("dischargeMessage").textContent, /Discharge API failed/);
});
