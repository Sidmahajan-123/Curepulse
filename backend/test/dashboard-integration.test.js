const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const dashboardSource = fs.readFileSync(
    path.resolve(__dirname, "../../Frontend/assets/js/dashboard.js"),
    "utf8"
);
const responsiveSource = fs.readFileSync(
    path.resolve(__dirname, "../../Frontend/assets/css/responsive.css"),
    "utf8"
);

const makeElement = () => {
    const element = {
        textContent: "", title: "", hidden: false, value: "", dataset: {}, style: {},
        attributes: {}, children: [], rows: [],
        setAttribute(name, value) { this.attributes[name] = value; },
        removeAttribute(name) { delete this.attributes[name]; },
        insertBefore(child) { this.children.unshift(child); },
        replaceChildren() { this.rows = []; this.children = []; },
        insertRow() {
            const row = { cells: [], hidden: false, textContent: "", insertCell() {
                const cell = { textContent: "", colSpan: 1 };
                this.cells.push(cell);
                Object.defineProperty(row, "textContent", {
                    configurable: true,
                    get: () => row.cells.map((item) => item.textContent).join(" ")
                });
                return cell;
            } };
            this.rows.push(row);
            return row;
        },
        addEventListener(name, handler) { this[`on${name}`] = handler; },
        querySelectorAll() { return []; }
    };
    return element;
};

const createDashboard = ({ role, path = "/dashboards/admin.html", responses = {}, errors = {}, allowedRoles } = {}) => {
    const calls = [];
    const elements = new Map();
    const statElements = [];
    const host = makeElement();
    const ids = [
        "totalPatients", "totalDoctors", "totalAppointments", "totalDepartments", "totalAdmissions", "totalDischarges",
        "todayAppointments", "completedConsultations", "pendingAppointments", "doctorAdmissionCount", "doctorRecordCount",
        "doctorLabReportCount", "welcomeUserName", "doctorProfileName", "doctorEmail", "doctorSpecialization",
        "upcomingAppointments", "totalMedicalRecords", "activePrescriptions", "pendingBills", "totalLabReports", "totalPayments",
        "completedAppointments", "registeredPatients", "totalStaff", "billingTableBody", "totalBills", "paidBills", "totalRevenue",
        "departmentTableBody", "appointmentsTableBody", "dashboardLabReportCount", "dashboardLabTestCount",
        "labReportsTableBody", "prescriptionsTableBody", "refreshLabReports", "refreshPrescriptions",
        "labReportSearch", "prescriptionSearch"
    ];
    for (const id of ids) {
        const element = makeElement();
        elements.set(id, element);
        if (["totalPatients", "totalDoctors", "totalAppointments", "totalDepartments", "totalAdmissions", "totalDischarges",
            "todayAppointments", "completedConsultations", "pendingAppointments", "doctorAdmissionCount", "doctorRecordCount",
            "doctorLabReportCount", "upcomingAppointments", "totalMedicalRecords", "activePrescriptions", "pendingBills",
            "totalLabReports", "totalPayments", "completedAppointments", "registeredPatients", "totalStaff", "totalBills", "paidBills",
            "totalRevenue", "dashboardLabReportCount", "dashboardLabTestCount"].includes(id)) statElements.push(element);
    }
    const user = { role, full_name: "Verified User", email: "verified@example.test" };
    const CP = {
        API: {
            PATIENTS: "/patients", DOCTORS: "/doctors", DEPARTMENTS: "/departments",
            APPOINTMENTS: "/appointments", ADMISSIONS: "/admissions", DISCHARGES: "/discharges",
            MEDICAL_RECORDS: "/medical-records", LABORATORY: { TESTS: "/laboratory/tests", REPORTS: "/laboratory/reports" },
            BILLS: "/billing/invoices", PAYMENTS: "/billing/payments"
        },
        getUser: () => user,
        normalizeRole: (value) => String(value || "").toLowerCase().replace(/[\s-]+/g, "_"),
        async get(url) {
            calls.push(url);
            if (errors[url]) throw errors[url];
            if (!(url in responses)) throw Object.assign(new Error("Unexpected API path"), { status: 404 });
            return responses[url];
        },
        formatDate: (value) => value || "—",
        formatCurrency: (value) => `₹${Number(value || 0).toFixed(2)}`,
        today: () => "2026-11-28",
        clearSession() { this.sessionCleared = true; },
        getRootPrefix: () => /\/(pages|dashboards)\//.test(path) ? "../" : "",
        logError() {}
    };
    const document = {
        body: { dataset: { allowedRoles: allowedRoles || role }, style: {} },
        getElementById: (id) => elements.get(id) || null,
        querySelector: (selector) => selector === ".dashboard-content" ? host : null,
        querySelectorAll: (selector) => selector === ".stat-card h3" ? statElements : [],
        createElement: () => makeElement()
    };
    const window = { CurePulse: CP, location: { pathname: path, href: "" } };
    vm.runInNewContext(dashboardSource, { window, document, console });
    return { CP, calls, elements, window, host, load: () => CP.loadDashboard(user) };
};

test("admin dashboard uses existing admin-readable APIs and renders summary values and recent appointments", async () => {
    const h = createDashboard({ role: "admin", responses: {
        "/patients": { count: 2, patients: [{ patient_id: 1 }, { patient_id: 2 }] },
        "/doctors": { count: 3, doctors: [{ doctor_id: 1 }, { doctor_id: 2 }, { doctor_id: 3 }] },
        "/appointments": { appointments: [{ patient: { full_name: "P" }, doctor: { full_name: "D" }, appointment_date: "2026-11-28", status: "confirmed" }] },
        "/departments": { departments: [{ department_id: 1 }] },
        "/admissions": { data: [{ admission_id: 1 }] },
        "/discharges": { data: [{ discharge_id: 1 }, { discharge_id: 2 }] }
    }});
    await h.load();
    assert.deepEqual(h.calls.sort(), ["/admissions", "/appointments", "/departments", "/discharges", "/doctors", "/patients"].sort());
    assert.equal(h.elements.get("totalPatients").textContent, "2");
    assert.equal(h.elements.get("totalDoctors").textContent, "3");
    assert.equal(h.elements.get("totalAppointments").textContent, "1");
    assert.equal(h.elements.get("totalAdmissions").textContent, "1");
    assert.equal(h.elements.get("totalDischarges").textContent, "2");
    assert.match(h.elements.get("appointmentsTableBody").rows[0].textContent, /P D 2026-11-28 confirmed/);
});

test("doctor dashboard uses scoped endpoints without sending a doctor identity", async () => {
    const h = createDashboard({ role: "doctor", path: "/dashboards/doctor.html", responses: {
        "/appointments": { appointments: [{ patient: { full_name: "Assigned" }, appointment_date: "2026-11-28", status: "scheduled" }, { appointment_date: "2026-11-27", status: "completed" }] },
        "/patients": { patients: [{ patient_id: 8 }] },
        "/admissions": { data: [{ admission_id: 1 }] },
        "/medical-records": { data: [{ record_id: 1 }, { record_id: 2 }] },
        "/laboratory/reports": { data: [{ report_id: 1 }] }
    }});
    await h.load();
    assert.equal(h.calls.includes("/dashboard/doctor"), false);
    assert.equal(h.calls.includes("/appointments?doctor_id=undefined"), false);
    assert.deepEqual(h.calls.sort(), ["/admissions", "/appointments", "/doctors", "/laboratory/reports", "/medical-records", "/patients"].sort());
    assert.equal(h.elements.get("todayAppointments").textContent, "1");
    assert.equal(h.elements.get("totalPatients").textContent, "1");
    assert.equal(h.elements.get("doctorAdmissionCount").textContent, "1");
    assert.equal(h.elements.get("doctorRecordCount").textContent, "2");
    assert.equal(h.elements.get("doctorLabReportCount").textContent, "1");
});

test("patient dashboard uses self-profile and patient-scoped endpoints", async () => {
    const h = createDashboard({ role: "patient", path: "/dashboards/patient.html", responses: {
        "/patients/me": { patient: { patient_id: 12 } },
        "/appointments": { appointments: [{ appointment_date: "2026-11-29", status: "confirmed", doctor: { full_name: "Doctor" } }] },
        "/medical-records": { data: [{ record_id: 1 }] },
        "/laboratory/reports": { data: [{ report_id: 1 }, { report_id: 2 }] },
        "/billing/invoices": { data: [{ payment_status: "unpaid" }, { payment_status: "paid" }] },
        "/billing/payments": { data: [{ payment_status: "completed" }] }
    }});
    await h.load();
    assert.ok(h.calls.includes("/patients/me"));
    assert.equal(h.calls.some((call) => call.includes("patient_id=")), false);
    assert.equal(h.elements.get("upcomingAppointments").textContent, "1");
    assert.equal(h.elements.get("totalMedicalRecords").textContent, "1");
    assert.equal(h.elements.get("totalLabReports").textContent, "2");
    assert.equal(h.elements.get("pendingBills").textContent, "1");
    assert.equal(h.elements.get("totalPayments").textContent, "1");
    assert.equal(h.elements.get("activePrescriptions").textContent, "N/A");
});

test("receptionist dashboard counts authorized appointments and uses the existing patient directory", async () => {
    const h = createDashboard({ role: "receptionist", path: "/dashboards/receptionist.html", responses: {
        "/appointments": { appointments: [
            { appointment_date: "2026-11-28", status: "scheduled" },
            { appointment_date: "2026-11-28", status: "confirmed" }
        ] },
        "/patients": { patients: [{ patient_id: 1 }, { patient_id: 2 }] }
    }});
    await h.load();
    assert.deepEqual(h.calls.sort(), ["/appointments", "/patients"].sort());
    assert.equal(h.elements.get("todayAppointments").textContent, "2");
    assert.equal(h.elements.get("pendingAppointments").textContent, "1");
    assert.equal(h.elements.get("completedAppointments").textContent, "1");
    assert.equal(h.elements.get("totalPatients").textContent, "2");
});

test("billing dashboard uses invoices and completed payments only", async () => {
    const h = createDashboard({ role: "billing_staff", path: "/dashboards/billing.html", responses: {
        "/billing/invoices": { data: [
            { invoice_id: 1, patient_id: 4, grand_total: "90.00", payment_status: "paid" },
            { invoice_id: 2, patient_id: 5, grand_total: "20.00", payment_status: "unpaid" },
            { invoice_id: 3, patient_id: 6, grand_total: "50.00", payment_status: "partial" }
        ] },
        "/billing/payments": { data: [
            { amount: "30.00", payment_status: "completed" },
            { amount: "500.00", payment_status: "failed" }
        ] }
    }});
    await h.load();
    assert.equal(h.elements.get("totalBills").textContent, "3");
    assert.equal(h.elements.get("paidBills").textContent, "1");
    assert.equal(h.elements.get("pendingBills").textContent, "2");
    assert.equal(h.elements.get("totalRevenue").textContent, "₹30.00");
    assert.match(h.elements.get("billingTableBody").rows[0].textContent, /Patient #4/);
});

test("department head receives only the general department list and no fabricated scoped counts", async () => {
    const h = createDashboard({ role: "department_head", path: "/dashboards/department-head.html", responses: {
        "/departments": { departments: [{ department_id: 4, department_name: "Cardiology" }] }
    }});
    await h.load();
    assert.deepEqual(h.calls, ["/departments"]);
    assert.equal(h.elements.get("totalDepartments").textContent, "1");
    assert.equal(h.elements.get("totalDoctors").textContent, "N/A");
    assert.equal(h.elements.get("totalStaff").textContent, "N/A");
    assert.equal(h.elements.get("totalAppointments").textContent, "N/A");
    assert.match(h.elements.get("departmentTableBody").rows[0].textContent, /Cardiology 4 Not scoped/);
});

test("pharmacist prescriptions landing page requests prescription records from /prescriptions", async () => {
    const h = createDashboard({ role: "pharmacist", path: "/pages/prescriptions.html", allowedRoles: "admin,doctor,pharmacist,patient", responses: {
        "/prescriptions": { data: [{ prescription_id: 11, patient: { full_name: "Pat" }, status: "issued" }] }
    }});
    await h.load();
    assert.deepEqual(h.calls, ["/prescriptions"]);
    assert.match(h.elements.get("prescriptionsTableBody").rows[0].textContent, /11/);
});

test("laboratory staff landing page calls only authorized reports and tests APIs", async () => {
    const h = createDashboard({ role: "laboratory_staff", path: "/pages/lab-reports.html", allowedRoles: "patient,doctor,laboratory_staff,admin", responses: {
        "/laboratory/reports": { data: [{ report_id: 7, patient_id: 9 }] },
        "/laboratory/tests": { data: [{ test_id: 2 }, { test_id: 3 }] }
    }});
    await h.load();
    assert.deepEqual(h.calls.sort(), ["/laboratory/reports", "/laboratory/tests"].sort());
    assert.equal(h.elements.get("dashboardLabReportCount").textContent, "1");
    assert.equal(h.elements.get("dashboardLabTestCount").textContent, "2");
    assert.match(h.elements.get("labReportsTableBody").rows[0].textContent, /Patient #9/);
});

test("unauthorized role makes no dashboard API calls", async () => {
    const h = createDashboard({ role: "patient", path: "/dashboards/admin.html", allowedRoles: "admin" });
    await h.load();
    assert.deepEqual(h.calls, []);
    assert.match(h.host.children[0].textContent, /not available to the verified account role/);
});

test("empty collections render clear empty states and partial API errors are announced", async () => {
    const h = createDashboard({ role: "billing_staff", path: "/dashboards/billing.html", responses: {
        "/billing/invoices": { data: [] }
    }, errors: { "/billing/payments": new Error("offline") }});
    await h.load();
    assert.match(h.elements.get("billingTableBody").rows[0].textContent, /No invoices found/);
    assert.match(h.host.children[0].textContent, /payments/);
});

test("expired dashboard session clears storage and redirects to login", async () => {
    const h = createDashboard({ role: "doctor", path: "/dashboards/doctor.html", errors: {
        "/appointments": Object.assign(new Error("Unauthorized"), { status: 401 }),
        "/patients": new Error("offline"), "/admissions": new Error("offline"),
        "/medical-records": new Error("offline"), "/laboratory/reports": new Error("offline")
    }});
    await h.load();
    assert.equal(h.CP.sessionCleared, true);
    assert.equal(h.window.location.href, "../login.html");
});

test("dashboard responsive styles cover tablet and phone layouts", () => {
    assert.match(responsiveSource, /@media\s*\(max-width:\s*1100px\)[\s\S]*?\.stats-grid[\s\S]*?grid-template-columns/);
    assert.match(responsiveSource, /@media\s*\(max-width:\s*850px\)[\s\S]*?\.main-content[\s\S]*?width:\s*100%/);
    assert.match(responsiveSource, /@media\s*\(max-width:\s*600px\)[\s\S]*?\.table-container[\s\S]*?overflow-x:\s*auto/);
    assert.match(responsiveSource, /@media\s*\(max-width:\s*360px\)[\s\S]*?\.stats-grid[\s\S]*?grid-template-columns:\s*1fr/);
});
