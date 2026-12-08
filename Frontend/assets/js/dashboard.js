/* CurePulse role dashboards: data comes only from existing authorized REST APIs. */
(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) {
        console.error("app.js must load before dashboard.js.");
        return;
    }

    const responseCache = new Map();
    let selectedPeriod = "all";
    let activeDashboardUser = null;
    const requestPathByKey = new Map();

    const normalizeRole = (role) => {
        const normalized = CP.normalizeRole
            ? CP.normalizeRole(role)
            : String(role || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
        return normalized === "admin" ? "administrator" : normalized;
    };

    const rows = (response, key) => {
        if (Array.isArray(response)) return response;
        if (Array.isArray(response?.[key])) return response[key];
        if (Array.isArray(response?.data)) return response.data;
        if (Array.isArray(response?.data?.[key])) return response.data[key];
        return [];
    };

    const setText = (id, value) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value == null ? "—" : String(value);
    };

    const setUnavailable = (id, explanation) => {
        const element = document.getElementById(id);
        if (element) {
            element.textContent = "N/A";
            element.title = explanation;
            element.setAttribute("aria-label", `Not available. ${explanation}`);
        }
    };

    const setNotice = (message, isError = false) => {
        const host = document.querySelector(".dashboard-content");
        if (!host) return;
        let notice = document.getElementById("dashboardNotice");
        if (!notice) {
            notice = document.createElement("div");
            notice.id = "dashboardNotice";
            notice.setAttribute("role", "status");
            notice.setAttribute("aria-live", "polite");
            Object.assign(notice.style, {
                padding: "12px 16px", marginBottom: "16px", borderRadius: "10px",
                border: "1px solid #C5D4E2", background: isError ? "#FEF2F2" : "#EBF3FA",
                color: isError ? "#991B1B" : "#125388"
            });
            host.insertBefore(notice, host.firstChild);
        }
        notice.textContent = message;
        notice.style.display = message ? "block" : "none";
        notice.style.background = isError ? "#FEF2F2" : "#EBF3FA";
        notice.style.color = isError ? "#991B1B" : "#125388";
    };

    const localDateKey = (value) => {
        if (typeof value === "string") {
            const dateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(value.trim());
            if (dateOnly) return dateOnly[1];
        }
        return CP.toIsoDate?.(value) || "";
    };

    const getSelectedRange = () => {
        if (selectedPeriod === "all") return { start: null, end: null };
        const today = CP.today();
        const [year, month, day] = today.split("-").map(Number);
        const end = new Date(year, month - 1, day);
        const start = new Date(end);
        if (selectedPeriod === "week") {
            const daysSinceMonday = (start.getDay() + 6) % 7;
            start.setDate(start.getDate() - daysSinceMonday);
        } else if (selectedPeriod === "month") {
            start.setDate(1);
        }
        const toKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        return { start: toKey(start), end: toKey(end) };
    };

    const isInSelectedRange = (value) => {
        const range = getSelectedRange();
        if (!range.start || !range.end) return true;
        const date = localDateKey(value);
        if (!date) return false;
        return date >= range.start && date <= range.end;
    };

    const filterBySelectedRange = (items, dateSelector) =>
        items.filter((item) => isInSelectedRange(dateSelector(item)));

    const dateOf = (item, ...keys) => {
        for (const key of keys) {
            if (item?.[key]) return item[key];
        }
        return "";
    };

    const installDateFilter = () => {
        const content = document.querySelector(".dashboard-content");
        if (!content || document.getElementById("dashboardDateFilter")) return;
        if (typeof document.createElement !== "function") return;
        const section = document.createElement("section");
        section.className = "cp-dashboard-toolbar";
        section.setAttribute("aria-label", "Dashboard date range");
        section.innerHTML = `<label for="dashboardDateFilter">Show activity</label>
            <select id="dashboardDateFilter" aria-label="Filter dashboard data by date">
                <option value="all">All Time</option>
                <option value="today">Today</option>
                <option value="week">This Week</option>
                <option value="month">This Month</option>
            </select>
            <span id="dashboardDateRangeLabel" class="cp-date-range-label"></span>`;
        if (typeof section.querySelector !== "function" || typeof content.insertBefore !== "function") return;
        const welcome = content.querySelector(".welcome-banner");
        if (welcome?.nextSibling) content.insertBefore(section, welcome.nextSibling);
        else content.prepend(section);
        const control = section.querySelector("#dashboardDateFilter");
        control.value = selectedPeriod;
        control.addEventListener("change", () => {
            selectedPeriod = control.value;
            updateDateRangeLabel();
            return CP.loadDashboard(activeDashboardUser);
        });
        updateDateRangeLabel();
    };

    const updateDateRangeLabel = () => {
        const label = document.getElementById("dashboardDateRangeLabel");
        if (label) {
            const range = getSelectedRange();
            if (!range.start || !range.end) {
                label.textContent = "All recorded activity";
            } else {
                const format = (key) => CP.formatDate(key);
                label.textContent = range.start === range.end
                    ? format(range.start)
                    : `${format(range.start)} – ${format(range.end)}`;
            }
        }
        const metricLabels = selectedPeriod === "all"
            ? {
                todayLabReportsCount: "Today's Records",
                todayCollection: "Today's Collections"
            }
            : {
                todayLabReportsCount: "Lab reports in selected period",
                todayCollection: "Collections in selected period"
            };
        Object.entries(metricLabels).forEach(([id, text]) => {
            const metric = document.getElementById(id);
            const labelElement = metric?.parentElement?.querySelector("p");
            if (labelElement) labelElement.textContent = text;
        });
    };

    const cachedGet = async (path) => {
        if (responseCache.has(path)) return responseCache.get(path);
        const pending = CP.get(path)
            .catch(async (error) => {
                if ([502, 503, 504].includes(error?.status)) {
                    await new Promise((resolve) => setTimeout(resolve, 150));
                    return CP.get(path);
                }
                throw error;
            })
            .then((response) => {
                responseCache.set(path, response);
                return response;
            })
            .catch((error) => {
                responseCache.delete(path);
                throw error;
            });
        responseCache.set(path, pending);
        return pending;
    };

    const renderTable = (id, items, columns, emptyMessage, colspan = columns.length) => {
        const tbody = document.getElementById(id);
        if (!tbody) return;
        tbody.replaceChildren();
        tbody.removeAttribute("aria-busy");
        if (!items.length) {
            const row = tbody.insertRow();
            const cell = row.insertCell();
            cell.colSpan = colspan;
            cell.className = "empty-state";
            cell.setAttribute?.("role", "status");
            cell.textContent = emptyMessage;
            return;
        }
        for (const item of items) {
            const row = tbody.insertRow();
            for (const column of columns) {
                const cell = row.insertCell();
                const value = column.value(item);
                cell.textContent = value == null || value === "" ? "—" : String(value);
            }
        }
    };

    const status = (item) => String(item?.status || "").trim().toLowerCase();
    const appointmentDate = (item) => item?.appointment_date || item?.date || "";
    const appointmentTime = (item) => item?.appointment_time || item?.time || "";
    const dateIsToday = (item) => localDateKey(appointmentDate(item)) === CP.today();
    const isUpcoming = (item) => {
        const date = String(appointmentDate(item)).slice(0, 10);
        return date >= CP.today() && ["scheduled", "confirmed"].includes(status(item));
    };
    const name = (item) => item?.full_name || item?.name || "—";
    const fmtId = (prefix, id) => (id == null || id === "" ? null : `${prefix}-${id}`);
    const fmtEntityLabel = (label, prefix, id, fallback = "—") => {
        const tag = fmtId(prefix, id);
        if (label && tag) return `${label} (${tag})`;
        if (label) return label;
        return tag || fallback;
    };
    const reportColumns = [
        { value: (item) => item.patient?.full_name || item.patient_name || "—" },
        { value: (item) => CP.formatDate(appointmentDate(item)) },
        { value: (item) => appointmentTime(item) },
        { value: (item) => item.status || "—" }
    ];

    const runJobs = async (jobs) => {
        const entries = Object.entries(jobs);
        entries.forEach(([key, path]) => requestPathByKey.set(key, path));
        const results = await Promise.allSettled(entries.map(([, path]) => cachedGet(path)));
        const output = {};
        const failures = [];
        const failureReasons = {};
        entries.forEach(([key], index) => {
            const result = results[index];
            if (result.status === "fulfilled") output[key] = result.value;
            else {
                output[key] = null;
                failures.push(key);
                failureReasons[key] = result.reason;
                if (result.reason?.status === 401) {
                    CP.clearSession?.();
                    const prefix = CP.getRootPrefix?.() || "";
                    window.location.href = `${prefix}login.html`;
                }
            }
        });
        return { output, failures, failureReasons };
    };

    const showLoadResult = (failures, labels, failureReasons = {}) => {
        if (!failures.length) {
            setNotice("");
            document.querySelectorAll(".cp-panel-error").forEach((state) => state.remove());
            return;
        }
        const descriptions = failures.map((key) => {
            const base = labels[key] || key;
            const err = failureReasons[key];
            if (err?.isTimeout) return `${base} (timed out${err.endpoint ? `: ${err.endpoint}` : ""})`;
            if (err?.status) return `${base} (HTTP ${err.status})`;
            return base;
        });
        document.querySelectorAll(".cp-panel-error").forEach((state) => state.remove());
        setNotice(`Some dashboard information could not be loaded: ${descriptions.join(", ")}. Retry the affected section below.`, true);
        const targetsByRequest = {
            patients: ["#receptionRecentPatientsTableBody", "#totalPatients", "#adminOperationsChart"],
            doctors: ["#deptDoctorsTableBody", "#totalDoctors", "#availableDoctorsCount", "#adminOperationsChart"],
            appointments: ["#appointmentsTableBody", "#deptAppointmentsTableBody", "#adminAppointmentChart", "#doctorAppointmentChart"],
            departments: ["#departmentTableBody", "#totalDepartments"],
            admissions: ["#activeAdmissions", "#doctorAdmissionCount", "#adminOperationsChart"],
            discharges: ["#totalDischarges", "#adminOperationsChart"],
            staff: ["#totalStaff", "#adminOperationsChart"],
            pendingStaff: ["#adminPendingStaffTableBody"],
            wards: ["#availableBeds", "#availableBedsCount"],
            availableBedsData: ["#availableBeds", "#availableBedsCount"],
            invoices: ["#billingTableBody", "#totalBills", "#pendingBills"],
            payments: ["#recentTransactionsTableBody", "#totalRevenue", "#totalPayments"],
            medicines: ["#medicineInventoryPreview", "#dashboardMedicineCount", "#pharmacyStockChart"],
            batches: ["#pharmacyExpiryAlertsList", "#lowStockMedicinesCount", "#pharmacyStockChart"],
            movements: ["#pharmacyMovementsTableBody"],
            prescriptions: ["#pharmacyPrescriptionsTableBody", "#patientPrescriptionsTableBody", "#activePrescriptions"],
            labReports: ["#patientLabReportsTableBody", "#adminPendingLabReports", "#totalLabReports"],
            reports: ["#labReportsTableBody", "#dashboardLabReportCount"],
            tests: ["#labTestsCatalogBody", "#dashboardLabTestCount"],
            records: ["#doctorRecentRecordsTableBody", "#totalMedicalRecords"],
            profile: ["#patientNameDisplay"],
            notifications: ["#patientNotificationsList"],
            deptRevenue: ["#departmentRevenueStat"]
        };
        failures.forEach((key) => {
            const targets = (targetsByRequest[key] || []).map((selector) => document.querySelector(selector)).filter(Boolean);
            const panel = targets
                .filter((target) => typeof target.closest === "function")
                .map((target) => target.closest(".dashboard-panel, .stats-grid"))
                .find(Boolean);
            if (!panel) return;
            const state = document.createElement("div");
            state.className = "cp-panel-error";
            state.setAttribute("role", "alert");
            const message = document.createElement("span");
            message.textContent = `${labels[key] || key} could not be loaded.`;
            const retry = document.createElement("button");
            retry.type = "button";
            retry.className = "btn btn-outline";
            retry.textContent = "Retry";
            retry.addEventListener("click", async () => {
                retry.disabled = true;
                const requestPath = requestPathByKey.get(key);
                if (requestPath) responseCache.delete(requestPath);
                await CP.loadDashboard(activeDashboardUser);
            });
            state.append(message, retry);
            panel.appendChild(state);
        });
    };

    const countAvailableBeds = (bedsResponse) => {
        const beds = rows(bedsResponse, "beds");
        const list = beds.length ? beds : rows(bedsResponse, "data");
        return list.filter((bed) => {
            const bedStatus = String(bed.status || "").toLowerCase();
            return bedStatus === "available" || bed.is_available === true;
        }).length;
    };

    const loadAdmin = async () => {
        const { output, failures, failureReasons } = await runJobs({
            patients: CP.API.PATIENTS,
            doctors: CP.API.DOCTORS,
            appointments: CP.API.APPOINTMENTS,
            departments: CP.API.DEPARTMENTS,
            admissions: CP.API.ADMISSIONS,
            discharges: CP.API.DISCHARGES
        });
        const count = (response, key) => rows(response, key).length;
        const patientList = rows(output.patients, "patients");
        const doctorList = rows(output.doctors, "doctors");
        const rawAppts = rows(output.appointments, "appointments");
        const apptItems = filterBySelectedRange(rawAppts, appointmentDate);
        const admissionList = rows(output.admissions, "data");
        const dischargeList = rows(output.discharges, "data");

        if (output.patients) setText("totalPatients", patientList.length);
        if (output.doctors) setText("totalDoctors", doctorList.length);
        if (output.appointments) {
            setText("totalAppointments", apptItems.length);
            setText("todayAppointments", rawAppts.filter(dateIsToday).length);
            renderTable("appointmentsTableBody", apptItems.slice(-8).reverse(), [
                { value: (item) => fmtId("APT", item.appointment_id) },
                { value: (item) => fmtEntityLabel(item.patient?.full_name || item.patient_name, "PAT", item.patient_id) },
                { value: (item) => fmtEntityLabel(item.doctor?.full_name || item.doctor_name, "DOC", item.doctor_id) },
                { value: (item) => CP.formatDate(appointmentDate(item)) },
                { value: (item) => item.status }
            ], "No appointments to show.", 5);
            const countsByStatus = ["scheduled", "confirmed", "completed", "cancelled", "no_show"].map((s) => ({
                label: s.replaceAll("_", " "),
                value: apptItems.filter((a) => status(a) === s).length
            }));
            CP.renderSvgDonutChart?.("adminAppointmentChart", countsByStatus, { emptyText: "No appointments recorded yet." });
        } else {
            renderTable("appointmentsTableBody", [], reportColumns, "Appointments could not be loaded.");
        }
        if (output.departments) setText("totalDepartments", count(output.departments, "departments"));
        if (output.admissions) {
            setText("totalAdmissions", admissionList.length);
            setText("activeAdmissions", admissionList.filter((a) => String(a.status || "").toLowerCase() === "admitted").length);
        }
        if (output.discharges) setText("totalDischarges", dischargeList.length);

        const extJobs = {};
        if (CP.API.STAFF) {
            extJobs.staff = CP.API.STAFF;
            extJobs.pendingStaff = `${CP.API.STAFF}/pending`;
        }
        if (CP.API.WARDS) {
            extJobs.wards = CP.API.WARDS;
            extJobs.availableBedsData = `${CP.API.WARDS}/beds`;
        }
        if (CP.API.STAFF || CP.API.WARDS || CP.API.MEDICINES) {
            if (CP.API.BILLS) extJobs.invoices = CP.API.BILLS;
            if (CP.API.PAYMENTS) extJobs.payments = CP.API.PAYMENTS;
            if (CP.API.MEDICINES) extJobs.medicines = CP.API.MEDICINES;
            if (CP.API.MEDICINE_BATCHES) extJobs.batches = CP.API.MEDICINE_BATCHES;
            if (CP.API.LABORATORY?.REPORTS) extJobs.labReports = CP.API.LABORATORY.REPORTS;
        }

        if (Object.keys(extJobs).length) {
            const ext = await runJobs(extJobs);
            failures.push(...ext.failures);
            Object.assign(failureReasons, ext.failureReasons);
            if (ext.output.staff) {
                const staffList = rows(ext.output.staff, "data");
                setText("totalStaff", ext.output.staff.pagination?.total ?? staffList.length);
            }
            if (ext.output.pendingStaff) {
                const pendingList = rows(ext.output.pendingStaff, "data");
                renderTable("adminPendingStaffTableBody", pendingList.slice(0, 6), [
                    { value: (u) => fmtId("STF", u.user_id) },
                    { value: (u) => u.full_name || "—" },
                    { value: (u) => u.email || "—" },
                    { value: (u) => String(u.role || "").replaceAll("_", " ") },
                    { value: (u) => u.status || "pending" }
                ], "No pending staff registration requests.", 5);
            } else if ("pendingStaff" in ext.output) {
                renderTable("adminPendingStaffTableBody", [], [], "Pending staff approvals could not be loaded.", 5);
            }
            if (ext.output.availableBedsData) {
                setText("availableBeds", countAvailableBeds(ext.output.availableBedsData));
            }
            if (ext.output.payments) {
                const payList = filterBySelectedRange(
                    rows(ext.output.payments, "data").filter((p) => String(p.payment_status || "").toLowerCase() === "completed"),
                    (p) => dateOf(p, "payment_date", "created_at")
                );
                const rev = payList.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
                setText("adminTotalRevenue", CP.formatCurrency(rev));
            }
            if (ext.output.invoices) {
                const invList = filterBySelectedRange(
                    rows(ext.output.invoices, "data"),
                    (invoice) => dateOf(invoice, "invoice_date", "bill_date", "created_at")
                );
                const openInvoices = invList.filter((i) => ["unpaid", "partial"].includes(String(i.payment_status || "").toLowerCase()));
                setText("adminPendingPayments", openInvoices.length);
            }
            const meds = ext.output.medicines ? rows(ext.output.medicines, "data") : [];
            if (ext.output.medicines) setText("adminTotalMedicines", meds.length);
            if (ext.output.batches) {
                const batches = rows(ext.output.batches, "data");
                const qtyByMed = new Map();
                batches.forEach((b) => {
                    const mid = b.medicine_id;
                    if (mid != null) qtyByMed.set(mid, (qtyByMed.get(mid) || 0) + (Number(b.quantity) || 0));
                });
                const lowStockCount = meds.length
                    ? meds.filter((m) => (qtyByMed.get(m.medicine_id) || 0) <= (Number(m.reorder_level) || 10)).length
                    : batches.filter((b) => Number(b.quantity) <= 10).length;
                setText("adminLowStockMedicines", lowStockCount);
            }
            if (ext.output.labReports) {
                const reps = rows(ext.output.labReports, "data");
                const pendingReps = reps.filter((r) => ["pending", "requested", "in_progress", "awaiting_verification"].includes(String(r.status || r.report_status || "").toLowerCase()));
                setText("adminPendingLabReports", pendingReps.length);
            }
            if (output.patients && output.doctors && output.admissions && output.discharges) {
                const operations = [
                    { label: "Patients", value: patientList.length },
                    { label: "Doctors", value: doctorList.length },
                    { label: "Admissions", value: admissionList.length },
                    { label: "Discharges", value: dischargeList.length }
                ];
                if (ext.output.staff) {
                    operations.splice(2, 0, {
                        label: "Staff",
                        value: ext.output.staff.pagination?.total ?? rows(ext.output.staff, "data").length
                    });
                }
                CP.renderSvgBarChart?.("adminOperationsChart", operations);
            } else {
                const chart = document.getElementById("adminOperationsChart");
                if (chart) chart.textContent = "Operations chart unavailable until source data loads.";
            }
        }

        showLoadResult(failures, {
            patients: "patient statistics", doctors: "doctor statistics", appointments: "appointments",
            departments: "departments", admissions: "admission statistics", discharges: "discharge statistics",
            staff: "staff statistics", pendingStaff: "staff approvals", wards: "ward catalog",
            availableBedsData: "available bed statistics", invoices: "pending payments",
            payments: "revenue", medicines: "medicine catalog", batches: "medicine batch stock",
            labReports: "pending laboratory reports"
        }, failureReasons);
    };

    const loadDoctor = async (user) => {
        const { output, failures, failureReasons } = await runJobs({
            appointments: CP.API.APPOINTMENTS,
            patients: CP.API.PATIENTS,
            admissions: CP.API.ADMISSIONS,
            records: CP.API.MEDICAL_RECORDS,
            reports: CP.API.LABORATORY.REPORTS,
            doctors: CP.API.DOCTORS
        });
        const rawAppointments = rows(output.appointments, "appointments");
        const appointments = filterBySelectedRange(rawAppointments, appointmentDate);
        if (output.appointments) {
            const todays = rawAppointments.filter(dateIsToday);
            const upcoming = appointments.filter(isUpcoming);
            setText("todayAppointments", todays.length);
            setText("upcomingAppointments", upcoming.length);
            setText("completedConsultations", appointments.filter((item) => status(item) === "completed").length);
            setText("pendingAppointments", appointments.filter((item) => ["scheduled", "confirmed"].includes(status(item))).length);
            renderTable("appointmentsTableBody", appointments.slice(-8).reverse(), [
                { value: (item) => fmtId("APT", item.appointment_id) },
                { value: (item) => fmtEntityLabel(item.patient?.full_name || item.patient_name, "PAT", item.patient_id) },
                { value: (item) => CP.formatDate(appointmentDate(item)) },
                { value: (item) => appointmentTime(item) },
                { value: (item) => item.status || "—" }
            ], "No assigned appointments.", 5);
            CP.renderSvgDonutChart?.("doctorAppointmentChart", [
                { label: "Scheduled", value: appointments.filter((a) => status(a) === "scheduled").length, color: "#4E95CE" },
                { label: "Confirmed", value: appointments.filter((a) => status(a) === "confirmed").length, color: "#1769AA" },
                { label: "Completed", value: appointments.filter((a) => status(a) === "completed").length, color: "#16A085" },
                { label: "Cancelled/No Show", value: appointments.filter((a) => ["cancelled", "no_show"].includes(status(a))).length, color: "#C93B3B" }
            ], { emptyText: "No assigned appointments yet." });
        } else renderTable("appointmentsTableBody", [], reportColumns, "Appointments could not be loaded.");
        if (output.patients) {
            if (selectedPeriod === "all") {
                setText("totalPatients", rows(output.patients, "patients").length);
            } else {
                const periodPatientIds = new Set(appointments.map((item) => item.patient_id).filter((id) => id != null).map(String));
                setText("totalPatients", periodPatientIds.size);
            }
        }
        if (output.admissions) {
            const admissions = rows(output.admissions, "data");
            const activeCount = admissions.filter((a) => String(a.status || "").toLowerCase() === "admitted").length;
            setText("doctorAdmissionCount", activeCount || admissions.length);
        }
        if (output.records) {
            const recs = filterBySelectedRange(
                rows(output.records, "data"),
                (record) => dateOf(record, "record_date", "created_at")
            );
            setText("doctorRecordCount", recs.length);
            renderTable("doctorRecentRecordsTableBody", recs.slice(0, 6), [
                { value: (r) => fmtId("REC", r.record_id) },
                { value: (r) => fmtEntityLabel(r.patient?.full_name || (r.patient_id == null ? null : `Patient #${r.patient_id}`), "PAT", r.patient_id) },
                { value: (r) => r.diagnosis || r.symptoms || "—" },
                { value: (r) => CP.formatDate(r.record_date || r.created_at) }
            ], "No medical records available.");
        } else {
            renderTable("doctorRecentRecordsTableBody", [], [], "Medical records could not be loaded.", 4);
        }
        if (output.reports) {
            const reports = filterBySelectedRange(
                rows(output.reports, "data"),
                (report) => dateOf(report, "test_date", "report_date", "created_at")
            );
            setText("doctorLabReportCount", reports.length);
        }
        const doctorProfiles = rows(output.doctors, "doctors");
        const matchedDoctor = doctorProfiles.find((doc) => String(doc.user_id) === String(user?.user_id));
        const resolvedDoctorId = matchedDoctor?.doctor_id ?? user?.doctor_id ?? null;
        const doctorIdText = fmtId("DOC", resolvedDoctorId) || "—";
        const staffUserIdText = fmtId("STF", user?.user_id) || "—";
        const profileName = user?.full_name || matchedDoctor?.full_name || "Doctor";
        const specText = matchedDoctor?.specialization || user?.specialization || "Specialization not configured";
        setText("welcomeUserName", profileName);
        setText("doctorProfileName", profileName);
        setText("doctorIdDisplay", doctorIdText);
        setText("doctorIdBadge", `Doctor ID: ${doctorIdText}`);
        setText("doctorUserIdDisplay", staffUserIdText);
        setText("doctorStripSpecialization", specText);
        setText("doctorStripContact", [user?.phone, user?.email].filter(Boolean).join(" · ") || "—");
        setText("doctorEmail", user?.email || "Email unavailable");
        setText("doctorSpecialization", specText);
        showLoadResult(failures, {
            appointments: "assigned appointments", patients: "assigned patient directory",
            admissions: "assigned admissions", records: "medical records", reports: "laboratory reports",
            doctors: "doctor specialization profile"
        }, failureReasons);
    };

    const loadPatient = async (user) => {
        const jobs = {
            profile: "/patients/me",
            appointments: CP.API.APPOINTMENTS,
            records: CP.API.MEDICAL_RECORDS,
            reports: CP.API.LABORATORY.REPORTS,
            invoices: CP.API.BILLS,
            payments: CP.API.PAYMENTS
        };
        if (CP.API.PRESCRIPTIONS) jobs.prescriptions = CP.API.PRESCRIPTIONS;
        if (CP.API.NOTIFICATIONS) jobs.notifications = CP.API.NOTIFICATIONS;
        const { output, failures, failureReasons } = await runJobs(jobs);
        if (output.profile) {
            const profile = output.profile.patient || output.profile.data?.patient;
            if (!profile) failures.push("profile");
            setText("welcomeUserName", user?.full_name || "Patient");
            if (profile) {
                const rawPhone = profile.phone || user?.phone || "";
                const displayPhone = CP.normalizeMobile?.(rawPhone) || rawPhone;
                const displayEmail = profile.email || user?.email || "";
                setText("patientIdDisplay", profile.patient_id != null ? `PAT-${profile.patient_id}` : "—");
                setText("patientNameDisplay", profile.full_name || user?.full_name || "—");
                setText("patientContactDisplay", [displayPhone, displayEmail].filter(Boolean).join(" · ") || "—");
                setText("patientDemographicsDisplay", [profile.gender || "—", profile.date_of_birth ? CP.formatDate(profile.date_of_birth) : "—"].join(" / "));
                setText("patientBloodGroupDisplay", profile.blood_group || "Not set");
            }
        }
        if (CP.API.ADMISSIONS && document.getElementById("patientAdmissionStatusDisplay")) {
            try {
                const admRes = await cachedGet(CP.API.ADMISSIONS);
                const admList = rows(admRes, "data");
                const activeAdm = admList.find((a) => String(a.status || "").toLowerCase() === "admitted");
                const latestAdm = admList[0];
                if (activeAdm) {
                    setText("patientAdmissionStatusDisplay", `Admitted (Bed #${activeAdm.bed_id ?? "—"}, ADM-${activeAdm.admission_id})`);
                } else if (latestAdm) {
                    setText("patientAdmissionStatusDisplay", `${String(latestAdm.status || "Discharged").replace(/^\w/, (c) => c.toUpperCase())} (ADM-${latestAdm.admission_id})`);
                } else {
                    setText("patientAdmissionStatusDisplay", "Outpatient");
                }
            } catch {
                // Keep default Outpatient label if admissions endpoint is restricted pre-migration.
            }
        }
        if (output.appointments) {
            const allAppts = filterBySelectedRange(rows(output.appointments, "appointments"), appointmentDate);
            const upcoming = allAppts.filter(isUpcoming);
            const previous = allAppts.filter((a) => !isUpcoming(a));
            setText("upcomingAppointments", upcoming.length);
            setText("previousAppointments", previous.length);
            renderTable("appointmentsTableBody", upcoming.slice(0, 8), [
                { value: (item) => fmtId("APT", item.appointment_id) },
                { value: (item) => fmtEntityLabel(item.doctor?.full_name || item.doctor_name, "DOC", item.doctor_id) },
                { value: (item) => item.department?.department_name || "—" },
                { value: (item) => CP.formatDate(appointmentDate(item)) },
                { value: (item) => item.status }
            ], "No upcoming appointments.", 5);
        } else renderTable("appointmentsTableBody", [], reportColumns, "Appointments could not be loaded.", 5);
        if (output.records) {
            setText("totalMedicalRecords", filterBySelectedRange(
                rows(output.records, "data"),
                (record) => dateOf(record, "record_date", "created_at")
            ).length);
        }
        if (output.reports) {
            const reps = filterBySelectedRange(
                rows(output.reports, "data"),
                (report) => dateOf(report, "report_date", "created_at", "test_date")
            );
            setText("totalLabReports", reps.length);
            renderTable("patientLabReportsTableBody", reps.slice(0, 5), [
                { value: (r) => fmtId("LAB", r.report_id) },
                { value: (r) => r.test_name || (r.test_id == null ? "Lab Test" : `Test #${r.test_id}`) },
                { value: (r) => CP.formatDate(r.report_date || r.created_at) },
                { value: (r) => r.status || r.report_status || "Released" }
            ], "No released laboratory reports.");
        } else {
            renderTable("patientLabReportsTableBody", [], [], "Laboratory reports could not be loaded.", 4);
        }
        if (output.invoices) {
            const invoices = filterBySelectedRange(
                rows(output.invoices, "data"),
                (invoice) => dateOf(invoice, "invoice_date", "bill_date", "created_at")
            );
            setText("pendingBills", invoices.filter((invoice) => String(invoice.payment_status || "").toLowerCase() !== "paid").length);
        }
        if (output.payments) {
            setText("totalPayments", filterBySelectedRange(
                rows(output.payments, "data"),
                (payment) => dateOf(payment, "payment_date", "created_at")
            ).length);
        }
        if (CP.API.PRESCRIPTIONS) {
            if (output.prescriptions) {
                const rxs = filterBySelectedRange(
                    rows(output.prescriptions, "data"),
                    (prescription) => dateOf(prescription, "prescription_date", "created_at")
                );
                setText("activePrescriptions", rxs.length);
                renderTable("patientPrescriptionsTableBody", rxs.slice(0, 5), [
                    { value: (rx) => fmtId("RX", rx.prescription_id) },
                    { value: (rx) => fmtEntityLabel(rx.doctor?.full_name, "DOC", rx.doctor_id) },
                    { value: (rx) => CP.formatDate(rx.prescription_date || rx.created_at) },
                    { value: (rx) => rx.notes || rx.instructions || "Issued" }
                ], "No prescriptions recorded.");
            } else {
                renderTable("patientPrescriptionsTableBody", [], [], "Prescriptions could not be loaded.", 4);
            }
        } else {
            setUnavailable("activePrescriptions", "The backend has no prescription-list API.");
            renderTable("patientPrescriptionsTableBody", [], [], "Prescriptions are not available.", 4);
        }
        if (output.notifications) {
            const notifHost = document.getElementById("patientNotificationsList");
            if (notifHost) {
                const notifs = rows(output.notifications, "data").slice(0, 4);
                notifHost.replaceChildren();
                if (!notifs.length) {
                    const li = document.createElement("li");
                    li.textContent = "No recent notifications.";
                    notifHost.appendChild(li);
                } else {
                    notifs.forEach((n) => {
                        const li = document.createElement("li");
                        li.className = "cp-alert-item";
                        li.textContent = `${n.title ? `${n.title}: ` : ""}${n.message || "Update"}`;
                        notifHost.appendChild(li);
                    });
                }
            }
        }
        showLoadResult(failures, {
            profile: "your patient profile", appointments: "appointments", records: "medical records",
            reports: "laboratory reports", invoices: "invoices", payments: "payments",
            prescriptions: "prescriptions"
        }, failureReasons);
    };

    const loadReceptionist = async () => {
        const { output, failures, failureReasons } = await runJobs({
            appointments: CP.API.APPOINTMENTS,
            patients: CP.API.PATIENTS
        });
        if (output.appointments) {
            const rawAppts = rows(output.appointments, "appointments");
            const appointments = filterBySelectedRange(rawAppts, appointmentDate);
            setText("todayAppointments", rawAppts.filter(dateIsToday).length);
            setText("upcomingAppointments", appointments.filter(isUpcoming).length);
            setText("pendingAppointments", appointments.filter((item) => status(item) === "scheduled").length);
            setText("completedAppointments", appointments.filter((item) => status(item) === "confirmed").length);
            setText("finishedAppointments", appointments.filter((item) => status(item) === "completed").length);
            renderTable("appointmentsTableBody", appointments.slice(-8).reverse(), [
                { value: (item) => fmtId("APT", item.appointment_id) },
                { value: (item) => fmtEntityLabel(item.patient?.full_name || item.patient_name, "PAT", item.patient_id) },
                { value: (item) => fmtEntityLabel(item.doctor?.full_name || item.doctor_name, "DOC", item.doctor_id) },
                { value: (item) => CP.formatDate(appointmentDate(item)) },
                { value: (item) => item.status }
            ], "No appointments scheduled.", 5);
        } else renderTable("appointmentsTableBody", [], reportColumns, "Appointments could not be loaded.", 5);
        if (output.patients) {
            const patients = filterBySelectedRange(
                rows(output.patients, "patients"),
                (patient) => dateOf(patient, "created_at", "registration_date", "registered_at")
            );
            setText("totalPatients", patients.length);
            renderTable("receptionRecentPatientsTableBody", patients.slice(0, 6), [
                { value: (p) => fmtId("PAT", p.patient_id) },
                { value: (p) => p.full_name || "—" },
                { value: (p) => p.phone || "—" },
                { value: (p) => p.status || "active" }
            ], "No patients registered.");
        } else {
            renderTable("receptionRecentPatientsTableBody", [], [], "Patients could not be loaded.", 4);
        }

        if (CP.API.WARDS) {
            const extJobs = { wards: CP.API.WARDS };
            if (CP.API.DOCTORS) extJobs.doctors = CP.API.DOCTORS;
            if (CP.API.WARDS) extJobs.availableBedsData = `${CP.API.WARDS}/beds`;
            const ext = await runJobs(extJobs);
            failures.push(...ext.failures);
            Object.assign(failureReasons, ext.failureReasons);
            if (ext.output.doctors) setText("availableDoctorsCount", rows(ext.output.doctors, "doctors").length);
            if (ext.output.availableBedsData) {
                setText("availableBedsCount", countAvailableBeds(ext.output.availableBedsData));
            }
        }
        showLoadResult(failures, {
            appointments: "appointments", patients: "patient directory", wards: "ward catalog",
            doctors: "available doctors", availableBedsData: "available bed statistics"
        }, failureReasons);
    };

    const loadBilling = async () => {
        const { output, failures, failureReasons } = await runJobs({ invoices: CP.API.BILLS, payments: CP.API.PAYMENTS });
        const invoices = output.invoices
            ? filterBySelectedRange(rows(output.invoices, "data"), (invoice) => dateOf(invoice, "invoice_date", "bill_date", "created_at"))
            : [];
        const payments = output.payments ? rows(output.payments, "data") : [];
        const completed = payments.filter((item) => String(item.payment_status || "").toLowerCase() === "completed");
        const periodCompleted = filterBySelectedRange(
            completed,
            (payment) => dateOf(payment, "payment_date", "created_at")
        );

        if (output.invoices) {
            const paidInvoices = invoices.filter((item) => String(item.payment_status || "").toLowerCase() === "paid");
            const unpaidInvoices = invoices.filter((item) => String(item.payment_status || "").toLowerCase() === "unpaid");
            const partialInvoices = invoices.filter((item) => String(item.payment_status || "").toLowerCase() === "partial");
            const openInvoices = invoices.filter((item) => ["unpaid", "partial"].includes(String(item.payment_status || "").toLowerCase()));

            setText("totalBills", invoices.length);
            setText("paidBills", paidInvoices.length);
            setText("pendingBills", openInvoices.length);
            setText("pendingInvoicesCount", unpaidInvoices.length);
            setText("partialInvoicesCount", partialInvoices.length);

            const paidByInvoice = new Map();
            completed.forEach((p) => {
                if (p.invoice_id != null) {
                    paidByInvoice.set(String(p.invoice_id), (paidByInvoice.get(String(p.invoice_id)) || 0) + (Number(p.amount) || 0));
                }
            });
            const outstanding = openInvoices.reduce((sum, inv) => {
                const total = Number(inv.grand_total ?? inv.total_amount) || 0;
                const paidAmt = paidByInvoice.get(String(inv.invoice_id)) || 0;
                return sum + Math.max(0, total - paidAmt);
            }, 0);
            setText("outstandingBalance", CP.formatCurrency(outstanding));

            const renderFilteredInvoices = (term = "") => {
                const q = term.trim().toLowerCase();
                const subset = q
                    ? invoices.filter((inv) => [inv.invoice_id, inv.patient_id, inv.patient_name, inv.payment_status].filter((v) => v != null).join(" ").toLowerCase().includes(q))
                    : invoices;
                renderTable("billingTableBody", subset.slice(0, 12), [
                    { value: (item) => fmtId("INV", item.invoice_id) },
                    { value: (item) => item.patient_name ? `${item.patient_name} (${fmtId("PAT", item.patient_id)})` : (item.patient_id == null ? "—" : `Patient #${item.patient_id} (${fmtId("PAT", item.patient_id)})`) },
                    { value: (item) => CP.formatCurrency(item.grand_total ?? item.total_amount) },
                    { value: (item) => item.payment_status }
                ], "No invoices found.");
            };
            renderFilteredInvoices("");
            const searchEl = document.getElementById("billingDashboardSearch");
            if (searchEl && !searchEl.dataset.boundBillingSearch) {
                searchEl.dataset.boundBillingSearch = "true";
                searchEl.addEventListener("input", () => renderFilteredInvoices(searchEl.value));
            }
            CP.renderSvgDonutChart?.("billingStatusChart", [
                { label: "Paid", value: paidInvoices.length, color: "#16A085" },
                { label: "Unpaid", value: unpaidInvoices.length, color: "#C93B3B" },
                { label: "Partial", value: partialInvoices.length, color: "#4E95CE" }
            ], { emptyText: "No invoices to summarize." });
        } else {
            renderTable("billingTableBody", [], reportColumns, "Invoices could not be loaded.");
        }

        if (output.payments) {
            const totalRev = periodCompleted.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
            const todayCompleted = selectedPeriod === "all"
                ? completed.filter((payment) => localDateKey(dateOf(payment, "payment_date", "created_at")) === CP.today())
                : periodCompleted;
            const todayRev = todayCompleted.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
            setText("totalRevenue", CP.formatCurrency(totalRev));
            setText("todayCollection", CP.formatCurrency(todayRev));
            renderTable("recentTransactionsTableBody", periodCompleted.slice(-8).reverse(), [
                { value: (p) => fmtId("PAY", p.payment_id) },
                { value: (p) => fmtId("INV", p.invoice_id) },
                { value: (p) => p.payment_method || "—" },
                { value: (p) => CP.formatCurrency(p.amount) }
            ], "No completed transactions found.");

            const methodTotals = new Map();
            periodCompleted.forEach((p) => {
                const m = String(p.payment_method || "Other").trim() || "Other";
                methodTotals.set(m, (methodTotals.get(m) || 0) + (Number(p.amount) || 0));
            });
            CP.renderSvgBarChart?.(
                "billingMethodChart",
                [...methodTotals.entries()].map(([label, value]) => ({ label, value })),
                { valuePrefix: "₹", emptyText: "No payment method totals yet." }
            );
        } else {
            renderTable("recentTransactionsTableBody", [], [], "Transactions could not be loaded.", 4);
        }
        showLoadResult(failures, { invoices: "invoices", payments: "payments" }, failureReasons);
    };

    const loadDepartmentHead = async (user) => {
        setText("deptHeadUserIdDisplay", fmtId("STF", user?.user_id) || "—");
        const scopedDeptId = user?.department_id ?? null;
        if (scopedDeptId == null) {
            setText("departmentNameBadge", "All Departments (Unassigned Scope)");
            const { output, failures, failureReasons } = await runJobs({ departments: CP.API.DEPARTMENTS });
            if (output.departments) {
                const departments = rows(output.departments, "departments");
                setText("totalDepartments", departments.length);
                renderTable("departmentTableBody", departments, [
                    { value: (item) => item.department_name || (item.department_id == null ? null : `Department #${item.department_id}`) },
                    { value: (item) => item.department_id },
                    { value: () => "Not scoped" }
                ], "No departments are available.");
            } else {
                renderTable("departmentTableBody", [], [], "Departments could not be loaded.", 3);
            }
            for (const id of [
                "totalDoctors",
                "totalStaff",
                "todayAppointments",
                "upcomingAppointments",
                "completedConsultations",
                "totalAppointments",
                "departmentRevenueStat"
            ]) {
                setUnavailable(id, "Assign a department to this account to unlock department-scoped metrics.");
            }
            renderTable("deptDoctorsTableBody", [], [], "Assign a department to view department doctors.", 4);
            renderTable("deptAppointmentsTableBody", [], [], "Assign a department to view department appointments.", 5);
            const deptChart = document.getElementById("deptAppointmentChart");
            if (deptChart) deptChart.textContent = "Assign a department to view department appointment analytics.";
            showLoadResult(failures, { departments: "department directory" }, failureReasons);
            return;
        }

        const jobs = {
            departments: CP.API.DEPARTMENTS,
            doctors: CP.API.DOCTORS,
            appointments: CP.API.APPOINTMENTS
        };
        if (CP.API.STAFF) jobs.staff = CP.API.STAFF;
        if (CP.API.REPORTS) {
            const range = getSelectedRange();
            jobs.deptRevenue = range.start && range.end
                ? `${CP.API.REPORTS}/department-revenue?start_date=${encodeURIComponent(range.start)}&end_date=${encodeURIComponent(range.end)}`
                : `${CP.API.REPORTS}/department-revenue`;
        }

        const { output, failures, failureReasons } = await runJobs(jobs);
        if (output.departments) {
            const departments = rows(output.departments, "departments");
            const matchedDept = departments.find((d) => String(d.department_id) === String(scopedDeptId));
            setText("departmentNameBadge", matchedDept?.department_name || `Department #${scopedDeptId}`);
            setText("totalDepartments", departments.length);
            renderTable("departmentTableBody", departments, [
                { value: (item) => item.department_name || (item.department_id == null ? null : `Department #${item.department_id}`) },
                { value: (item) => item.department_id },
                { value: () => `Scoped to Dept #${scopedDeptId}` }
            ], "No departments are available.");
        }
        if (output.doctors) {
            const deptDoctors = rows(output.doctors, "doctors");
            setText("totalDoctors", deptDoctors.length);
            renderTable("deptDoctorsTableBody", deptDoctors.slice(0, 8), [
                { value: (d) => fmtId("DOC", d.doctor_id) },
                { value: (d) => d.full_name || "—" },
                { value: (d) => d.specialization || "Specialist" },
                { value: (d) => d.consultation_fee != null ? CP.formatCurrency(d.consultation_fee) : "—" }
            ], "No doctors assigned to this department.", 4);
        } else {
            renderTable("deptDoctorsTableBody", [], [], "Department doctors could not be loaded.", 4);
        }
        if (output.staff) setText("totalStaff", output.staff.pagination?.total ?? rows(output.staff, "data").length);
        if (output.appointments) {
            const rawAppts = rows(output.appointments, "appointments");
            const appts = filterBySelectedRange(rawAppts, appointmentDate);
            setText("totalAppointments", appts.length);
            setText("todayAppointments", rawAppts.filter(dateIsToday).length);
            setText("upcomingAppointments", appts.filter(isUpcoming).length);
            setText("completedConsultations", appts.filter((a) => status(a) === "completed").length);
            renderTable("deptAppointmentsTableBody", appts.slice(-8).reverse(), [
                { value: (a) => fmtId("APT", a.appointment_id) },
                { value: (a) => fmtEntityLabel(a.patient?.full_name || a.patient_name, "PAT", a.patient_id) },
                { value: (a) => fmtEntityLabel(a.doctor?.full_name || a.doctor_name, "DOC", a.doctor_id) },
                { value: (a) => CP.formatDate(appointmentDate(a)) },
                { value: (a) => a.status || "—" }
            ], "No appointments in this department.", 5);
            CP.renderSvgDonutChart?.("deptAppointmentChart", [
                { label: "Scheduled", value: appts.filter((a) => status(a) === "scheduled").length, color: "#4E95CE" },
                { label: "Confirmed", value: appts.filter((a) => status(a) === "confirmed").length, color: "#1769AA" },
                { label: "Completed", value: appts.filter((a) => status(a) === "completed").length, color: "#16A085" },
                { label: "Cancelled", value: appts.filter((a) => status(a) === "cancelled").length, color: "#C93B3B" }
            ], { emptyText: "No department appointments recorded." });
        } else {
            renderTable("deptAppointmentsTableBody", [], [], "Department appointments could not be loaded.", 5);
        }
        if (output.deptRevenue) {
            const revRows = rows(output.deptRevenue, "data");
            const deptRev = revRows.reduce((sum, r) => sum + (Number(r.revenue ?? r.total_revenue ?? r.amount) || 0), 0);
            setText("departmentRevenueStat", CP.formatCurrency(deptRev));
        } else {
            setUnavailable("departmentRevenueStat", "Department revenue summary is not available.");
        }
        showLoadResult(failures, {
            departments: "department directory",
            doctors: "department doctors",
            staff: "department staff",
            appointments: "department appointments"
        }, failureReasons);
    };

    const loadPharmacist = async () => {
        const host = document.getElementById("medicineInventoryPreview");
        if (!host) return;
        const jobs = {
            medicines: CP.API.MEDICINES,
            batches: CP.API.MEDICINE_BATCHES,
            prescriptions: CP.API.PRESCRIPTIONS
        };
        if (CP.API.STOCK_MOVEMENTS) jobs.movements = CP.API.STOCK_MOVEMENTS;
        const { output, failures, failureReasons } = await runJobs(jobs);
        const medicines = output.medicines ? rows(output.medicines, "data") : [];
        const batches = output.batches ? rows(output.batches, "data") : [];
        const prescriptions = output.prescriptions
            ? filterBySelectedRange(rows(output.prescriptions, "data"), (rx) => dateOf(rx, "prescription_date", "created_at"))
            : [];

        if (output.medicines) {
            setText("dashboardMedicineCount", medicines.length);
            host.replaceChildren();
            if (!medicines.length) {
                host.textContent = "No medicines are currently listed.";
            } else {
                medicines.slice(0, 5).forEach((medicine) => {
                    const item = document.createElement("li");
                    const medTag = fmtId("MED", medicine.medicine_id);
                    item.textContent = `${medTag ? `${medTag} · ` : ""}${medicine.medicine_name || "Medicine"}${medicine.status ? ` - ${medicine.status}` : ""}`;
                    host.appendChild(item);
                });
            }
        } else {
            host.textContent = "Medicine catalog is unavailable.";
            setText("dashboardMedicineCount", "Unavailable");
        }
        if (output.batches) {
            setText("dashboardBatchCount", batches.length);
            const today = CP.today();
            const soonMs = new Date(`${today}T00:00:00Z`).getTime() + 30 * 86400000;
            const soonDate = new Date(soonMs).toISOString().slice(0, 10);

            const qtyByMed = new Map();
            batches.forEach((b) => {
                if (b.medicine_id != null) qtyByMed.set(b.medicine_id, (qtyByMed.get(b.medicine_id) || 0) + (Number(b.quantity) || 0));
            });
            const lowStock = medicines.filter((m) => {
                const q = qtyByMed.get(m.medicine_id) || 0;
                return q > 0 && q <= (Number(m.reorder_level) || 10);
            }).length;
            const outOfStock = medicines.filter((m) => (qtyByMed.get(m.medicine_id) || 0) <= 0).length;
            const available = Math.max(0, medicines.length - outOfStock);
            const expiredBatches = batches.filter((b) => b.expiry_date && String(b.expiry_date).slice(0, 10) < today);
            const expiringSoonBatches = batches.filter((b) => {
                const d = String(b.expiry_date || "").slice(0, 10);
                return d >= today && d <= soonDate;
            });

            if (output.medicines) {
                setText("availableMedicinesCount", available);
                setText("lowStockMedicinesCount", lowStock);
                setText("outOfStockMedicinesCount", outOfStock);
                CP.renderSvgDonutChart?.("pharmacyStockChart", [
                    { label: "Healthy Stock", value: Math.max(0, available - lowStock), color: "#16A085" },
                    { label: "Low Stock", value: lowStock, color: "#4E95CE" },
                    { label: "Out of Stock", value: outOfStock, color: "#C93B3B" }
                ], { emptyText: "No medicine stock to summarize." });
            } else {
                const chart = document.getElementById("pharmacyStockChart");
                if (chart) chart.textContent = "Stock summary unavailable until the medicine catalog loads.";
            }
            setText("expiringMedicinesCount", expiringSoonBatches.length);
            setText("expiredBatchesCount", expiredBatches.length);

            const alertHost = document.getElementById("pharmacyExpiryAlertsList");
            if (alertHost) {
                alertHost.replaceChildren();
                const alerts = [
                    ...expiredBatches.slice(0, 3).map((b) => ({ kind: "is-danger", text: `Expired batch ${b.batch_number || `#${b.batch_id}`} (${CP.formatDate(b.expiry_date)})` })),
                    ...expiringSoonBatches.slice(0, 3).map((b) => ({ kind: "is-warning", text: `Expiring soon: ${b.batch_number || `#${b.batch_id}`} (${CP.formatDate(b.expiry_date)})` }))
                ];
                if (!alerts.length) {
                    const li = document.createElement("li");
                    li.className = "cp-alert-item";
                    li.textContent = "No expired or near-expiry medicine batches.";
                    alertHost.appendChild(li);
                } else {
                    alerts.forEach((a) => {
                        const li = document.createElement("li");
                        li.className = `cp-alert-item ${a.kind}`;
                        li.textContent = a.text;
                        alertHost.appendChild(li);
                    });
                }
            }
        } else {
            const alertHost = document.getElementById("pharmacyExpiryAlertsList");
            if (alertHost) {
                alertHost.replaceChildren();
                const li = document.createElement("li");
                li.className = "cp-alert-item";
                li.textContent = "Batch stock and expiry alerts could not be loaded.";
                alertHost.appendChild(li);
            }
        }
        if (output.prescriptions) {
            setText("dashboardPrescriptionCount", prescriptions.length);
            renderTable("pharmacyPrescriptionsTableBody", prescriptions.slice(0, 6), [
                { value: (rx) => fmtId("RX", rx.prescription_id) },
                { value: (rx) => fmtEntityLabel(rx.patient?.full_name || (rx.patient_id == null ? null : `Patient #${rx.patient_id}`), "PAT", rx.patient_id) },
                { value: (rx) => fmtEntityLabel(rx.doctor?.full_name || (rx.doctor_id == null ? null : `Doctor #${rx.doctor_id}`), "DOC", rx.doctor_id) },
                { value: (rx) => rx.notes || rx.instructions || "Issued" }
            ], "No prescriptions awaiting review.");
        } else {
            renderTable("pharmacyPrescriptionsTableBody", [], [], "Prescriptions could not be loaded.", 4);
        }
        if (output.movements) {
            const movs = filterBySelectedRange(
                rows(output.movements, "data"),
                (movement) => dateOf(movement, "movement_date", "created_at")
            );
            setText("stockMovementsCount", movs.length);
            renderTable("pharmacyMovementsTableBody", movs.slice(0, 6), [
                { value: (m) => fmtId("MOV", m.movement_id) },
                { value: (m) => fmtId("BAT", m.batch_id) },
                { value: (m) => m.movement_type || "—" },
                { value: (m) => m.quantity }
            ], "No stock movements recorded.");
        } else if ("movements" in output) {
            renderTable("pharmacyMovementsTableBody", [], [], "Stock movements could not be loaded.", 4);
        }
        showLoadResult(failures, {
            medicines: "medicine catalog",
            batches: "medicine batches",
            prescriptions: "prescriptions"
        }, failureReasons);
    };

    const loadLabReportsPage = async (role) => {
        const jobs = { reports: CP.API.LABORATORY.REPORTS };
        if (["laboratory_staff", "doctor", "administrator", "admin"].includes(role)) jobs.tests = CP.API.LABORATORY.TESTS;
        const { output, failures, failureReasons } = await runJobs(jobs);
        if (output.reports) {
            const rawReports = rows(output.reports, "data");
            const reports = filterBySelectedRange(
                rawReports,
                (report) => dateOf(report, "test_date", "report_date", "created_at")
            );
            setText("dashboardLabReportCount", reports.length);
            const norm = (r) => String(r.status || r.report_status || "recorded").toLowerCase();
            const todayReports = selectedPeriod === "all"
                ? rawReports.filter((r) => localDateKey(dateOf(r, "test_date", "report_date", "created_at")) === CP.today())
                : reports;
            setText("todayLabReportsCount", todayReports.length);
            setText("pendingLabReportsCount", reports.filter((r) => ["pending", "requested"].includes(norm(r))).length);
            setText("inProgressLabReportsCount", reports.filter((r) => ["in_progress", "processing", "sample_collected"].includes(norm(r))).length);
            setText("releasedLabReportsCount", reports.filter((r) => ["completed", "verified", "released", "recorded"].includes(norm(r))).length);
            CP.renderSvgDonutChart?.("labStatusChart", [
                { label: "Pending", value: reports.filter((r) => ["pending", "requested"].includes(norm(r))).length, color: "#4E95CE" },
                { label: "In Progress", value: reports.filter((r) => ["in_progress", "processing"].includes(norm(r))).length, color: "#1769AA" },
                { label: "Completed/Recorded", value: reports.filter((r) => ["completed", "verified", "released", "recorded"].includes(norm(r))).length, color: "#16A085" }
            ], { emptyText: "No laboratory report statuses yet." });
            renderTable("labReportsTableBody", reports, [
                { value: (item) => fmtId("LAB", item.report_id) },
                { value: (item) => item.patient_id == null ? null : `Patient #${item.patient_id} (${fmtId("PAT", item.patient_id)})` },
                { value: (item) => item.test_name || (item.test_id == null ? null : `Test #${item.test_id}`) },
                { value: (item) => (item.test_date || item.report_date || item.created_at) ? CP.formatDate(item.test_date || item.report_date || item.created_at) : null },
                { value: (item) => item.status || item.report_status || "Recorded" },
                { value: (item) => [item.result, item.remarks].filter(Boolean).join(" — ") || item.result_summary || item.findings || item.notes || "—" }
            ], "No laboratory reports are available.");
        } else renderTable("labReportsTableBody", [], reportColumns, "Laboratory reports could not be loaded.", 6);
        if (output.tests) {
            const tests = rows(output.tests, "data");
            setText("dashboardLabTestCount", tests.length);
            renderTable("labTestsCatalogBody", tests.slice(0, 8), [
                { value: (t) => fmtId("TST", t.test_id) },
                { value: (t) => t.test_name || "—" },
                { value: (t) => t.category || "Diagnostic" },
                { value: (t) => t.normal_range || t.reference_range || "—" }
            ], "No laboratory tests configured.");
        } else if ("tests" in output) {
            setUnavailable("dashboardLabTestCount", "Laboratory test catalog could not be loaded.");
            renderTable("labTestsCatalogBody", [], [], "Laboratory tests could not be loaded.", 4);
        } else setUnavailable("dashboardLabTestCount", "This role cannot access the laboratory test catalog.");
        showLoadResult(failures, { reports: "laboratory reports", tests: "laboratory test catalog" }, failureReasons);
    };

    const loadPrescriptionPage = async (refresh = false) => {
        try {
            const path = CP.API.PRESCRIPTIONS || "/prescriptions";
            if (refresh) responseCache.delete(path);
            const response = await cachedGet(path);
            const items = rows(response, "data");
            renderTable("prescriptionsTableBody", items, [
                { value: (item) => fmtId("RX", item.prescription_id) },
                { value: (item) => fmtEntityLabel(item.patient?.full_name || (item.patient_id == null ? null : `Patient #${item.patient_id}`), "PAT", item.patient_id) },
                { value: (item) => fmtEntityLabel(item.doctor?.full_name || (item.doctor_id == null ? null : `Doctor #${item.doctor_id}`), "DOC", item.doctor_id) },
                { value: (item) => item.created_at ? CP.formatDate(item.created_at) : null },
                { value: (item) => item.status || "Issued" },
                { value: (item) => item.notes || item.diagnosis || "—" }
            ], "No prescriptions are available.");
        } catch (error) {
            renderTable("prescriptionsTableBody", [], [], error?.message || "Unable to load prescriptions.", 6);
        }
    };

    const bindLandingPageControls = (role) => {
        const refreshLab = document.getElementById("refreshLabReports");
        if (refreshLab && !refreshLab.dataset.dashboardBound) {
            refreshLab.dataset.dashboardBound = "true";
            refreshLab.addEventListener("click", () => {
                const paths = [CP.API.LABORATORY?.REPORTS];
                if (["laboratory_staff", "doctor", "administrator", "admin"].includes(role)) {
                    paths.push(CP.API.LABORATORY?.TESTS);
                }
                paths.filter(Boolean).forEach((path) => responseCache.delete(path));
                void loadLabReportsPage(role);
            });
        }
        const refreshRx = document.getElementById("refreshPrescriptions");
        if (refreshRx && !refreshRx.dataset.dashboardBound) {
            refreshRx.dataset.dashboardBound = "true";
            refreshRx.addEventListener("click", () => loadPrescriptionPage(true));
        }
        for (const searchId of ["labReportSearch", "prescriptionSearch"]) {
            const search = document.getElementById(searchId);
            if (!search || search.dataset.dashboardBound) continue;
            search.dataset.dashboardBound = "true";
            search.addEventListener("input", () => {
                const bodyId = searchId === "labReportSearch" ? "labReportsTableBody" : "prescriptionsTableBody";
                const term = String(search.value || "").trim().toLowerCase();
                document.getElementById(bodyId)?.querySelectorAll("tr").forEach((row) => {
                    row.hidden = Boolean(term) && !row.textContent.toLowerCase().includes(term);
                });
            });
        }
    };

    const markLoading = () => {
        document.querySelectorAll(".stat-card h3").forEach((element) => {
            element.textContent = "";
            element.classList?.add("cp-skeleton");
            element.setAttribute("aria-busy", "true");
        });
        document.querySelectorAll(".dashboard-panel").forEach((panel) => panel.setAttribute("aria-busy", "true"));
        document.querySelectorAll(".dashboard-content tbody").forEach((tbody) => {
            const columns = tbody.closest("table")?.querySelectorAll("thead th").length || 4;
            tbody.replaceChildren();
            tbody.setAttribute("aria-busy", "true");
            for (let rowIndex = 0; rowIndex < 3; rowIndex++) {
                const row = tbody.insertRow();
                for (let columnIndex = 0; columnIndex < columns; columnIndex++) {
                    const cell = row.insertCell();
                    const placeholder = document.createElement("span");
                    placeholder.className = "cp-skeleton-line";
                    placeholder.setAttribute("aria-hidden", "true");
                    cell.appendChild(placeholder);
                }
            }
        });
        document.querySelectorAll(".cp-alert-list, .workspace-list").forEach((list) => {
            list.replaceChildren();
            const item = document.createElement("li");
            item.className = "cp-skeleton-line";
            item.setAttribute("aria-hidden", "true");
            list.appendChild(item);
        });
        document.querySelectorAll('[id$="Chart"]').forEach((chart) => {
            chart.replaceChildren();
            const placeholder = document.createElement("div");
            placeholder.className = "cp-chart-skeleton";
            placeholder.setAttribute("aria-hidden", "true");
            chart.appendChild(placeholder);
        });
        document.querySelectorAll(".cp-panel-error").forEach((state) => state.remove());
    };

    const clearLoading = () => {
        document.querySelectorAll(".stat-card h3").forEach((element) => {
            if (element.classList?.contains("cp-skeleton") && !String(element.textContent || "").trim()) {
                element.textContent = "N/A";
                element.title = "No data was returned for this dashboard value.";
            }
            element.classList?.remove("cp-skeleton");
            element.removeAttribute("aria-busy");
        });
        document.querySelectorAll(".dashboard-panel").forEach((panel) => panel.removeAttribute("aria-busy"));
        document.querySelectorAll(".dashboard-content tbody").forEach((tbody) => {
            tbody.removeAttribute("aria-busy");
            tbody.querySelectorAll(".cp-skeleton-line").forEach((placeholder) => placeholder.remove());
        });
        document.querySelectorAll(".cp-chart-skeleton").forEach((placeholder) => placeholder.remove());
    };

    CP.loadDashboard = async (verifiedUser = CP.getUser?.()) => {
        const role = normalizeRole(verifiedUser?.role);
        if (!role) return;
        const allowedRoles = String(document.body?.dataset.allowedRoles || "")
            .split(",").map((item) => normalizeRole(item)).filter(Boolean);
        if (allowedRoles.length && !allowedRoles.includes(role)) {
            setNotice("This dashboard is not available to the verified account role.", true);
            return;
        }
        const rangeControl = document.getElementById("dashboardDateFilter");
        if (["all", "today", "week", "month"].includes(rangeControl?.value)) {
            selectedPeriod = rangeControl.value;
        }
        activeDashboardUser = verifiedUser;
        installDateFilter();
        updateDateRangeLabel();
        markLoading();
        try {
            const path = String(window.location.pathname || "");
            if (path.includes("/pages/lab-reports")) {
                bindLandingPageControls(role);
                await loadLabReportsPage(role);
            } else if (path.includes("/pages/prescriptions")) {
                bindLandingPageControls(role);
                await loadPrescriptionPage();
            }
            else if (role === "administrator" || role === "admin") await loadAdmin();
            else if (role === "doctor") await loadDoctor(verifiedUser);
            else if (role === "patient") await loadPatient(verifiedUser);
            else if (role === "receptionist") await loadReceptionist();
            else if (role === "billing_staff") await loadBilling();
            else if (role === "department_head") await loadDepartmentHead(verifiedUser);
            else if (role === "pharmacist") await loadPharmacist();
            else if (role === "laboratory_staff") await loadLabReportsPage(role);
        } catch (error) {
            CP.logError?.("Dashboard data could not be loaded:", error?.message);
            setNotice("Dashboard information could not be loaded. Please retry in a moment.", true);
        } finally {
            clearLoading();
        }
    };
})();
