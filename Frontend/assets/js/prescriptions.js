(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const $ = (id) => document.getElementById(id);
    const rows = $("prescriptionRows");
    const message = $("prescriptionMessage");
    const detailPanel = $("prescriptionDetailPanel");
    const detailBody = $("prescriptionDetail");
    const form = $("prescriptionForm");
    const formMessage = $("prescriptionFormMessage");

    let role = "";
    let prescriptions = [];
    let editingId = null;
    let busy = false;

    const showMessage = (text, isError = false) => {
        if (!message) return;
        message.textContent = text || "";
        message.className = isError ? "auth-feedback error" : "auth-feedback info";
    };

    const showFormMessage = (text, isError = false) => {
        if (!formMessage) return;
        formMessage.textContent = text || "";
        formMessage.className = isError ? "auth-feedback error" : "auth-feedback success";
    };

    const canWrite = () => ["doctor", "administrator", "admin"].includes(role);

    const renderList = (list = prescriptions) => {
        if (!rows) return;
        rows.replaceChildren();
        const search = ($("prescriptionSearch")?.value || "").trim().toLowerCase();
        const filtered = search
            ? list.filter((item) =>
                [item.prescription_id, item.patient_id, item.doctor_id, item.notes, item.instructions, item.prescription_date, item.created_at]
                    .filter((v) => v != null)
                    .join(" ")
                    .toLowerCase()
                    .includes(search)
            )
            : list;

        if (!filtered.length) {
            const tr = rows.insertRow();
            const td = tr.insertCell();
            td.colSpan = 6;
            td.className = "empty-state";
            td.textContent = "No prescriptions found.";
            return;
        }

        filtered.forEach((rx) => {
            const tr = rows.insertRow();
            tr.insertCell().textContent = `#${rx.prescription_id}`;
            tr.insertCell().textContent = rx.patient_id != null ? `Patient #${rx.patient_id}` : "—";
            tr.insertCell().textContent = rx.doctor_id != null ? `Doctor #${rx.doctor_id}` : "—";
            tr.insertCell().textContent = CP.formatDate?.(rx.prescription_date || rx.created_at) || rx.prescription_date || rx.created_at || "—";
            tr.insertCell().textContent = rx.notes ?? rx.instructions ?? "Issued";
            const actions = tr.insertCell();

            const viewBtn = document.createElement("button");
            viewBtn.type = "button";
            viewBtn.className = "btn btn-outline";
            viewBtn.textContent = "View";
            viewBtn.dataset.action = "view";
            viewBtn.dataset.id = String(rx.prescription_id);
            actions.appendChild(viewBtn);

            if (canWrite()) {
                const editBtn = document.createElement("button");
                editBtn.type = "button";
                editBtn.className = "btn btn-outline";
                editBtn.textContent = "Edit";
                editBtn.dataset.action = "edit";
                editBtn.dataset.id = String(rx.prescription_id);
                actions.appendChild(editBtn);
            }
        });
    };

    const loadPrescriptions = async () => {
        if (!rows) return;
        rows.replaceChildren();
        const tr = rows.insertRow();
        const td = tr.insertCell();
        td.colSpan = 6;
        td.textContent = "Loading prescriptions…";
        showMessage("");
        try {
            const patientFilter = $("prescriptionPatientFilter")?.value?.trim();
            const query = patientFilter && ["administrator", "admin", "doctor", "pharmacist"].includes(role)
                ? `?patient_id=${encodeURIComponent(patientFilter)}`
                : "";
            const result = await CP.get(`${CP.API.PRESCRIPTIONS}${query}`);
            prescriptions = CP.getArray(result);
            renderList();
            if (!prescriptions.length) showMessage("No prescription records available.");
        } catch (error) {
            prescriptions = [];
            rows.replaceChildren();
            const errRow = rows.insertRow();
            const errCell = errRow.insertCell();
            errCell.colSpan = 6;
            errCell.textContent = "Unable to load prescriptions.";
            showMessage(error?.message || "Unable to load prescriptions.", true);
        }
    };

    const openDetail = async (id) => {
        if (!detailPanel || !detailBody) return;
        detailPanel.hidden = false;
        detailBody.textContent = "Loading prescription details…";
        try {
            const result = await CP.get(`${CP.API.PRESCRIPTIONS}/${encodeURIComponent(id)}`);
            const rx = result?.data || result;
            const summary = document.createElement("div");
            const meta = document.createElement("p");
            meta.textContent = `Prescription #${rx.prescription_id} · Patient #${rx.patient_id} · Doctor #${rx.doctor_id} · Date: ${CP.formatDate?.(rx.prescription_date || rx.created_at) || "—"}`;
            const notes = document.createElement("p");
            notes.textContent = `Notes: ${rx.notes ?? rx.instructions ?? "None"}`;
            summary.append(meta, notes);

            const table = document.createElement("table");
            const thead = table.createTHead();
            const headRow = thead.insertRow();
            ["Medication", "Dosage", "Frequency", "Duration", "Instructions"].forEach((label) => {
                const th = document.createElement("th");
                th.textContent = label;
                headRow.appendChild(th);
            });
            const tbody = table.createTBody();
            const items = Array.isArray(rx.items) ? rx.items : [];
            if (!items.length) {
                const r = tbody.insertRow();
                const c = r.insertCell();
                c.colSpan = 5;
                c.textContent = "No medication items recorded.";
            } else {
                items.forEach((item) => {
                    const r = tbody.insertRow();
                    r.insertCell().textContent = item.medicine_name || (item.medicine_id != null ? `Medicine #${item.medicine_id}` : "—");
                    r.insertCell().textContent = item.dosage || "—";
                    r.insertCell().textContent = item.frequency || "—";
                    r.insertCell().textContent = item.duration || "—";
                    r.insertCell().textContent = item.instructions || "—";
                });
            }
            const wrapper = document.createElement("div");
            wrapper.className = "table-container";
            wrapper.appendChild(table);
            detailBody.replaceChildren(summary, wrapper);
            detailPanel.scrollIntoView?.({ behavior: "smooth" });
        } catch (error) {
            detailBody.textContent = error?.message || "Unable to load prescription details.";
        }
    };

    const resetForm = () => {
        editingId = null;
        form?.reset();
        if ($("prescriptionFormTitle")) $("prescriptionFormTitle").textContent = "Write a prescription";
        if ($("rxSave")) $("rxSave").textContent = "Save prescription";
        if ($("rxCancelEdit")) $("rxCancelEdit").hidden = true;
        if ($("rxPatient")) $("rxPatient").disabled = false;
        if ($("rxDoctor")) $("rxDoctor").disabled = false;
    };

    const beginEdit = async (id) => {
        try {
            const result = await CP.get(`${CP.API.PRESCRIPTIONS}/${encodeURIComponent(id)}`);
            const rx = result?.data || result;
            editingId = rx.prescription_id;
            if ($("rxPatient")) {
                $("rxPatient").value = rx.patient_id ?? "";
                $("rxPatient").disabled = true;
            }
            if ($("rxDoctor")) {
                $("rxDoctor").value = rx.doctor_id ?? "";
                $("rxDoctor").disabled = true;
            }
            if ($("rxNotes")) $("rxNotes").value = rx.notes ?? rx.instructions ?? "";
            if ($("rxItems")) {
                const cleanItems = (rx.items || []).map((item) => {
                    const entry = {
                        dosage: item.dosage,
                        frequency: item.frequency
                    };
                    if (item.medicine_id != null) entry.medicine_id = item.medicine_id;
                    if (item.medicine_name) entry.medicine_name = item.medicine_name;
                    if (item.duration) entry.duration = item.duration;
                    if (item.instructions) entry.instructions = item.instructions;
                    return entry;
                });
                $("rxItems").value = JSON.stringify(cleanItems, null, 2);
            }
            if ($("prescriptionFormTitle")) $("prescriptionFormTitle").textContent = `Edit prescription #${editingId}`;
            if ($("rxSave")) $("rxSave").textContent = "Update prescription";
            if ($("rxCancelEdit")) $("rxCancelEdit").hidden = false;
            form?.scrollIntoView?.({ behavior: "smooth" });
        } catch (error) {
            showFormMessage(error?.message || "Unable to load prescription for editing.", true);
        }
    };

    if ($("rxAddItem")) {
        $("rxAddItem").addEventListener("click", () => {
            const medName = ($("rxMedName")?.value || "").trim();
            const dosage = ($("rxDosage")?.value || "").trim();
            const frequency = ($("rxFrequency")?.value || "").trim();
            const duration = ($("rxDuration")?.value || "").trim();
            const instructions = ($("rxInstructions")?.value || "").trim();
            if (!medName || !dosage || !frequency) {
                showFormMessage("Medication name, dosage, and frequency are required to add an item.", true);
                return;
            }
            let current = [];
            const raw = ($("rxItems")?.value || "").trim();
            if (raw) {
                try {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed)) current = parsed;
                } catch {
                    showFormMessage("Existing Items field is not valid JSON. Clear or fix it first.", true);
                    return;
                }
            }
            const item = { medicine_name: medName, dosage, frequency };
            if (duration) item.duration = duration;
            if (instructions) item.instructions = instructions;
            current.push(item);
            $("rxItems").value = JSON.stringify(current, null, 2);
            for (const id of ["rxMedName", "rxDosage", "rxFrequency", "rxDuration", "rxInstructions"]) {
                if ($(id)) $(id).value = "";
            }
            showFormMessage("Medication item added to prescription list.");
        });
    }

    if (rows) {
        rows.addEventListener("click", async (event) => {
            const btn = event.target.closest?.("button[data-action]");
            if (!btn) return;
            if (btn.dataset.action === "view") await openDetail(btn.dataset.id);
            else if (btn.dataset.action === "edit" && canWrite()) await beginEdit(btn.dataset.id);
        });
    }

    if ($("closePrescriptionDetail")) {
        $("closePrescriptionDetail").addEventListener("click", () => {
            if (detailPanel) detailPanel.hidden = true;
        });
    }

    if ($("rxCancelEdit")) {
        $("rxCancelEdit").addEventListener("click", () => {
            resetForm();
            showFormMessage("");
        });
    }

    if ($("refreshPrescriptions")) $("refreshPrescriptions").addEventListener("click", () => void loadPrescriptions());
    if ($("prescriptionSearch")) $("prescriptionSearch").addEventListener("input", () => renderList());
    if ($("prescriptionPatientFilter")) $("prescriptionPatientFilter").addEventListener("change", () => void loadPrescriptions());

    if (form) {
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (busy || !canWrite()) return;
            showFormMessage("");

            let items;
            try {
                items = JSON.parse(($("rxItems")?.value || "").trim() || "[]");
            } catch {
                showFormMessage("Items must be a valid JSON array.", true);
                return;
            }
            if (!Array.isArray(items) || !items.length) {
                showFormMessage("Provide at least one medication item.", true);
                return;
            }
            for (const item of items) {
                if (!item || (!item.medicine_name && !item.medicine_id) || !item.dosage || !item.frequency) {
                    showFormMessage("Each item must include medicine_name (or medicine_id), dosage, and frequency.", true);
                    return;
                }
            }

            const notes = ($("rxNotes")?.value || "").trim() || null;
            const submit = $("rxSave");
            busy = true;
            CP.setLoading(submit, true, "Saving…");

            try {
                if (editingId) {
                    await CP.put(`${CP.API.PRESCRIPTIONS}/${encodeURIComponent(editingId)}`, { notes, items });
                    showFormMessage("Prescription updated.");
                } else {
                    const patientId = Number($("rxPatient")?.value);
                    if (!Number.isInteger(patientId) || patientId < 1) {
                        throw new Error("A valid Patient ID is required.");
                    }
                    const payload = { patient_id: patientId, notes, items };
                    const doctorIdRaw = ($("rxDoctor")?.value || "").trim();
                    if (role === "administrator" || role === "admin") {
                        const doctorId = Number(doctorIdRaw);
                        if (!Number.isInteger(doctorId) || doctorId < 1) {
                            throw new Error("Admin must specify a valid Doctor ID.");
                        }
                        payload.doctor_id = doctorId;
                    }
                    await CP.post(CP.API.PRESCRIPTIONS, payload);
                    showFormMessage("Prescription created.");
                }
                resetForm();
                await loadPrescriptions();
            } catch (error) {
                showFormMessage(error?.message || "Unable to save prescription.", true);
            } finally {
                busy = false;
                CP.setLoading(submit, false);
            }
        });
    }

    CP.loadManagementPage = async (user) => {
        role = CP.normalizeRole?.(user?.role) || "";
        await loadPrescriptions();
    };
})();
