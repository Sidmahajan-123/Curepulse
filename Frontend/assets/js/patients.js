(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const $ = (id) => document.getElementById(id);
    const form = $("patientForm");
    const tbody = $("patientsTableBody");
    if (!form || !tbody) return;

    let role = "";
    let editingPatientId = null;
    let patients = [];
    let submitting = false;

    const showFeedback = (message, error = false) => {
        const target = $("patientFormFeedback");
        if (!target) return;
        target.textContent = message || "";
        target.className = error ? "auth-feedback error" : "auth-feedback success";
    };

    const showDirectoryMessage = (message, error = false) => {
        const target = $("patientDirectoryMessage");
        if (!target) return;
        target.hidden = !message;
        target.textContent = message || "";
        target.className = error ? "auth-feedback error" : "auth-feedback info";
    };

    const field = (name, value) => {
        const cell = document.createElement("td");
        cell.textContent = value === undefined || value === null || value === "" ? "—" : String(value);
        return cell;
    };

    const addAction = (cell, label, action, patientId, className = "btn btn-outline") => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = className;
        button.textContent = label;
        button.dataset.action = action;
        button.dataset.id = String(patientId);
        cell.appendChild(button);
    };

    const renderPatients = (items) => {
        tbody.replaceChildren();
        if (!items.length) {
            const row = tbody.insertRow();
            const cell = row.insertCell();
            cell.colSpan = 6;
            cell.textContent = role === "patient" ? "No linked patient profile was found." : "No patient records found.";
            return;
        }
        for (const patient of items) {
            const row = tbody.insertRow();
            row.dataset.search = [patient.patient_id, patient.full_name, patient.email, patient.phone].filter(Boolean).join(" ").toLowerCase();
            row.append(field("patient_id", patient.patient_id));
            row.append(field("full_name", patient.full_name));
            row.append(field("email", patient.email));
            row.append(field("phone", patient.phone));
            row.append(field("status", patient.status));
            const actions = document.createElement("td");
            if (role === "patient") {
                actions.textContent = "Self profile";
            } else {
                addAction(actions, "View", "view", patient.patient_id);
                if (["administrator", "admin", "receptionist"].includes(role)) {
                    addAction(actions, "Edit", "edit", patient.patient_id);
                }
                if (role === "administrator" || role === "admin") addAction(actions, "Delete", "delete", patient.patient_id, "btn btn-outline btn-danger");
            }
            row.append(actions);
        }
    };

    const renderDetails = (patient) => {
        const panel = $("patientDetailPanel");
        const list = $("patientDetailFields");
        if (!panel || !list) return;
        list.replaceChildren();
        const visibleFields = [
            ["Patient ID", patient.patient_id], ["Name", patient.full_name],
            ["Email", patient.email], ["Phone", patient.phone], ["Account status", patient.status],
            ["Date of birth", patient.date_of_birth], ["Gender", patient.gender],
            ["Blood group", patient.blood_group], ["Address", patient.address],
            ...(role === "administrator" || role === "admin" || role === "patient" ? [["Emergency contact", patient.emergency_contact]] : [])
        ];
        for (const [label, value] of visibleFields) {
            if (value === undefined) continue;
            const term = document.createElement("dt");
            term.textContent = label;
            const detail = document.createElement("dd");
            detail.textContent = value === null || value === "" ? "—" : String(value);
            list.append(term, detail);
        }
        panel.hidden = false;
        panel.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    };

    const clearForm = () => {
        editingPatientId = null;
        form.reset();
        $("patientUserId").disabled = false;
        $("patientUserId").required = true;
        $("patientFormTitle").textContent = "Link Patient Profile";
        $("patientSubmitButton").textContent = "Link Patient";
        $("cancelPatientEdit").hidden = true;
        showFeedback("");
    };

    const setRoleForm = () => {
        const canManage = ["administrator", "admin", "receptionist"].includes(role);
        const isAdmin = role === "administrator" || role === "admin";
        $("patientRegistrationPanel").hidden = !canManage;
        $("addPatientButton").hidden = !canManage;
        $("patientBloodGroupGroup").hidden = !isAdmin;
        $("patientEmergencyContactGroup").hidden = !isAdmin;
        $("patientBloodGroup").disabled = !isAdmin;
        $("patientEmergencyContact").disabled = !isAdmin;
        if (role === "patient") {
            $("patientDirectoryHeading").textContent = "My Patient Profile";
            $("patientSearch").hidden = true;
        }
    };

    const loadDirectory = async () => {
        showDirectoryMessage("");
        tbody.replaceChildren();
        const loadingRow = tbody.insertRow();
        const loadingCell = loadingRow.insertCell();
        loadingCell.colSpan = 6;
        loadingCell.textContent = "Loading authorized patient information…";
        try {
            if (role === "patient") {
                const response = await CP.get(`${CP.API.PATIENTS}/me`);
                const patient = response.patient || response.data?.patient;
                patients = patient ? [patient] : [];
                renderPatients(patients);
                if (patient) renderDetails(patient);
            } else {
                const response = await CP.get(CP.API.PATIENTS);
                patients = CP.getArray(response).length
                    ? CP.getArray(response)
                    : (Array.isArray(response.patients) ? response.patients : []);
                renderPatients(patients);
            }
        } catch (error) {
            renderPatients([]);
            const message = error?.message || "Unable to load patient information.";
            showDirectoryMessage(message, true);
            if (error?.status === 401) {
                CP.clearSession();
                window.location.href = `${CP.getRootPrefix()}login.html`;
            }
        }
    };

    const openPatient = async (patientId, edit = false) => {
        try {
            const response = await CP.get(`${CP.API.PATIENTS}/${encodeURIComponent(patientId)}`);
            const patient = response.patient || response.data?.patient;
            if (!patient) throw new Error("The patient response was incomplete.");
            if (!edit) {
                renderDetails(patient);
                return;
            }
            editingPatientId = patient.patient_id;
            $("patientUserId").value = "";
            $("patientUserId").disabled = true;
            $("patientUserId").required = false;
            $("patientDob").value = patient.date_of_birth ? String(patient.date_of_birth).slice(0, 10) : "";
            $("patientGender").value = patient.gender || "";
            $("patientBloodGroup").value = patient.blood_group || "";
            $("patientAddress").value = patient.address || "";
            $("patientEmergencyContact").value = patient.emergency_contact || "";
            $("patientFormTitle").textContent = `Update Patient #${patient.patient_id}`;
            $("patientSubmitButton").textContent = "Save Changes";
            $("cancelPatientEdit").hidden = false;
            $("patientRegistrationPanel").hidden = false;
            $("patientRegistrationPanel").scrollIntoView?.({ behavior: "smooth" });
            showFeedback("");
        } catch (error) {
            showDirectoryMessage(error?.message || "Unable to load patient details.", true);
        }
    };

    const readPayload = () => {
        const payload = {
            date_of_birth: $("patientDob").value || null,
            gender: $("patientGender").value || null,
            address: $("patientAddress").value.trim() || null
        };
        if (role === "administrator" || role === "admin") {
            payload.blood_group = $("patientBloodGroup").value.trim() || null;
            payload.emergency_contact = $("patientEmergencyContact").value.trim() || null;
        }
        if (!editingPatientId) {
            const rawUserId = $("patientUserId").value.trim();
            if (!/^[1-9]\d*$/.test(rawUserId)) throw new Error("Enter a valid existing patient user ID.");
            payload.user_id = Number(rawUserId);
        }
        return payload;
    };

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitting || !["administrator", "admin", "receptionist"].includes(role)) return;
        const button = $("patientSubmitButton");
        try {
            const payload = readPayload();
            submitting = true;
            CP.setLoading(button, true, editingPatientId ? "Saving…" : "Linking…");
            const response = editingPatientId
                ? await CP.put(`${CP.API.PATIENTS}/${encodeURIComponent(editingPatientId)}`, payload)
                : await CP.post(CP.API.PATIENTS, payload);
            showFeedback(response.message || "Patient profile saved.");
            clearForm();
            await loadDirectory();
        } catch (error) {
            showFeedback(error?.message || "Unable to save the patient profile.", true);
        } finally {
            submitting = false;
            CP.setLoading(button, false);
        }
    });

    tbody.addEventListener("click", async (event) => {
        const button = event.target.closest?.("button[data-action]");
        if (!button) return;
        const { action, id } = button.dataset;
        if (action === "view") await openPatient(id, false);
        if (action === "edit") await openPatient(id, true);
        if (action === "delete" && (role === "administrator" || role === "admin")) {
            const confirmed = typeof CP.confirm === "function"
                ? await CP.confirm({ title: "Delete Patient Profile", message: `Delete patient profile #${id}? This cannot be undone.`, confirmLabel: "Delete", danger: true })
                : (typeof window?.confirm === "function" ? window.confirm(`Delete patient profile #${id}? This cannot be undone.`) : true);
            if (!confirmed) return;
            try {
                const response = await CP.delete(`${CP.API.PATIENTS}/${encodeURIComponent(id)}`);
                showDirectoryMessage(response.message || "Patient profile deleted.");
                await loadDirectory();
            } catch (error) {
                showDirectoryMessage(error?.message || "Unable to delete patient profile.", true);
            }
        }
    });

    $("addPatientButton")?.addEventListener("click", () => {
        clearForm();
        $("patientRegistrationPanel").hidden = false;
        $("patientRegistrationPanel").scrollIntoView?.({ behavior: "smooth" });
        $("patientUserId").focus();
    });
    $("cancelPatientEdit")?.addEventListener("click", clearForm);
    $("closePatientDetails")?.addEventListener("click", () => { $("patientDetailPanel").hidden = true; });
    $("patientSearch")?.addEventListener("input", () => {
        const term = $("patientSearch").value.trim().toLowerCase();
        tbody.querySelectorAll("tr[data-search]").forEach((row) => {
            row.hidden = Boolean(term) && !row.dataset.search.includes(term);
        });
    });

    CP.loadManagementPage = async (verifiedUser) => {
        role = CP.normalizeRole(verifiedUser?.role);
        if (!role) return;
        setRoleForm();
        await loadDirectory();
    };
})();
