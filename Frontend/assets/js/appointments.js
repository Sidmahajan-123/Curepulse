(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const $ = (id) => document.getElementById(id);
    const appointmentsTable = $("appointmentsTableBody");
    const bookingForm = $("appointmentForm");
    const publicForm = $("publicAppointmentForm");
    const allowedStatuses = ["scheduled", "confirmed", "completed", "cancelled", "no_show"];
    let role = "";
    let appointments = [];
    let submitting = false;
    let editingId = null;
    let bookingDoctorId = null;
    let portalRescheduling = false;

    const confirmAction = async (options) => {
        if (typeof CP.confirm === "function") return CP.confirm(options);
        const msg = typeof options === "string" ? options : (options?.message || "Continue?");
        return typeof window?.confirm === "function" ? Boolean(window.confirm(msg)) : true;
    };

    const statusLabel = (status) => String(status || "").replaceAll("_", " ");
    const statusClass = (status) => ({
        scheduled: "badge-warning", confirmed: "badge-success", completed: "badge-success",
        cancelled: "badge-danger", no_show: "badge-danger"
    }[status] || "badge-secondary");

    const showFormMessage = (message, error = false) => {
        const target = $("appointmentFormMessage");
        if (!target) return;
        target.textContent = message || "";
        target.className = error ? "auth-feedback error" : "auth-feedback info";
    };

    const showEmpty = (message) => {
        appointmentsTable.replaceChildren();
        const row = appointmentsTable.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 7;
        cell.className = "empty-state";
        cell.textContent = message;
    };

    const renderStats = () => {
        const today = CP.today();
        CP.setText("todayAppointments", appointments.filter((item) => item.appointment_date === today).length);
        CP.setText("scheduledAppointments", appointments.filter((item) => item.status === "scheduled").length);
        CP.setText("completedAppointments", appointments.filter((item) => item.status === "completed").length);
        CP.setText("totalAppointments", appointments.length);
    };

    const renderAppointments = (items = appointments) => {
        if (!appointmentsTable) return;
        appointmentsTable.replaceChildren();
        if (!items.length) return showEmpty("No appointments match this view.");

        items.forEach((appointment) => {
            const id = appointment.appointment_id;
            const patientName = appointment.patient?.full_name || "Patient";
            const doctorName = appointment.doctor?.full_name || "Doctor";
            const row = appointmentsTable.insertRow();
            [id, patientName, doctorName, CP.formatDate(appointment.appointment_date), appointment.appointment_time || "—"]
                .forEach((value) => { row.insertCell().textContent = String(value ?? "—"); });
            const statusCell = row.insertCell();
            const badge = document.createElement("span");
            badge.className = `badge ${statusClass(appointment.status)}`;
            badge.textContent = statusLabel(appointment.status) || "Unknown";
            statusCell.appendChild(badge);

            const actions = row.insertCell();
            const addButton = (label, action, className = "btn btn-outline") => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = className;
                button.textContent = label;
                button.dataset.action = action;
                button.dataset.id = String(id);
                actions.appendChild(button);
            };
            addButton("Details", "view");
            if (["administrator", "admin", "receptionist"].includes(role)) {
                addButton("Edit", "edit");
                if (appointment.status === "scheduled") {
                    addButton("Confirm", "confirm", "btn btn-primary");
                } else if (appointment.status === "confirmed") {
                    addButton("Complete", "complete", "btn btn-outline");
                }
            }
            if (role === "patient" && !["completed", "cancelled", "no_show"].includes(appointment.status)) {
                addButton("Reschedule", "reschedule", "btn btn-outline");
                addButton("Cancel", "cancel", "btn btn-outline btn-danger");
            }
            if (role === "doctor") {
                const select = document.createElement("select");
                select.setAttribute("aria-label", `Status for appointment ${id}`);
                allowedStatuses.forEach((status) => {
                    const option = document.createElement("option");
                    option.value = status;
                    option.textContent = statusLabel(status);
                    option.selected = status === appointment.status;
                    select.appendChild(option);
                });
                select.dataset.statusFor = String(id);
                actions.appendChild(select);
                addButton("Save Status", "status", "btn btn-outline");
            }
            if (["administrator", "admin", "receptionist", "doctor"].includes(role)) {
                addButton("Delete", "delete", "btn btn-outline btn-danger");
            }
        });
    };

    const loadAppointments = async () => {
        if (!appointmentsTable) return;
        showEmpty("Loading appointments…");
        try {
            const result = await CP.get(CP.API.APPOINTMENTS);
            appointments = CP.getArray(result);
            renderStats();
            applyFilter();
        } catch (error) {
            appointments = [];
            renderStats();
            showEmpty(error?.message || "Unable to load appointments.");
            if (error?.status === 401) {
                CP.clearSession();
                window.location.href = `${CP.getRootPrefix()}login.html`;
            }
        }
    };

    const applyFilter = () => {
        const term = ($("appointmentSearch")?.value || "").trim().toLowerCase();
        const status = $("appointmentStatusFilter")?.value || "";
        renderAppointments(appointments.filter((appointment) => {
            const searchable = [appointment.appointment_id, appointment.patient?.full_name,
                appointment.doctor?.full_name, appointment.appointment_date, appointment.status]
                .filter(Boolean).join(" ").toLowerCase();
            return searchable.includes(term) && (!status || appointment.status === status);
        }));
    };

    const addOption = (select, value, label) => {
        const option = document.createElement("option");
        option.value = String(value);
        option.textContent = label;
        select.appendChild(option);
    };

    const loadPortalSlots = async () => {
        const host = $("portalSlotPicker");
        if (!host) return;
        const doctorId = bookingDoctorId || $("appointmentDoctorId")?.value;
        const dateValue = $("appointmentDateInput")?.value;
        if (!doctorId || !dateValue) {
            host.textContent = "Select a doctor and date to preview live available slots.";
            return;
        }
        host.textContent = "Loading available slots…";
        try {
            const baseEndpoint = CP.API.PUBLIC_APPOINTMENT_SLOTS || "/appointments/public/slots";
            const res = await CP.get(`${baseEndpoint}?doctor_id=${encodeURIComponent(doctorId)}&date=${encodeURIComponent(dateValue)}&only_available=true`);
            const available = Array.isArray(res?.availableSlots)
                ? res.availableSlots
                : (Array.isArray(res?.slots) ? res.slots.filter((s) => s.status === "Available") : []);
            host.replaceChildren();
            if (res?.isDayAvailable === false || !available.length) {
                host.textContent = "No open slots remain for this doctor on the chosen date.";
                return;
            }
            const currentTime = String($("appointmentTimeInput")?.value || "").slice(0, 5);
            available.forEach((slot) => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = `btn btn-outline${slot.time === currentTime ? " btn-primary" : ""}`;
                btn.style.cssText = "padding:6px 10px;font-size:12px;";
                btn.textContent = slot.label || slot.time;
                btn.addEventListener("click", () => {
                    if ($("appointmentTimeInput")) $("appointmentTimeInput").value = slot.time;
                    host.querySelectorAll("button").forEach((b) => { b.className = "btn btn-outline"; });
                    btn.className = "btn btn-primary";
                });
                host.appendChild(btn);
            });
        } catch {
            host.textContent = "Could not fetch slot list; enter time manually.";
        }
    };

    const loadBookingOptions = async (verifiedUser) => {
        if (!bookingForm) return;
        const canBook = ["administrator", "admin", "receptionist", "doctor"].includes(role);
        $("appointmentManagementPanel").hidden = !canBook;
        if ($("patientBookingLink")) $("patientBookingLink").hidden = role !== "patient";
        if (!canBook) return;

        const [patientsResult, doctorsResult, departmentsResult] = await Promise.allSettled([
            CP.get(CP.API.PATIENTS), CP.get(CP.API.DOCTORS), CP.get(CP.API.DEPARTMENTS)
        ]);
        const patientSelect = $("appointmentPatientId");
        const doctorSelect = $("appointmentDoctorId");
        const departmentSelect = $("appointmentDepartmentId");
        patientSelect.replaceChildren();
        doctorSelect.replaceChildren();
        departmentSelect.replaceChildren();
        addOption(patientSelect, "", "Select patient");
        addOption(doctorSelect, "", "Select doctor");
        addOption(departmentSelect, "", "No department");

        if (patientsResult.status === "fulfilled") {
            CP.getArray(patientsResult.value).forEach((patient) => addOption(
                patientSelect, patient.patient_id, `${patient.full_name || "Patient"} (#${patient.patient_id})`
            ));
        } else {
            showFormMessage(patientsResult.reason?.message || "Patient options could not be loaded.", true);
        }

        if (doctorsResult.status === "fulfilled") {
            let list = CP.getArray(doctorsResult.value);
            if (role === "doctor") {
                list = list.filter((doctor) => String(doctor.user_id) === String(verifiedUser?.user_id));
                if (list.length !== 1) {
                    showFormMessage("A linked doctor profile could not be matched to this account. Booking is unavailable.", true);
                    bookingForm.querySelector('[type="submit"]').disabled = true;
                    return;
                }
                bookingDoctorId = list[0].doctor_id;
                addOption(doctorSelect, bookingDoctorId, list[0].full_name || "My doctor profile");
                doctorSelect.value = String(bookingDoctorId);
                doctorSelect.disabled = true;
            } else {
                list.forEach((doctor) => addOption(doctorSelect, doctor.doctor_id, doctor.full_name || `Doctor #${doctor.doctor_id}`));
            }
        } else {
            showFormMessage(doctorsResult.reason?.message || "Doctor options could not be loaded.", true);
        }
        if (departmentsResult.status === "fulfilled") {
            CP.getArray(departmentsResult.value).forEach((department) => addOption(
                departmentSelect, department.department_id, department.department_name || `Department #${department.department_id}`
            ));
        } else showFormMessage(departmentsResult.reason?.message || "Department options could not be loaded.", true);
    };

    const resetBookingForm = () => {
        if (!bookingForm) return;
        editingId = null;
        portalRescheduling = false;
        bookingForm.reset();
        $("appointmentFormTitle").textContent = "Book Appointment";
        $("appointmentSubmitButton").textContent = "Book Appointment";
        if ($("appointmentEditStatusGroup")) $("appointmentEditStatusGroup").hidden = true;
        $("cancelAppointmentEdit").hidden = true;
        if (role === "doctor" && bookingDoctorId) {
            $("appointmentDoctorId").value = String(bookingDoctorId);
            $("appointmentDoctorId").disabled = true;
        } else if ($("appointmentDoctorId")) {
            $("appointmentDoctorId").disabled = false;
        }
        if ($("appointmentDepartmentId")) $("appointmentDepartmentId").disabled = false;
        if ($("portalSlotPicker")) $("portalSlotPicker").textContent = "Select a doctor and date to preview live available slots.";
        if (role === "patient" && $("appointmentManagementPanel")) $("appointmentManagementPanel").hidden = true;
        showFormMessage("");
    };

    const openDetails = async (id, edit = false) => {
        try {
            const result = await CP.get(`${CP.API.APPOINTMENTS}/${encodeURIComponent(id)}`);
            const appointment = result.appointment;
            if (!appointment) throw new Error("Appointment details were unavailable.");
            if (edit && bookingForm) {
                editingId = appointment.appointment_id;
                portalRescheduling = role === "patient";
                if (portalRescheduling) {
                    if ($("appointmentPatientGroup")) $("appointmentPatientGroup").hidden = true;
                    if ($("appointmentPatientId")) {
                        $("appointmentPatientId").required = false;
                        $("appointmentPatientId").disabled = true;
                    }
                    const docSelect = $("appointmentDoctorId");
                    if (docSelect) {
                        docSelect.replaceChildren();
                        addOption(docSelect, appointment.doctor_id, appointment.doctor?.full_name || `Doctor #${appointment.doctor_id}`);
                        docSelect.value = String(appointment.doctor_id);
                    }
                    const deptSelect = $("appointmentDepartmentId");
                    if (deptSelect) {
                        deptSelect.replaceChildren();
                        addOption(deptSelect, appointment.department_id ?? "", appointment.department?.department_name || "Assigned department");
                        deptSelect.value = appointment.department_id == null ? "" : String(appointment.department_id);
                    }
                } else {
                    if ($("appointmentPatientId")) $("appointmentPatientId").value = String(appointment.patient_id);
                    $("appointmentDoctorId").value = String(appointment.doctor_id);
                    $("appointmentDepartmentId").value = appointment.department_id == null ? "" : String(appointment.department_id);
                }
                $("appointmentDoctorId").disabled = portalRescheduling;
                $("appointmentDepartmentId").disabled = portalRescheduling;
                $("appointmentDateInput").value = appointment.appointment_date || "";
                $("appointmentTimeInput").value = String(appointment.appointment_time || "").slice(0, 5);
                $("appointmentReasonInput").value = appointment.reason || "";
                $("appointmentFormTitle").textContent = portalRescheduling
                    ? `Reschedule Appointment #${id}`
                    : `Update Appointment #${id}`;
                $("appointmentSubmitButton").textContent = portalRescheduling ? "Confirm Reschedule" : "Save Changes";
                $("appointmentEditStatusGroup").hidden = portalRescheduling;
                if (!portalRescheduling) $("appointmentStatusInput").value = appointment.status;
                $("cancelAppointmentEdit").hidden = false;
                $("appointmentManagementPanel").hidden = false;
                void loadPortalSlots();
                $("appointmentManagementPanel").scrollIntoView?.({ behavior: "smooth" });
                return;
            }
            const target = $("appointmentDetailFields");
            target.replaceChildren();
            const fields = [
                ["Appointment ID", appointment.appointment_id], ["Patient", appointment.patient?.full_name],
                ["Doctor", appointment.doctor?.full_name], ["Department", appointment.department?.department_name],
                ["Date", CP.formatDate(appointment.appointment_date)], ["Time", appointment.appointment_time],
                ["Status", statusLabel(appointment.status)], ["Reason", appointment.reason]
            ];
            fields.forEach(([label, value]) => {
                if (value === undefined || value === null || value === "") return;
                const dt = document.createElement("dt"); dt.textContent = label;
                const dd = document.createElement("dd"); dd.textContent = String(value);
                target.append(dt, dd);
            });
            $("appointmentDetailPanel").hidden = false;
        } catch (error) {
            CP.handleError(error);
        }
    };

    const saveAppointment = async (event) => {
        event.preventDefault();
        if (submitting || !["administrator", "admin", "receptionist", "doctor", "patient"].includes(role)) return;
        const patientId = role === "patient" ? "self" : $("appointmentPatientId").value;
        const doctorId = bookingDoctorId || $("appointmentDoctorId").value;
        const date = $("appointmentDateInput").value;
        const time = $("appointmentTimeInput").value;
        if (!patientId || !doctorId || !date || !time || date < CP.today()) {
            showFormMessage("Select a patient, doctor, current or future date, and appointment time.", true);
            return;
        }
        let payload;
        if (role === "patient" && editingId) {
            payload = {
                appointment_date: date,
                appointment_time: time,
                reason: $("appointmentReasonInput").value.trim() || null
            };
        } else if (role === "patient") {
            payload = {
                doctor_id: Number(doctorId),
                department_id: $("appointmentDepartmentId").value ? Number($("appointmentDepartmentId").value) : null,
                appointment_date: date,
                appointment_time: time,
                reason: $("appointmentReasonInput").value.trim() || null
            };
        } else {
            payload = {
                patient_id: Number(patientId), doctor_id: Number(doctorId),
                department_id: $("appointmentDepartmentId").value ? Number($("appointmentDepartmentId").value) : null,
                appointment_date: date, appointment_time: time,
                reason: $("appointmentReasonInput").value.trim() || null
            };
            if (editingId && $("appointmentStatusInput")) payload.status = $("appointmentStatusInput").value;
        }
        if (editingId && payload.status === "cancelled" && !await confirmAction({ title: "Cancel Appointment", message: "Cancel this appointment?", confirmLabel: "Cancel Appointment", danger: true })) return;
        const button = $("appointmentSubmitButton");
        try {
            submitting = true;
            CP.setLoading(button, true, editingId ? "Saving…" : "Booking…");
            const result = editingId
                ? await CP.put(`${CP.API.APPOINTMENTS}/${encodeURIComponent(editingId)}`, payload)
                : await CP.post(CP.API.APPOINTMENTS, payload);
            showFormMessage(result.message || "Appointment saved.");
            CP.showMessage?.(result.message || "Appointment saved.", "success");
            resetBookingForm();
            await loadAppointments();
        } catch (error) {
            showFormMessage(error?.message || "Unable to save appointment.", true);
        } finally {
            submitting = false;
            CP.setLoading(button, false);
        }
    };

    const updateStatus = async (id, status) => {
        if (!allowedStatuses.includes(status)) return;
        try {
            const result = await CP.put(`${CP.API.APPOINTMENTS}/${encodeURIComponent(id)}`, { status });
            CP.showMessage(result.message || "Appointment status updated.");
            await loadAppointments();
        } catch (error) { CP.handleError(error); }
    };

    const handleAppointmentAction = async (event) => {
        const button = event.target.closest?.("button[data-action]");
        if (!button) return;
        const { action, id } = button.dataset;
        if (action === "view") return openDetails(id);
        if (action === "edit" && ["administrator", "admin", "receptionist"].includes(role)) return openDetails(id, true);
        if (action === "confirm" && ["administrator", "admin", "receptionist"].includes(role)) return updateStatus(id, "confirmed");
        if (action === "complete" && ["administrator", "admin", "receptionist"].includes(role)) return updateStatus(id, "completed");
        if (action === "reschedule" && role === "patient") return openDetails(id, true);
        if (action === "status" && role === "doctor") {
            const select = [...appointmentsTable.querySelectorAll("select[data-status-for]")]
                .find((item) => item.dataset.statusFor === id);
            return select && updateStatus(id, select.value);
        }
        if (action === "cancel" && role === "patient") {
            if (!await confirmAction({ title: "Cancel Appointment", message: "Cancel this appointment?", confirmLabel: "Cancel Appointment", danger: true })) return;
            try {
                const result = await CP.put(`${CP.API.APPOINTMENTS}/${encodeURIComponent(id)}`, { status: "cancelled" });
                CP.showMessage(result.message || "Appointment cancelled.");
                await loadAppointments();
            } catch (error) { CP.handleError(error); }
        }
        if (action === "delete" && ["administrator", "admin", "receptionist", "doctor"].includes(role)) {
            if (!await confirmAction({ title: "Delete Appointment", message: `Delete appointment #${id}? This cannot be undone.`, confirmLabel: "Delete", danger: true })) return;
            try {
                const result = await CP.delete(`${CP.API.APPOINTMENTS}/${encodeURIComponent(id)}`);
                CP.showMessage(result.message || "Appointment deleted.");
                await loadAppointments();
            } catch (error) { CP.handleError(error); }
        }
    };

    bookingForm?.addEventListener("submit", saveAppointment);
    $("appointmentDoctorId")?.addEventListener("change", () => { void loadPortalSlots(); });
    $("appointmentDateInput")?.addEventListener("change", () => { void loadPortalSlots(); });
    appointmentsTable?.addEventListener("click", handleAppointmentAction);
    $("appointmentSearch")?.addEventListener("input", applyFilter);
    $("appointmentStatusFilter")?.addEventListener("change", applyFilter);
    $("refreshAppointments")?.addEventListener("click", loadAppointments);
    $("cancelAppointmentEdit")?.addEventListener("click", resetBookingForm);
    $("closeAppointmentDetails")?.addEventListener("click", () => { $("appointmentDetailPanel").hidden = true; });

    const setPublicMessage = (message, isError = false) => {
        const box = $("appointmentMessage");
        if (!box) return CP.showMessage(message, isError ? "error" : "success");
        box.hidden = !message;
        box.textContent = message || "";
        box.className = `appointment-status-box ${isError ? "is-error" : "is-success"}`;
    };

    const formatTimeDisplay = (hhmm) => {
        const [rawH, rawM] = String(hhmm || "").split(":").map((part) => Number.parseInt(part, 10));
        if (!Number.isInteger(rawH) || !Number.isInteger(rawM)) return String(hhmm || "");
        const suffix = rawH >= 12 ? "PM" : "AM";
        const h12 = rawH % 12 === 0 ? 12 : rawH % 12;
        return `${String(h12).padStart(2, "0")}:${String(rawM).padStart(2, "0")} ${suffix}`;
    };

    let publicScheduleConfig = null;
    let publicAvailableDates = [];
    let currentSelectedSlot = "";
    let postBookingCaptchaCtrl = null;
    let creatingPostBookingAccount = false;

    const clearOneTimeCredentials = () => {
        if ($("postBookingAccountEmail")) $("postBookingAccountEmail").textContent = "";
        if ($("postBookingGeneratedPassword")) $("postBookingGeneratedPassword").textContent = "";
        if ($("postBookingSentEmailTarget")) $("postBookingSentEmailTarget").textContent = "your account";
        if ($("copyPasswordStatus")) $("copyPasswordStatus").textContent = "";
    };
    let activeLoadSlotsId = 0;
    let lastBookedAppointmentId = null;

    const renderPublicSlotGrid = (slots = [], { emptyMessage = "" } = {}) => {
        const availableSlots = (Array.isArray(slots) ? slots : []).filter((slot) => slot.status === "Available");
        const slotGrid = $("appointmentSlotGrid");
        const timeSelect = $("appointmentTime");
        if (timeSelect && typeof timeSelect.replaceChildren === "function") {
            timeSelect.replaceChildren();
            addOption(timeSelect, "", "Select Time Slot");
            availableSlots.forEach((slot) => addOption(timeSelect, slot.time, `${slot.label} (Available)`));
        }

        if (!slotGrid || typeof slotGrid.replaceChildren !== "function") return;
        slotGrid.replaceChildren();

        if (!availableSlots.length) {
            const emptyDiv = document.createElement("div");
            emptyDiv.className = "slot-empty-state";
            emptyDiv.textContent = emptyMessage || "No available time slots remain for this doctor on the selected date. Please pick another date or doctor.";
            slotGrid.appendChild(emptyDiv);
            currentSelectedSlot = "";
            if (timeSelect) timeSelect.value = "";
            return;
        }

        const stillAvailable = availableSlots.some((slot) => slot.time === currentSelectedSlot);
        if (!stillAvailable) {
            currentSelectedSlot = "";
        }
        if (timeSelect) timeSelect.value = currentSelectedSlot;

        availableSlots.forEach((slot) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "slot-btn";
            btn.dataset.time = slot.time;

            if (slot.time === currentSelectedSlot) {
                btn.classList.add("is-selected");
            }

            const timeSpan = document.createElement("span");
            timeSpan.className = "slot-time";
            timeSpan.textContent = slot.label || formatTimeDisplay(slot.time);

            const stateSpan = document.createElement("span");
            stateSpan.className = "slot-state";
            stateSpan.textContent = "Available";

            btn.appendChild(timeSpan);
            btn.appendChild(stateSpan);

            btn.addEventListener("click", () => {
                currentSelectedSlot = slot.time;
                if (timeSelect) timeSelect.value = slot.time;
                [...slotGrid.querySelectorAll(".slot-btn")].forEach((node) => {
                    node.classList.toggle("is-selected", node.dataset.time === slot.time);
                });
                setPublicMessage("");
            });

            slotGrid.appendChild(btn);
        });
    };

    const refreshPublicDoctorSlots = async () => {
        const doctorId = $("appointmentDoctor")?.value?.trim() || "";
        const dateValue = $("appointmentDate")?.value?.trim() || "";
        if (!doctorId || !dateValue) {
            renderPublicSlotGrid([], { emptyMessage: "Select a doctor and appointment date to view available slots." });
            return;
        }

        const matchingDate = publicAvailableDates.find((item) => item.date === dateValue);
        if (matchingDate && matchingDate.available === false) {
            renderPublicSlotGrid([], { emptyMessage: "Selected date is a clinic closed day. Choose an open working day." });
            return;
        }

        const requestToken = ++activeLoadSlotsId;
        const slotGrid = $("appointmentSlotGrid");
        if (slotGrid && typeof slotGrid.replaceChildren === "function") {
            const loadingDiv = document.createElement("div");
            loadingDiv.className = "slot-empty-state";
            loadingDiv.textContent = "Checking live doctor availability...";
            slotGrid.replaceChildren(loadingDiv);
        }

        try {
            const baseEndpoint = CP.API.PUBLIC_APPOINTMENT_SLOTS || "/appointments/public/slots";
            const res = await CP.get(`${baseEndpoint}?doctor_id=${encodeURIComponent(doctorId)}&date=${encodeURIComponent(dateValue)}&only_available=true`);
            if (requestToken !== activeLoadSlotsId) return;
            const slots = Array.isArray(res?.availableSlots)
                ? res.availableSlots
                : (Array.isArray(res?.slots) ? res.slots : []);
            if (res?.isDayAvailable === false) {
                renderPublicSlotGrid([], { emptyMessage: "Doctor is unavailable on this date." });
            } else {
                renderPublicSlotGrid(slots);
            }
        } catch (error) {
            if (requestToken !== activeLoadSlotsId) return;
            renderPublicSlotGrid([], { emptyMessage: error?.message || "Unable to load doctor time slots." });
        }
    };

    const showBookingConfirmation = (result, submittedPayload) => {
        const formWrap = $("publicAppointmentForm");
        const panel = $("bookingConfirmationPanel");
        const detailsList = $("confirmedAppointmentDetails");
        const accountBox = $("postBookingAccountSection");
        const registerForm = $("postBookingRegisterForm");

        if (!panel || !detailsList) return;
        const appt = result?.appointment || {};
        lastBookedAppointmentId = appt.appointment_id || null;
        detailsList.replaceChildren();
        clearOneTimeCredentials();
        if ($("postBookingExistingAccountActions")) $("postBookingExistingAccountActions").hidden = true;

        const formattedDate = CP.formatDate(appt.appointment_date || submittedPayload.appointment_date);
        const savedPhone = appt.patient_phone || CP.normalizeMobile?.(submittedPayload.patient_phone) || submittedPayload.patient_phone;
        const entries = [
            ["Appointment ID", appt.appointment_id ? `APT-${appt.appointment_id} (#${appt.appointment_id})` : "Pending"],
            ["Patient ID", appt.patient_id ? `PAT-${appt.patient_id}` : "Pending"],
            ["Status", (appt.status || "scheduled").toUpperCase()],
            ["Patient Name", appt.patient_name || submittedPayload.patient_name],
            ["Mobile Number", savedPhone || "—"],
            ["Doctor", appt.doctor_name || `Doctor #${submittedPayload.doctor_id}`],
            ["Department", appt.department_name || "General Consultation"],
            ["Appointment Date", formattedDate],
            ["Time Slot", formatTimeDisplay(appt.appointment_time || submittedPayload.appointment_time)],
            ["Contact Email", appt.patient_email || submittedPayload.patient_email]
        ];
        entries.forEach(([label, value]) => {
            const dt = document.createElement("dt");
            dt.textContent = label;
            const dd = document.createElement("dd");
            dd.textContent = String(value || "—");
            detailsList.append(dt, dd);
        });

        if (formWrap) formWrap.hidden = true;
        panel.hidden = false;

        registerForm?.querySelectorAll?.("input, button").forEach((el) => { el.disabled = false; });
        if (registerForm) registerForm.hidden = true;

        if (accountBox) {
            const allowSignup = result?.canCreateAccount !== false;
            accountBox.hidden = !allowSignup;
            if (allowSignup) {
                if ($("postBookingAccountChoice")) $("postBookingAccountChoice").hidden = false;
                if ($("postBookingAccountCredentials")) $("postBookingAccountCredentials").hidden = true;
                if ($("postBookingTerms")) $("postBookingTerms").checked = false;
                if ($("postBookingAccountMessage")) $("postBookingAccountMessage").hidden = true;
                if ($("postBookingExistingAccountActions")) $("postBookingExistingAccountActions").hidden = true;

                if (registerForm) registerForm.reset();
                if ($("postBookingEmail")) $("postBookingEmail").value = appt.patient_email || submittedPayload.patient_email || "";
                postBookingCaptchaCtrl?.destroy?.();
                postBookingCaptchaCtrl = null;
            }
        }
    };

    const loadPublicBookingPage = async () => {
        if (!publicForm) return;
        const dateInput = $("appointmentDate");
        if (dateInput) dateInput.min = CP.today();

        // Pre-fill contact details ONLY when already logged in as an authenticated patient (never random names or staff profiles).
        let currentUser = CP.getUser?.();
        if (CP.getToken?.() && typeof CP.loadCurrentUser === "function") {
            try {
                currentUser = (await CP.loadCurrentUser()) || currentUser;
            } catch {
                // Keep cached user if refresh fails transiently.
            }
        }
        const currentRole = CP.normalizeRole ? CP.normalizeRole(currentUser?.role) : String(currentUser?.role || "").toLowerCase();
        if (currentUser && currentRole === "patient") {
            if ($("publicPatientName") && !$("publicPatientName").value && currentUser.full_name) {
                $("publicPatientName").value = currentUser.full_name;
            }
            if ($("publicPatientEmail") && !$("publicPatientEmail").value && currentUser.email) {
                $("publicPatientEmail").value = currentUser.email;
            }
            if ($("publicPatientPhone") && !$("publicPatientPhone").value && currentUser.phone) {
                $("publicPatientPhone").value = CP.normalizeMobile?.(currentUser.phone) || currentUser.phone;
            }
        }

        const deptSelect = $("appointmentDepartment");
        const docSelect = $("appointmentDoctor");
        let publicDepartments = [];
        let publicDoctors = [];

        const isDoctorAvailableOnSelectedDate = (doctor, selectedDate) => {
            if (!doctor) return false;
            if (doctor.is_available === false) return false;
            if (!selectedDate) return true;
            const dateMeta = publicAvailableDates.find((d) => d.date === selectedDate);
            if (dateMeta && dateMeta.available === false) return false;
            if (Array.isArray(doctor.blocked_dates) && doctor.blocked_dates.includes(selectedDate)) return false;
            if (Array.isArray(doctor.unavailable_days) && /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
                const dow = new Date(`${selectedDate}T00:00:00Z`).getUTCDay();
                if (doctor.unavailable_days.includes(dow)) return false;
            }
            return true;
        };

        const renderPublicDepartments = (selectedDate = "") => {
            if (!deptSelect) return;
            const previousDept = deptSelect.value;
            const activeDateDoctors = publicDoctors.filter((d) => isDoctorAvailableOnSelectedDate(d, selectedDate));
            const eligibleDeptIds = new Set(activeDateDoctors.map((d) => String(d.department_id ?? "")));
            const eligibleDepts = publicDepartments.filter((dept) => eligibleDeptIds.has(String(dept.department_id)));

            deptSelect.replaceChildren();
            addOption(
                deptSelect,
                "",
                eligibleDepts.length ? "Select Department" : "No departments with available doctors"
            );
            eligibleDepts.forEach((department) => addOption(
                deptSelect,
                department.department_id,
                department.department_name || `Department #${department.department_id}`
            ));
            if (previousDept && eligibleDepts.some((dept) => String(dept.department_id) === String(previousDept))) {
                deptSelect.value = previousDept;
            } else {
                deptSelect.value = "";
            }
        };

        const renderPublicDoctors = (deptId = "", selectedDate = "") => {
            if (!docSelect) return;
            const previousDoc = docSelect.value;
            docSelect.replaceChildren();
            const matching = publicDoctors.filter((d) => {
                if (!isDoctorAvailableOnSelectedDate(d, selectedDate)) return false;
                if (deptId && String(d.department_id ?? "") !== String(deptId)) return false;
                return true;
            });
            addOption(
                docSelect,
                "",
                matching.length ? "Select Doctor" : "No eligible doctors for this date/department"
            );
            matching.forEach((doctor) => {
                const label = doctor.specialization
                    ? `${doctor.full_name || `Doctor #${doctor.doctor_id}`} (${doctor.specialization})`
                    : (doctor.full_name || `Doctor #${doctor.doctor_id}`);
                addOption(docSelect, doctor.doctor_id, label);
            });
            if (previousDoc && matching.some((d) => String(d.doctor_id) === String(previousDoc))) {
                docSelect.value = previousDoc;
            } else {
                docSelect.value = "";
            }
        };

        try {
            const optionsEndpoint = CP.API.PUBLIC_APPOINTMENT_OPTIONS || "/appointments/public/options";
            const result = CP.getCached ? await CP.getCached(optionsEndpoint) : await CP.get(optionsEndpoint);
            publicDepartments = Array.isArray(result?.departments) ? result.departments : [];
            publicDoctors = Array.isArray(result?.doctors) ? result.doctors : [];
            publicScheduleConfig = result?.scheduleConfig || null;
            publicAvailableDates = Array.isArray(result?.availableDates) ? result.availableDates : [];

            if (dateInput && publicScheduleConfig) {
                if (publicScheduleConfig.minDate) dateInput.min = publicScheduleConfig.minDate;
                if (publicScheduleConfig.maxDate) dateInput.max = publicScheduleConfig.maxDate;
                const firstOpenDate = publicAvailableDates.find((d) => d.available !== false)?.date || publicScheduleConfig.minDate || CP.today();
                if (!dateInput.value || dateInput.value < dateInput.min) {
                    dateInput.value = firstOpenDate;
                }
                const horizonNote = $("dateHorizonNote");
                if (horizonNote) {
                    const minDisplay = CP.formatDate(publicScheduleConfig.minDate);
                    const maxDisplay = CP.formatDate(publicScheduleConfig.maxDate);
                    horizonNote.textContent = `Bookable from ${minDisplay} to ${maxDisplay} (${publicScheduleConfig.slotMinutes || 30}-minute slots).`;
                }
            }

            const currentDate = dateInput?.value || "";
            renderPublicDepartments(currentDate);
            renderPublicDoctors(deptSelect?.value || "", currentDate);

            deptSelect?.addEventListener("change", (e) => {
                renderPublicDoctors(e.target.value, dateInput?.value || "");
                void refreshPublicDoctorSlots();
            });

            docSelect?.addEventListener("change", (e) => {
                const chosen = publicDoctors.find((d) => String(d.doctor_id) === String(e.target.value));
                if (chosen?.department_id != null && deptSelect && !deptSelect.value) {
                    deptSelect.value = String(chosen.department_id);
                }
                void refreshPublicDoctorSlots();
            });

            dateInput?.addEventListener("change", () => {
                const nextDate = dateInput.value || "";
                renderPublicDepartments(nextDate);
                renderPublicDoctors(deptSelect?.value || "", nextDate);
                void refreshPublicDoctorSlots();
            });

            if (docSelect?.value && dateInput?.value) {
                void refreshPublicDoctorSlots();
            }
        } catch (error) {
            setPublicMessage(error?.message || "Unable to load departments and doctors right now.", true);
            if ($("dateHorizonNote")) {
                $("dateHorizonNote").textContent = "Bookable date range is currently unavailable.";
            }
        }
    };

    publicForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitting) return;

        const values = CP.getFormData(publicForm);
        const patientName = String(values.patient_name || "").trim();
        const patientEmail = String(values.patient_email || "").trim().toLowerCase();
        const rawPhone = String(values.patient_phone || "").trim();
        const normalizedPhone = CP.normalizeMobile?.(rawPhone) || rawPhone;
        const digitsOnly = rawPhone.replace(/\D/g, "");
        const chosenTime = currentSelectedSlot || String(values.appointment_time || "").trim();

        if (patientName.length < 2) {
            return setPublicMessage("Please enter your full name (at least 2 characters).", true);
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patientEmail)) {
            return setPublicMessage("Please enter a valid email address.", true);
        }
        if (!CP.normalizeMobile?.(rawPhone) || !/^\+?[0-9\s()-]{10,16}$/.test(rawPhone) || digitsOnly.length < 10 || digitsOnly.length > 15) {
            return setPublicMessage("Please enter a valid 10-digit mobile number.", true);
        }
        if (!values.department_id || !values.doctor_id || !values.appointment_date || !chosenTime) {
            return setPublicMessage("Please select a department, doctor, date, and an Available time slot.", true);
        }
        if (values.appointment_date < (publicScheduleConfig?.minDate || CP.today())) {
            return setPublicMessage("Please select today or a future appointment date.", true);
        }

        const payload = {
            patient_name: patientName,
            patient_email: patientEmail,
            patient_phone: normalizedPhone,
            ...(values.date_of_birth ? { date_of_birth: String(values.date_of_birth).trim() } : {}),
            ...(values.gender ? { gender: String(values.gender).trim() } : {}),
            ...(values.address && String(values.address).trim() ? { address: String(values.address).trim() } : {}),
            department_id: Number(values.department_id),
            doctor_id: Number(values.doctor_id),
            appointment_date: values.appointment_date,
            appointment_time: chosenTime,
            reason: String(values.reason || "").trim()
        };

        const button = publicForm.querySelector('[type="submit"]');
        try {
            submitting = true;
            CP.setLoading(button, true, "Booking...");
            const result = await CP.post(
                CP.API.PUBLIC_APPOINTMENTS || "/appointments/public",
                payload
            );
            setPublicMessage("");
            CP.showMessage(result?.message || "Appointment booked successfully.", "success");
            await refreshPublicDoctorSlots();
            showBookingConfirmation(result, payload);
        } catch (error) {
            if (error?.status === 409) {
                currentSelectedSlot = "";
                await refreshPublicDoctorSlots();
            }
            setPublicMessage(error?.message || "Unable to submit your appointment request.", true);
            CP.handleError(error);
        } finally {
            submitting = false;
            CP.setLoading(button, false);
        }
    });

    $("postBookingRegisterForm")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (creatingPostBookingAccount) return;
        const formEl = $("postBookingRegisterForm");
        const msgBox = $("postBookingAccountMessage");
        const submitBtn = $("createPostBookingAccountBtn");
        const showAccountMsg = (text, isError = false, showLoginActions = false) => {
            if (msgBox) {
                msgBox.hidden = !text;
                msgBox.textContent = text || "";
                msgBox.className = `appointment-status-box ${isError ? "is-error" : "is-success"}`;
            }
            if ($("postBookingExistingAccountActions")) {
                $("postBookingExistingAccountActions").hidden = !showLoginActions;
            }
        };

        const email = $("postBookingEmail")?.value.trim().toLowerCase() || "";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showAccountMsg("Valid email is required.", true);
        if (!lastBookedAppointmentId) return showAccountMsg("The booking reference could not be verified. Your appointment remains saved.", true);
        if (!$("postBookingTerms")?.checked) return showAccountMsg("Please agree to the Terms and Privacy Policy.", true);

        const captchaCheck = postBookingCaptchaCtrl
            ? postBookingCaptchaCtrl.getCredentials()
            : { ok: false, message: "Please complete the security verification code." };
        if (!captchaCheck.ok) return showAccountMsg(captchaCheck.message, true);

        let accountCreated = false;
        creatingPostBookingAccount = true;
        try {
            CP.setLoading(submitBtn, true, "Creating Account...");
            const createEndpoint = CP.API.PUBLIC_APPOINTMENT_CREATE_ACCOUNT || "/appointments/public/create-account";
            const requestBody = {
                appointment_id: lastBookedAppointmentId,
                email,
                captchaId: captchaCheck.captchaId,
                captchaAnswer: captchaCheck.captchaAnswer
            };
            const res = await CP.post(createEndpoint, requestBody);
            const generatedPassword = typeof res?.credentials?.password === "string" ? res.credentials.password : "";
            if (res?.accountCreated !== true || !generatedPassword) {
                throw new Error("Account credentials could not be confirmed. Your appointment remains saved.");
            }

            postBookingCaptchaCtrl?.destroy?.();
            postBookingCaptchaCtrl = null;
            if ($("postBookingAccountChoice")) $("postBookingAccountChoice").hidden = true;
            if ($("postBookingExistingAccountActions")) $("postBookingExistingAccountActions").hidden = true;
            formEl.hidden = true;
            if ($("postBookingAccountCredentials")) $("postBookingAccountCredentials").hidden = false;
            if ($("postBookingSentEmailTarget")) $("postBookingSentEmailTarget").textContent = res.credentials.email || email;
            if ($("postBookingAccountEmail")) $("postBookingAccountEmail").textContent = res.credentials.email || email;
            if ($("postBookingGeneratedPassword")) $("postBookingGeneratedPassword").textContent = generatedPassword;
            if ($("copyPasswordStatus")) $("copyPasswordStatus").textContent = "";
            formEl.querySelectorAll("input, button").forEach((node) => { node.disabled = true; });
            accountCreated = true;
        } catch (error) {
            const msg = error?.message || "Unable to create account right now. Your appointment remains saved.";
            const isExisting = error?.status === 409 || /already exists/i.test(msg);
            showAccountMsg(msg, true, isExisting);
            void postBookingCaptchaCtrl?.refresh?.("Please enter the new security characters to try again.", "expired");
        } finally {
            creatingPostBookingAccount = false;
            if (!accountCreated) CP.setLoading(submitBtn, false);
        }
    });

    $("copyPostBookingPasswordBtn")?.addEventListener("click", async () => {
        const pwd = $("postBookingGeneratedPassword")?.textContent || "";
        const statusEl = $("copyPasswordStatus");
        if (!pwd) return;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(pwd);
            } else {
                const range = document.createRange?.();
                const sel = window.getSelection?.();
                const target = $("postBookingGeneratedPassword");
                if (range && sel && target) {
                    range.selectNodeContents(target);
                    sel.removeAllRanges();
                    sel.addRange(range);
                    document.execCommand?.("copy");
                    sel.removeAllRanges();
                } else {
                    throw new Error("Clipboard unavailable");
                }
            }
            if (statusEl) statusEl.textContent = "Password copied to clipboard. Store it securely before leaving this page.";
        } catch {
            if (statusEl) statusEl.textContent = "Select and copy the password shown above before leaving this page.";
        }
    });

    $("acceptPostBookingAccountBtn")?.addEventListener("click", () => {
        const formEl = $("postBookingRegisterForm");
        if (!formEl) return;
        if ($("postBookingAccountChoice")) $("postBookingAccountChoice").hidden = true;
        formEl.hidden = false;
        if (window.CurePulseAuth?.createCaptchaController && !postBookingCaptchaCtrl) {
            postBookingCaptchaCtrl = window.CurePulseAuth.createCaptchaController({
                form: formEl,
                imageId: "postBookingCaptchaImage",
                refreshButtonId: "postBookingCaptchaRefresh",
                inputId: "postBookingCaptchaCode",
                hiddenId: "postBookingCaptchaId",
                statusId: "postBookingCaptchaStatus"
            });
        } else {
            void postBookingCaptchaCtrl?.refresh?.("Enter the characters shown above.", "");
        }
    });

    $("cancelPostBookingAccountBtn")?.addEventListener("click", () => {
        if ($("postBookingRegisterForm")) $("postBookingRegisterForm").hidden = true;
        if ($("postBookingAccountMessage")) $("postBookingAccountMessage").hidden = true;
        if ($("postBookingExistingAccountActions")) $("postBookingExistingAccountActions").hidden = true;
        if ($("postBookingAccountChoice")) $("postBookingAccountChoice").hidden = false;
    });

    $("skipAccountCreationBtn")?.addEventListener("click", () => {
        if ($("postBookingAccountSection")) $("postBookingAccountSection").hidden = true;
        CP.showMessage("Your appointment remains saved. You can create an account later anytime.", "info");
    });

    $("bookAnotherBtn")?.addEventListener("click", () => {
        clearOneTimeCredentials();
        if ($("postBookingExistingAccountActions")) $("postBookingExistingAccountActions").hidden = true;
        if ($("bookingConfirmationPanel")) $("bookingConfirmationPanel").hidden = true;
        if (publicForm) {
            publicForm.hidden = false;
            currentSelectedSlot = "";
            if ($("appointmentReason")) $("appointmentReason").value = "";
            void refreshPublicDoctorSlots();
        }
    });

    const loadScheduleConfigPanel = async (verifiedUser) => {
        const panel = $("scheduleConfigPanel");
        const formEl = $("scheduleConfigForm");
        if (!panel || !formEl) return;
        const canConfigure = ["administrator", "receptionist", "doctor"].includes(role);
        panel.hidden = !canConfigure;
        if (!canConfigure) return;

        const isAdminOrRecep = ["administrator", "receptionist"].includes(role);
        ["scheduleGlobalHorizonGroup", "scheduleGlobalSlotGroup", "scheduleGlobalStartGroup", "scheduleGlobalEndGroup"].forEach((id) => {
            if ($(id)) $(id).hidden = !isAdminOrRecep;
        });

        const docSelect = $("configDoctorId");
        const sourceDoctorSelect = $("appointmentDoctorId");
        if (docSelect && sourceDoctorSelect && typeof docSelect.replaceChildren === "function") {
            docSelect.replaceChildren();
            [...(sourceDoctorSelect.options || [])].forEach((opt) => addOption(docSelect, opt.value, opt.textContent));
            if (role === "doctor" && bookingDoctorId) {
                docSelect.value = String(bookingDoctorId);
                docSelect.disabled = true;
            }
        }

        const msgBox = $("scheduleConfigMessage");
        const showConfigMsg = (text, err = false) => {
            if (!msgBox) return;
            msgBox.textContent = text || "";
            msgBox.className = err ? "auth-feedback error" : "auth-feedback info";
        };

        const populateDoctorFields = (schedules = []) => {
            const targetDocId = docSelect?.value || bookingDoctorId || "";
            const match = schedules.find((s) => String(s.doctor_id) === String(targetDocId) && (s.day_of_week === null || s.day_of_week === undefined))
                || schedules.find((s) => String(s.doctor_id) === String(targetDocId));
            if ($("configDoctorSlotMinutes") && match?.slot_minutes) $("configDoctorSlotMinutes").value = String(match.slot_minutes);
            if ($("configDoctorStartTime") && match?.start_time) $("configDoctorStartTime").value = String(match.start_time).slice(0, 5);
            if ($("configDoctorEndTime") && match?.end_time) $("configDoctorEndTime").value = String(match.end_time).slice(0, 5);
            if ($("configDoctorAvailable")) $("configDoctorAvailable").checked = match ? match.is_available !== false : true;
            if ($("configBlockedDates")) $("configBlockedDates").value = Array.isArray(match?.blocked_dates) ? match.blocked_dates.join(", ") : "";
        };

        let cachedSchedules = [];
        try {
            const cfgRes = await CP.get(CP.API.APPOINTMENT_SCHEDULE_CONFIG || "/appointments/schedule-config");
            const cfg = cfgRes?.scheduleConfig || {};
            cachedSchedules = Array.isArray(cfgRes?.doctorSchedules) ? cfgRes.doctorSchedules : [];
            if ($("configHorizonDays") && cfg.horizonDays) $("configHorizonDays").value = String(cfg.horizonDays);
            if ($("configSlotMinutes") && cfg.slotMinutes) $("configSlotMinutes").value = String(cfg.slotMinutes);
            if ($("configStartTime") && cfg.startTime) $("configStartTime").value = String(cfg.startTime).slice(0, 5);
            if ($("configEndTime") && cfg.endTime) $("configEndTime").value = String(cfg.endTime).slice(0, 5);
            populateDoctorFields(cachedSchedules);
        } catch (error) {
            showConfigMsg(error?.message || "Could not load schedule settings.", true);
        }

        docSelect?.addEventListener("change", () => populateDoctorFields(cachedSchedules));

        formEl.addEventListener("submit", async (event) => {
            event.preventDefault();
            showConfigMsg("");
            const btn = $("saveScheduleConfigBtn");
            const payload = {};
            if (isAdminOrRecep) {
                payload.horizonDays = Number($("configHorizonDays")?.value || 14);
                payload.slotMinutes = Number($("configSlotMinutes")?.value || 30);
                payload.startTime = $("configStartTime")?.value || "09:00";
                payload.endTime = $("configEndTime")?.value || "17:00";
            }
            const docId = role === "doctor" ? (bookingDoctorId || verifiedUser?.doctor_id) : ($("configDoctorId")?.value || "");
            if (docId) {
                const blockedRaw = $("configBlockedDates")?.value || "";
                const blocked_dates = blockedRaw.split(",").map((s) => s.trim()).filter(Boolean);
                payload.doctorSchedule = {
                    doctor_id: Number(docId),
                    slot_minutes: Number($("configDoctorSlotMinutes")?.value || 30),
                    start_time: $("configDoctorStartTime")?.value || "09:00",
                    end_time: $("configDoctorEndTime")?.value || "17:00",
                    is_available: Boolean($("configDoctorAvailable")?.checked),
                    blocked_dates
                };
            }
            try {
                CP.setLoading(btn, true, "Saving...");
                const saved = await CP.put(CP.API.APPOINTMENT_SCHEDULE_CONFIG || "/appointments/schedule-config", payload);
                showConfigMsg(saved?.message || "Schedule configuration updated.", false);
                CP.showMessage(saved?.message || "Schedule configuration updated.", "success");
            } catch (error) {
                showConfigMsg(error?.message || "Unable to save schedule settings.", true);
            } finally {
                CP.setLoading(btn, false);
            }
        });
    };

    const isPublicBookingPage = typeof document !== "undefined" &&
        document.body?.dataset?.publicPage === "public-appointment";

    if (publicForm && isPublicBookingPage) {
        if (document.readyState === "loading" && typeof document.addEventListener === "function") {
            document.addEventListener("DOMContentLoaded", () => { void loadPublicBookingPage(); });
        } else {
            void loadPublicBookingPage();
        }
    }

    CP.loadPublicBookingPage = loadPublicBookingPage;

    CP.loadManagementPage = async (verifiedUser) => {
        role = CP.normalizeRole(verifiedUser?.role);
        if (!role) return;
        if ($("appointmentDateInput")) $("appointmentDateInput").min = CP.today();
        if ($("appointmentDate")) $("appointmentDate").min = CP.today();
        if (appointmentsTable) {
            await loadBookingOptions(verifiedUser);
            await loadAppointments();
            await loadScheduleConfigPanel(verifiedUser);
        }
    };
})();
