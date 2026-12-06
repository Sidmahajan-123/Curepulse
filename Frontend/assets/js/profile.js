(() => {
    "use strict";
    const CP = window.CurePulse;
    const host = document.getElementById("profileFields");
    if (!CP || !host) return;
    const row = (label, value) => {
        if (value === undefined || value === null || value === "") return;
        const dt = document.createElement("dt"); dt.textContent = label;
        const dd = document.createElement("dd"); dd.textContent = String(value);
        host.append(dt, dd);
    };
    const profileForm = document.getElementById("profileEditForm");
    const passwordForm = document.getElementById("passwordChangeForm");

    if (profileForm) profileForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = document.getElementById("saveProfileButton");
        const message = document.getElementById("profileMessage");
        const fullName = document.getElementById("editProfileName").value.trim();
        const rawPhone = document.getElementById("editProfilePhone").value.trim();
        const phone = rawPhone ? (CP.normalizeMobile?.(rawPhone) || null) : null;
        if (fullName.length < 2 || (rawPhone && !phone)) {
            message.textContent = "Enter a valid name and 10-digit mobile number.";
            return;
        }
        button.disabled = true;
        try {
            const response = await CP.put(CP.API.AUTH.UPDATE_PROFILE, {
                full_name: fullName,
                phone
            });
            const user = response?.user || response?.data?.user;
            if (!user) throw new Error("The server did not return the updated profile.");
            CP.saveUser?.(user);
            CP.updateUserInformation?.();
            await renderUser(user);
            message.textContent = response.message || "Profile updated successfully.";
        } catch (error) {
            message.textContent = error?.message || "Profile could not be updated.";
        } finally {
            button.disabled = false;
        }
    });

    if (passwordForm) passwordForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const currentPassword = document.getElementById("currentPassword").value;
        const newPassword = document.getElementById("newPassword").value;
        const confirmPassword = document.getElementById("confirmNewPassword").value;
        const message = document.getElementById("passwordChangeMessage");
        const button = document.getElementById("changePasswordButton");
        if (newPassword.length < 8 || newPassword !== confirmPassword) {
            message.textContent = newPassword.length < 8
                ? "New password must contain at least 8 characters."
                : "New password and confirmation do not match.";
            return;
        }
        button.disabled = true;
        try {
            const response = await CP.post(CP.API.AUTH.CHANGE_PASSWORD, {
                current_password: currentPassword,
                new_password: newPassword
            });
            passwordForm.reset();
            const currentStored = CP.getUser?.();
            if (currentStored?.mustChangePassword) {
                const updated = { ...currentStored };
                delete updated.mustChangePassword;
                CP.saveUser?.(updated);
            }
            const notice = document.getElementById("temporaryPasswordNotice");
            if (notice) notice.hidden = true;
            message.textContent = response?.message || "Password updated successfully. You now have full dashboard access.";
            if (window.location?.search?.includes("forcePasswordChange=1") && window.history?.replaceState) {
                window.history.replaceState({}, "", "profile.html");
            }
        } catch (error) {
            message.textContent = error?.message || "Password could not be updated.";
        } finally {
            button.disabled = false;
        }
    });

    const renderUser = async (user, loadPatient = true) => {
        host.replaceChildren();
        row(CP.normalizeRole(user.role) === "patient" ? "Account User ID" : "Staff ID", CP.formatEntityId ? CP.formatEntityId("STF", user.user_id) : user.user_id);
        if (user.doctor_id != null) row("Doctor ID", CP.formatEntityId ? CP.formatEntityId("DOC", user.doctor_id) : `DOC-${user.doctor_id}`);
        if (user.patient_id != null) row("Patient ID", CP.formatEntityId ? CP.formatEntityId("PAT", user.patient_id) : `PAT-${user.patient_id}`);
        row("Name", user.full_name);
        row("Email", user.email);
        row("Phone", user.phone);
        row("Role", String(user.role || "").replaceAll("_", " "));
        document.getElementById("editProfileName").value = user.full_name || "";
        document.getElementById("editProfilePhone").value = user.phone || "";
        document.getElementById("profileDisplayName").textContent = user.full_name || "Your Name";
        document.getElementById("profileDisplayRole").textContent = String(user.role || "Account Role").replaceAll("_", " ");
        if (loadPatient && CP.normalizeRole(user.role) === "patient") {
            try {
                const result = await CP.get(`${CP.API.PATIENTS}/me`);
                const patient = result?.patient || result?.data?.patient;
                if (patient) {
                    if (user.patient_id == null && patient.patient_id != null) {
                        row("Patient ID", CP.formatEntityId ? CP.formatEntityId("PAT", patient.patient_id) : `PAT-${patient.patient_id}`);
                    }
                    row("Date of birth", patient.date_of_birth ? CP.formatDate(patient.date_of_birth) : "");
                    row("Gender", patient.gender);
                    row("Blood group", patient.blood_group);
                    row("Address", patient.address);
                    row("Emergency contact", patient.emergency_contact);
                }
            } catch (patientError) {
                row("Patient details", patientError?.message || "Clinical details unavailable.");
            }
        }
    };

    CP.loadManagementPage = async (verifiedUser) => {
        host.replaceChildren();
        try {
            let user = verifiedUser;
            if (!user || !user.email) {
                const response = await CP.get(CP.API.AUTH.PROFILE);
                user = response?.user || response?.data?.user || verifiedUser || {};
            }
            await renderUser(user);
            if (!host.children.length) row("Profile", "No profile information was returned.");
            const notice = document.getElementById("temporaryPasswordNotice");
            const forceChange = user?.mustChangePassword === true || window.location?.search?.includes("forcePasswordChange=1");
            if (notice) notice.hidden = !forceChange;
            if (forceChange) {
                document.getElementById("securityPanel")?.scrollIntoView?.({ behavior: "smooth" });
                document.getElementById("currentPassword")?.focus?.();
            }
            document.getElementById("profileMessage").textContent = "Only your name and phone number can be edited here.";
        } catch (error) {
            host.replaceChildren();
            document.getElementById("profileMessage").textContent = error.message || "Profile information could not be loaded.";
        }
    };
})();
