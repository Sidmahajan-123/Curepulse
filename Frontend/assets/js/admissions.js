(() => {
    "use strict";
    const CP = window.CurePulse;
    if (!CP) return;
    const $ = (id) => document.getElementById(id);
    const table = $("admissionsTableBody");
    const form = $("admissionForm");
    if (!table || !form) return;

    let role = "";
    let records = [];
    let editingId = null;
    let submitting = false;
    const patientNames = new Map();
    const doctorNames = new Map();

    const message = (text, error = false) => {
        const node = $("admissionMessage");
        node.hidden = !text;
        node.textContent = text || "";
        node.className = error ? "auth-feedback error" : "auth-feedback info";
    };
    const formMessage = (text, error = false) => {
        const node = $("admissionFormFeedback");
        node.textContent = text || "";
        node.className = error ? "auth-feedback error" : "auth-feedback info";
    };
    const isId = (value) => /^[1-9]\d*$/.test(String(value || ""));
    const appendOption = (select, id, label) => {
        const option = document.createElement("option");
        option.value = String(id);
        option.textContent = label;
        select.appendChild(option);
    };
    const loadSelect = async (path, key, select, labelFor, emptyLabel) => {
        const result = await CP.get(path);
        const list = CP.getArray(result);
        select.replaceChildren();
        appendOption(select, "", emptyLabel);
        list.forEach((item) => {
            const label = labelFor(item);
            appendOption(select, item[key], label);
        });
        return list;
    };

    const setLoadingRow = (text) => {
        table.replaceChildren();
        const row = table.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 8;
        cell.className = "empty-state";
        cell.textContent = text;
    };
    const render = (list = records) => {
        table.replaceChildren();
        if (!list.length) return setLoadingRow("No admissions found.");
        list.forEach((record) => {
            const row = table.insertRow();
            row.dataset.search = [record.admission_id, record.patient_id, patientNames.get(String(record.patient_id)), record.doctor_id, doctorNames.get(String(record.doctor_id)), record.status, record.reason]
                .filter(Boolean).join(" ").toLowerCase();
            [record.admission_id, patientNames.get(String(record.patient_id)) || `Patient #${record.patient_id}`,
                doctorNames.get(String(record.doctor_id)) || `Doctor #${record.doctor_id}`, record.bed_id,
                CP.formatDate(record.admission_date), record.reason || "—", record.status || "—"]
                .forEach((value) => { row.insertCell().textContent = String(value ?? "—"); });
            const actions = row.insertCell();
            const actionList = role === "patient"
                ? [["Details", "view"]]
                : [["Details", "view"], ...(role === "doctor" ? [["Edit reason", "edit"]] : [["Edit", "edit"]])];
            actionList.forEach(([label, action]) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "btn btn-outline";
                button.textContent = label;
                button.dataset.action = action;
                button.dataset.id = String(record.admission_id);
                actions.appendChild(button);
            });
        });
    };
    const loadAdmissions = async () => {
        setLoadingRow("Loading authorized admissions…");
        message("");
        try {
            const result = await CP.get(CP.API.ADMISSIONS);
            records = CP.getArray(result);
            render();
        } catch (error) {
            records = [];
            setLoadingRow(error?.message || "Unable to load admissions.");
            message(error?.message || "Unable to load admissions.", true);
            if (error?.status === 401) {
                CP.clearSession();
                window.location.href = `${CP.getRootPrefix()}login.html`;
            }
        }
    };
    const loadOptions = async () => {
        const patientSelect = $("admissionPatientId");
        const doctorSelect = $("admissionDoctorId");
        patientSelect.replaceChildren();
        appendOption(patientSelect, "", "Select patient");
        if (role === "doctor") {
            try {
                const response = await CP.get(CP.API.APPOINTMENTS);
                const eligible = CP.getArray(response).filter((item) => ["scheduled", "confirmed", "completed"].includes(item.status));
                const seen = new Set();
                eligible.forEach((appointment) => {
                    const patientId = appointment.patient_id;
                    if (!patientId || seen.has(String(patientId))) return;
                    seen.add(String(patientId));
                    const name = appointment.patient?.full_name || `Patient #${patientId}`;
                    patientNames.set(String(patientId), name);
                    appendOption(patientSelect, patientId, `${name} (#${patientId})`);
                });
            } catch (error) {
                formMessage(error?.message || "Authorized patient options could not be loaded.", true);
            }
            $("admissionDoctorGroup").hidden = true;
            doctorSelect.disabled = true;
            $("admissionStatusGroup").hidden = true;
        } else {
            try {
                const patients = await loadSelect(CP.API.PATIENTS, "patient_id", patientSelect,
                    (patient) => `${patient.full_name || "Patient"} (#${patient.patient_id})`, "Select patient");
                patients.forEach((patient) => patientNames.set(String(patient.patient_id), patient.full_name || `Patient #${patient.patient_id}`));
            } catch (error) { formMessage(error?.message || "Patient options could not be loaded.", true); }
            try {
                const doctors = await loadSelect(CP.API.DOCTORS, "doctor_id", doctorSelect,
                    (doctor) => doctor.full_name || `Doctor #${doctor.doctor_id}`, "Select doctor");
                doctors.forEach((doctor) => doctorNames.set(String(doctor.doctor_id), doctor.full_name || `Doctor #${doctor.doctor_id}`));
            } catch (error) { formMessage(error?.message || "Doctor options could not be loaded.", true); }
        }
    };
    const resetForm = () => {
        editingId = null;
        form.reset();
        $("admissionFormTitle").textContent = "Create Admission";
        $("admissionSubmitButton").textContent = "Create Admission";
        $("cancelAdmissionEdit").hidden = true;
        $("admissionPatientId").disabled = false;
        $("admissionDoctorId").disabled = role === "doctor";
        $("admissionBedId").disabled = false;
        $("admissionDateInput").disabled = false;
        $("admissionStatusGroup").hidden = role === "doctor";
        formMessage("");
    };
    const showDetails = (record) => {
        const target = $("admissionDetailFields");
        target.replaceChildren();
        const values = [
            ["Admission ID", record.admission_id], ["Patient", patientNames.get(String(record.patient_id)) || `Patient #${record.patient_id}`],
            ["Doctor", doctorNames.get(String(record.doctor_id)) || `Doctor #${record.doctor_id}`], ["Bed ID", record.bed_id],
            ["Admission date", CP.formatDate(record.admission_date)], ["Reason", record.reason], ["Status", record.status]
        ];
        values.forEach(([label, value]) => {
            if (value === undefined || value === null || value === "") return;
            const dt = document.createElement("dt"); dt.textContent = label;
            const dd = document.createElement("dd"); dd.textContent = String(value);
            target.append(dt, dd);
        });
        $("admissionDetailPanel").hidden = false;
    };
    const openRecord = async (id, edit = false) => {
        try {
            const result = await CP.get(`${CP.API.ADMISSIONS}/${encodeURIComponent(id)}`);
            const record = result.data;
            if (!record) throw new Error("Admission details were unavailable.");
            if (!edit) return showDetails(record);
            editingId = record.admission_id;
            $("admissionPatientId").value = String(record.patient_id);
            $("admissionDoctorId").value = String(record.doctor_id);
            $("admissionBedId").value = String(record.bed_id);
            $("admissionDateInput").value = String(record.admission_date || "").slice(0, 10);
            $("admissionReasonInput").value = record.reason || "";
            $("admissionStatusInput").value = record.status || "admitted";
            if (role === "doctor") {
                ["admissionPatientId", "admissionDoctorId", "admissionBedId", "admissionDateInput"].forEach((field) => $(field).disabled = true);
            }
            $("admissionFormTitle").textContent = `Update Admission #${id}`;
            $("admissionSubmitButton").textContent = "Save Changes";
            $("cancelAdmissionEdit").hidden = false;
            $("admissionFormPanel").hidden = false;
            $("admissionFormPanel").scrollIntoView?.({ behavior: "smooth" });
            formMessage("");
        } catch (error) { message(error?.message || "Unable to load admission.", true); }
    };

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitting || !["administrator", "admin", "receptionist", "doctor"].includes(role)) return;
        const patientId = $("admissionPatientId").value;
        const bedId = $("admissionBedId").value;
        if (!editingId && (!isId(patientId) || !isId(bedId))) {
            formMessage("Choose a patient and enter a valid bed ID.", true);
            return;
        }
        const admissionDateValue = $("admissionDateInput").value;
        const payload = editingId && role === "doctor" ? {
            reason: $("admissionReasonInput").value.trim() || null
        } : editingId ? {
            patient_id: Number(patientId), doctor_id: Number($("admissionDoctorId").value),
            bed_id: Number(bedId), admission_date: admissionDateValue || null,
            reason: $("admissionReasonInput").value.trim() || null,
            status: $("admissionStatusInput").value
        } : {
            patient_id: Number(patientId), bed_id: Number(bedId),
            ...(role !== "doctor" && { doctor_id: Number($("admissionDoctorId").value) }),
            admission_date: admissionDateValue || null,
            reason: $("admissionReasonInput").value.trim() || null
        };
        if (!editingId && role !== "doctor" && !isId(payload.doctor_id)) {
            formMessage("Choose a doctor.", true);
            return;
        }
        const button = $("admissionSubmitButton");
        try {
            submitting = true;
            CP.setLoading(button, true, editingId ? "Saving…" : "Creating…");
            const result = editingId
                ? await CP.put(`${CP.API.ADMISSIONS}/${encodeURIComponent(editingId)}`, payload)
                : await CP.post(CP.API.ADMISSIONS, payload);
            formMessage(result.message || "Admission saved.");
            resetForm();
            await loadAdmissions();
        } catch (error) { formMessage(error?.message || "Unable to save admission.", true); }
        finally { submitting = false; CP.setLoading(button, false); }
    });
    table.addEventListener("click", (event) => {
        const button = event.target.closest?.("button[data-action]");
        if (button) openRecord(button.dataset.id, button.dataset.action === "edit");
    });
    $("admissionSearch")?.addEventListener("input", () => {
        const term = $("admissionSearch").value.trim().toLowerCase();
        render(records.filter((record) => [record.admission_id, record.patient_id, patientNames.get(String(record.patient_id)), record.doctor_id, record.status, record.reason].filter(Boolean).join(" ").toLowerCase().includes(term)));
    });
    $("addAdmissionButton")?.addEventListener("click", () => {
        resetForm();
        $("admissionFormPanel").hidden = false;
        $("admissionFormPanel").scrollIntoView?.({ behavior: "smooth" });
    });
    $("cancelAdmissionEdit")?.addEventListener("click", resetForm);
    $("closeAdmissionDetails")?.addEventListener("click", () => { $("admissionDetailPanel").hidden = true; });

    CP.loadManagementPage = async (verifiedUser) => {
        role = CP.normalizeRole(verifiedUser?.role);
        if (!role) return;
        const canCreate = ["administrator", "admin", "receptionist", "doctor"].includes(role);
        $("addAdmissionButton").hidden = !canCreate;
        if (!canCreate && $("admissionFormPanel")) $("admissionFormPanel").hidden = true;
        $("admissionStatusGroup").hidden = role === "doctor";
        if (canCreate) await loadOptions();
        await loadAdmissions();
    };
})();
