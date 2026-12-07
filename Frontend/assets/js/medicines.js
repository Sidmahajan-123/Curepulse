(() => {
    "use strict";
    const CP = window.CurePulse;
    const form = document.getElementById("medicineForm");
    const body = document.getElementById("medicineRows");
    if (!CP || !form || !body) return;

    const $ = (id) => document.getElementById(id);
    let role = "";
    let items = [];
    let batches = [];
    let editing = null;
    let editingBatchId = null;
    let stockOp = null;
    let busy = false;

    const message = (text, error = false) => {
        const el = $("medicineMessage");
        if (!el) return;
        el.textContent = text;
        el.className = error ? "auth-feedback error" : "auth-feedback info";
    };

    const batchMessage = (text, error = false) => {
        const el = $("batchMessage");
        if (!el) return;
        el.textContent = text;
        el.className = error ? "auth-feedback error" : "auth-feedback info";
    };

    const empty = (text) => {
        body.replaceChildren();
        const row = body.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 6;
        cell.className = "empty-state";
        cell.textContent = text;
    };

    const populateMedicineSelects = () => {
        const selects = [$("batchMedicineFilter"), $("batchMedicineId")].filter(Boolean);
        selects.forEach((select) => {
            const current = select.value;
            const defaultText = select.id === "batchMedicineFilter" ? "All medicines" : "Select medicine";
            select.innerHTML = `<option value="">${defaultText}</option>`;
            items.forEach((med) => {
                const opt = document.createElement("option");
                opt.value = String(med.medicine_id);
                opt.textContent = med.medicine_name || `Medicine #${med.medicine_id}`;
                select.appendChild(opt);
            });
            if (current) select.value = current;
        });
    };

    const render = (list = items) => {
        body.replaceChildren();
        if (!list.length) return empty("No medicines found.");
        list.forEach((medicine) => {
            const row = body.insertRow();
            [medicine.medicine_name, medicine.category, medicine.manufacturer, medicine.unit_price, medicine.status].forEach((value) => {
                row.insertCell().textContent = value == null ? "—" : String(value);
            });
            const actions = row.insertCell();
            const button = (label, action, danger = false) => {
                const el = document.createElement("button");
                el.type = "button";
                el.className = danger ? "btn btn-outline btn-danger" : "btn btn-outline";
                el.textContent = label;
                el.dataset.action = action;
                el.dataset.id = String(medicine.medicine_id);
                actions.appendChild(el);
            };
            button("Edit", "edit");
            if (role === "administrator" || role === "admin") button("Delete", "delete", true);
        });
    };

    const load = async () => {
        empty("Loading medicines…");
        message("");
        try {
            const result = await CP.get(CP.API.MEDICINES);
            items = CP.getArray(result);
            render();
            populateMedicineSelects();
        } catch (error) {
            items = [];
            empty("Medicine catalog could not be loaded.");
            message(error.message || "Medicine catalog could not be loaded.", true);
        }
    };

    const medicineNameFor = (id) => {
        const med = items.find((m) => String(m.medicine_id) === String(id));
        return med?.medicine_name || `Medicine #${id}`;
    };

    const batchStatusLabel = (batch) => {
        const flags = [];
        if (batch.is_expired) flags.push("Expired");
        else if (batch.is_expiring_soon) flags.push("Expiring soon");
        if (batch.is_low_stock || Number(batch.quantity) <= 10) flags.push("Low stock");
        return flags.length ? flags.join(" · ") : "Healthy";
    };

    const renderBatches = (list = batches) => {
        const batchRows = $("batchRows");
        if (!batchRows) return;
        batchRows.replaceChildren();
        if (!list.length) {
            const tr = batchRows.insertRow();
            const td = tr.insertCell();
            td.colSpan = 7;
            td.className = "empty-state";
            td.textContent = "No medicine batches found.";
            return;
        }
        list.forEach((batch) => {
            const tr = batchRows.insertRow();
            tr.insertCell().textContent = `#${batch.batch_id}`;
            tr.insertCell().textContent = medicineNameFor(batch.medicine_id);
            tr.insertCell().textContent = batch.batch_number || "—";
            tr.insertCell().textContent = String(batch.quantity ?? 0);
            tr.insertCell().textContent = batch.expiry_date ? (CP.formatDate?.(batch.expiry_date) || batch.expiry_date) : "—";
            tr.insertCell().textContent = batchStatusLabel(batch);
            const actions = tr.insertCell();
            for (const [label, action] of [["Stock in", "stock-in"], ["Adjust", "adjust"], ["Edit", "edit-batch"]]) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "btn btn-outline";
                btn.textContent = label;
                btn.dataset.action = action;
                btn.dataset.id = String(batch.batch_id);
                actions.appendChild(btn);
            }
        });
    };

    const loadBatches = async ({ preserveMessage = false } = {}) => {
        const batchRows = $("batchRows");
        if (!batchRows || !CP.API.MEDICINE_BATCHES) return;
        batchRows.replaceChildren();
        const loading = batchRows.insertRow();
        const cell = loading.insertCell();
        cell.colSpan = 7;
        cell.textContent = "Loading batches…";
        if (!preserveMessage) batchMessage("");
        try {
            const params = new URLSearchParams();
            const medId = $("batchMedicineFilter")?.value;
            const search = $("batchSearch")?.value.trim();
            if (medId) params.set("medicine_id", medId);
            if ($("batchLowStockOnly")?.checked) params.set("low_stock", "true");
            if ($("batchExpiredOnly")?.checked) params.set("expired", "true");
            if (search) params.set("search", search);
            const qs = params.toString();
            const result = await CP.get(`${CP.API.MEDICINE_BATCHES}${qs ? `?${qs}` : ""}`);
            batches = CP.getArray(result);
            renderBatches();
        } catch (error) {
            batches = [];
            batchRows.replaceChildren();
            const r = batchRows.insertRow();
            const c = r.insertCell();
            c.colSpan = 7;
            c.textContent = "Batches could not be loaded.";
            batchMessage(error?.message || "Batches could not be loaded.", true);
        }
    };

    const loadMovements = async () => {
        const movementRows = $("movementRows");
        if (!movementRows || !CP.API.STOCK_MOVEMENTS) return;
        movementRows.replaceChildren();
        const loading = movementRows.insertRow();
        const cell = loading.insertCell();
        cell.colSpan = 6;
        cell.textContent = "Loading movements…";
        try {
            const result = await CP.get(CP.API.STOCK_MOVEMENTS);
            const list = CP.getArray(result);
            movementRows.replaceChildren();
            if (!list.length) {
                const tr = movementRows.insertRow();
                const td = tr.insertCell();
                td.colSpan = 6;
                td.className = "empty-state";
                td.textContent = "No stock movements recorded.";
                return;
            }
            list.forEach((m) => {
                const tr = movementRows.insertRow();
                tr.insertCell().textContent = `#${m.movement_id}`;
                tr.insertCell().textContent = `#${m.batch_id}`;
                tr.insertCell().textContent = m.movement_type || "—";
                tr.insertCell().textContent = String(m.quantity ?? 0);
                tr.insertCell().textContent = m.user_id ?? "—";
                tr.insertCell().textContent = CP.formatDateTime?.(m.movement_date || m.created_at) || m.movement_date || m.created_at || "—";
            });
        } catch {
            movementRows.replaceChildren();
            const tr = movementRows.insertRow();
            const td = tr.insertCell();
            td.colSpan = 6;
            td.textContent = "Unable to load stock movements.";
        }
    };

    const reset = () => {
        editing = null;
        form.reset();
        $("medicineFormTitle").textContent = "Add medicine";
        $("medicineFormPanel").hidden = true;
    };

    const resetBatchForm = () => {
        editingBatchId = null;
        $("batchForm")?.reset();
        if ($("batchMedicineId")) $("batchMedicineId").disabled = false;
        if ($("batchFormTitle")) $("batchFormTitle").textContent = "Add medicine batch";
        if ($("batchFormPanel")) $("batchFormPanel").hidden = true;
    };

    $("addMedicine").addEventListener("click", () => {
        reset();
        $("medicineFormPanel").hidden = false;
    });
    $("cancelMedicine").addEventListener("click", reset);
    $("medicineSearch").addEventListener("input", (event) => {
        const q = event.target.value.trim().toLowerCase();
        render(items.filter((item) => [item.medicine_name, item.category, item.manufacturer, item.status].filter(Boolean).join(" ").toLowerCase().includes(q)));
    });

    body.addEventListener("click", async (event) => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;
        const item = items.find((entry) => String(entry.medicine_id) === button.dataset.id);
        if (!item) return;
        if (button.dataset.action === "edit") {
            editing = item.medicine_id;
            for (const key of ["medicine_name", "category", "manufacturer", "unit_price", "status", "description"]) {
                form.elements[key].value = item[key] ?? "";
            }
            $("medicineFormTitle").textContent = "Edit medicine";
            $("medicineFormPanel").hidden = false;
            return;
        }
        if (button.dataset.action === "delete" && (role === "administrator" || role === "admin")) {
            const confirmed = typeof CP.confirm === "function"
                ? await CP.confirm({ title: "Delete Medicine", message: `Delete ${item.medicine_name}?`, confirmLabel: "Delete", danger: true })
                : (typeof window?.confirm === "function" ? window.confirm(`Delete ${item.medicine_name}?`) : true);
            if (!confirmed) return;
            try {
                await CP.delete(`${CP.API.MEDICINES}/${encodeURIComponent(item.medicine_id)}`);
                message("Medicine deleted.");
                await load();
            } catch (error) {
                message(error.message || "Could not delete medicine.", true);
            }
        }
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy) return;
        const fd = new FormData(form);
        const payload = Object.fromEntries(fd.entries());
        const rawPrice = String(payload.unit_price ?? "").trim();
        payload.medicine_name = String(payload.medicine_name || "").trim();
        payload.unit_price = rawPrice === "" ? NaN : Number(rawPrice);
        for (const key of ["category", "manufacturer", "description", "status"]) {
            const cleaned = typeof payload[key] === "string" ? payload[key].trim() : "";
            if (editing) {
                payload[key] = cleaned || null;
            } else if (!cleaned) {
                delete payload[key];
            } else {
                payload[key] = cleaned;
            }
        }
        if (!payload.medicine_name || !Number.isFinite(payload.unit_price) || payload.unit_price < 0) {
            return message("Enter a medicine name and a valid non-negative unit price.", true);
        }
        const submit = form.querySelector('[type="submit"]');
        busy = true;
        CP.setLoading(submit, true, "Saving…");
        try {
            if (editing) await CP.put(`${CP.API.MEDICINES}/${encodeURIComponent(editing)}`, payload);
            else await CP.post(CP.API.MEDICINES, payload);
            message("Medicine saved.");
            reset();
            await load();
        } catch (error) {
            message(error.message || "Could not save medicine.", true);
        } finally {
            busy = false;
            CP.setLoading(submit, false);
        }
    });

    if ($("addBatchBtn")) {
        $("addBatchBtn").addEventListener("click", () => {
            resetBatchForm();
            $("batchFormPanel").hidden = false;
        });
    }
    if ($("cancelBatchBtn")) $("cancelBatchBtn").addEventListener("click", resetBatchForm);
    if ($("refreshBatches")) $("refreshBatches").addEventListener("click", () => void loadBatches());
    if ($("refreshMovements")) $("refreshMovements").addEventListener("click", () => void loadMovements());
    for (const id of ["batchSearch", "batchMedicineFilter", "batchLowStockOnly", "batchExpiredOnly"]) {
        const el = $(id);
        if (el) el.addEventListener(id === "batchSearch" ? "input" : "change", () => void loadBatches());
    }

    if ($("batchRows")) {
        $("batchRows").addEventListener("click", (event) => {
            const btn = event.target.closest?.("button[data-action]");
            if (!btn) return;
            const batch = batches.find((b) => String(b.batch_id) === btn.dataset.id);
            if (!batch) return;
            if (btn.dataset.action === "edit-batch") {
                editingBatchId = batch.batch_id;
                $("batchMedicineId").value = String(batch.medicine_id);
                $("batchMedicineId").disabled = true;
                $("batchNumber").value = batch.batch_number || "";
                $("batchQuantity").value = String(batch.quantity ?? 0);
                $("batchExpiryDate").value = batch.expiry_date ? String(batch.expiry_date).slice(0, 10) : "";
                $("batchFormTitle").textContent = `Edit batch #${batch.batch_id}`;
                $("batchFormPanel").hidden = false;
                return;
            }
            if (btn.dataset.action === "stock-in" || btn.dataset.action === "adjust") {
                stockOp = { id: batch.batch_id, mode: btn.dataset.action };
                $("stockOperationTitle").textContent = btn.dataset.action === "stock-in"
                    ? `Stock in — Batch #${batch.batch_id} (${batch.batch_number || ""})`
                    : `Adjust stock — Batch #${batch.batch_id} (Current: ${batch.quantity})`;
                $("stockQuantityLabel").textContent = btn.dataset.action === "stock-in"
                    ? "Units to add"
                    : "New stock quantity";
                $("stockOpQuantity").value = btn.dataset.action === "stock-in" ? "1" : String(batch.quantity ?? 0);
                $("stockOpMessage").textContent = "";
                $("stockOperationPanel").hidden = false;
            }
        });
    }

    if ($("cancelStockOpBtn")) {
        $("cancelStockOpBtn").addEventListener("click", () => {
            stockOp = null;
            $("stockOperationPanel").hidden = true;
        });
    }

    if ($("batchForm")) {
        let batchBusy = false;
        $("batchForm").addEventListener("submit", async (event) => {
            event.preventDefault();
            if (batchBusy) return;
            const medId = Number($("batchMedicineId")?.value);
            const batchNumber = ($("batchNumber")?.value || "").trim();
            const rawQty = ($("batchQuantity")?.value || "").trim();
            const quantity = rawQty === "" ? NaN : Number(rawQty);
            const expiryDate = ($("batchExpiryDate")?.value || "").trim() || null;

            if (!editingBatchId && (!Number.isInteger(medId) || medId < 1)) {
                return batchMessage("Select a medicine for this batch.", true);
            }
            if (!batchNumber) return batchMessage("Batch number is required.", true);
            if (!Number.isInteger(quantity) || quantity < 0) {
                return batchMessage("Quantity must be a non-negative integer.", true);
            }
            if (!editingBatchId && !expiryDate) {
                return batchMessage("Expiry date is required for new batches.", true);
            }

            const submitBtn = $("batchForm").querySelector('[type="submit"]');
            batchBusy = true;
            CP.setLoading(submitBtn, true, "Saving…");
            try {
                if (editingBatchId) {
                    await CP.put(`${CP.API.MEDICINE_BATCHES}/${encodeURIComponent(editingBatchId)}`, {
                        batch_number: batchNumber,
                        quantity,
                        expiry_date: expiryDate
                    });
                    batchMessage("Batch updated.");
                } else {
                    await CP.post(CP.API.MEDICINE_BATCHES, {
                        medicine_id: medId,
                        batch_number: batchNumber,
                        quantity,
                        expiry_date: expiryDate
                    });
                    batchMessage("Batch created.");
                }
                resetBatchForm();
                await Promise.all([loadBatches({ preserveMessage: true }), loadMovements()]);
            } catch (error) {
                batchMessage(error?.message || "Unable to save batch.", true);
            } finally {
                batchBusy = false;
                CP.setLoading(submitBtn, false);
            }
        });
    }

    if ($("stockOperationForm")) {
        let stockBusy = false;
        $("stockOperationForm").addEventListener("submit", async (event) => {
            event.preventDefault();
            if (!stockOp || stockBusy) return;
            const rawStockQty = ($("stockOpQuantity")?.value || "").trim();
            const qty = rawStockQty === "" ? NaN : Number(rawStockQty);
            const msgEl = $("stockOpMessage");
            if (!Number.isInteger(qty) || qty < 0 || (stockOp.mode === "stock-in" && qty <= 0)) {
                if (msgEl) msgEl.textContent = stockOp.mode === "stock-in"
                    ? "Stock-in quantity must be a positive integer."
                    : "Adjusted quantity cannot be negative.";
                return;
            }
            const submitBtn = $("stockOperationForm").querySelector('[type="submit"]');
            stockBusy = true;
            CP.setLoading(submitBtn, true, "Updating…");
            try {
                if (stockOp.mode === "stock-in") {
                    await CP.post(`${CP.API.MEDICINE_BATCHES}/${encodeURIComponent(stockOp.id)}/stock-in`, { quantity: qty });
                } else {
                    await CP.patch(`${CP.API.MEDICINE_BATCHES}/${encodeURIComponent(stockOp.id)}/stock`, { quantity: qty });
                }
                $("stockOperationPanel").hidden = true;
                stockOp = null;
                await Promise.all([loadBatches(), loadMovements()]);
                batchMessage("Inventory stock updated.");
            } catch (error) {
                if (msgEl) msgEl.textContent = error?.message || "Unable to update stock.";
            } finally {
                stockBusy = false;
                CP.setLoading(submitBtn, false);
            }
        });
    }

    CP.loadManagementPage = async (user) => {
        role = CP.normalizeRole(user?.role);
        if (["administrator", "admin", "pharmacist"].includes(role)) {
            await load();
            await Promise.all([loadBatches(), loadMovements()]);
        }
    };
})();
