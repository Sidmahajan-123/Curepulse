/* Generates limited reports from the signed-in user's existing API permissions. */
(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const definitions = {
        patients: { label: "Patient registration", path: CP.API.PATIENTS, date: null, columns: [["Patient ID", "patient_id"], ["Name", "full_name"]] },
        doctors: { label: "Doctor information", path: CP.API.DOCTORS, date: null, columns: [["Doctor ID", "doctor_id"], ["Name", "full_name"], ["Department", "department_name"], ["Specialization", "specialization"], ["Consultation fee", "consultation_fee"]] },
        appointments: { label: "Appointments", path: CP.API.APPOINTMENTS, date: "appointment_date", columns: [["Appointment ID", "appointment_id"], ["Date", "appointment_date"], ["Patient", "patient"], ["Doctor", "doctor"], ["Status", "status"]] },
        admissions: { label: "Admissions", path: CP.API.ADMISSIONS, date: "admission_date", columns: [["Admission ID", "admission_id"], ["Patient ID", "patient_id"], ["Doctor ID", "doctor_id"], ["Admission date", "admission_date"], ["Status", "status"]] },
        discharges: { label: "Discharges", path: CP.API.DISCHARGES, date: "discharge_date", columns: [["Discharge ID", "discharge_id"], ["Admission ID", "admission_id"], ["Discharge date", "discharge_date"]] },
        invoices: { label: "Billing", path: CP.API.BILLS, date: "invoice_date", total: "grand_total", columns: [["Invoice ID", "invoice_id"], ["Patient ID", "patient_id"], ["Invoice date", "invoice_date"], ["Total", "grand_total"], ["Payment status", "payment_status"]] },
        payments: { label: "Payments", path: CP.API.PAYMENTS, date: "payment_date", total: "amount", columns: [["Payment ID", "payment_id"], ["Invoice ID", "invoice_id"], ["Payment date", "payment_date"], ["Amount", "amount"], ["Status", "payment_status"]] },
        lab: { label: "Laboratory reports", path: CP.API.LABORATORY.REPORTS, date: null, columns: [["Report ID", "report_id"], ["Patient ID", "patient_id"]] },
        medicines: { label: "Medicine catalog", path: CP.API.MEDICINES, date: null, columns: [["Medicine ID", "medicine_id"], ["Name", "medicine_name"], ["Category", "category"], ["Manufacturer", "manufacturer"], ["Unit price", "unit_price"], ["Status", "status"]] },
        departments: { label: "Departments", path: CP.API.DEPARTMENTS, date: null, columns: [["Department ID", "department_id"], ["Name", "department_name"], ["Status", "status"]] }
    };
    const choices = {
        administrator: Object.keys(definitions),
        admin: Object.keys(definitions),
        billing_staff: ["invoices", "payments"],
        department_head: ["doctors", "departments", "appointments"]
    };

    const make = (tag, text, className) => {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    };

    const boot = async (verifiedUser = null) => {
        const host = document.querySelector(".dashboard-content");
        if (!host) return;
        const firstPanel = host.querySelector(".dashboard-panel");
        if (!firstPanel) return;
        const panel = make("section", undefined, "dashboard-panel");
        panel.innerHTML = '<div class="section-heading"><h3>Generate report</h3><div><button class="btn btn-outline" id="printReport" type="button">Print</button> <button class="btn btn-outline" id="exportReportCsv" type="button" disabled>Export CSV</button></div></div><form id="reportForm" class="form-grid"><div class="form-group"><label for="reportCategory">Report category</label><select id="reportCategory" required><option value="">Choose a report</option></select></div><div class="form-group"><label for="reportStartDate">From date</label><input id="reportStartDate" type="date"></div><div class="form-group"><label for="reportEndDate">To date</label><input id="reportEndDate" type="date"></div><div class="form-group"><label for="reportSearch">Search results</label><input id="reportSearch" type="search" placeholder="Search this report"></div><div class="form-actions"><button class="btn btn-primary" type="submit" id="generateReport">Generate</button></div></form><p id="reportMessage" role="status" aria-live="polite"></p><div class="stats-grid"><article class="stat-card"><h3 id="reportRowCount">—</h3><p>Matching records</p></article><article class="stat-card"><h3 id="reportTotal">—</h3><p id="reportTotalLabel">Summary total</p></article></div><div class="table-container"><table><thead id="reportTableHead"></thead><tbody id="reportTableBody"><tr><td>Choose a category and generate a report.</td></tr></tbody></table></div><p class="workspace-note">Data comes from existing authorized APIs. Date filters appear only for categories with a verified date field. Batch stock quantities, expiry alerts, and movements are managed on the Medicines page.</p>';
        host.replaceChildren(...Array.from(host.children).filter(child => child.classList?.contains("welcome-banner")), panel);

        const form = panel.querySelector("#reportForm");
        const category = panel.querySelector("#reportCategory");
        const body = panel.querySelector("#reportTableBody");
        const head = panel.querySelector("#reportTableHead");
        const message = panel.querySelector("#reportMessage");
        const exportButton = panel.querySelector("#exportReportCsv");
        const startDate = panel.querySelector("#reportStartDate");
        const endDate = panel.querySelector("#reportEndDate");
        let role = "";
        let allRows = [];
        let visibleRows = [];
        let activeKey = "";

        try {
            const user = verifiedUser || await CP.requireLogin(["administrator", "billing_staff", "department_head"]);
            if (!user) return;
            role = CP.normalizeRole(user.role);
            (choices[role] || []).forEach(key => {
                const option = make("option", definitions[key].label);
                option.value = key;
                category.appendChild(option);
            });
            if (!choices[role]?.length) message.textContent = "No report categories are available for this account role.";
        } catch (error) {
            message.textContent = error?.message || "Report access could not be verified.";
            return;
        }

        const updateDateFilterAvailability = () => {
            const supported = Boolean(definitions[category.value]?.date);
            startDate.disabled = !supported;
            endDate.disabled = !supported;
            if (!supported) { startDate.value = ""; endDate.value = ""; }
        };
        category.addEventListener("change", updateDateFilterAvailability);
        updateDateFilterAvailability();

        const normalized = (key, row) => {
            if (key === "appointments") return { ...row, patient: row.patient?.full_name || "", doctor: row.doctor?.full_name || "" };
            return row;
        };
        const render = () => {
            const definition = definitions[activeKey];
            if (!definition) return;
            const query = panel.querySelector("#reportSearch").value.trim().toLowerCase();
            visibleRows = allRows.filter(original => {
                const row = normalized(activeKey, original);
                const date = definition.date ? String(row[definition.date] || "").slice(0, 10) : "";
                const start = panel.querySelector("#reportStartDate").value;
                const end = panel.querySelector("#reportEndDate").value;
                if ((start || end) && definition.date && !date) return false;
                if (start && date < start) return false;
                if (end && date > end) return false;
                if (query && !definition.columns.some(([, field]) => String(row[field] ?? "").toLowerCase().includes(query))) return false;
                return true;
            });
            const header = document.createElement("tr");
            definition.columns.forEach(([label]) => header.appendChild(make("th", label)));
            head.replaceChildren(header);
            body.replaceChildren();
            visibleRows.forEach(original => {
                const rowData = normalized(activeKey, original);
                const tr = document.createElement("tr");
                definition.columns.forEach(([, field]) => {
                    let item = rowData[field];
                    if (item && typeof item === "object") item = item.full_name || "";
                    tr.appendChild(make("td", item == null ? "—" : String(item)));
                });
                body.appendChild(tr);
            });
            if (!visibleRows.length) {
                const tr = document.createElement("tr");
                const td = make("td", "No matching records.");
                td.colSpan = definition.columns.length;
                tr.appendChild(td);
                body.appendChild(tr);
            }
            panel.querySelector("#reportRowCount").textContent = String(visibleRows.length);
            panel.querySelector("#reportTotalLabel").textContent = definition.total ? "Amount total" : "Summary total";
            const total = definition.total ? visibleRows.reduce((sum, row) => sum + (Number(row[definition.total]) || 0), 0) : visibleRows.length;
            panel.querySelector("#reportTotal").textContent = definition.total ? CP.formatCurrency(total) : String(total);
            exportButton.disabled = visibleRows.length === 0;
        };

        form.addEventListener("submit", async event => {
            event.preventDefault();
            activeKey = category.value;
            const definition = definitions[activeKey];
            if (!definition || !(choices[role] || []).includes(activeKey)) return;
            const start = panel.querySelector("#reportStartDate").value;
            const end = panel.querySelector("#reportEndDate").value;
            if (start && end && start > end) { message.textContent = "The start date must be on or before the end date."; return; }
            const submit = panel.querySelector("#generateReport");
            submit.disabled = true;
            message.textContent = "Loading authorized report data…";
            try {
                const response = await CP.get(definition.path);
                allRows = CP.getArray(response);
                render();
                message.textContent = `${definitions[activeKey].label}: ${visibleRows.length} matching record(s).`;
            } catch (error) {
                allRows = [];
                visibleRows = [];
                body.replaceChildren();
                const tr = document.createElement("tr");
                const td = make("td", error?.message || "The report could not be loaded.");
                td.colSpan = definition.columns.length;
                tr.appendChild(td);
                body.appendChild(tr);
                message.textContent = error?.message || "The report could not be loaded.";
                exportButton.disabled = true;
                panel.querySelector("#reportRowCount").textContent = "—";
                panel.querySelector("#reportTotal").textContent = "—";
            } finally { submit.disabled = false; }
        });
        for (const id of ["reportSearch", "reportStartDate", "reportEndDate"]) panel.querySelector(`#${id}`).addEventListener("input", render);
        panel.querySelector("#printReport").addEventListener("click", () => window.print());
        exportButton.addEventListener("click", () => {
            const definition = definitions[activeKey];
            if (!definition || !visibleRows.length) return;
            const quote = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
            const lines = [definition.columns.map(([label]) => quote(label)).join(",")];
            visibleRows.forEach(original => {
                const row = normalized(activeKey, original);
                lines.push(definition.columns.map(([, field]) => quote(typeof row[field] === "object" ? row[field]?.full_name : row[field])).join(","));
            });
            const blob = new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = `${activeKey}-report.csv`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        });
    };

    CP.loadManagementPage = (verifiedUser) => boot(verifiedUser);

    document.addEventListener("DOMContentLoaded", () => {
        if (document.body?.dataset?.protected === "true") return;
        void boot();
    });
})();
