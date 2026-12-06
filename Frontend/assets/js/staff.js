(() => {
    "use strict";
    const CP = window.CurePulse;
    if (!CP) return;

    const $ = (id) => document.getElementById(id);
    const inviteForm = $("staffInviteForm");
    const pendingRows = $("pendingStaffRows");
    const pendingMessage = $("pendingApprovalMessage");
    const rows = $("staffRows");
    const message = $("staffMessage");
    const editPanel = $("staffEditPanel");
    const editForm = $("staffEditForm");
    const detailPanel = $("staffDetailPanel");
    const detailBody = $("staffDetailBody");
    let page = 1;
    const pageSize = 20;
    let editingId = null;
    let staffCache = [];
    let currentRole = CP.getRole?.() || "";

    const normalizeStaffRole = (role) => {
        if (CP.normalizeRole) return CP.normalizeRole(role);
        const normalized = String(role || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
        return normalized === "admin" ? "administrator" : normalized;
    };
    const isAdmin = () => normalizeStaffRole(currentRole) === "administrator";

    const showMessage = (text, error = false) => {
        if (!message) return;
        message.textContent = text || "";
        message.className = error ? "auth-feedback error" : "auth-feedback info";
    };

    const roleLabel = (role) => String(role || "").replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());

    const loadDepartments = async () => {
        const targets = ["staffDepartmentFilter", "staffDepartment", "editStaffDepartment"]
            .map((id) => $(id))
            .filter(Boolean);
        if (!targets.length) return;
        try {
            const response = await CP.get(CP.API.DEPARTMENTS);
            const departments = CP.getArray(response);
            targets.forEach((select) => {
                const firstOption = select.options[0]?.outerHTML || '<option value="">All departments</option>';
                select.innerHTML = firstOption;
                departments.forEach((dept) => {
                    const opt = document.createElement("option");
                    opt.value = String(dept.department_id);
                    opt.textContent = dept.department_name || `Department #${dept.department_id}`;
                    select.appendChild(opt);
                });
            });
        } catch {
            // Department filter remains optional if departments could not be loaded.
        }
    };

    const loadStaff = async () => {
        if (!rows) return;
        rows.replaceChildren();
        const row = rows.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 6;
        cell.textContent = "Loading staff…";
        try {
            const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
            const search = $("staffSearch")?.value.trim();
            const role = $("staffRoleFilter")?.value;
            const status = $("staffStatusFilter")?.value;
            const dept = $("staffDepartmentFilter")?.value;
            if (search) params.set("search", search);
            if (role) params.set("role", role);
            if (status) params.set("status", status);
            if (dept) params.set("department_id", dept);
            const result = await CP.get(`${CP.API.STAFF}?${params.toString()}`);
            const data = CP.getArray(result);
            staffCache = data;
            renderStaff(data);
            const total = result?.pagination?.total ?? data.length;
            if ($("staffPageInfo")) {
                $("staffPageInfo").textContent = `Page ${page} of ${Math.max(1, Math.ceil(total / pageSize))}`;
            }
            if ($("staffPrev")) $("staffPrev").disabled = page <= 1;
            if ($("staffNext")) $("staffNext").disabled = page * pageSize >= total;
            showMessage(data.length ? "" : "No staff found.");
        } catch (error) {
            rows.replaceChildren();
            const r = rows.insertRow();
            const c = r.insertCell();
            c.colSpan = 6;
            c.textContent = "Unable to load staff.";
            showMessage(error?.message || "Unable to load staff.", true);
        }
    };

    const renderStaff = (staff) => {
        rows.replaceChildren();
        if (!staff.length) {
            const row = rows.insertRow();
            const cell = row.insertCell();
            cell.colSpan = 6;
            cell.className = "empty-state";
            cell.textContent = "No staff members found.";
            return;
        }
        const admin = isAdmin();
        staff.forEach((member) => {
            const row = rows.insertRow();
            row.insertCell().textContent = member.full_name || "—";
            row.insertCell().textContent = member.email || "—";
            row.insertCell().textContent = member.phone || "—";
            row.insertCell().textContent = roleLabel(member.role);
            row.insertCell().textContent = member.status || "—";
            const actions = row.insertCell();

            const view = document.createElement("button");
            view.type = "button";
            view.className = "btn btn-outline";
            view.textContent = "View";
            view.dataset.action = "view";
            view.dataset.id = member.user_id;
            actions.append(view);

            if (admin) {
                if (member.status === "pending") {
                    const approve = document.createElement("button");
                    approve.type = "button";
                    approve.className = "btn btn-primary";
                    approve.textContent = "Approve";
                    approve.dataset.action = "approve";
                    approve.dataset.id = member.user_id;
                    const reject = document.createElement("button");
                    reject.type = "button";
                    reject.className = "btn btn-outline btn-danger";
                    reject.textContent = "Reject";
                    reject.dataset.action = "reject";
                    reject.dataset.id = member.user_id;
                    actions.append(approve, reject);
                } else {
                    const edit = document.createElement("button");
                    edit.type = "button";
                    edit.className = "btn btn-outline";
                    edit.textContent = "Edit";
                    edit.dataset.action = "edit";
                    edit.dataset.id = member.user_id;
                    const toggle = document.createElement("button");
                    toggle.type = "button";
                    toggle.className = "btn btn-outline";
                    toggle.textContent = member.status === "active" ? "Deactivate" : "Activate";
                    toggle.dataset.action = "toggle";
                    toggle.dataset.id = member.user_id;
                    toggle.dataset.status = member.status === "active" ? "inactive" : "active";
                    actions.append(edit, toggle);
                }
            }
        });
    };

    const viewStaffDetail = async (id) => {
        if (!detailPanel || !detailBody) return;
        detailPanel.hidden = false;
        detailBody.textContent = "Loading staff details…";
        try {
            const result = await CP.get(`${CP.API.STAFF}/${encodeURIComponent(id)}`);
            const member = result?.data || result;
            const list = document.createElement("dl");
            list.className = "detail-list";
            const entries = [
                ["Staff ID", member.user_id],
                ["Full Name", member.full_name],
                ["Email", member.email],
                ["Phone", member.phone || "—"],
                ["Role", roleLabel(member.role)],
                ["Status", member.status || "—"],
                ["Department ID", member.department_id ?? "—"],
                ["Created", CP.formatDateTime?.(member.created_at) || member.created_at || "—"]
            ];
            entries.forEach(([label, val]) => {
                const dt = document.createElement("dt");
                dt.textContent = label;
                const dd = document.createElement("dd");
                dd.textContent = val == null ? "—" : String(val);
                list.append(dt, dd);
            });
            detailBody.replaceChildren(list);
            detailPanel.scrollIntoView?.({ behavior: "smooth" });
        } catch (error) {
            detailBody.textContent = error?.message || "Unable to load staff member details.";
        }
    };

    const beginEdit = (id) => {
        editingId = id;
        const member = staffCache.find((entry) => String(entry.user_id) === String(id));
        const row = [...rows.rows].find((r) => r.cells[5]?.querySelector?.(`button[data-id="${id}"]`));
        const name = member?.full_name ?? row?.cells[0]?.textContent;
        const email = member?.email ?? row?.cells[1]?.textContent;
        const phone = member?.phone ?? row?.cells[2]?.textContent;
        const role = member?.role ?? row?.cells[3]?.textContent?.toLowerCase().replaceAll(" ", "_");
        const status = member?.status ?? row?.cells[4]?.textContent?.toLowerCase();
        if ($("editStaffName")) $("editStaffName").value = name && name !== "—" ? name : "";
        if ($("editStaffEmail")) $("editStaffEmail").value = email && email !== "—" ? email : "";
        if ($("editStaffPhone")) $("editStaffPhone").value = phone && phone !== "—" ? phone : "";
        if ($("editStaffRole") && role) $("editStaffRole").value = role;
        if ($("editStaffStatus") && status) $("editStaffStatus").value = status;
        if ($("editStaffDepartment")) $("editStaffDepartment").value = member?.department_id ? String(member.department_id) : "";
        if (editPanel) editPanel.hidden = false;
        editPanel?.scrollIntoView?.({ behavior: "smooth" });
    };

    const loadPendingRegistrations = async () => {
        if (!pendingRows || !isAdmin()) return;
        pendingRows.replaceChildren();
        const loadingRow = pendingRows.insertRow();
        const loadingCell = loadingRow.insertCell();
        loadingCell.colSpan = 7;
        loadingCell.textContent = "Loading pending requests...";
        try {
            const result = await CP.get(`${CP.API.STAFF}/pending`);
            const pending = CP.getArray(result);
            pendingRows.replaceChildren();
            if (!pending.length) {
                const emptyRow = pendingRows.insertRow();
                const emptyCell = emptyRow.insertCell();
                emptyCell.colSpan = 7;
                emptyCell.className = "empty-state";
                emptyCell.textContent = "No pending staff registration requests.";
                if (pendingMessage) pendingMessage.textContent = "";
                return;
            }
            pending.forEach((member) => {
                const row = pendingRows.insertRow();
                row.insertCell().textContent = member.full_name || "—";
                row.insertCell().textContent = member.email || "—";
                row.insertCell().textContent = member.phone || "—";
                row.insertCell().textContent = roleLabel(member.role);
                row.insertCell().textContent = member.department_name || (member.department_id != null ? `Department #${member.department_id}` : "—");
                row.insertCell().textContent = CP.formatDateTime?.(member.created_at) || member.created_at || "—";
                const actions = row.insertCell();

                const approve = document.createElement("button");
                approve.type = "button";
                approve.className = "btn btn-primary";
                approve.textContent = "Approve";
                approve.dataset.action = "approve";
                approve.dataset.id = member.user_id;
                if (member.department_id != null) {
                    approve.dataset.departmentId = String(member.department_id);
                }

                const reject = document.createElement("button");
                reject.type = "button";
                reject.className = "btn btn-outline btn-danger";
                reject.textContent = "Reject";
                reject.dataset.action = "reject";
                reject.dataset.id = member.user_id;

                actions.append(approve, reject);
            });
            if (pendingMessage) pendingMessage.textContent = "";
        } catch (error) {
            pendingRows.replaceChildren();
            const errRow = pendingRows.insertRow();
            const errCell = errRow.insertCell();
            errCell.colSpan = 7;
            errCell.textContent = "Unable to load pending requests.";
            if (pendingMessage) {
                pendingMessage.textContent = error?.message || "Unable to load pending requests.";
                pendingMessage.className = "auth-feedback error";
            }
        }
    };

    const handleApprovalDecision = async (button) => {
        const action = button.dataset.action;
        const id = button.dataset.id;
        if (!id || (action !== "approve" && action !== "reject")) return;
        button.disabled = true;
        try {
            const endpoint = action === "approve"
                ? `${CP.API.STAFF}/${encodeURIComponent(id)}/approve`
                : `${CP.API.STAFF}/${encodeURIComponent(id)}/reject`;
            const bodyPayload = action === "approve" && button.dataset.departmentId
                ? { department_id: Number(button.dataset.departmentId) }
                : {};
            const res = await CP.post(endpoint, bodyPayload);
            if (pendingMessage) {
                pendingMessage.textContent = res?.message || (action === "approve" ? "Registration approved." : "Registration rejected.");
                pendingMessage.className = "auth-feedback success";
            }
            showMessage(res?.message || (action === "approve" ? "Registration approved." : "Registration rejected."));
            await Promise.all([loadPendingRegistrations(), loadStaff()]);
        } catch (error) {
            const msg = error?.message || "Unable to review registration request.";
            if (pendingMessage) {
                pendingMessage.textContent = msg;
                pendingMessage.className = "auth-feedback error";
            }
            showMessage(msg, true);
        } finally {
            button.disabled = false;
        }
    };

    if (pendingRows) {
        pendingRows.addEventListener("click", async (event) => {
            const button = event.target.closest?.("button[data-action]");
            if (button) await handleApprovalDecision(button);
        });
    }

    if ($("refreshPendingButton")) {
        $("refreshPendingButton").addEventListener("click", () => { void loadPendingRegistrations(); });
    }

    if (rows) {
        rows.addEventListener("click", async (event) => {
            const button = event.target.closest?.("button[data-action]");
            if (!button) return;
            if (button.dataset.action === "approve" || button.dataset.action === "reject") {
                await handleApprovalDecision(button);
                return;
            }
            if (button.dataset.action === "view") {
                await viewStaffDetail(button.dataset.id);
                return;
            }
            if (button.dataset.action === "edit") {
                beginEdit(button.dataset.id);
                return;
            }
            if (button.dataset.action === "toggle") {
                button.disabled = true;
                try {
                    await CP.patch(`${CP.API.STAFF}/${button.dataset.id}/status`, { status: button.dataset.status });
                    await loadStaff();
                } catch (error) {
                    showMessage(error?.message || "Unable to update staff status.", true);
                } finally {
                    button.disabled = false;
                }
            }
        });
    }

    if ($("closeStaffDetail")) {
        $("closeStaffDetail").addEventListener("click", () => {
            if (detailPanel) detailPanel.hidden = true;
        });
    }

    if (editForm) {
        let editBusy = false;
        editForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (!editingId || editBusy) return;
            const editMessage = $("staffEditMessage");
            const saveButton = editForm.querySelector('button[type="submit"]');
            const fullName = $("editStaffName").value.trim();
            const email = $("editStaffEmail").value.trim().toLowerCase();
            const phone = $("editStaffPhone").value.trim();
            if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                if (editMessage) editMessage.textContent = "Enter a valid staff name and email.";
                return;
            }
            if (phone && (!/^\+?[0-9\s-]{10,15}$/.test(phone) || phone.replace(/\D/g, "").length < 10)) {
                if (editMessage) editMessage.textContent = "Enter a valid 10-digit phone number.";
                return;
            }
            const body = {
                full_name: fullName,
                email,
                phone: phone || null,
                role: $("editStaffRole").value,
                status: $("editStaffStatus").value
            };
            const member = staffCache.find((entry) => String(entry.user_id) === String(editingId));
            const deptSelect = $("editStaffDepartment");
            if (deptSelect && (deptSelect.value || (member && Object.prototype.hasOwnProperty.call(member, "department_id")))) {
                body.department_id = deptSelect.value ? Number(deptSelect.value) : null;
            }
            editBusy = true;
            if (saveButton) saveButton.disabled = true;
            if (editMessage) editMessage.textContent = "";
            try {
                await CP.put(`${CP.API.STAFF}/${editingId}`, body);
                if (editPanel) editPanel.hidden = true;
                editingId = null;
                await loadStaff();
                showMessage("Staff member updated.");
            } catch (error) {
                const msg = error?.message || "Unable to update staff member.";
                if (editMessage) editMessage.textContent = msg;
                else showMessage(msg, true);
            } finally {
                editBusy = false;
                if (saveButton) saveButton.disabled = false;
            }
        });
    }

    if ($("editStaffCancel")) {
        $("editStaffCancel").addEventListener("click", () => {
            if (editPanel) editPanel.hidden = true;
            editingId = null;
        });
    }

    if ($("staffRefreshButton")) $("staffRefreshButton").addEventListener("click", () => { page = 1; loadStaff(); });
    let staffSearchTimer = null;
    for (const filterId of ["staffSearch", "staffRoleFilter", "staffStatusFilter", "staffDepartmentFilter"]) {
        const el = $(filterId);
        if (el) {
            el.addEventListener(filterId === "staffSearch" ? "input" : "change", () => {
                page = 1;
                if (filterId === "staffSearch") {
                    clearTimeout(staffSearchTimer);
                    staffSearchTimer = setTimeout(() => { void loadStaff(); }, 250);
                } else {
                    void loadStaff();
                }
            });
        }
    }
    if ($("staffPrev")) $("staffPrev").addEventListener("click", () => { if (page > 1) { page -= 1; loadStaff(); } });
    if ($("staffNext")) $("staffNext").addEventListener("click", () => { page += 1; loadStaff(); });

    if (inviteForm) {
        let busy = false;
        inviteForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (busy) return;
            const inviteMessage = $("staffInviteMessage");
            const button = $("inviteStaffButton");
            const fullName = $("staffFullName").value.trim();
            const email = $("staffEmail").value.trim().toLowerCase();
            const phone = $("staffPhone").value.trim();
            const role = $("staffRole").value;
            const deptValue = $("staffDepartment")?.value;
            if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role) {
                if (inviteMessage) inviteMessage.textContent = "Complete the required staff details with a valid email.";
                return;
            }
            if (phone && (!/^\+?[0-9\s-]{10,15}$/.test(phone) || phone.replace(/\D/g, "").length < 10)) {
                if (inviteMessage) inviteMessage.textContent = "Enter a valid 10-digit phone number.";
                return;
            }
            busy = true;
            if (button) button.disabled = true;
            if (inviteMessage) inviteMessage.textContent = "Sending invitation…";
            try {
                const payload = { full_name: fullName, email, phone: phone || null, role };
                if (deptValue) payload.department_id = Number(deptValue);
                const response = await CP.post(CP.API.STAFF, payload);
                if (inviteMessage) inviteMessage.textContent = response?.message || "Staff invitation sent.";
                inviteForm.reset();
                await loadStaff();
            } catch (error) {
                if (inviteMessage) inviteMessage.textContent = error?.message || "Staff invitation could not be sent.";
            } finally {
                busy = false;
                if (button) button.disabled = false;
            }
        });
    }

    CP.loadManagementPage = async (user) => {
        currentRole = normalizeStaffRole(user?.role) || user?.role || "";
        await loadDepartments();
        await Promise.all([loadPendingRegistrations(), loadStaff()]);
    };
})();
