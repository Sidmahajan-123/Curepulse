(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;
    const $ = (id) => document.getElementById(id);
    const list = $("departmentsList");
    const form = $("departmentForm");
    if (!list || !form) return;

    let role = "";
    let editingDepartmentId = null;
    let departments = [];
    let submitting = false;

    const showMessage = (message, error = false) => {
        const target = $("departmentDirectoryMessage");
        if (!target) return;
        target.hidden = !message;
        target.textContent = message || "";
        target.className = error ? "auth-feedback error" : "auth-feedback info";
    };

    const showFormMessage = (message, error = false) => {
        const target = $("departmentFormFeedback");
        if (!target) return;
        target.textContent = message || "";
        target.className = error ? "auth-feedback error" : "auth-feedback success";
    };

    const departmentImageFor = (name) => {
        const key = String(name || "").toLowerCase();
        const mappings = [
            ["cardio", "home/indian-outpatient-consultation-services.jpg"],
            ["neuro", "home/surgical-care-theatre.jpg"],
            ["ortho", "home/modern-treatment-equipment.jpg"],
            ["pediat", "doctor/clinician-pediatric-rounds.jpg"],
            ["paediat", "doctor/clinician-pediatric-rounds.jpg"],
            ["dermat", "doctor/indian-specialist-team-review.jpg"],
            ["emerg", "home/emergency-care-entrance.jpg"],
            ["radio", "laboratory/radiology-diagnostic-imaging.jpg"],
            ["pathol", "laboratory/laboratory-microscope-analysis.jpg"],
            ["ophthalm", "departments/indian-ophthalmology-department.jpg"],
            ["eye", "departments/indian-ophthalmology-department.jpg"],
            ["dent", "home/modern-treatment-equipment.jpg"],
            ["surg", "home/surgical-care-theatre.jpg"],
            ["pharm", "pharmacy/hospital-pharmacy-shelves.jpg"],
            ["general", "home/indian-outpatient-consultation-services.jpg"],
            ["medicine", "home/indian-outpatient-consultation-services.jpg"]
        ];
        const match = mappings.find(([token]) => key.includes(token));
        return `../assets/images/${match ? match[1] : "departments/hospital-clinical-corridor.jpg"}`;
    };

    const renderDepartments = (items) => {
        list.replaceChildren();
        if (!items.length) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.style.gridColumn = "1/-1";
            empty.textContent = "No departments are available.";
            list.appendChild(empty);
            return;
        }
        for (const department of items) {
            const card = document.createElement("article");
            card.className = "department-card";
            card.dataset.search = [department.department_name, department.description, department.status]
                .filter(Boolean).join(" ").toLowerCase();
            const image = document.createElement("img");
            image.src = departmentImageFor(department.department_name);
            image.alt = `${department.department_name || "Hospital"} department`;
            image.className = "department-card-img";
            image.loading = "lazy";
            image.width = 480;
            image.height = 270;
            card.appendChild(image);
            const body = document.createElement("div");
            const heading = document.createElement("h3");
            heading.textContent = department.department_name || `Department #${department.department_id}`;
            body.appendChild(heading);
            const description = document.createElement("p");
            description.textContent = department.description || "No description provided.";
            body.appendChild(description);
            const status = document.createElement("p");
            status.textContent = `Status: ${department.status || "Not provided"}`;
            body.appendChild(status);
            const view = document.createElement("button");
            view.type = "button";
            view.className = "btn btn-outline";
            view.textContent = "View details";
            view.dataset.action = "view";
            view.dataset.id = String(department.department_id);
            body.appendChild(view);
            if (role === "administrator" || role === "admin") {
                const edit = document.createElement("button");
                edit.type = "button";
                edit.className = "btn btn-outline";
                edit.textContent = "Edit";
                edit.dataset.action = "edit";
                edit.dataset.id = String(department.department_id);
                body.appendChild(edit);

                const remove = document.createElement("button");
                remove.type = "button";
                remove.className = "btn btn-outline btn-danger";
                remove.textContent = "Delete";
                remove.dataset.action = "delete";
                remove.dataset.id = String(department.department_id);
                body.appendChild(remove);
            }
            card.appendChild(body);
            list.appendChild(card);
        }
    };

    const loadDepartments = async () => {
        showMessage("");
        list.replaceChildren();
        const loading = document.createElement("p");
        loading.className = "empty-state";
        loading.style.gridColumn = "1/-1";
        loading.textContent = "Loading departments…";
        list.appendChild(loading);
        try {
            const response = await CP.get(CP.API.DEPARTMENTS);
            departments = CP.getArray(response).length
                ? CP.getArray(response)
                : (Array.isArray(response.departments) ? response.departments : []);
            renderDepartments(departments);
        } catch (error) {
            renderDepartments([]);
            showMessage(error?.message || "Unable to load departments.", true);
            if (error?.status === 401) {
                CP.clearSession();
                window.location.href = `${CP.getRootPrefix()}login.html`;
            }
        }
    };

    const clearForm = () => {
        editingDepartmentId = null;
        form.reset();
        $("departmentFormTitle").textContent = "Add Department";
        $("departmentSubmitButton").textContent = "Create Department";
        $("cancelDepartmentEdit").hidden = true;
        showFormMessage("");
    };

    const openDepartment = async (id, edit = false) => {
        try {
            const response = await CP.get(`${CP.API.DEPARTMENTS}/${encodeURIComponent(id)}`);
            const department = response.department || response.data?.department;
            if (!department) throw new Error("The department response was incomplete.");
            if (!edit) {
                showMessage(`${department.department_name || `Department #${department.department_id}`} · ${department.status || "Status not provided"}${department.description ? ` · ${department.description}` : ""}`);
                return;
            }
            editingDepartmentId = department.department_id;
            $("departmentName").value = department.department_name || "";
            $("departmentDescription").value = department.description || "";
            $("departmentStatus").value = String(department.status || "active").toLowerCase();
            $("departmentFormTitle").textContent = `Update Department #${department.department_id}`;
            $("departmentSubmitButton").textContent = "Save Changes";
            $("cancelDepartmentEdit").hidden = false;
            $("departmentManagementPanel").hidden = false;
            $("departmentManagementPanel").scrollIntoView?.({ behavior: "smooth" });
            showFormMessage("");
        } catch (error) {
            showMessage(error?.message || "Unable to load department details.", true);
        }
    };

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitting || (role !== "administrator" && role !== "admin")) return;
        const name = $("departmentName").value.trim();
        if (!name) {
            showFormMessage("Department name is required.", true);
            return;
        }
        const button = $("departmentSubmitButton");
        const payload = {
            department_name: name,
            description: $("departmentDescription").value.trim() || null,
            status: $("departmentStatus").value
        };
        try {
            submitting = true;
            CP.setLoading(button, true, editingDepartmentId ? "Saving…" : "Creating…");
            const response = editingDepartmentId
                ? await CP.put(`${CP.API.DEPARTMENTS}/${encodeURIComponent(editingDepartmentId)}`, payload)
                : await CP.post(CP.API.DEPARTMENTS, payload);
            showFormMessage(response.message || "Department saved.");
            clearForm();
            await loadDepartments();
        } catch (error) {
            showFormMessage(error?.message || "Unable to save department.", true);
        } finally {
            submitting = false;
            CP.setLoading(button, false);
        }
    });

    list.addEventListener("click", async (event) => {
        const button = event.target.closest?.("button[data-action]");
        if (!button) return;
        const { action, id } = button.dataset;
        if (action === "view") await openDepartment(id, false);
        if (action === "edit" && (role === "administrator" || role === "admin")) await openDepartment(id, true);
        if (action === "delete" && (role === "administrator" || role === "admin")) {
            const confirmed = typeof CP.confirm === "function"
                ? await CP.confirm({ title: "Delete Department", message: `Delete department #${id}?`, confirmLabel: "Delete", danger: true })
                : (typeof window?.confirm === "function" ? window.confirm(`Delete department #${id}?`) : true);
            if (!confirmed) return;
            try {
                const response = await CP.delete(`${CP.API.DEPARTMENTS}/${encodeURIComponent(id)}`);
                showMessage(response.message || "Department deleted.");
                await loadDepartments();
            } catch (error) {
                showMessage(error?.message || "Unable to delete department.", true);
            }
        }
    });

    $("addDepartmentButton")?.addEventListener("click", () => {
        clearForm();
        $("departmentManagementPanel").hidden = false;
        $("departmentManagementPanel").scrollIntoView?.({ behavior: "smooth" });
        $("departmentName").focus();
    });
    $("cancelDepartmentEdit")?.addEventListener("click", clearForm);
    $("departmentSearch")?.addEventListener("input", () => {
        const term = $("departmentSearch").value.trim().toLowerCase();
        list.querySelectorAll(".department-card").forEach((card) => {
            card.hidden = Boolean(term) && !card.dataset.search.includes(term);
        });
    });

    CP.loadManagementPage = async (verifiedUser) => {
        role = CP.normalizeRole(verifiedUser?.role);
        if (!role) return;
        const isAdmin = role === "administrator" || role === "admin";
        $("departmentManagementPanel").hidden = !isAdmin;
        $("addDepartmentButton").hidden = !isAdmin;
        await loadDepartments();
    };
})();
