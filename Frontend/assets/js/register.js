(() => {
    "use strict";

    const CP = window.CurePulseAuth;

    if (!CP) {
        console.error("auth.js must load before register.js");
        return;
    }

    const form = document.getElementById("registerForm");

    if (!form) return;
    let isSubmitting = false;

    const getValue = (id) => {
        return document.getElementById(id)?.value.trim() || "";
    };

    const ALLOWED_ROLES = new Set([
        "patient",
        "doctor",
        "receptionist",
        "pharmacist",
        "laboratory_staff",
        "department_head",
        "billing_staff"
    ]);
    const STAFF_APPROVAL_ROLES = new Set([
        "doctor",
        "receptionist",
        "pharmacist",
        "laboratory_staff",
        "department_head",
        "billing_staff"
    ]);

    const roleSelect = document.getElementById("role");
    const roleNotice = document.getElementById("roleApprovalNotice");
    const departmentGroup = document.getElementById("doctorDepartmentGroup");
    const departmentSelect = document.getElementById("registerDepartment");
    const captchaCtrl = CP.createCaptchaController?.({ form });
    let departmentsLoaded = false;

    const loadPublicDepartments = async () => {
        if (!departmentSelect) return;
        try {
            const core = window.CurePulse;
            const endpoint = core?.API?.PUBLIC_DEPARTMENTS || "/public/departments";
            const res = core?.getCached
                ? await core.getCached(endpoint)
                : await CP.request(endpoint, { method: "GET" });
            const list = Array.isArray(res?.departments) ? res.departments : [];
            const previousValue = departmentSelect.value;
            if (typeof departmentSelect.replaceChildren === "function") {
                departmentSelect.replaceChildren();
            } else {
                departmentSelect.innerHTML = "";
            }
            const firstOpt = document.createElement("option");
            firstOpt.value = "";
            firstOpt.textContent = list.length ? "Select Medical Department" : "No active departments available";
            departmentSelect.appendChild(firstOpt);

            list.forEach((dept) => {
                const opt = document.createElement("option");
                opt.value = String(dept.department_id);
                opt.textContent = dept.department_name || `Department #${dept.department_id}`;
                departmentSelect.appendChild(opt);
            });
            if (previousValue && list.some((d) => String(d.department_id) === String(previousValue))) {
                departmentSelect.value = previousValue;
            }
            departmentsLoaded = list.length > 0;
        } catch {
            departmentsLoaded = false;
            if (departmentSelect && typeof departmentSelect.replaceChildren === "function") {
                departmentSelect.replaceChildren();
                const errOpt = document.createElement("option");
                errOpt.value = "";
                errOpt.textContent = "Unable to load departments right now";
                departmentSelect.appendChild(errOpt);
            }
        }
    };

    const prefillFromQuery = () => {
        if (typeof window === "undefined" || !window.location?.search) return;
        const params = new URLSearchParams(window.location.search);
        const nameParam = params.get("name")?.trim();
        const emailParam = params.get("email")?.trim();
        const phoneParam = params.get("phone")?.trim();
        const nameEl = document.getElementById("fullName");
        const emailEl = document.getElementById("email");
        const phoneEl = document.getElementById("phone");
        if (nameEl && nameParam && !nameEl.value) nameEl.value = nameParam;
        if (emailEl && emailParam && !emailEl.value) emailEl.value = emailParam;
        if (phoneEl && phoneParam && !phoneEl.value) phoneEl.value = phoneParam;
        if (roleSelect && (emailParam || params.get("from") === "booking")) {
            roleSelect.value = "patient";
        }
    };

    const syncRoleGuidance = () => {
        const selectedRole = roleSelect?.value ? CP.normalizeRole(roleSelect.value) : "patient";
        const isDoctor = selectedRole === "doctor";
        if (departmentGroup) departmentGroup.hidden = !isDoctor;
        if (departmentSelect) {
            departmentSelect.required = isDoctor;
            if (!isDoctor) {
                CP.clearFieldError?.(departmentSelect);
            } else if (!departmentsLoaded) {
                void loadPublicDepartments();
            }
        }
        if (!roleNotice) return;
        if (isDoctor) {
            roleNotice.textContent = "Doctor registration requires department selection and administrator approval before login.";
        } else if (STAFF_APPROVAL_ROLES.has(selectedRole)) {
            roleNotice.textContent = "Staff accounts require administrator approval. Submitting this form creates a pending registration request—you can log in once approved.";
        } else {
            roleNotice.textContent = "Patient registration activates your patient portal access and links your patient profile and any guest bookings with the same email.";
        }
    };

    prefillFromQuery();

    if (departmentSelect) {
        void loadPublicDepartments();
    }

    if (typeof roleSelect?.addEventListener === "function") {
        roleSelect.addEventListener("change", syncRoleGuidance);
        syncRoleGuidance();
    }

    const passwordInput = document.getElementById("password");
    const strengthHint = document.getElementById("passwordStrength");
    if (typeof passwordInput?.addEventListener === "function") passwordInput.addEventListener("input", () => {
        const value = passwordInput.value;
        const score = [value.length >= 8, /[A-Z]/.test(value), /[a-z]/.test(value), /\d/.test(value), /[^A-Za-z0-9]/.test(value)].filter(Boolean).length;
        const labels = ["Use at least 8 characters.", "Very weak", "Weak", "Fair", "Good", "Strong"];
        if (strengthHint) strengthHint.textContent = labels[score];
    });

    const showMessage = (message, type = "error") => {
        CP.showMessage(form, message, type);
    };

    const clearOnEdit = (event) => CP.clearFieldError?.(event?.target);
    form.addEventListener("input", clearOnEdit);
    form.addEventListener("change", clearOnEdit);

    const validateForm = () => {
        CP.clearFieldErrors?.(form);

        const nameInput = document.getElementById("fullName");
        const emailInput = document.getElementById("email");
        const phoneInput = document.getElementById("phone");
        const confirmInput = document.getElementById("confirmPassword");
        const termsInput = document.getElementById("terms");

        const hasRoleField = Boolean(roleSelect);
        const rawRole = roleSelect?.value?.trim() || "";
        const selectedRole = hasRoleField ? CP.normalizeRole(rawRole) : "patient";

        const name = getValue("fullName");
        const email = getValue("email").toLowerCase();
        const rawPhone = getValue("phone");
        const normalizedMob = window.CurePulse?.normalizeMobile?.(rawPhone);
        const phone = normalizedMob || rawPhone;
        const digitsOnly = rawPhone.replace(/\D/g, "");
        const password = passwordInput?.value || "";
        const confirmPassword = confirmInput?.value || "";
        const errors = [];

        if (hasRoleField && (!rawRole || !ALLOWED_ROLES.has(selectedRole))) {
            const msg = "Please select a supported account role.";
            CP.setFieldError?.(roleSelect, msg);
            errors.push(msg);
        }

        if (!name || name.length < 2) {
            const msg = !name
                ? "Full name is required."
                : "Please enter your full name.";
            CP.setFieldError?.(nameInput, msg);
            errors.push(msg);
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            const msg = "Please enter a valid email address.";
            CP.setFieldError?.(emailInput, msg);
            errors.push(msg);
        }

        if (!/^\+?[0-9\s-]{10,15}$/.test(phone) || digitsOnly.length < 10 || digitsOnly.length > 15) {
            const msg = "Please enter a valid 10-digit phone number.";
            CP.setFieldError?.(phoneInput, msg);
            errors.push(msg);
        }

        const departmentId = departmentSelect?.value?.trim() || "";
        if (selectedRole === "doctor" && !departmentId) {
            const msg = "Please select your department for doctor registration.";
            CP.setFieldError?.(departmentSelect, msg);
            errors.push(msg);
        }

        if (password.length < 8) {
            const msg = "Password must contain at least 8 characters.";
            CP.setFieldError?.(passwordInput, msg);
            errors.push(msg);
        }

        if (password !== confirmPassword) {
            const msg = "Passwords do not match.";
            CP.setFieldError?.(confirmInput, msg);
            errors.push(msg);
        }

        if (!termsInput?.checked) {
            const msg = "Please accept the Terms and Conditions.";
            CP.setFieldError?.(termsInput, msg);
            errors.push(msg);
        }

        const captchaCheck = captchaCtrl ? captchaCtrl.getCredentials() : { ok: true, captchaId: "", captchaAnswer: "" };
        if (!captchaCheck.ok) {
            errors.push(captchaCheck.message);
        }

        if (errors.length) {
            throw new Error(errors[0]);
        }

        const payload = {
            name,
            email,
            phone,
            password,
            captchaId: captchaCheck.captchaId,
            captchaAnswer: captchaCheck.captchaAnswer
        };
        if (hasRoleField) {
            payload.role = selectedRole;
        }
        if (selectedRole === "doctor" && departmentId) {
            payload.department_id = Number(departmentId);
        }
        return payload;
    };

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (isSubmitting) return;

        const button = form.querySelector(
            'button[type="submit"]'
        );

        let sentApiRequest = false;
        try {
            isSubmitting = true;
            CP.setLoading(button, true, "Submitting...");

            const data = validateForm();
            sentApiRequest = true;

            const result = await CP.request(
                CP.config.ENDPOINTS.REGISTER,
                {
                    method: "POST",
                    body: JSON.stringify(data)
                }
            );

            const generatedId = result.entityId
                || result.user?.entity_id
                || (result.user?.patient_id != null ? `PAT-${result.user.patient_id}` : (result.user?.user_id != null ? `STF-${result.user.user_id}` : ""));
            const baseMessage = result.message || (result.pendingApproval
                ? "Your registration request has been submitted successfully. Your account is awaiting administrator approval. You will be able to log in once your registration is approved."
                : result.emailConfirmationRequired
                    ? "Registration successful. Check your email to verify your account."
                    : "Registration successful.");
            const successMessage = generatedId
                ? `${baseMessage} Your CurePulse ID is ${generatedId}.`
                : baseMessage;
            showMessage(
                successMessage,
                "success"
            );

            form.reset();
            syncRoleGuidance();
            if (strengthHint) strengthHint.textContent = "Use at least 8 characters.";
            captchaCtrl?.destroy?.();

            // Registration never creates a frontend session. Send the user to
            // the login page so they can sign in (after approval/verification).
            setTimeout(() => {
                window.location.href = "../login.html";
            }, result.pendingApproval || generatedId ? 3000 : 1500);

        } catch (error) {
            const fieldMap = {
                email: "email",
                password: "password",
                phone: "phone",
                name: "fullName",
                full_name: "fullName",
                role: "role",
                department_id: "registerDepartment"
            };
            const fieldId = error?.field ? fieldMap[error.field] : null;
            const fieldEl = fieldId ? document.getElementById(fieldId) : null;
            if (fieldEl && error?.message) {
                CP.setFieldError?.(fieldEl, error.message);
                fieldEl.focus?.();
            }

            const errorMessage = error.status === 401
                ? "The server rejected the public registration request. Check the API URL and backend configuration."
                : error.message || "Registration failed. Please try again.";
            showMessage(
                errorMessage,
                "error"
            );
            if (sentApiRequest && captchaCtrl) {
                void captchaCtrl.refresh("Please enter the new security characters to try again.", "expired");
            }

        } finally {
            isSubmitting = false;
            CP.setLoading(button, false);
        }
    });

    console.log("CurePulse Registration Module Loaded");

})();
