/* Medical history page integration; authorization remains enforced by the API. */
(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const form = document.getElementById("medicalRecordForm");
    const panel = document.getElementById("medicalRecordFormPanel");
    const table = document.getElementById("medicalHistoryTableBody");
    const message = document.getElementById("medicalRecordFormMessage");
    if (!form || !panel || !table) return;

    const value = (suffix) => document.getElementById(`medical${suffix}`)?.value ?? "";
    const setValue = (suffix, next) => {
        const input = document.getElementById(`medical${suffix}`);
        if (input) input.value = next ?? "";
    };
    const roleOf = (user) => (CP.normalizeRole || (role => String(role || "").toLowerCase().trim().replace(/[\s-]+/g, "_")))(user?.role);
    let role = "";
    let records = [];

    const setMessage = (text, isError = false) => {
        const host = document.getElementById("medicalHistoryMessage");
        if (!host) return;
        host.hidden = !text;
        host.textContent = text || "";
        host.setAttribute("data-state", isError ? "error" : "info");
    };

    const cell = (row, text) => {
        const td = document.createElement("td");
        td.textContent = text === null || text === undefined || text === "" ? "—" : String(text);
        row.appendChild(td);
        return td;
    };

    const render = (list) => {
        table.replaceChildren();
        if (!list.length) {
            const row = document.createElement("tr");
            const td = document.createElement("td");
            td.colSpan = 6;
            td.textContent = "No medical records are available for this account.";
            row.appendChild(td);
            table.appendChild(row);
            return;
        }
        list.forEach((record) => {
            const row = document.createElement("tr");
            cell(row, record.record_id);
            cell(row, record.patient_id == null ? "" : `Patient #${record.patient_id}`);
            cell(row, CP.formatDate?.(record.record_date) || record.record_date);
            cell(row, record.doctor_id == null ? "" : `Doctor #${record.doctor_id}`);
            cell(row, record.diagnosis);
            const action = document.createElement("td");
            const details = document.createElement("details");
            const summary = document.createElement("summary");
            summary.textContent = "View details";
            details.appendChild(summary);
            for (const [label, key] of [["Symptoms", "symptoms"], ["Treatment", "treatment"], ["Notes", "notes"], ["Appointment", "appointment_id"]]) {
                const line = document.createElement("p");
                const strong = document.createElement("strong");
                strong.textContent = `${label}: `;
                line.append(strong, document.createTextNode(record[key] == null || record[key] === "" ? "—" : String(record[key])));
                details.appendChild(line);
            }
            action.appendChild(details);
            if (["doctor", "administrator", "admin"].includes(role)) {
                const edit = document.createElement("button");
                edit.type = "button";
                edit.className = "btn btn-outline";
                edit.textContent = "Edit";
                edit.addEventListener("click", () => openEdit(record));
                action.appendChild(edit);
            }
            row.appendChild(action);
            table.appendChild(row);
        });
    };

    const loadRecords = async () => {
        table.innerHTML = "<tr><td colspan=\"6\">Loading authorized medical records…</td></tr>";
        setMessage("");
        try {
            const response = await CP.get(CP.API.MEDICAL_RECORDS);
            records = CP.getArray(response);
            render(records);
        } catch (error) {
            records = [];
            render([]);
            setMessage(error?.message || "Medical records could not be loaded.", true);
        }
    };

    const openCreate = () => {
        form.reset();
        document.getElementById("medicalRecordId").value = "";
        document.getElementById("medicalRecordFormHeading").textContent = "Create medical record";
        document.getElementById("medicalPatientId").readOnly = false;
        document.getElementById("medicalDoctorId").readOnly = false;
        document.getElementById("medicalAppointmentId").readOnly = false;
        document.getElementById("medicalDoctorField").hidden = role !== "administrator" && role !== "admin";
        document.getElementById("medicalDoctorId").required = role === "administrator" || role === "admin";
        document.getElementById("saveMedicalRecord").disabled = false;
        message.textContent = "";
        panel.hidden = false;
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    function openEdit(record) {
        form.reset();
        document.getElementById("medicalRecordId").value = record.record_id;
        setValue("PatientId", record.patient_id);
        setValue("DoctorId", record.doctor_id);
        setValue("AppointmentId", record.appointment_id);
        setValue("RecordDate", record.record_date ? String(record.record_date).slice(0, 10) : "");
        setValue("Diagnosis", record.diagnosis);
        setValue("Symptoms", record.symptoms);
        setValue("Treatment", record.treatment);
        setValue("Notes", record.notes);
        document.getElementById("medicalRecordFormHeading").textContent = `Update record #${record.record_id}`;
        for (const id of ["medicalPatientId", "medicalDoctorId", "medicalAppointmentId"]) document.getElementById(id).readOnly = true;
        document.getElementById("medicalDoctorField").hidden = role !== "administrator" && role !== "admin";
        document.getElementById("medicalDoctorId").required = false;
        message.textContent = "Patient, doctor and appointment links are locked while editing.";
        panel.hidden = false;
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    document.getElementById("addMedicalRecord")?.addEventListener("click", openCreate);
    document.getElementById("refreshMedicalHistory")?.addEventListener("click", () => void loadRecords());
    document.getElementById("cancelMedicalRecordEdit")?.addEventListener("click", () => { panel.hidden = true; form.reset(); });

    document.getElementById("medicalHistorySearch")?.addEventListener("input", (event) => {
        const query = event.target.value.trim().toLowerCase();
        render(records.filter(record => [record.record_id, record.patient_id, record.doctor_id, record.record_date, record.diagnosis, record.symptoms, record.treatment, record.notes]
            .some(item => String(item ?? "").toLowerCase().includes(query))));
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const id = document.getElementById("medicalRecordId").value;
        const payload = {};
        for (const key of ["diagnosis", "symptoms", "treatment", "notes"]) {
            const input = document.getElementById(`medical${key[0].toUpperCase()}${key.slice(1)}`);
            payload[key] = input.value.trim() || null;
        }
        if (id) {
            if (value("RecordDate")) payload.record_date = value("RecordDate");
        } else {
            payload.patient_id = value("PatientId");
            payload.appointment_id = value("AppointmentId") || null;
            if (role === "administrator" || role === "admin") payload.doctor_id = value("DoctorId");
            if (value("RecordDate")) payload.record_date = value("RecordDate");
        }
        const button = document.getElementById("saveMedicalRecord");
        button.disabled = true;
        message.textContent = "Saving…";
        try {
            if (id) await CP.put(`${CP.API.MEDICAL_RECORDS}/${encodeURIComponent(id)}`, payload);
            else await CP.post(CP.API.MEDICAL_RECORDS, payload);
            panel.hidden = true;
            form.reset();
            await loadRecords();
            setMessage(id ? "Medical record updated." : "Medical record created.");
        } catch (error) {
            message.textContent = error?.message || "The medical record could not be saved.";
            message.setAttribute("data-state", "error");
        } finally {
            button.disabled = false;
        }
    });

    const initMedicalHistory = async (verifiedUser = null) => {
        try {
            const user = verifiedUser || await CP.requireLogin(["patient", "doctor", "administrator"]);
            if (!user) return;
            role = roleOf(user);
            const canWrite = ["doctor", "administrator", "admin"].includes(role);
            const add = document.getElementById("addMedicalRecord");
            if (add) add.hidden = !canWrite;
            document.getElementById("medicalRecordFormPanel").hidden = true;
            await loadRecords();
        } catch (error) {
            setMessage(error?.message || "Unable to verify access to medical records.", true);
        }
    };

    CP.loadManagementPage = (verifiedUser) => initMedicalHistory(verifiedUser);

    document.addEventListener("DOMContentLoaded", async () => {
        if (document.body?.dataset?.protected === "true") return;
        await initMedicalHistory();
    });
})();
