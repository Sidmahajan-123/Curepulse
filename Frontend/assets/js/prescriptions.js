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
    const canDispense = () => ["pharmacist", "administrator", "admin"].includes(role);
    let dispensingId = null;
    let medicinesCatalog = [];
    let stockByMedicineId = new Map();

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
            if (canDispense() && String(rx.status || "").toLowerCase() !== "dispensed") {
                const dispBtn = document.createElement("button");
                dispBtn.type = "button";
                dispBtn.className = "btn btn-primary";
                dispBtn.textContent = "Dispense";
                dispBtn.dataset.action = "dispense";
                dispBtn.dataset.id = String(rx.prescription_id);
                actions.appendChild(dispBtn);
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
            const qtyRaw = Number($("rxQuantity")?.value || 1);
            const quantity = Number.isInteger(qtyRaw) && qtyRaw >= 1 ? qtyRaw : 1;
            const item = { medicine_name: medName, dosage, frequency, quantity };
            if (duration) item.duration = duration;
            if (instructions) item.instructions = instructions;
            current.push(item);
            $("rxItems").value = JSON.stringify(current, null, 2);
            for (const id of ["rxMedName", "rxDosage", "rxFrequency", "rxDuration", "rxInstructions"]) {
                if ($(id)) $(id).value = "";
            }
            if ($("rxQuantity")) $("rxQuantity").value = "1";
            showFormMessage("Medication item added to prescription list.");
        });
    }

    const loadPharmacyStock = async () => {
        if (!canDispense() || !CP.API?.MEDICINES || !CP.API?.MEDICINE_BATCHES) return;
        try {
            const [medsRes, batchesRes] = await Promise.all([
                CP.get(CP.API.MEDICINES),
                CP.get(CP.API.MEDICINE_BATCHES)
            ]);
            medicinesCatalog = CP.getArray(medsRes);
            const batches = CP.getArray(batchesRes);
            const today = CP.today ? CP.today() : new Date().toISOString().slice(0, 10);
            stockByMedicineId = new Map();
            batches.forEach((b) => {
                if (b.medicine_id == null) return;
                const expired = Boolean(b.is_expired) || (b.expiry_date && String(b.expiry_date).slice(0, 10) < today);
                if (expired) return;
                const key = String(b.medicine_id);
                stockByMedicineId.set(key, (stockByMedicineId.get(key) || 0) + (Number(b.quantity) || 0));
            });
        } catch {
            // Non-blocking: backend still enforces stock availability on dispense.
        }
    };

    const openDispenseModal = async (id) => {
        const panel = $("prescriptionDispensePanel");
        const itemRows = $("dispenseItemRows");
        const msgEl = $("dispenseMessage");
        if (!panel || !itemRows) return;
        dispensingId = id;
        if (msgEl) msgEl.textContent = "";
        panel.hidden = false;
        itemRows.innerHTML = '<tr><td colspan="3">Loading prescription &amp; pharmacy stock…</td></tr>';
        if ($("dispensePanelTitle")) $("dispensePanelTitle").textContent = `Dispense Prescription #RX-${id}`;
        try {
            const [rxRes] = await Promise.all([
                CP.get(`${CP.API.PRESCRIPTIONS}/${encodeURIComponent(id)}`),
                loadPharmacyStock()
            ]);
            const rx = rxRes?.data || rxRes;
            const items = Array.isArray(rx.items) ? rx.items : [];
            itemRows.replaceChildren();
            if (!items.length) {
                itemRows.innerHTML = '<tr><td colspan="3">No medication items found.</td></tr>';
                return;
            }
            items.forEach((item) => {
                const tr = itemRows.insertRow();
                const descCell = tr.insertCell();
                descCell.textContent = `${item.medicine_name || `Medicine #${item.medicine_id}`} (${item.dosage || "—"} · ${item.frequency || "—"})`;

                const medCell = tr.insertCell();
                const select = document.createElement("select");
                select.className = "dispense-medicine-select";
                const defaultOpt = document.createElement("option");
                defaultOpt.value = "";
                defaultOpt.textContent = "Select catalog medicine";
                select.appendChild(defaultOpt);
                medicinesCatalog.forEach((med) => {
                    const opt = document.createElement("option");
                    opt.value = String(med.medicine_id);
                    const avail = stockByMedicineId.get(String(med.medicine_id)) || 0;
                    opt.textContent = `${med.medicine_name} (Available: ${avail})`;
                    if (
                        (item.medicine_id != null && String(med.medicine_id) === String(item.medicine_id)) ||
                        (item.medicine_name && String(med.medicine_name).toLowerCase() === String(med.medicine_name).toLowerCase())
                    ) {
                        opt.selected = true;
                    }
                    select.appendChild(opt);
                });
                if (!select.value && item.medicine_id != null) {
                    const fallbackOpt = document.createElement("option");
                    fallbackOpt.value = String(item.medicine_id);
                    fallbackOpt.textContent = `Medicine #${item.medicine_id} (Available: ${stockByMedicineId.get(String(item.medicine_id)) ?? "?"})`;
                    fallbackOpt.selected = true;
                    select.appendChild(fallbackOpt);
                }
                medCell.appendChild(select);

                const qtyCell = tr.insertCell();
                const qtyInput = document.createElement("input");
                qtyInput.type = "number";
                qtyInput.min = "1";
                qtyInput.step = "1";
                qtyInput.className = "dispense-qty-input";
                qtyInput.value = String(item.quantity || 1);
                qtyCell.appendChild(qtyInput);
            });
            panel.scrollIntoView?.({ behavior: "smooth" });
        } catch (error) {
            itemRows.innerHTML = `<tr><td colspan="3">${CP.escapeHTML?.(error?.message || "Unable to load prescription.") || "Unable to load prescription."}</td></tr>`;
        }
    };

    if (rows) {
        rows.addEventListener("click", async (event) => {
            const btn = event.target.closest?.("button[data-action]");
            if (!btn) return;
            if (btn.dataset.action === "view") await openDetail(btn.dataset.id);
            else if (btn.dataset.action === "edit" && canWrite()) await beginEdit(btn.dataset.id);
            else if (btn.dataset.action === "dispense" && canDispense()) await openDispenseModal(btn.dataset.id);
        });
    }

    $("closeDispensePanel")?.addEventListener("click", () => {
        if ($("prescriptionDispensePanel")) $("prescriptionDispensePanel").hidden = true;
        dispensingId = null;
    });

    $("prescriptionDispenseForm")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy || !dispensingId || !canDispense()) return;
        const msgEl = $("dispenseMessage");
        const submitBtn = $("confirmDispenseBtn");
        const itemRows = $("dispenseItemRows");
        const payloadItems = [];
        let invalid = false;
        [...(itemRows?.rows || [])].forEach((tr) => {
            const medSelect = tr.querySelector(".dispense-medicine-select");
            const qtyInput = tr.querySelector(".dispense-qty-input");
            const medId = Number(medSelect?.value);
            const qty = Number(qtyInput?.value);
            if (!Number.isInteger(medId) || medId < 1 || !Number.isInteger(qty) || qty < 1) {
                invalid = true;
                return;
            }
            const avail = stockByMedicineId.get(String(medId));
            if (avail !== undefined && qty > avail) {
                invalid = true;
                if (msgEl) {
                    msgEl.textContent = `Requested quantity (${qty}) exceeds available non-expired stock (${avail}).`;
                    msgEl.className = "auth-feedback error";
                }
                return;
            }
            payloadItems.push({ medicine_id: medId, quantity: qty });
        });
        if (invalid || !payloadItems.length) {
            if (msgEl && !msgEl.textContent) {
                msgEl.textContent = "Select a valid catalog medicine and positive quantity for every item.";
                msgEl.className = "auth-feedback error";
            }
            return;
        }
        busy = true;
        CP.setLoading(submitBtn, true, "Dispensing…");
        try {
            const res = await CP.post(`${CP.API.PRESCRIPTIONS}/${encodeURIComponent(dispensingId)}/dispense`, {
                items: payloadItems
            });
            CP.showMessage?.(res?.message || "Prescription dispensed.", "success");
            showMessage(res?.message || "Prescription dispensed.");
            if ($("prescriptionDispensePanel")) $("prescriptionDispensePanel").hidden = true;
            dispensingId = null;
            await loadPrescriptions();
        } catch (error) {
            if (msgEl) {
                msgEl.textContent = error?.message || "Could not dispense prescription.";
                msgEl.className = "auth-feedback error";
            }
        } finally {
            busy = false;
            CP.setLoading(submitBtn, false);
        }
    });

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
