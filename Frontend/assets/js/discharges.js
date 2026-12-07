(() => {
    "use strict";
    const CP = window.CurePulse;
    if (!CP) return;
    const $ = (id) => document.getElementById(id);
    const table = $("dischargesTableBody");
    const form = $("dischargeForm");
    if (!table || !form) return;

    let role = "";
    let records = [];
    let submitting = false;
    let editingId = null;

    const showMessage = (text, error = false) => {
        const node = $("dischargeMessage");
        node.hidden = !text;
        node.textContent = text || "";
        node.className = error ? "auth-feedback error" : "auth-feedback info";
    };
    const showFormMessage = (text, error = false) => {
        const node = $("dischargeFormFeedback");
        node.textContent = text || "";
        node.className = error ? "auth-feedback error" : "auth-feedback info";
    };
    const drawEmpty = (text) => {
        table.replaceChildren();
        const row = table.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 6;
        cell.className = "empty-state";
        cell.textContent = text;
    };
    const render = (items = records) => {
        table.replaceChildren();
        if (!items.length) return drawEmpty("No discharge records found.");
        items.forEach((record) => {
            const row = table.insertRow();
            row.dataset.search = [record.discharge_id, record.admission_id, record.final_diagnosis, record.discharge_summary].filter(Boolean).join(" ").toLowerCase();
            [record.discharge_id, record.admission_id, CP.formatDate(record.discharge_date), record.final_diagnosis || "—", record.discharge_summary || "—"]
                .forEach((value) => { row.insertCell().textContent = String(value ?? "—"); });
            const actions = row.insertCell();
            const addButton = (label, action, danger = false) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = danger ? "btn btn-outline btn-danger" : "btn btn-outline";
                button.textContent = label;
                button.dataset.action = action;
                button.dataset.id = String(record.discharge_id);
                actions.appendChild(button);
            };
            addButton("Details", "view");
            if (["administrator", "admin", "receptionist", "doctor"].includes(role)) {
                addButton("Edit", "edit");
            }
            if (role === "administrator" || role === "admin") addButton("Delete", "delete", true);
        });
    };
    const loadDischarges = async () => {
        drawEmpty("Loading discharge records…");
        showMessage("");
        try {
            const result = await CP.get(CP.API.DISCHARGES);
            records = CP.getArray(result);
            render();
        } catch (error) {
            records = [];
            drawEmpty(error?.message || "Unable to load discharge records.");
            showMessage(error?.message || "Unable to load discharge records.", true);
            if (error?.status === 401) {
                CP.clearSession();
                window.location.href = `${CP.getRootPrefix()}login.html`;
            }
        }
    };
    const loadAdmissionOptions = async () => {
        const select = $("dischargeAdmissionId");
        try {
            const response = await CP.get(CP.API.ADMISSIONS);
            select.replaceChildren();
            const empty = document.createElement("option");
            empty.value = "";
            empty.textContent = "Select admission";
            select.appendChild(empty);
            CP.getArray(response).forEach((admission) => {
                const option = document.createElement("option");
                option.value = String(admission.admission_id);
                option.textContent = `Admission #${admission.admission_id} · Patient #${admission.patient_id}`;
                select.appendChild(option);
            });
        } catch (error) {
            showFormMessage(error?.message || "Admission options could not be loaded.", true);
        }
    };
    const resetForm = () => {
        editingId = null;
        form.reset();
        $("dischargeAdmissionId").disabled = false;
        $("dischargeFormTitle").textContent = "Create Discharge";
        $("dischargeSubmitButton").textContent = "Create Discharge";
        $("cancelDischargeEdit").hidden = true;
        showFormMessage("");
    };
    const showDetails = (record) => {
        const target = $("dischargeDetailFields");
        target.replaceChildren();
        [["Discharge ID", record.discharge_id], ["Admission ID", record.admission_id],
            ["Discharge date", CP.formatDate(record.discharge_date)], ["Final diagnosis", record.final_diagnosis],
            ["Discharge summary", record.discharge_summary], ["Follow-up instructions", record.follow_up_instructions]]
            .forEach(([label, value]) => {
                if (value === undefined || value === null || value === "") return;
                const dt = document.createElement("dt"); dt.textContent = label;
                const dd = document.createElement("dd"); dd.textContent = String(value);
                target.append(dt, dd);
            });
        $("dischargeDetailPanel").hidden = false;
    };
    const openDischarge = async (id, edit = false) => {
        try {
            const result = await CP.get(`${CP.API.DISCHARGES}/${encodeURIComponent(id)}`);
            const record = result.data;
            if (!record) throw new Error("Discharge details were unavailable.");
            if (!edit) return showDetails(record);
            editingId = record.discharge_id;
            $("dischargeAdmissionId").value = String(record.admission_id);
            $("dischargeAdmissionId").disabled = true;
            $("dischargeDateInput").value = String(record.discharge_date || "").slice(0, 10);
            $("dischargeDiagnosisInput").value = record.final_diagnosis || "";
            $("dischargeSummaryInput").value = record.discharge_summary || "";
            $("dischargeFollowupInput").value = record.follow_up_instructions || "";
            $("dischargeFormTitle").textContent = `Update Discharge #${id}`;
            $("dischargeSubmitButton").textContent = "Save Changes";
            $("cancelDischargeEdit").hidden = false;
            $("dischargeFormPanel").hidden = false;
            $("dischargeFormPanel").scrollIntoView?.({ behavior: "smooth" });
            showFormMessage("");
        } catch (error) { showMessage(error?.message || "Unable to load discharge record.", true); }
    };

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitting || !["administrator", "admin", "receptionist", "doctor"].includes(role)) return;
        const admissionId = $("dischargeAdmissionId").value;
        if (!editingId && !/^[1-9]\d*$/.test(admissionId)) {
            showFormMessage("Select a valid admission.", true);
            return;
        }
        const payload = {
            ...(editingId ? {} : { admission_id: Number(admissionId) }),
            discharge_date: $("dischargeDateInput").value || null,
            final_diagnosis: $("dischargeDiagnosisInput").value.trim() || null,
            discharge_summary: $("dischargeSummaryInput").value.trim() || null,
            follow_up_instructions: $("dischargeFollowupInput").value.trim() || null
        };
        const button = $("dischargeSubmitButton");
        try {
            submitting = true;
            CP.setLoading(button, true, editingId ? "Saving…" : "Creating…");
            const result = editingId
                ? await CP.put(`${CP.API.DISCHARGES}/${encodeURIComponent(editingId)}`, payload)
                : await CP.post(CP.API.DISCHARGES, payload);
            showFormMessage(result.message || "Discharge saved.");
            resetForm();
            await loadDischarges();
        } catch (error) { showFormMessage(error?.message || "Unable to save discharge.", true); }
        finally { submitting = false; CP.setLoading(button, false); }
    });
    table.addEventListener("click", async (event) => {
        const button = event.target.closest?.("button[data-action]");
        if (!button) return;
        const { action, id } = button.dataset;
        if (action === "view") return openDischarge(id);
        if (action === "edit" && ["administrator", "admin", "receptionist", "doctor"].includes(role)) return openDischarge(id, true);
        if (action === "delete" && (role === "administrator" || role === "admin")) {
            const confirmed = typeof CP.confirm === "function"
                ? await CP.confirm({
                    title: "Delete Discharge Record",
                    message: `Delete discharge record #${id}? This cannot be undone.`,
                    confirmLabel: "Delete",
                    danger: true
                })
                : (typeof window?.confirm === "function" ? window.confirm(`Delete discharge record #${id}? This cannot be undone.`) : true);
            if (!confirmed) return;
            try {
                const result = await CP.delete(`${CP.API.DISCHARGES}/${encodeURIComponent(id)}`);
                showMessage(result.message || "Discharge record deleted.");
                await loadDischarges();
            } catch (error) { showMessage(error?.message || "Unable to delete discharge record.", true); }
        }
    });
    $("dischargeSearch")?.addEventListener("input", () => {
        const term = $("dischargeSearch").value.trim().toLowerCase();
        render(records.filter((record) => [record.discharge_id, record.admission_id, record.final_diagnosis, record.discharge_summary].filter(Boolean).join(" ").toLowerCase().includes(term)));
    });
    $("addDischargeButton")?.addEventListener("click", () => {
        resetForm();
        $("dischargeFormPanel").hidden = false;
        $("dischargeFormPanel").scrollIntoView?.({ behavior: "smooth" });
    });
    $("cancelDischargeEdit")?.addEventListener("click", resetForm);
    $("closeDischargeDetails")?.addEventListener("click", () => { $("dischargeDetailPanel").hidden = true; });

    CP.loadManagementPage = async (verifiedUser) => {
        role = CP.normalizeRole(verifiedUser?.role);
        if (!["administrator", "admin", "receptionist", "doctor", "patient"].includes(role)) {
            render([]);
            showMessage("Discharge workspace is restricted to authorized hospital users.", true);
            return;
        }
        const canWrite = ["administrator", "admin", "receptionist", "doctor"].includes(role);
        if ($("addDischargeButton")) $("addDischargeButton").hidden = !canWrite;
        if (!canWrite && $("dischargeFormPanel")) $("dischargeFormPanel").hidden = true;
        if (canWrite) {
            await Promise.all([loadAdmissionOptions(), loadDischarges()]);
        } else {
            await loadDischarges();
        }
    };
})();
