(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;
    const $ = (id) => document.getElementById(id);
    const list = $("doctorsList");
    const form = $("doctorForm");
    if (!list || !form) return;

    let role = "";
    let editingDoctorId = null;
    let doctors = [];
    let submitting = false;

    const showMessage = (message, error = false) => {
        const target = $("doctorDirectoryMessage");
        if (!target) return;
        target.hidden = !message;
        target.textContent = message || "";
        target.className = error ? "auth-feedback error" : "auth-feedback info";
    };

    const showFormMessage = (message, error = false) => {
        const target = $("doctorFormFeedback");
        if (!target) return;
        target.textContent = message || "";
        target.className = error ? "auth-feedback error" : "auth-feedback success";
    };

    const renderDoctors = (items) => {
        list.replaceChildren();
        if (!items.length) {
            const empty = document.createElement("p");
            empty.className = "empty-state";
            empty.style.gridColumn = "1/-1";
            empty.textContent = "No doctors are available.";
            list.appendChild(empty);
            return;
        }
        for (const doctor of items) {
            const card = document.createElement("article");
            card.className = "doctor-directory-card";
            card.dataset.search = [doctor.full_name, doctor.specialization, doctor.department_name, doctor.qualification]
                .filter(Boolean).join(" ").toLowerCase();
            const info = document.createElement("div");
            info.className = "info";
            const heading = document.createElement("h3");
            heading.textContent = doctor.full_name || `Doctor #${doctor.doctor_id}`;
            info.appendChild(heading);
            const details = [
                doctor.doctor_id != null ? `Doctor ID: ${CP.formatEntityId ? CP.formatEntityId("DOC", doctor.doctor_id) : `DOC-${doctor.doctor_id}`}` : null,
                doctor.specialization,
                doctor.department_name ? `Department: ${doctor.department_name}` : null,
                doctor.qualification,
                doctor.experience_years === undefined || doctor.experience_years === null ? null : `Experience: ${doctor.experience_years} years`,
                doctor.consultation_fee === undefined || doctor.consultation_fee === null ? null : `Consultation fee: ${CP.formatCurrency(doctor.consultation_fee)}`
            ].filter(Boolean);
            for (const value of details) {
                const paragraph = document.createElement("p");
                paragraph.textContent = String(value);
                info.appendChild(paragraph);
            }
            const view = document.createElement("button");
            view.type = "button";
            view.className = "btn btn-outline";
            view.textContent = "View details";
            view.dataset.action = "view";
            view.dataset.id = String(doctor.doctor_id);
            info.appendChild(view);
            const booking = document.createElement("a");
            booking.href = "../public-appointment.html";
            booking.className = "btn btn-primary";
            booking.textContent = "Book Consultation";
            info.appendChild(booking);
            if (role === "administrator" || role === "admin") {
                const edit = document.createElement("button");
                edit.type = "button";
                edit.className = "btn btn-outline";
                edit.textContent = "Edit profile";
                edit.dataset.action = "edit";
                edit.dataset.id = String(doctor.doctor_id);
                info.appendChild(edit);
            }
            card.appendChild(info);
            list.appendChild(card);
        }
    };

    const loadDepartments = async () => {
        try {
            const response = await CP.get(CP.API.DEPARTMENTS);
            const departments = CP.getArray(response).length
                ? CP.getArray(response)
                : (Array.isArray(response.departments) ? response.departments : []);
            const select = $("doctorDepartment");
            if (!select) return;
            select.replaceChildren();
            const none = document.createElement("option");
            none.value = "";
            none.textContent = "No department";
            select.appendChild(none);
            for (const department of departments) {
                const option = document.createElement("option");
                option.value = String(department.department_id);
                option.textContent = department.department_name || `Department #${department.department_id}`;
                select.appendChild(option);
            }
        } catch (error) {
            showMessage("Doctor directory is available, but department options could not be loaded.", true);
        }
    };

    const loadDoctors = async () => {
        showMessage("");
        list.replaceChildren();
        const loading = document.createElement("p");
        loading.className = "empty-state";
        loading.style.gridColumn = "1/-1";
        loading.textContent = "Loading doctor directory…";
        list.appendChild(loading);
        try {
            const response = await CP.get(CP.API.DOCTORS);
            doctors = CP.getArray(response).length
                ? CP.getArray(response)
                : (Array.isArray(response.doctors) ? response.doctors : []);
            renderDoctors(doctors);
        } catch (error) {
            renderDoctors([]);
            showMessage(error?.message || "Unable to load the doctor directory.", true);
            if (error?.status === 401) {
                CP.clearSession();
                window.location.href = `${CP.getRootPrefix()}login.html`;
            }
        }
    };

    const clearForm = () => {
        editingDoctorId = null;
        form.reset();
        $("doctorUserId").disabled = false;
        $("doctorUserId").required = true;
        $("doctorFormTitle").textContent = "Add Doctor Profile";
        $("doctorSubmitButton").textContent = "Create Doctor";
        $("cancelDoctorEdit").hidden = true;
        showFormMessage("");
    };

    const getPayload = () => {
        const experience = $("doctorExperience").value.trim();
        const fee = $("doctorFee").value.trim();
        if (!/^(0|[1-9]\d*)$/.test(experience)) throw new Error("Experience must be a non-negative whole number.");
        if (fee === "" || !Number.isFinite(Number(fee)) || Number(fee) < 0) throw new Error("Consultation fee must be a non-negative number.");
        const payload = {
            department_id: $("doctorDepartment").value ? Number($("doctorDepartment").value) : null,
            specialization: $("doctorSpecializationInput").value.trim() || null,
            qualification: $("doctorQualification").value.trim() || null,
            experience_years: Number(experience),
            consultation_fee: Number(fee)
        };
        if (!editingDoctorId) {
            const userId = $("doctorUserId").value.trim();
            if (!/^[1-9]\d*$/.test(userId)) throw new Error("Enter a valid existing doctor user ID.");
            payload.user_id = Number(userId);
        }
        return payload;
    };

    const openDoctor = async (id, edit = false) => {
        try {
            const response = await CP.get(`${CP.API.DOCTORS}/${encodeURIComponent(id)}`);
            const doctor = response.doctor || response.data?.doctor;
            if (!doctor) throw new Error("The doctor response was incomplete.");
            if (!edit) {
                showMessage(`${doctor.full_name || `Doctor #${doctor.doctor_id}`} · ${doctor.specialization || "Specialization not listed"}${doctor.department_name ? ` · ${doctor.department_name}` : ""}`);
                return;
            }
            editingDoctorId = doctor.doctor_id;
            $("doctorUserId").value = "";
            $("doctorUserId").disabled = true;
            $("doctorUserId").required = false;
            $("doctorDepartment").value = doctor.department_id == null ? "" : String(doctor.department_id);
            $("doctorSpecializationInput").value = doctor.specialization || "";
            $("doctorQualification").value = doctor.qualification || "";
            $("doctorExperience").value = doctor.experience_years ?? 0;
            $("doctorFee").value = doctor.consultation_fee ?? 0;
            $("doctorFormTitle").textContent = `Update Doctor #${doctor.doctor_id}`;
            $("doctorSubmitButton").textContent = "Save Changes";
            $("cancelDoctorEdit").hidden = false;
            $("doctorManagementPanel").hidden = false;
            $("doctorManagementPanel").scrollIntoView?.({ behavior: "smooth" });
            showFormMessage("");
        } catch (error) {
            showMessage(error?.message || "Unable to load doctor details.", true);
        }
    };

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitting || (role !== "administrator" && role !== "admin")) return;
        const button = $("doctorSubmitButton");
        try {
            const payload = getPayload();
            submitting = true;
            CP.setLoading(button, true, editingDoctorId ? "Saving…" : "Creating…");
            const response = editingDoctorId
                ? await CP.put(`${CP.API.DOCTORS}/${encodeURIComponent(editingDoctorId)}`, payload)
                : await CP.post(CP.API.DOCTORS, payload);
            showFormMessage(response.message || "Doctor profile saved.");
            clearForm();
            await loadDoctors();
        } catch (error) {
            showFormMessage(error?.message || "Unable to save doctor profile.", true);
        } finally {
            submitting = false;
            CP.setLoading(button, false);
        }
    });

    list.addEventListener("click", async (event) => {
        const button = event.target.closest?.("button[data-action]");
        if (!button) return;
        if (button.dataset.action === "view") await openDoctor(button.dataset.id, false);
        if (button.dataset.action === "edit" && (role === "administrator" || role === "admin")) await openDoctor(button.dataset.id, true);
    });
    $("addDoctorButton")?.addEventListener("click", () => {
        clearForm();
        $("doctorManagementPanel").hidden = false;
        $("doctorManagementPanel").scrollIntoView?.({ behavior: "smooth" });
        $("doctorUserId").focus();
    });
    $("cancelDoctorEdit")?.addEventListener("click", clearForm);
    $("doctorSearch")?.addEventListener("input", () => {
        const term = $("doctorSearch").value.trim().toLowerCase();
        list.querySelectorAll(".doctor-directory-card").forEach((card) => {
            card.hidden = Boolean(term) && !card.dataset.search.includes(term);
        });
    });

    CP.loadManagementPage = async (verifiedUser) => {
        role = CP.normalizeRole(verifiedUser?.role);
        if (!role) return;
        const isAdmin = role === "administrator" || role === "admin";
        $("doctorManagementPanel").hidden = !isAdmin;
        $("addDoctorButton").hidden = !isAdmin;
        if (isAdmin) await loadDepartments();
        await loadDoctors();
    };
})();
