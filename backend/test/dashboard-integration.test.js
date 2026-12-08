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
    const classes = new Set();
    const element = {
        textContent: "", title: "", hidden: false, value: "", dataset: {}, style: {},
        attributes: {}, children: [], rows: [],
        classList: {
            add(name) { classes.add(name); },
            remove(name) { classes.delete(name); },
            contains(name) { return classes.has(name); }
        },
        setAttribute(name, value) { this.attributes[name] = value; },
        removeAttribute(name) { delete this.attributes[name]; },
        insertBefore(child) { this.children.unshift(child); },
        prepend(child) { this.children.unshift(child); },
        appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
        append(...children) { children.forEach((child) => this.appendChild(child)); },
        remove() {
            this.removed = true;
            if (this.parentElement?.children) {
                this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
            }
        },
        closest() { return this.closestResult || null; },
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
        addEventListener(name, handler) {
            this.listenerCounts = this.listenerCounts || {};
            this.listenerCounts[name] = (this.listenerCounts[name] || 0) + 1;
            this[`on${name}`] = handler;
        },
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };
    return element;
};

const createDashboard = ({ role, path = "/dashboards/admin.html", responses = {}, errors = {}, allowedRoles, extraApi = {} } = {}) => {
    const calls = [];
    const elements = new Map();
    const statElements = [];
    const chartCalls = [];
    const errorPanel = makeElement();
    const host = makeElement();
    let dateFilterInstalled = false;
    const ids = [
        "totalPatients", "totalDoctors", "totalAppointments", "totalDepartments", "totalAdmissions", "totalDischarges",
        "adminOperationsChart",
        "todayAppointments", "completedConsultations", "pendingAppointments", "doctorAdmissionCount", "doctorRecordCount",
        "doctorLabReportCount", "welcomeUserName", "doctorProfileName", "doctorEmail", "doctorSpecialization",
        "upcomingAppointments", "totalMedicalRecords", "activePrescriptions", "pendingBills", "totalLabReports", "totalPayments",
        "completedAppointments", "registeredPatients", "totalStaff", "billingTableBody", "totalBills", "paidBills", "totalRevenue",
        "departmentTableBody", "appointmentsTableBody", "dashboardLabReportCount", "dashboardLabTestCount",
        "labReportsTableBody", "patientLabReportsTableBody", "prescriptionsTableBody", "deptDoctorsTableBody", "deptAppointmentsTableBody",
        "releasedLabReportsCount", "refreshLabReports", "refreshPrescriptions",
        "labReportSearch", "prescriptionSearch", "medicineInventoryPreview", "dashboardMedicineCount",
        "dashboardBatchCount", "availableMedicinesCount", "lowStockMedicinesCount", "outOfStockMedicinesCount",
        "expiringMedicinesCount", "expiredBatchesCount", "dashboardPrescriptionCount",
        "pharmacyPrescriptionsTableBody", "pharmacyExpiryAlertsList", "pharmacyStockChart", "stockMovementsCount",
        "pharmacyMovementsTableBody"
    ];
    for (const id of ids) {
        const element = makeElement();
        element.closestResult = errorPanel;
        elements.set(id, element);
        if (["totalPatients", "totalDoctors", "totalAppointments", "totalDepartments", "totalAdmissions", "totalDischarges",
            "todayAppointments", "completedConsultations", "pendingAppointments", "doctorAdmissionCount", "doctorRecordCount",
            "doctorLabReportCount", "upcomingAppointments", "totalMedicalRecords", "activePrescriptions", "pendingBills",
            "totalLabReports", "totalPayments", "completedAppointments", "registeredPatients", "totalStaff", "totalBills", "paidBills",
            "totalRevenue", "dashboardLabReportCount", "dashboardLabTestCount", "availableMedicinesCount", "lowStockMedicinesCount",
            "outOfStockMedicinesCount", "expiringMedicinesCount", "expiredBatchesCount"].includes(id)) statElements.push(element);
    }
    const user = { role, full_name: "Verified User", email: "verified@example.test" };
    const dateFilter = makeElement();
    const dateRangeLabel = makeElement();
    host.prepend = (child) => {
        host.children.unshift(child);
        dateFilterInstalled = true;
    };
    const CP = {
        API: {
            PATIENTS: "/patients", DOCTORS: "/doctors", DEPARTMENTS: "/departments",
            APPOINTMENTS: "/appointments", ADMISSIONS: "/admissions", DISCHARGES: "/discharges",
            MEDICAL_RECORDS: "/medical-records", LABORATORY: { TESTS: "/laboratory/tests", REPORTS: "/laboratory/reports" },
            BILLS: "/billing/invoices", PAYMENTS: "/billing/payments", ...extraApi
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
        toIsoDate(value) {
            const date = value instanceof Date ? value : new Date(value);
            if (Number.isNaN(date.getTime())) return "";
            return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        },
        formatCurrency: (value) => `₹${Number(value || 0).toFixed(2)}`,
        renderSvgBarChart(id, data) { chartCalls.push({ id, data }); },
        renderSvgDonutChart(id, data) { chartCalls.push({ id, data }); },
        today: () => "2026-11-28",
        clearSession() { this.sessionCleared = true; },
        getRootPrefix: () => /\/(pages|dashboards)\//.test(path) ? "../" : "",
        logError() {}
    };
    const document = {
        body: { dataset: { allowedRoles: allowedRoles || role }, style: {} },
        getElementById: (id) => id === "dashboardDateFilter"
            ? dateFilterInstalled ? dateFilter : null
            : id === "dashboardDateRangeLabel" ? dateFilterInstalled ? dateRangeLabel : null : elements.get(id) || null,
        querySelector: (selector) => {
            if (selector === ".dashboard-content") return host;
            if (selector.startsWith("#")) return elements.get(selector.slice(1)) || null;
            return null;
        },
        querySelectorAll: (selector) => {
            if (selector === ".stat-card h3") return statElements;
            if (selector === ".cp-panel-error") return errorPanel.children.filter((child) => child.className === "cp-panel-error");
            return [];
        },
        createElement: (tagName) => {
            const element = makeElement();
            if (tagName === "section") {
                element.querySelector = (selector) => selector === "#dashboardDateFilter" ? dateFilter : null;
            }
            return element;
        }
    };
    const window = { CurePulse: CP, location: { pathname: path, href: "" } };
    vm.runInNewContext(dashboardSource, { window, document, console });
    return {
        CP, calls, elements, window, host, dateFilter, errorPanel, chartCalls,
        load: (verifiedUser = user) => CP.loadDashboard(verifiedUser)
    };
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
        "/appointments": { appointments: [{ patient: { full_name: "Assigned" }, patient_id: 8, appointment_date: "2026-11-28", status: "scheduled" }, { patient_id: 9, appointment_date: "2026-11-27", status: "completed" }] },
        "/patients": { patients: [{ patient_id: 8 }] },
        "/admissions": { data: [{ admission_id: 1 }] },
        "/medical-records": { data: [{ record_id: 1, record_date: "2026-11-28" }, { record_id: 2, record_date: "2026-11-28" }] },
        "/laboratory/reports": { data: [{ report_id: 1, test_date: "2026-11-28" }] }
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
        "/appointments": { appointments: [{ appointment_date: "2026-11-28", status: "confirmed", doctor: { full_name: "Doctor" } }] },
        "/medical-records": { data: [{ record_id: 1, record_date: "2026-11-28" }] },
        "/laboratory/reports": { data: [{ report_id: 1, test_date: "2026-11-28" }, { report_id: 2, test_date: "2026-11-28" }] },
        "/billing/invoices": { data: [{ payment_status: "unpaid", invoice_date: "2026-11-28" }, { payment_status: "paid", invoice_date: "2026-11-28" }] },
        "/billing/payments": { data: [{ payment_status: "completed", payment_date: "2026-11-28" }] }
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
        "/patients": { patients: [{ patient_id: 1, registered_at: "2026-11-28" }, { patient_id: 2, registered_at: "2026-11-28" }] }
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
            { invoice_id: 1, patient_id: 4, grand_total: "90.00", payment_status: "paid", invoice_date: "2026-11-28" },
            { invoice_id: 2, patient_id: 5, grand_total: "20.00", payment_status: "unpaid", invoice_date: "2026-11-28" },
            { invoice_id: 3, patient_id: 6, grand_total: "50.00", payment_status: "partial", invoice_date: "2026-11-28" }
        ] },
        "/billing/payments": { data: [
            { amount: "30.00", payment_status: "completed", payment_date: "2026-11-28" },
            { amount: "500.00", payment_status: "failed", payment_date: "2026-11-28" }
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

test("department head dashboard renders scoped department doctors and appointments", async () => {
    const h = createDashboard({ role: "department_head", path: "/dashboards/department-head.html", responses: {
        "/departments": { departments: [{ department_id: 4, department_name: "Cardiology" }] },
        "/doctors": { doctors: [{ doctor_id: 12, department_id: 4, full_name: "Dr A" }] },
        "/appointments": { appointments: [
            { appointment_id: 7, department_id: 4, appointment_date: "2026-11-28", status: "confirmed" }
        ] }
    }});
    await h.load({ ...h.CP.getUser(), department_id: 4 });
    assert.equal(h.elements.get("totalDoctors").textContent, "1");
    assert.equal(h.elements.get("totalAppointments").textContent, "1");
    assert.match(h.elements.get("deptDoctorsTableBody").rows[0].textContent, /Dr A/);
    assert.match(h.elements.get("deptAppointmentsTableBody").rows[0].textContent, /APT-7/);
});

test("pharmacist prescriptions landing page requests prescription records from /prescriptions", async () => {
    const h = createDashboard({ role: "pharmacist", path: "/pages/prescriptions.html", allowedRoles: "admin,doctor,pharmacist,patient", responses: {
        "/prescriptions": { data: [{ prescription_id: 11, patient: { full_name: "Pat" }, status: "issued" }] }
    }});
    await h.load();
    assert.deepEqual(h.calls, ["/prescriptions"]);
    assert.match(h.elements.get("prescriptionsTableBody").rows[0].textContent, /11/);
});

test("configured prescriptions landing page loads once and refreshes through one bound control", async () => {
    const h = createDashboard({
        role: "pharmacist",
        path: "/pages/prescriptions.html",
        allowedRoles: "admin,doctor,pharmacist,patient",
        extraApi: { PRESCRIPTIONS: "/prescriptions" },
        responses: { "/prescriptions": { data: [{ prescription_id: 12, status: "issued" }] } }
    });

    await h.load();
    await h.load();
    assert.equal(h.calls.filter((url) => url === "/prescriptions").length, 1);
    assert.equal(h.elements.get("refreshPrescriptions").listenerCounts.click, 1);

    await h.elements.get("refreshPrescriptions").onclick();
    assert.equal(h.calls.filter((url) => url === "/prescriptions").length, 2);
    assert.equal(h.elements.get("refreshPrescriptions").listenerCounts.click, 1);
});

test("pharmacist dashboard renders period prescriptions and current inventory alerts", async () => {
    const h = createDashboard({ role: "pharmacist", path: "/dashboards/pharmacist.html", extraApi: {
        MEDICINES: "/medicines",
        MEDICINE_BATCHES: "/medicine-batches",
        PRESCRIPTIONS: "/prescriptions",
        STOCK_MOVEMENTS: "/stock-movements"
    }, responses: {
        "/medicines": { data: [
            { medicine_id: 1, medicine_name: "Medicine A", reorder_level: 10 },
            { medicine_id: 2, medicine_name: "Medicine B", reorder_level: 10 }
        ] },
        "/medicine-batches": { data: [
            { medicine_id: 1, quantity: 5, batch_number: "A", expiry_date: "2026-12-01" },
            { medicine_id: 2, quantity: 0, batch_number: "B", expiry_date: "2026-11-27" }
        ] },
        "/prescriptions": { data: [{ prescription_id: 1, patient_id: 3, created_at: "2026-11-28" }] },
        "/stock-movements": { data: [{ movement_id: 1, movement_date: "2026-11-28", quantity: 2 }] }
    }});
    await h.load();
    assert.equal(h.elements.get("dashboardMedicineCount").textContent, "2");
    assert.equal(h.elements.get("lowStockMedicinesCount").textContent, "1");
    assert.equal(h.elements.get("outOfStockMedicinesCount").textContent, "1");
    assert.equal(h.elements.get("expiringMedicinesCount").textContent, "1");
    assert.equal(h.elements.get("expiredBatchesCount").textContent, "1");
    assert.equal(h.elements.get("dashboardPrescriptionCount").textContent, "1");
    assert.equal(h.elements.get("stockMovementsCount").textContent, "1");
    assert.match(h.elements.get("pharmacyPrescriptionsTableBody").rows[0].textContent, /RX-1/);
});

test("pharmacist stock chart and counts remain unavailable when medicine data fails", async () => {
    const h = createDashboard({
        role: "pharmacist",
        extraApi: { MEDICINES: "/medicines", MEDICINE_BATCHES: "/batches", PRESCRIPTIONS: "/prescriptions" },
        errors: { "/medicines": new Error("offline") },
        responses: {
            "/batches": { data: [{ medicine_id: 3, quantity: 0, expiry_date: "2026-12-01" }] },
            "/prescriptions": { data: [] }
        }
    });

    await h.load();

    assert.equal(h.chartCalls.some((chart) => chart.id === "pharmacyStockChart"), false);
    assert.match(h.elements.get("pharmacyStockChart").textContent, /unavailable until the medicine catalog loads/i);
    assert.equal(h.elements.get("lowStockMedicinesCount").textContent, "N/A");
    assert.ok(h.errorPanel.children.some((state) => state.className === "cp-panel-error"));
});

test("laboratory staff landing page calls only authorized reports and tests APIs", async () => {
    const h = createDashboard({ role: "laboratory_staff", path: "/pages/lab-reports.html", allowedRoles: "patient,doctor,laboratory_staff,admin", responses: {
        "/laboratory/reports": { data: [{ report_id: 7, patient_id: 9, test_date: "2026-11-28" }] },
        "/laboratory/tests": { data: [{ test_id: 2 }, { test_id: 3 }] }
    }});
    await h.load();
    assert.deepEqual(h.calls.sort(), ["/laboratory/reports", "/laboratory/tests"].sort());
    assert.equal(h.elements.get("dashboardLabReportCount").textContent, "1");
    assert.equal(h.elements.get("dashboardLabTestCount").textContent, "2");
    assert.match(h.elements.get("labReportsTableBody").rows[0].textContent, /Patient #9/);

    await h.load();
    assert.equal(h.calls.length, 2);
    await h.elements.get("refreshLabReports").onclick();
    assert.equal(h.calls.length, 4);
    assert.equal(h.elements.get("refreshLabReports").listenerCounts.click, 1);
});

test("laboratory dashboard renders real period reports and test catalog", async () => {
    const h = createDashboard({ role: "laboratory_staff", path: "/dashboards/laboratory.html", responses: {
        "/laboratory/reports": { data: [{ report_id: 8, test_date: "2026-11-28", report_status: "completed" }] },
        "/laboratory/tests": { data: [{ test_id: 5 }] }
    }});
    await h.load();
    assert.equal(h.elements.get("dashboardLabReportCount").textContent, "1");
    assert.equal(h.elements.get("dashboardLabTestCount").textContent, "1");
    assert.equal(h.elements.get("releasedLabReportsCount").textContent, "1");
    assert.match(h.elements.get("labReportsTableBody").rows[0].textContent, /LAB-8/);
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

test("admin operations chart does not convert failed source data into zero-value statistics", async () => {
    const h = createDashboard({
        role: "admin",
        extraApi: { STAFF: "/staff" },
        errors: { "/patients": new Error("offline") },
        responses: {
            "/doctors": { doctors: [{ doctor_id: 1 }] },
            "/appointments": { appointments: [] },
            "/departments": { departments: [] },
            "/admissions": { data: [] },
            "/discharges": { data: [] },
            "/staff": { data: [{ user_id: 1 }] },
            "/staff/pending": { data: [] }
        }
    });

    await h.load();

    assert.equal(h.chartCalls.some((chart) => chart.id === "adminOperationsChart"), false);
    assert.match(h.elements.get("adminOperationsChart").textContent, /unavailable until source data loads/i);
    assert.ok(h.errorPanel.children.some((state) => state.className === "cp-panel-error"));
});

test("section retry refetches only the failed API and leaves one date-filter listener", async () => {
    const apiErrors = { "/appointments": new Error("offline") };
    const h = createDashboard({ role: "admin", errors: apiErrors, responses: {
        "/patients": { patients: [] }, "/doctors": { doctors: [] },
        "/appointments": { appointments: [{ appointment_id: 1, appointment_date: "2026-11-28", status: "confirmed" }] },
        "/departments": { departments: [] }, "/admissions": { data: [] }, "/discharges": { data: [] }
    }});

    await h.load();
    await h.load();
    assert.equal(h.calls.filter((url) => url === "/appointments").length, 2);
    for (const path of ["/patients", "/doctors", "/departments", "/admissions", "/discharges"]) {
        assert.equal(h.calls.filter((url) => url === path).length, 1, `${path} should be cached`);
    }
    assert.equal(h.errorPanel.children.filter((state) => state.className === "cp-panel-error").length, 1);
    assert.equal(h.dateFilter.listenerCounts.change, 1);

    apiErrors["/appointments"] = null;
    const retry = h.errorPanel.children[0].children.find((child) => child.textContent === "Retry");
    await retry.onclick();
    assert.equal(h.calls.filter((url) => url === "/appointments").length, 3);
    assert.equal(h.elements.get("totalAppointments").textContent, "1");
    assert.equal(h.errorPanel.children.filter((state) => state.className === "cp-panel-error").length, 0);
    assert.equal(h.dateFilter.listenerCounts.change, 1);
});

test("date range changes refilter cached results and do not duplicate API requests", async () => {
    const h = createDashboard({ role: "admin", responses: {
        "/patients": { patients: [] },
        "/doctors": { doctors: [] },
        "/appointments": { appointments: [
            { appointment_id: 1, appointment_date: "2026-11-28", status: "confirmed" },
            { appointment_id: 2, appointment_date: "2026-11-23", status: "scheduled" },
            { appointment_id: 3, appointment_date: "2026-11-22", status: "completed" },
            { appointment_id: 4, appointment_date: "2026-11-01", status: "completed" },
            { appointment_id: 5, appointment_date: "2026-10-31", status: "completed" },
            { appointment_id: 6, appointment_date: "2026-11-29", status: "scheduled" }
        ] },
        "/departments": { departments: [] },
        "/admissions": { data: [] },
        "/discharges": { data: [] }
    }});
    const appointmentLabel = makeElement();
    appointmentLabel.textContent = "Today's Appointments";
    const appointmentCard = makeElement();
    appointmentCard.querySelector = () => appointmentLabel;
    h.elements.get("todayAppointments").parentElement = appointmentCard;

    await h.load();
    assert.equal(h.elements.get("totalAppointments").textContent, "6");
    assert.equal(h.elements.get("todayAppointments").textContent, "1");
    assert.equal(h.elements.get("appointmentsTableBody").rows.length, 6);
    h.dateFilter.value = "today";
    await h.dateFilter.onchange();
    assert.equal(h.elements.get("totalAppointments").textContent, "1");
    assert.equal(h.elements.get("todayAppointments").textContent, "1");
    assert.equal(h.elements.get("appointmentsTableBody").rows.length, 1);
    h.dateFilter.value = "week";
    await h.dateFilter.onchange();
    assert.equal(h.elements.get("totalAppointments").textContent, "2");
    assert.equal(appointmentLabel.textContent, "Today's Appointments");
    assert.equal(h.elements.get("appointmentsTableBody").rows.length, 2);
    h.dateFilter.value = "month";
    await h.dateFilter.onchange();
    assert.equal(h.elements.get("totalAppointments").textContent, "4");
    assert.equal(h.elements.get("appointmentsTableBody").rows.length, 4);
    assert.equal(h.calls.filter((url) => url === "/appointments").length, 1);
    assert.equal(h.dateFilter.listenerCounts.change, 1);
});

test("date filters apply inclusive local-date boundaries across all eight role dashboards", async () => {
    const dates = ["2026-11-28", "2026-11-23", "2026-11-22", "2026-11-01", "2026-10-31", "2026-11-29"];
    const dated = (key) => dates.map((date, index) => ({ [key]: date, appointment_id: index + 1, patient_id: index + 1, status: "completed" }));
    const appointments = dated("appointment_date");
    const reports = dated("test_date").map((row, index) => ({ ...row, report_id: index + 1 }));
    appointments[0].appointment_date = new Date(2026, 10, 28, 23, 59, 59).toISOString();
    const cases = [
        {
            role: "admin", path: "/dashboards/admin.html", metric: "totalAppointments", table: "appointmentsTableBody",
            responses: {
                "/patients": { patients: [] }, "/doctors": { doctors: [] },
                "/appointments": { appointments }, "/departments": { departments: [] },
                "/admissions": { data: [] }, "/discharges": { data: [] }
            }
        },
        {
            role: "doctor", path: "/dashboards/doctor.html", metric: "completedConsultations", table: "appointmentsTableBody",
            responses: {
                "/appointments": { appointments }, "/patients": { patients: [] },
                "/admissions": { data: [] }, "/medical-records": { data: [] },
                "/laboratory/reports": { data: [] }, "/doctors": { doctors: [] }
            }
        },
        {
            role: "patient", path: "/dashboards/patient.html", metric: "totalLabReports", table: "patientLabReportsTableBody",
            responses: {
                "/patients/me": { patient: { patient_id: 1 } }, "/appointments": { appointments: [] },
                "/medical-records": { data: [] }, "/laboratory/reports": { data: reports },
                "/billing/invoices": { data: [] }, "/billing/payments": { data: [] }
            }
        },
        {
            role: "receptionist", path: "/dashboards/receptionist.html", metric: "totalPatients", table: "appointmentsTableBody",
            responses: {
                "/appointments": { appointments: [] },
                "/patients": { patients: dates.map((registered_at, index) => ({ patient_id: index + 1, registered_at })) }
            }
        },
        {
            role: "pharmacist", path: "/dashboards/pharmacist.html", metric: "dashboardPrescriptionCount", table: "pharmacyPrescriptionsTableBody",
            extraApi: { MEDICINES: "/medicines", MEDICINE_BATCHES: "/medicine-batches", PRESCRIPTIONS: "/prescriptions", STOCK_MOVEMENTS: "/stock-movements" },
            responses: {
                "/medicines": { data: [] }, "/medicine-batches": { data: [] },
                "/prescriptions": { data: dated("prescription_date").map((row, index) => ({ ...row, prescription_id: index + 1 })) },
                "/stock-movements": { data: [] }
            }
        },
        {
            role: "laboratory_staff", path: "/dashboards/laboratory.html", metric: "dashboardLabReportCount", table: "labReportsTableBody",
            responses: { "/laboratory/reports": { data: reports }, "/laboratory/tests": { data: [] } }
        },
        {
            role: "billing_staff", path: "/dashboards/billing.html", metric: "totalBills", table: "billingTableBody",
            responses: {
                "/billing/invoices": { data: dates.map((invoice_date, index) => ({ invoice_id: index + 1, invoice_date, payment_status: "unpaid" })) },
                "/billing/payments": { data: [] }
            }
        },
        {
            role: "department_head", path: "/dashboards/department-head.html", metric: "totalAppointments", table: "deptAppointmentsTableBody",
            user: { role: "department_head", user_id: 2, department_id: 4 },
            responses: {
                "/departments": { departments: [{ department_id: 4, department_name: "Cardiology" }] },
                "/doctors": { doctors: [] }, "/appointments": { appointments }
            }
        }
    ];

    for (const item of cases) {
        const h = createDashboard(item);
        await h.load(item.user || h.CP.getUser());
        assert.equal(h.elements.get(item.metric).textContent, "6", `${item.role}: All Time default`);
        h.dateFilter.value = "today";
        await h.dateFilter.onchange();
        assert.equal(h.elements.get(item.metric).textContent, "1", `${item.role}: Today`);
        h.dateFilter.value = "week";
        await h.dateFilter.onchange();
        assert.equal(h.elements.get(item.metric).textContent, "2", `${item.role}: Monday-through-today week boundary`);
        h.dateFilter.value = "month";
        await h.dateFilter.onchange();
        assert.equal(h.elements.get(item.metric).textContent, "4", `${item.role}: month-start-through-today boundary`);
    }

    const empty = (value) => {
        if (Array.isArray(value)) return [];
        if (value && typeof value === "object") {
            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, empty(item)]));
        }
        return value;
    };
    for (const item of cases) {
        const h = createDashboard({ ...item, responses: empty(item.responses) });
        await h.load(item.user || h.CP.getUser());
        assert.equal(h.elements.get(item.metric).textContent, "0", `${item.role}: empty statistic`);
        assert.equal(h.elements.get(item.table).rows.length, 1, `${item.role}: empty-state row`);
        assert.match(h.elements.get(item.table).rows[0].textContent, /No /, `${item.role}: empty-state message`);
    }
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

test("all 8 dashboards share viewport meta, collapsible drawer <1024px, visible sidebar >=1024px, and mobile header controls", () => {
    const dashboardFiles = [
        "patient.html",
        "doctor.html",
        "receptionist.html",
        "pharmacist.html",
        "laboratory.html",
        "billing.html",
        "department-head.html",
        "admin.html"
    ];
    for (const file of dashboardFiles) {
        const html = fs.readFileSync(path.resolve(__dirname, "../../Frontend/dashboards", file), "utf8");
        assert.match(html, /<meta\s+name="viewport"\s+content="width=device-width,\s*initial-scale=1(\.0)?"/i, file);
        assert.match(html, /id="sidebarToggle"/, file);
        assert.match(html, /assets\/css\/responsive\.css/, file);
    }

    const navSource = fs.readFileSync(path.resolve(__dirname, "../../Frontend/assets/js/navigation.js"), "utf8");
    const workspaceSource = fs.readFileSync(path.resolve(__dirname, "../../Frontend/assets/css/workspace.css"), "utf8");
    assert.match(navSource, /window\.innerWidth\s*<\s*1024/);
    assert.match(responsiveSource, /@media\s*\(max-width:\s*1023px\)[\s\S]*?\.sidebar\.sidebar-open/);
    assert.match(responsiveSource, /@media\s*\(min-width:\s*1024px\)\s*and\s*\(max-width:\s*1279px\)[\s\S]*?\.sidebar[\s\S]*?transform:\s*none/);
    assert.doesNotMatch(responsiveSource, /@media\s*\(max-width:\s*360px\)[\s\S]*?\.header-actions\s*\{\s*display:\s*none/i);
    assert.match(workspaceSource, /\.dashboard-grid\s*>\s*\*\s*\{\s*min-width:\s*0;\s*\}/);
});
