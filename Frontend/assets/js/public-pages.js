(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const $ = (id) => document.getElementById(id);

    const setStatus = (el, text, variant = "info") => {
        if (!el) return;
        el.hidden = !text;
        el.textContent = text || "";
        el.className = `public-status-box is-${variant}`;
    };

    const loadDirectoryData = async () => {
        const endpoint = CP.API?.PUBLIC_APPOINTMENT_OPTIONS || "/appointments/public/options";
        return CP.get(endpoint);
    };

    const initDoctorsDirectory = async () => {
        const grid = $("publicDoctorsGrid");
        const statusEl = $("publicDoctorsStatus");
        const searchInput = $("publicDoctorSearch");
        const deptFilter = $("publicDoctorDepartmentFilter");
        if (!grid) return;

        let allDoctors = [];

        const renderDoctors = () => {
            const term = (searchInput?.value || "").trim().toLowerCase();
            const deptId = deptFilter?.value || "";
            const filtered = allDoctors.filter((doctor) => {
                if (deptId && String(doctor.department_id ?? "") !== String(deptId)) return false;
                if (!term) return true;
                const haystack = `${doctor.full_name || ""} ${doctor.specialization || ""} ${doctor.department_name || ""} ${doctor.qualification || ""}`.toLowerCase();
                return haystack.includes(term);
            });

            grid.replaceChildren();
            if (!filtered.length) {
                setStatus(statusEl, "No doctors match the current search filter.", "info");
                return;
            }
            setStatus(statusEl, "", "info");

            filtered.forEach((doctor) => {
                const card = document.createElement("article");
                card.className = "public-card";

                const deptPill = document.createElement("span");
                deptPill.className = "public-pill";
                deptPill.textContent = doctor.department_name || "General Medicine";

                const nameHeading = document.createElement("h3");
                nameHeading.textContent = doctor.full_name || `Doctor #${doctor.doctor_id}`;

                const specP = document.createElement("p");
                specP.textContent = doctor.specialization
                    ? `Specialization: ${doctor.specialization}`
                    : "Medical Consultation Specialist";

                const detailsP = document.createElement("p");
                const bits = [];
                if (doctor.qualification) bits.push(doctor.qualification);
                if (doctor.experience_years != null) bits.push(`${doctor.experience_years} yrs experience`);
                if (doctor.consultation_fee != null) bits.push(`Fee: INR ${doctor.consultation_fee}`);
                detailsP.textContent = bits.length ? bits.join(" | ") : "Available for outpatient consultations.";

                const cta = document.createElement("a");
                cta.href = "public-appointment.html";
                cta.className = "public-btn-primary";
                cta.textContent = "Book Appointment";
                cta.style.marginTop = "auto";

                card.append(deptPill, nameHeading, specP, detailsP, cta);
                grid.appendChild(card);
            });
        };

        try {
            setStatus(statusEl, "Loading CurePulse doctors from hospital records...", "info");
            const result = await loadDirectoryData();
            const departments = Array.isArray(result?.departments) ? result.departments : [];
            allDoctors = Array.isArray(result?.doctors) ? result.doctors : [];

            if (deptFilter) {
                deptFilter.replaceChildren();
                const allOpt = document.createElement("option");
                allOpt.value = "";
                allOpt.textContent = "All Departments";
                deptFilter.appendChild(allOpt);
                departments.forEach((dept) => {
                    const opt = document.createElement("option");
                    opt.value = String(dept.department_id);
                    opt.textContent = dept.department_name || `Department #${dept.department_id}`;
                    deptFilter.appendChild(opt);
                });
            }

            searchInput?.addEventListener("input", renderDoctors);
            deptFilter?.addEventListener("change", renderDoctors);
            renderDoctors();
        } catch (error) {
            setStatus(statusEl, error?.message || "Unable to load doctors list from server.", "error");
        }
    };

    const initDepartmentsDirectory = async () => {
        const grid = $("publicDepartmentsGrid");
        const statusEl = $("publicDepartmentsStatus");
        if (!grid) return;

        try {
            setStatus(statusEl, "Loading medical departments...", "info");
            const result = await loadDirectoryData();
            const departments = Array.isArray(result?.departments) ? result.departments : [];
            const doctors = Array.isArray(result?.doctors) ? result.doctors : [];

            grid.replaceChildren();
            if (!departments.length) {
                setStatus(statusEl, "No active hospital departments found.", "info");
                return;
            }
            setStatus(statusEl, "", "info");

            departments.forEach((dept) => {
                const deptDoctors = doctors.filter((doc) => String(doc.department_id ?? "") === String(dept.department_id));

                const card = document.createElement("article");
                card.className = "public-card";

                const countPill = document.createElement("span");
                countPill.className = "public-pill public-pill-green";
                countPill.textContent = `${deptDoctors.length} Specialist${deptDoctors.length === 1 ? "" : "s"}`;

                const heading = document.createElement("h3");
                heading.textContent = dept.department_name || `Department #${dept.department_id}`;

                const desc = document.createElement("p");
                desc.textContent = dept.description || "Comprehensive diagnostics, inpatient care, and specialist consultations.";

                const docSummary = document.createElement("p");
                docSummary.style.fontSize = "13px";
                docSummary.textContent = deptDoctors.length
                    ? `Doctors: ${deptDoctors.map((d) => d.full_name).join(", ")}`
                    : "Consultations scheduled through CurePulse reception.";

                const link = document.createElement("a");
                link.href = "public-appointment.html";
                link.className = "public-btn-primary";
                link.textContent = "Book in Department";
                link.style.marginTop = "auto";

                card.append(countPill, heading, desc, docSummary, link);
                grid.appendChild(card);
            });
        } catch (error) {
            setStatus(statusEl, error?.message || "Unable to load hospital departments right now.", "error");
        }
    };

    const initContactForm = () => {
        const form = $("publicContactForm");
        const statusEl = $("publicContactStatus");
        if (!form) return;

        let submitting = false;
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (submitting) return;

            const payload = {
                full_name: $("contactFullName")?.value.trim() || "",
                email: $("contactEmail")?.value.trim().toLowerCase() || "",
                phone: $("contactPhone")?.value.trim() || "",
                subject: $("contactSubject")?.value.trim() || "",
                message: $("contactMessage")?.value.trim() || ""
            };

            if (payload.full_name.length < 2) {
                return setStatus(statusEl, "Please enter your full name.", "error");
            }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
                return setStatus(statusEl, "Please enter a valid email address.", "error");
            }
            if (payload.subject.length < 2) {
                return setStatus(statusEl, "Please enter a brief subject.", "error");
            }
            if (payload.message.length < 10) {
                return setStatus(statusEl, "Please enter a message of at least 10 characters.", "error");
            }

            const submitBtn = form.querySelector('button[type="submit"]');
            try {
                submitting = true;
                CP.setLoading(submitBtn, true, "Sending...");
                const res = await CP.post(CP.API?.PUBLIC_CONTACT || "/public/contact", payload);
                setStatus(statusEl, res?.message || "Thank you! Your inquiry has been received.", "success");
                form.reset();
            } catch (error) {
                setStatus(statusEl, error?.message || "Unable to send your message right now.", "error");
            } finally {
                submitting = false;
                CP.setLoading(submitBtn, false);
            }
        });
    };

    const run = () => {
        const pageType = document.body?.dataset?.publicPage || "";
        if (pageType === "doctors") void initDoctorsDirectory();
        if (pageType === "departments") void initDepartmentsDirectory();
        if (pageType === "contact") initContactForm();
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", run);
    } else {
        run();
    }
})();
