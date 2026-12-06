
const {
    getDepartmentScope,
    isDepartmentScoped,
    assertDepartmentAccess,
    assertDepartmentQueryAndBody
} = require("../middleware/departmentScope");
const {
    isValidId,
    requireBodyObject,
    normalizeIndianMobile,
    formatPhoneForStorage,
    generateSecureTempPassword
} = require("../utils/validation");
const { recordAuditLog } = require("../services/auditLogService");
const {
    emitNotification,
    resolvePatientUserId,
    resolveDoctorUserId
} = require("./notificationController");
const {
    extractCaptchaFields,
    getClientIp,
    verifyCaptchaChallenge
} = require("../services/captchaService");


// ==========================================
// HELPER 1 - GET APPOINTMENT DETAILS
// ==========================================

const getAppointmentDetails = async (req, appointment) => {

    // Fetch patient
    const { data: patient, error: patientError } =
        await req.supabase
            .from("patients")
            .select("patient_id, user_id")
            .eq("patient_id", appointment.patient_id)
            .maybeSingle();

    if (patientError) throw patientError;


    // Fetch doctor
    const { data: doctor, error: doctorError } =
        await req.supabase
            .from("doctors")
            .select("doctor_id, user_id, department_id, specialization, qualification, experience_years, consultation_fee")
            .eq("doctor_id", appointment.doctor_id)
            .maybeSingle();

    if (doctorError) throw doctorError;


    // Fetch department
    let department = null;

    if (appointment.department_id !== null) {
        const { data, error } = await req.supabase
            .from("departments")
            .select("department_id, department_name")
            .eq("department_id", appointment.department_id)
            .maybeSingle();

        if (error) throw error;

        department = data;
    }


    // Fetch linked users
    const userIds = [
        patient?.user_id,
        doctor?.user_id
    ].filter(id => id !== null && id !== undefined);

    let users = [];

    if (userIds.length > 0) {
        const { data, error } = await req.supabase
            .from("users")
            .select("user_id, full_name")
            .in("user_id", userIds);

        if (error) throw error;

        users = data || [];
    }


    // Create user lookup map
    const userMap = new Map(
        users.map(user => [
            String(user.user_id),
            user
        ])
    );

    const patientUser = patient?.user_id
        ? userMap.get(String(patient.user_id))
        : null;

    const doctorUser = doctor?.user_id
        ? userMap.get(String(doctor.user_id))
        : null;


    return {
        ...appointment,

        patient: patient ? {
            patient_id: patient.patient_id,
            full_name: patientUser?.full_name || null
        } : null,

        doctor: doctor ? {
            ...doctor,
            full_name: doctorUser?.full_name || null,
        } : null,

        department
    };
};


// ==========================================
// HELPER 2 - VALIDATE DATE
// ==========================================

const isValidDate = (date) => {
    if (typeof date !== "string") return false;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return false;
    }

    const parsedDate = new Date(`${date}T00:00:00Z`);

    return (
        !Number.isNaN(parsedDate.getTime()) &&
        parsedDate.toISOString().slice(0, 10) === date
    );
};


// ==========================================
// HELPER 3 - VALIDATE TIME
// ==========================================

const isValidTime = (time) => {
    return (
        typeof time === "string" &&
        /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)
    );
};


// ==========================================
// HELPER 4 - CHECK PATIENT
// ==========================================

const checkPatient = async (req, patientId) => {
    const { data, error } = await req.supabase
        .from("patients")
        .select("patient_id")
        .eq("patient_id", patientId)
        .maybeSingle();

    if (error) throw error;

    return data;
};


// ==========================================
// HELPER 5 - CHECK DOCTOR
// ==========================================

const checkDoctor = async (req, doctorId) => {
    const { data, error } = await req.supabase
        .from("doctors")
        .select("doctor_id, department_id")
        .eq("doctor_id", doctorId)
        .maybeSingle();

    if (error) throw error;

    return data;
};

const getCurrentDoctorId = async (req) => {
    const { data, error } = await req.supabase
        .from("doctors")
        .select("doctor_id")
        .eq("user_id", req.auth.profile.user_id)
        .maybeSingle();

    if (error) throw error;

    return data?.doctor_id ?? null;
};


// ==========================================
// HELPER 6 - CHECK DEPARTMENT
// ==========================================

const checkDepartment = async (req, departmentId) => {
    const { data, error } = await req.supabase
        .from("departments")
        .select("department_id")
        .eq("department_id", departmentId)
        .maybeSingle();

    if (error) throw error;

    return data;
};


// ==========================================
// API 22 - GET ALL APPOINTMENTS
// GET /api/appointments
// ==========================================

const getAppointments = async (req, res) => {
    try {
        const queryViolation = assertDepartmentQueryAndBody(req);
        if (queryViolation) {
            return res.status(queryViolation.status).json({
                success: false,
                message: queryViolation.message
            });
        }

        let currentDoctorId = null;

        if (req.auth.role === "doctor") {
            currentDoctorId = await getCurrentDoctorId(req);

            if (currentDoctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
        }

        // Fetch appointments
        let query = req.supabase
            .from("appointments")
            .select("*")
            .order("appointment_date", { ascending: true })
            .order("appointment_time", { ascending: true });

        if (req.auth.role === "patient") {
            query = query.eq("patient_id", req.auth.patientId);
        } else if (req.auth.role === "doctor") {
            query = query.eq("doctor_id", currentDoctorId);
        } else if (isDepartmentScoped(req)) {
            query = query.eq("department_id", getDepartmentScope(req).departmentId);
        }

        const { data: appointments, error } = await query;

        if (error) throw error;


        if (!appointments || appointments.length === 0) {
            return res.status(200).json({
                success: true,
                message: "No appointments found.",
                count: 0,
                appointments: []
            });
        }


        // Collect unique IDs
        const patientIds = [
            ...new Set(appointments.map(item => item.patient_id))
        ];

        const doctorIds = [
            ...new Set(appointments.map(item => item.doctor_id))
        ];

        const departmentIds = [
            ...new Set(
                appointments
                    .map(item => item.department_id)
                    .filter(id => id !== null)
            )
        ];


        // Fetch patients
        const { data: patients, error: patientError } =
            await req.supabase
                .from("patients")
                .select("patient_id, user_id")
                .in("patient_id", patientIds);

        if (patientError) throw patientError;


        // Fetch doctors
        const { data: doctors, error: doctorError } =
            await req.supabase
                .from("doctors")
                .select("doctor_id, user_id, department_id, specialization, qualification, experience_years, consultation_fee")
                .in("doctor_id", doctorIds);

        if (doctorError) throw doctorError;


        // Fetch departments
        let departments = [];

        if (departmentIds.length > 0) {
            const { data, error } = await req.supabase
                .from("departments")
                .select("department_id, department_name")
                .in("department_id", departmentIds);

            if (error) throw error;

            departments = data || [];
        }


        // Collect user IDs
        const userIds = [
            ...new Set([
                ...(patients || []).map(item => item.user_id),
                ...(doctors || []).map(item => item.user_id)
            ].filter(id => id !== null && id !== undefined))
        ];


        // Fetch users
        let users = [];

        if (userIds.length > 0) {
            const { data, error } = await req.supabase
                .from("users")
                .select("user_id, full_name")
                .in("user_id", userIds);

            if (error) throw error;

            users = data || [];
        }


        // Create lookup maps
        const patientMap = new Map(
            (patients || []).map(item => [
                String(item.patient_id),
                item
            ])
        );

        const doctorMap = new Map(
            (doctors || []).map(item => [
                String(item.doctor_id),
                item
            ])
        );

        const departmentMap = new Map(
            departments.map(item => [
                String(item.department_id),
                item
            ])
        );

        const userMap = new Map(
            users.map(item => [
                String(item.user_id),
                item
            ])
        );


        // Combine appointment details
        const result = appointments.map(appointment => {

            const patient = patientMap.get(
                String(appointment.patient_id)
            );

            const doctor = doctorMap.get(
                String(appointment.doctor_id)
            );

            const patientUser = patient?.user_id
                ? userMap.get(String(patient.user_id))
                : null;

            const doctorUser = doctor?.user_id
                ? userMap.get(String(doctor.user_id))
                : null;

            const department = appointment.department_id !== null
                ? departmentMap.get(
                    String(appointment.department_id)
                )
                : null;


            return {
                ...appointment,

                patient: patient ? {
                    patient_id: patient.patient_id,
                    full_name: patientUser?.full_name || null
                } : null,

                doctor: doctor ? {
                    ...doctor,
                    full_name: doctorUser?.full_name || null,
                } : null,

                department: department || null
            };
        });


        return res.status(200).json({
            success: true,
            message: "Appointments fetched successfully.",
            count: result.length,
            appointments: result
        });

    } catch (error) {
        console.error("Get appointments error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch appointments."
        });
    }
};


// ==========================================
// API 23 - GET APPOINTMENT BY ID
// GET /api/appointments/:id
// ==========================================

const getAppointmentById = async (req, res) => {
    try {

        const { id } = req.params;

        // Validate ID
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment ID."
            });
        }


        let currentDoctorId = null;

        if (req.auth.role === "doctor") {
            currentDoctorId = await getCurrentDoctorId(req);

            if (currentDoctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
        }

        // Fetch appointment
        let query = req.supabase
            .from("appointments")
            .select("*")
            .eq("appointment_id", id);

        if (req.auth.role === "patient") {
            query = query.eq("patient_id", req.auth.patientId);
        } else if (req.auth.role === "doctor") {
            query = query.eq("doctor_id", currentDoctorId);
        }

        const { data: appointment, error } = await query.maybeSingle();

        if (error) throw error;


        if (!appointment) {
            return res.status(404).json({
                success: false,
                message: "Appointment not found."
            });
        }

        if (isDepartmentScoped(req)) {
            const denied = appointment.department_id == null
                ? { status: 403, message: "You are not authorized for this department." }
                : assertDepartmentAccess(req, appointment.department_id);
            if (denied) {
                return res.status(denied.status).json({
                    success: false,
                    message: denied.message
                });
            }
        }


        // Fetch related details
        const result = await getAppointmentDetails(
            req,
            appointment
        );


        return res.status(200).json({
            success: true,
            message: "Appointment fetched successfully.",
            appointment: result
        });

    } catch (error) {
        console.error("Get appointment by ID error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch appointment."
        });
    }
};


// ==========================================
// API 24 - CREATE APPOINTMENT
// POST /api/appointments
// ==========================================

const createAppointment = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            patient_id: requestedPatientId,
            doctor_id,
            department_id,
            appointment_date,
            appointment_time,
            reason
        } = body;

        const patient_id = req.auth.role === "patient"
            ? req.auth.patientId
            : requestedPatientId;

        // Validate required fields
        if (
            patient_id === undefined ||
            patient_id === null ||
            !isValidId(patient_id) ||
            doctor_id === undefined ||
            doctor_id === null ||
            !isValidId(doctor_id) ||
            !appointment_date ||
            !appointment_time
        ) {
            return res.status(400).json({
                success: false,
                message: "Valid patient ID, doctor ID, appointment date and appointment time are required."
            });
        }


        // Validate department ID
        if (
            department_id !== undefined &&
            department_id !== null &&
            !isValidId(department_id)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid department ID."
            });
        }


        // Validate date
        if (!isValidDate(appointment_date)) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment date. Use YYYY-MM-DD."
            });
        }


        // Validate time
        if (!isValidTime(appointment_time)) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment time. Use HH:MM or HH:MM:SS."
            });
        }


        // Validate reason
        if (
            reason !== undefined &&
            reason !== null &&
            typeof reason !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Reason must be a string."
            });
        }


        // Check patient
        const patient = await checkPatient(req, patient_id);

        if (!patient) {
            return res.status(404).json({
                success: false,
                message: "Patient not found."
            });
        }


        // Check doctor
        const doctor = await checkDoctor(req, doctor_id);

        if (!doctor) {
            return res.status(404).json({
                success: false,
                message: "Doctor not found."
            });
        }

        if (req.auth.role === "doctor") {
            const currentDoctorId = await getCurrentDoctorId(req);

            if (String(currentDoctorId) !== String(doctor_id)) {
                return res.status(403).json({
                    success: false,
                    message: "Doctors may only book appointments for themselves."
                });
            }
        }


        // Check department if provided
        if (department_id !== undefined && department_id !== null) {

            const department = await checkDepartment(
                req,
                department_id
            );

            if (!department) {
                return res.status(404).json({
                    success: false,
                    message: "Department not found."
                });
            }


            // Check doctor department
            if (
                doctor.department_id !== null &&
                String(doctor.department_id) !== String(department_id)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Department does not match the selected doctor."
                });
            }
        }


        // Prevent overlapping appointments for the same doctor. Appointments are
        // point-in-time (no duration field), so an overlap is the same doctor,
        // same date and same time (compared at HH:MM precision to tolerate
        // "HH:MM" vs "HH:MM:SS" storage). Only active statuses block a slot.
        //
        // Concurrency limitation: this is a read-then-insert check without a
        // database unique constraint, transaction or row lock. Two simultaneous
        // requests can both pass this check and create overlapping rows. A
        // database-level exclusion/unique constraint or serializable transaction
        // is required to fully guarantee conflict-free booking; that change is
        // out of scope here because it requires schema/permission changes.
        const normalizeTime = (value) => {
            const parts = String(value || "").split(":");
            const hours = String(parts[0] || "").padStart(2, "0");
            const minutes = String(parts[1] || "00").padStart(2, "0");
            return `${hours}:${minutes}`;
        };

        const { data: sameDayAppointments, error: conflictError } =
            await req.supabase
                .from("appointments")
                .select("appointment_id, appointment_time")
                .eq("doctor_id", doctor_id)
                .eq("appointment_date", appointment_date)
                .in("status", ["scheduled", "confirmed"]);

        if (conflictError) {
            console.error("Appointment conflict check error:", conflictError);

            return res.status(500).json({
                success: false,
                message: "Unable to verify appointment availability."
            });
        }

        const targetTime = normalizeTime(appointment_time);
        const hasConflict = (sameDayAppointments || []).some(
            (appointment) =>
                normalizeTime(appointment.appointment_time) === targetTime
        );

        if (hasConflict) {
            return res.status(409).json({
                success: false,
                message: "The selected doctor already has an appointment at this time."
            });
        }


        // Prepare appointment data (inherit doctor's department when omitted so
        // department-head scoping includes bookings for department doctors)
        const appointmentData = {
            patient_id,
            doctor_id,
            department_id: department_id ?? doctor.department_id ?? null,
            appointment_date,
            appointment_time,
            reason: reason?.trim() || null,
            status: "scheduled"
        };


        // Insert appointment
        const { data: appointment, error: insertError } =
            await req.supabase
                .from("appointments")
                .insert([appointmentData])
                .select("*")
                .single();

        if (insertError) {
            if (insertError.code === "23505") {
                return res.status(409).json({
                    success: false,
                    message: "The selected doctor already has an appointment at this time."
                });
            }
            throw insertError;
        }

        const [patientUserId, doctorUserId] = await Promise.all([
            resolvePatientUserId(appointment.patient_id),
            resolveDoctorUserId(appointment.doctor_id)
        ]);
        const apptTag = `APT-${appointment.appointment_id}`;
        await Promise.all([
            patientUserId != null
                ? emitNotification({
                    userId: patientUserId,
                    title: "Appointment Booked",
                    message: `Your appointment ${apptTag} is scheduled for ${appointment.appointment_date} at ${appointment.appointment_time}.`,
                    type: "appointment"
                })
                : Promise.resolve(false),
            doctorUserId != null
                ? emitNotification({
                    userId: doctorUserId,
                    title: "New Appointment Scheduled",
                    message: `Appointment ${apptTag} with Patient #PAT-${appointment.patient_id} is scheduled for ${appointment.appointment_date} at ${appointment.appointment_time}.`,
                    type: "appointment"
                })
                : Promise.resolve(false)
        ]);

        return res.status(201).json({
            success: true,
            message: "Appointment created successfully.",
            appointment
        });

    } catch (error) {
        console.error("Create appointment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to create appointment."
        });
    }
};


// ==========================================
// API 25 - UPDATE APPOINTMENT
// PUT /api/appointments/:id
// ==========================================

const updateAppointment = async (req, res) => {
    try {

        const { id } = req.params;

        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            patient_id,
            doctor_id,
            department_id,
            appointment_date,
            appointment_time,
            reason,
            status
        } = body;


        // Validate appointment ID
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment ID."
            });
        }


        // Check appointment exists
        let currentDoctorId = null;

        if (req.auth.role === "doctor") {
            currentDoctorId = await getCurrentDoctorId(req);

            if (currentDoctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
        }

        let existingAppointmentQuery = req.supabase
            .from("appointments")
            .select("*")
            .eq("appointment_id", id);

        if (req.auth.role === "patient") {
            existingAppointmentQuery = existingAppointmentQuery.eq(
                "patient_id",
                req.auth.patientId
            );
        } else if (req.auth.role === "doctor") {
            existingAppointmentQuery = existingAppointmentQuery.eq(
                "doctor_id",
                currentDoctorId
            );
        }

        const { data: existingAppointment, error: fetchError } =
            await existingAppointmentQuery.maybeSingle();

        if (fetchError) throw fetchError;

        if (!existingAppointment) {
            return res.status(404).json({
                success: false,
                message: "Appointment not found."
            });
        }


        // Check update fields
        const allowedFields = [
            "patient_id",
            "doctor_id",
            "department_id",
            "appointment_date",
            "appointment_time",
            "reason",
            "status"
        ];

        const hasUpdate = allowedFields.some(field =>
            Object.prototype.hasOwnProperty.call(req.body, field)
        );

        if (!hasUpdate) {
            return res.status(400).json({
                success: false,
                message: "Provide at least one field to update."
            });
        }

        if (req.auth.role === "patient") {
            const requestedFields = Object.keys(req.body);

            if (
                requestedFields.some(field => field !== "status") ||
                typeof status !== "string" ||
                status.trim().toLowerCase() !== "cancelled"
            ) {
                return res.status(403).json({
                    success: false,
                    message: "Patients may only cancel their own appointments."
                });
            }

            if (
                ["completed", "cancelled", "no_show"].includes(
                    String(existingAppointment.status || "").toLowerCase()
                )
            ) {
                return res.status(409).json({
                    success: false,
                    message: "This appointment can no longer be cancelled."
                });
            }

            const { data: cancelledAppointment, error: cancelError } =
                await req.supabase
                    .from("appointments")
                    .update({ status: "cancelled" })
                    .eq("appointment_id", id)
                    .eq("patient_id", req.auth.patientId)
                    .select("*")
                    .maybeSingle();

            if (cancelError) throw cancelError;

            if (!cancelledAppointment) {
                return res.status(404).json({
                    success: false,
                    message: "Appointment not found."
                });
            }

            const cancelDoctorUserId = await resolveDoctorUserId(cancelledAppointment.doctor_id);
            const cancelTag = `APT-${cancelledAppointment.appointment_id}`;
            await Promise.all([
                req.auth?.profile?.user_id != null
                    ? emitNotification({
                        userId: req.auth.profile.user_id,
                        title: "Appointment Cancelled",
                        message: `Your appointment ${cancelTag} on ${cancelledAppointment.appointment_date} at ${cancelledAppointment.appointment_time} has been cancelled.`,
                        type: "appointment"
                    })
                    : Promise.resolve(false),
                cancelDoctorUserId != null
                    ? emitNotification({
                        userId: cancelDoctorUserId,
                        title: "Appointment Cancelled by Patient",
                        message: `Appointment ${cancelTag} for ${cancelledAppointment.appointment_date} at ${cancelledAppointment.appointment_time} was cancelled by the patient.`,
                        type: "appointment"
                    })
                    : Promise.resolve(false)
            ]);

            return res.status(200).json({
                success: true,
                message: "Appointment cancelled successfully.",
                appointment: cancelledAppointment
            });
        }

        if (
            req.auth.role === "doctor" &&
            Object.keys(req.body).some(field => field !== "status")
        ) {
            return res.status(403).json({
                success: false,
                message: "Doctors may only update the status of their own appointments."
            });
        }

        // Validate patient
        if (patient_id !== undefined) {

            if (!isValidId(patient_id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid patient ID."
                });
            }

            const patient = await checkPatient(req, patient_id);

            if (!patient) {
                return res.status(404).json({
                    success: false,
                    message: "Patient not found."
                });
            }
        }


        // Determine doctor ID
        const selectedDoctorId = doctor_id !== undefined
            ? doctor_id
            : existingAppointment.doctor_id;

        if (!isValidId(selectedDoctorId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid doctor ID."
            });
        }


        // Validate doctor
        const doctor = await checkDoctor(
            req,
            selectedDoctorId
        );

        if (!doctor) {
            return res.status(404).json({
                success: false,
                message: "Doctor not found."
            });
        }


        // Determine department
        let finalDepartmentId =
            department_id !== undefined
                ? department_id
                : existingAppointment.department_id;


        // If doctor changes, use the new doctor's department
        if (
            doctor_id !== undefined &&
            department_id === undefined
        ) {
            finalDepartmentId = doctor.department_id ?? null;
        }


        // Validate department
        if (finalDepartmentId !== null) {

            if (!isValidId(finalDepartmentId)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid department ID."
                });
            }

            const department = await checkDepartment(
                req,
                finalDepartmentId
            );

            if (!department) {
                return res.status(404).json({
                    success: false,
                    message: "Department not found."
                });
            }


            // Ensure department matches doctor
            if (
                doctor.department_id !== null &&
                String(doctor.department_id) !== String(finalDepartmentId)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Department does not match the selected doctor."
                });
            }
        }


        // Validate appointment date
        if (
            appointment_date !== undefined &&
            !isValidDate(appointment_date)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment date. Use YYYY-MM-DD."
            });
        }


        // Validate appointment time
        if (
            appointment_time !== undefined &&
            !isValidTime(appointment_time)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment time. Use HH:MM or HH:MM:SS."
            });
        }


        // Validate reason
        if (
            reason !== undefined &&
            reason !== null &&
            typeof reason !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Reason must be a string."
            });
        }


        // Validate status
        const allowedStatuses = [
            "scheduled",
            "confirmed",
            "completed",
            "cancelled",
            "no_show"
        ];

        if (
            status !== undefined &&
            (
                typeof status !== "string" ||
                !allowedStatuses.includes(status.trim().toLowerCase())
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment status."
            });
        }


        // Prepare update data
        const updateData = {};

        if (patient_id !== undefined) {
            updateData.patient_id = patient_id;
        }

        if (doctor_id !== undefined) {
            updateData.doctor_id = doctor_id;
        }

        if (
            department_id !== undefined ||
            doctor_id !== undefined
        ) {
            updateData.department_id = finalDepartmentId;
        }

        if (appointment_date !== undefined) {
            updateData.appointment_date = appointment_date;
        }

        if (appointment_time !== undefined) {
            updateData.appointment_time = appointment_time;
        }

        if (reason !== undefined) {
            updateData.reason = reason === null
                ? null
                : reason.trim() || null;
        }

        if (status !== undefined) {
            updateData.status = status.trim().toLowerCase();
        }

        const nextDoctorId = updateData.doctor_id ?? existingAppointment.doctor_id;
        const nextDate = updateData.appointment_date ?? existingAppointment.appointment_date;
        const nextTime = updateData.appointment_time ?? existingAppointment.appointment_time;
        const nextStatus = updateData.status ?? existingAppointment.status;

        if (
            ["scheduled", "confirmed"].includes(String(nextStatus || "").toLowerCase()) &&
            (doctor_id !== undefined || appointment_date !== undefined || appointment_time !== undefined)
        ) {
            const normalizeTime = (value) => {
                const parts = String(value || "").split(":");
                return `${String(parts[0] || "").padStart(2, "0")}:${String(parts[1] || "00").padStart(2, "0")}`;
            };

            const { data: sameDayAppointments, error: conflictError } =
                await req.supabase
                    .from("appointments")
                    .select("appointment_id, appointment_time")
                    .eq("doctor_id", nextDoctorId)
                    .eq("appointment_date", nextDate)
                    .in("status", ["scheduled", "confirmed"]);

            if (conflictError) {
                console.error("Update appointment conflict check error:", conflictError);
                return res.status(500).json({
                    success: false,
                    message: "Unable to verify appointment availability."
                });
            }

            const targetTime = normalizeTime(nextTime);
            const hasConflict = (sameDayAppointments || []).some(
                (item) =>
                    String(item.appointment_id) !== String(id) &&
                    normalizeTime(item.appointment_time) === targetTime
            );

            if (hasConflict) {
                return res.status(409).json({
                    success: false,
                    message: "The selected doctor already has an appointment at this time."
                });
            }
        }


        // Update appointment
        let updateQuery = req.supabase
            .from("appointments")
            .update(updateData)
            .eq("appointment_id", id);

        if (req.auth.role === "doctor") {
            updateQuery = updateQuery.eq("doctor_id", currentDoctorId);
        }

        const { data: updatedAppointment, error: updateError } =
            await updateQuery.select("*").single();

        if (updateError) throw updateError;


        // Fetch updated details
        const result = await getAppointmentDetails(
            req,
            updatedAppointment
        );

        const prevStatus = String(existingAppointment.status || "").toLowerCase();
        const updatedStatus = String(updatedAppointment.status || "").toLowerCase();
        const dateChanged = String(updatedAppointment.appointment_date || "") !== String(existingAppointment.appointment_date || "");
        const timeChanged = String(updatedAppointment.appointment_time || "").slice(0, 5) !== String(existingAppointment.appointment_time || "").slice(0, 5);
        const doctorChanged = String(updatedAppointment.doctor_id) !== String(existingAppointment.doctor_id);
        const isCancelled = updatedStatus === "cancelled" && prevStatus !== "cancelled";
        const isRescheduled = !isCancelled && (dateChanged || timeChanged || doctorChanged);

        if (isCancelled || isRescheduled || (updatedStatus === "confirmed" && prevStatus !== "confirmed")) {
            const [patientUserId, doctorUserId, prevDoctorUserId] = await Promise.all([
                resolvePatientUserId(updatedAppointment.patient_id),
                resolveDoctorUserId(updatedAppointment.doctor_id),
                doctorChanged ? resolveDoctorUserId(existingAppointment.doctor_id) : Promise.resolve(null)
            ]);
            const apptTag = `APT-${updatedAppointment.appointment_id}`;
            if (isCancelled) {
                await Promise.all([
                    patientUserId != null
                        ? emitNotification({
                            userId: patientUserId,
                            title: "Appointment Cancelled",
                            message: `Appointment ${apptTag} scheduled for ${updatedAppointment.appointment_date} at ${updatedAppointment.appointment_time} has been cancelled.`,
                            type: "appointment"
                        })
                        : Promise.resolve(false),
                    doctorUserId != null
                        ? emitNotification({
                            userId: doctorUserId,
                            title: "Appointment Cancelled",
                            message: `Appointment ${apptTag} (Patient #PAT-${updatedAppointment.patient_id}) for ${updatedAppointment.appointment_date} at ${updatedAppointment.appointment_time} was cancelled.`,
                            type: "appointment"
                        })
                        : Promise.resolve(false)
                ]);
            } else if (isRescheduled) {
                const jobs = [];
                if (patientUserId != null) {
                    jobs.push(emitNotification({
                        userId: patientUserId,
                        title: "Appointment Rescheduled",
                        message: `Appointment ${apptTag} has been rescheduled to ${updatedAppointment.appointment_date} at ${updatedAppointment.appointment_time}.`,
                        type: "appointment"
                    }));
                }
                if (doctorUserId != null) {
                    jobs.push(emitNotification({
                        userId: doctorUserId,
                        title: doctorChanged ? "New Appointment Assigned" : "Appointment Rescheduled",
                        message: `Appointment ${apptTag} with Patient #PAT-${updatedAppointment.patient_id} is scheduled for ${updatedAppointment.appointment_date} at ${updatedAppointment.appointment_time}.`,
                        type: "appointment"
                    }));
                }
                if (doctorChanged && prevDoctorUserId != null && prevDoctorUserId !== doctorUserId) {
                    jobs.push(emitNotification({
                        userId: prevDoctorUserId,
                        title: "Appointment Reassigned",
                        message: `Appointment ${apptTag} (${existingAppointment.appointment_date} ${existingAppointment.appointment_time}) was reassigned to another doctor.`,
                        type: "appointment"
                    }));
                }
                await Promise.all(jobs);
            } else if (patientUserId != null) {
                await emitNotification({
                    userId: patientUserId,
                    title: "Appointment Confirmed",
                    message: `Appointment ${apptTag} on ${updatedAppointment.appointment_date} at ${updatedAppointment.appointment_time} is now confirmed.`,
                    type: "appointment"
                });
            }
        }

        return res.status(200).json({
            success: true,
            message: "Appointment updated successfully.",
            appointment: result
        });

    } catch (error) {
        console.error("Update appointment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update appointment."
        });
    }
};


// ==========================================
// API 26 - DELETE APPOINTMENT
// DELETE /api/appointments/:id
// ==========================================

const deleteAppointment = async (req, res) => {
    try {

        const { id } = req.params;


        // Validate appointment ID
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment ID."
            });
        }


        let currentDoctorId = null;

        if (req.auth.role === "doctor") {
            currentDoctorId = await getCurrentDoctorId(req);

            if (currentDoctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
        }

        // Check appointment exists
        let existingAppointmentQuery = req.supabase
            .from("appointments")
            .select("appointment_id")
            .eq("appointment_id", id);

        if (req.auth.role === "doctor") {
            existingAppointmentQuery = existingAppointmentQuery.eq(
                "doctor_id",
                currentDoctorId
            );
        }

        const { data: existingAppointment, error: fetchError } =
            await existingAppointmentQuery.maybeSingle();

        if (fetchError) throw fetchError;

        if (!existingAppointment) {
            return res.status(404).json({
                success: false,
                message: "Appointment not found."
            });
        }


        // Delete appointment
        let deleteQuery = req.supabase
            .from("appointments")
            .delete()
            .eq("appointment_id", id);

        if (req.auth.role === "doctor") {
            deleteQuery = deleteQuery.eq("doctor_id", currentDoctorId);
        }

        const { data: deletedAppointment, error: deleteError } =
            await deleteQuery.select("appointment_id").maybeSingle();

        if (deleteError) throw deleteError;

        if (!deletedAppointment) {
            return res.status(404).json({
                success: false,
                message: "Appointment could not be deleted."
            });
        }


        return res.status(200).json({
            success: true,
            message: "Appointment deleted successfully.",
            appointment_id: deletedAppointment.appointment_id
        });

    } catch (error) {
        console.error("Delete appointment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete appointment."
        });
    }
};


// ==========================================
// PUBLIC APPOINTMENT BOOKING (NO LOGIN REQUIRED)
// ==========================================

const getTodayUtcIso = () => new Date().toISOString().slice(0, 10);

const DEFAULT_SCHEDULE_CONFIG = Object.freeze({
    slotMinutes: 30,
    horizonDays: 14,
    startTime: "09:00",
    endTime: "17:00",
    breakStart: "13:00",
    breakEnd: "14:00",
    workingDays: [1, 2, 3, 4, 5, 6],
    timezone: "Asia/Kolkata"
});

const parseTimeToMinutes = (value) => {
    if (typeof value !== "string" || !/^\d{1,2}:\d{2}(:\d{2})?$/.test(value.trim())) {
        return null;
    }
    const [hours, minutes] = value.trim().split(":").map((part) => Number.parseInt(part, 10));
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return hours * 60 + minutes;
};

const minutesToHhMm = (totalMinutes) => {
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
};

const formatSlotLabel = (hhmm) => {
    const [rawH, rawM] = String(hhmm).split(":").map((v) => Number.parseInt(v, 10));
    if (!Number.isInteger(rawH) || !Number.isInteger(rawM)) return String(hhmm);
    const suffix = rawH >= 12 ? "PM" : "AM";
    const h12 = rawH % 12 === 0 ? 12 : rawH % 12;
    return `${String(h12).padStart(2, "0")}:${String(rawM).padStart(2, "0")} ${suffix}`;
};

const getNowInTimeZone = (timeZone = DEFAULT_SCHEDULE_CONFIG.timezone) => {
    const now = new Date();
    const fallback = {
        todayIso: now.toISOString().slice(0, 10),
        currentMinutes: now.getUTCHours() * 60 + now.getUTCMinutes()
    };

    try {
        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false
        }).formatToParts(now);

        const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]));
        const year = lookup.year;
        const month = lookup.month;
        const day = lookup.day;
        const rawHour = Number.parseInt(lookup.hour, 10);
        const minute = Number.parseInt(lookup.minute, 10);
        if (!year || !month || !day || !Number.isInteger(rawHour) || !Number.isInteger(minute)) {
            return fallback;
        }
        const normalizedHour = rawHour === 24 ? 0 : rawHour;
        return {
            todayIso: `${year}-${month}-${day}`,
            currentMinutes: normalizedHour * 60 + minute
        };
    } catch {
        return fallback;
    }
};

const addDaysIso = (baseIso, offsetDays) => {
    const dt = new Date(`${baseIso}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + offsetDays);
    return dt.toISOString().slice(0, 10);
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const formatDateFriendlyLabel = (dateIso, isToday = false) => {
    const dt = new Date(`${dateIso}T00:00:00Z`);
    const dayName = DAY_NAMES[dt.getUTCDay()];
    const monthName = MONTH_NAMES[dt.getUTCMonth()];
    const dayNum = dt.getUTCDate();
    return isToday ? `Today (${dayName}, ${monthName} ${dayNum})` : `${dayName}, ${monthName} ${dayNum}`;
};

const PUBLIC_CONFIG_CACHE_TTL_MS = 60 * 1000;
const PUBLIC_CATALOG_CACHE_TTL_MS = 60 * 1000;
const MISSING_TABLE_RETRY_MS = 5 * 60 * 1000;

let cachedGlobalConfigEntry = null;
let cachedCatalogEntry = null;
let inFlightCatalogPromise = null;
let doctorSchedulesMissingUntil = 0;

const invalidatePublicBookingCache = () => {
    cachedGlobalConfigEntry = null;
    cachedCatalogEntry = null;
    inFlightCatalogPromise = null;
};

const canCacheWithClient = (client) => Boolean(client && typeof client.supabaseUrl === "string" && client.supabaseUrl);

const isMissingTableError = (err) => {
    const code = String(err?.code || "").trim();
    return code === "42P01" || code === "PGRST205";
};

const loadGlobalScheduleConfig = async (client, { bypassCache = false } = {}) => {
    const useCache = !bypassCache && canCacheWithClient(client);
    if (useCache && cachedGlobalConfigEntry && cachedGlobalConfigEntry.expiresAt > Date.now()) {
        return {
            ...cachedGlobalConfigEntry.value,
            workingDays: [...cachedGlobalConfigEntry.value.workingDays]
        };
    }

    const config = {
        slotMinutes: DEFAULT_SCHEDULE_CONFIG.slotMinutes,
        horizonDays: DEFAULT_SCHEDULE_CONFIG.horizonDays,
        startTime: DEFAULT_SCHEDULE_CONFIG.startTime,
        endTime: DEFAULT_SCHEDULE_CONFIG.endTime,
        breakStart: DEFAULT_SCHEDULE_CONFIG.breakStart,
        breakEnd: DEFAULT_SCHEDULE_CONFIG.breakEnd,
        workingDays: [...DEFAULT_SCHEDULE_CONFIG.workingDays],
        timezone: DEFAULT_SCHEDULE_CONFIG.timezone
    };

    try {
        const res = await client
            .from("hospital_settings")
            .select("setting_key, setting_value")
            .in("setting_key", [
                "appointment_slot_minutes",
                "appointment_booking_horizon_days",
                "appointment_working_hours",
                "timezone"
            ]);

        const rows = Array.isArray(res?.data) ? res.data : [];
        for (const row of rows) {
            const val = row?.setting_value;
            if (!val || typeof val !== "object") continue;

            if (row.setting_key === "appointment_slot_minutes") {
                const candidate = Number.parseInt(val.minutes ?? val.slotMinutes ?? val.value, 10);
                if (Number.isInteger(candidate) && candidate >= 10 && candidate <= 120) {
                    config.slotMinutes = candidate;
                }
            } else if (row.setting_key === "appointment_booking_horizon_days") {
                const days = Number.parseInt(val.days ?? val.horizonDays ?? val.value, 10);
                if (Number.isInteger(days) && days >= 1 && days <= 90) {
                    config.horizonDays = days;
                }
            } else if (row.setting_key === "appointment_working_hours") {
                if (parseTimeToMinutes(val.startTime) !== null) config.startTime = minutesToHhMm(parseTimeToMinutes(val.startTime));
                if (parseTimeToMinutes(val.endTime) !== null) config.endTime = minutesToHhMm(parseTimeToMinutes(val.endTime));
                if (val.breakStart === null || val.breakStart === "") {
                    config.breakStart = null;
                } else if (parseTimeToMinutes(val.breakStart) !== null) {
                    config.breakStart = minutesToHhMm(parseTimeToMinutes(val.breakStart));
                }
                if (val.breakEnd === null || val.breakEnd === "") {
                    config.breakEnd = null;
                } else if (parseTimeToMinutes(val.breakEnd) !== null) {
                    config.breakEnd = minutesToHhMm(parseTimeToMinutes(val.breakEnd));
                }
                if (Array.isArray(val.workingDays) && val.workingDays.length > 0) {
                    const cleanDays = [...new Set(val.workingDays.map((d) => Number.parseInt(d, 10)).filter((d) => d >= 0 && d <= 6))];
                    if (cleanDays.length > 0) config.workingDays = cleanDays;
                }
            } else if (row.setting_key === "timezone" && typeof val.timezone === "string" && val.timezone.trim()) {
                config.timezone = val.timezone.trim();
            }
        }
    } catch {
        // Fallback to hospital default schedule if hospital_settings has not been populated or queried cleanly.
    }

    if (useCache) {
        cachedGlobalConfigEntry = {
            value: { ...config, workingDays: [...config.workingDays] },
            expiresAt: Date.now() + PUBLIC_CONFIG_CACHE_TTL_MS
        };
    }

    return config;
};

const mergeDoctorScheduleRows = (doctorId, dayOfWeek, rows, globalConfig) => {
    const merged = {
        doctor_id: Number(doctorId),
        isAvailable: true,
        startTime: globalConfig.startTime,
        endTime: globalConfig.endTime,
        breakStart: globalConfig.breakStart,
        breakEnd: globalConfig.breakEnd,
        slotMinutes: globalConfig.slotMinutes,
        workingDays: [...globalConfig.workingDays],
        blockedDates: []
    };

    if (!Array.isArray(rows) || rows.length === 0) {
        return merged;
    }

    const defaultRow = rows.find((row) => row.day_of_week === null || row.day_of_week === undefined);
    const weekdayRow = rows.find((row) => Number(row.day_of_week) === Number(dayOfWeek));
    const activeRow = weekdayRow || defaultRow;

    if (!activeRow) return merged;

    merged.isAvailable = activeRow.is_available !== false;
    if (parseTimeToMinutes(activeRow.start_time) !== null) {
        merged.startTime = minutesToHhMm(parseTimeToMinutes(activeRow.start_time));
    }
    if (parseTimeToMinutes(activeRow.end_time) !== null) {
        merged.endTime = minutesToHhMm(parseTimeToMinutes(activeRow.end_time));
    }
    merged.breakStart = parseTimeToMinutes(activeRow.break_start) !== null
        ? minutesToHhMm(parseTimeToMinutes(activeRow.break_start))
        : null;
    merged.breakEnd = parseTimeToMinutes(activeRow.break_end) !== null
        ? minutesToHhMm(parseTimeToMinutes(activeRow.break_end))
        : null;

    const docSlotMin = Number.parseInt(activeRow.slot_minutes, 10);
    if (Number.isInteger(docSlotMin) && docSlotMin >= 10 && docSlotMin <= 120) {
        merged.slotMinutes = docSlotMin;
    }

    const blocked = new Set();
    for (const r of [defaultRow, weekdayRow].filter(Boolean)) {
        if (Array.isArray(r.blocked_dates)) {
            r.blocked_dates.forEach((d) => {
                if (typeof d === "string" && isValidDate(d)) blocked.add(d);
            });
        }
    }
    merged.blockedDates = [...blocked];
    return merged;
};

const fetchDoctorScheduleRows = async (client, doctorId) => {
    if (canCacheWithClient(client) && doctorSchedulesMissingUntil > Date.now()) {
        return [];
    }
    try {
        const res = await client
            .from("doctor_schedules")
            .select("doctor_id, day_of_week, is_available, start_time, end_time, break_start, break_end, slot_minutes, blocked_dates")
            .eq("doctor_id", Number(doctorId));

        if (res?.error) {
            if (canCacheWithClient(client) && isMissingTableError(res.error)) {
                doctorSchedulesMissingUntil = Date.now() + MISSING_TABLE_RETRY_MS;
            }
            return [];
        }
        return Array.isArray(res?.data) ? res.data : [];
    } catch {
        return [];
    }
};

const loadDoctorEffectiveSchedule = async (client, doctorId, dayOfWeek, globalConfig) => {
    const rows = await fetchDoctorScheduleRows(client, doctorId);
    return mergeDoctorScheduleRows(doctorId, dayOfWeek, rows, globalConfig);
};

const generateSlotsForDate = ({ date, schedule, todayIso, currentMinutes, bookedTimesSet }) => {
    const startMin = parseTimeToMinutes(schedule.startTime) ?? 540;
    const endMin = parseTimeToMinutes(schedule.endTime) ?? 1020;
    const breakStartMin = parseTimeToMinutes(schedule.breakStart);
    const breakEndMin = parseTimeToMinutes(schedule.breakEnd);
    const slotMinutes = Number.isInteger(schedule.slotMinutes) && schedule.slotMinutes >= 10 ? schedule.slotMinutes : 30;
    const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();
    const isWorkingDay = schedule.workingDays.includes(dayOfWeek);
    const isBlockedDate = Array.isArray(schedule.blockedDates) && schedule.blockedDates.includes(date);
    const isDayUnavailable = !schedule.isAvailable || !isWorkingDay || isBlockedDate || date < todayIso;

    const slots = [];
    for (let cursor = startMin; cursor + slotMinutes <= endMin; cursor += slotMinutes) {
        if (
            breakStartMin !== null &&
            breakEndMin !== null &&
            breakStartMin < breakEndMin &&
            cursor >= breakStartMin &&
            cursor < breakEndMin
        ) {
            continue;
        }

        const time = minutesToHhMm(cursor);
        let status = "Available";
        if (isDayUnavailable || (date === todayIso && cursor <= currentMinutes)) {
            status = "Unavailable";
        } else if (bookedTimesSet.has(time)) {
            status = "Booked";
        }

        slots.push({
            time,
            label: formatSlotLabel(time),
            status
        });
    }

    return {
        isDayAvailable: !isDayUnavailable,
        slots
    };
};

const buildUpcomingDates = ({ todayIso, horizonDays, workingDays }) => {
    const daysCount = Math.min(Math.max(Number(horizonDays) || 14, 1), 90);
    const dates = [];
    for (let offset = 0; offset < daysCount; offset += 1) {
        const date = addDaysIso(todayIso, offset);
        const dt = new Date(`${date}T00:00:00Z`);
        const dayOfWeek = dt.getUTCDay();
        const available = workingDays.includes(dayOfWeek);
        dates.push({
            date,
            dayOfWeek,
            dayName: DAY_NAMES[dayOfWeek],
            label: formatDateFriendlyLabel(date, offset === 0),
            isToday: offset === 0,
            available
        });
    }
    return dates;
};

const loadPublicBookingCatalog = async (serviceClient) => {
    const useCache = canCacheWithClient(serviceClient);
    if (useCache && cachedCatalogEntry && cachedCatalogEntry.expiresAt > Date.now()) {
        return cachedCatalogEntry.value;
    }
    if (useCache && inFlightCatalogPromise) {
        return inFlightCatalogPromise;
    }

    const fetchCatalog = async () => {
        const loadDoctorSchedulesBulk = async () => {
            if (useCache && doctorSchedulesMissingUntil > Date.now()) {
                return [];
            }
            try {
                const schedRes = await serviceClient
                    .from("doctor_schedules")
                    .select("doctor_id, day_of_week, is_available, start_time, end_time, break_start, break_end, slot_minutes, blocked_dates");
                if (schedRes?.error) {
                    if (useCache && isMissingTableError(schedRes.error)) {
                        doctorSchedulesMissingUntil = Date.now() + MISSING_TABLE_RETRY_MS;
                    }
                    return [];
                }
                return Array.isArray(schedRes?.data) ? schedRes.data : [];
            } catch {
                return [];
            }
        };

        const [deptRes, docRes, userRes, scheduleRows, scheduleConfig] = await Promise.all([
            serviceClient
                .from("departments")
                .select("department_id, department_name, description, status")
                .order("department_name", { ascending: true }),
            serviceClient
                .from("doctors")
                .select("doctor_id, user_id, department_id, specialization, qualification, experience_years, consultation_fee")
                .order("doctor_id", { ascending: true }),
            serviceClient
                .from("users")
                .select("user_id, full_name, status")
                .eq("role", "doctor"),
            loadDoctorSchedulesBulk(),
            loadGlobalScheduleConfig(serviceClient)
        ]);

        if (deptRes.error || docRes.error) {
            return {
                errorCode: deptRes.error?.code || docRes.error?.code || "database_error"
            };
        }

        const rawDepartments = deptRes.data || [];
        const activeDepartments = rawDepartments
            .filter((d) => !d.status || String(d.status).trim().toLowerCase() === "active")
            .map((d) => ({
                department_id: d.department_id,
                department_name: d.department_name,
                description: d.description || null
            }));
        const activeDeptIds = new Set(activeDepartments.map((d) => String(d.department_id)));

        const rawDoctors = docRes.data || [];
        const userIds = [...new Set(rawDoctors.map((d) => d.user_id).filter((id) => id != null))];
        const userNameMap = new Map();
        const eligibleUserIds = new Set();

        let docUsers = !userRes?.error && Array.isArray(userRes?.data) ? userRes.data : [];
        if (docUsers.length === 0 && userIds.length > 0 && userRes?.error) {
            const fallbackUsers = await serviceClient
                .from("users")
                .select("user_id, full_name, status")
                .in("user_id", userIds);
            if (!fallbackUsers?.error && Array.isArray(fallbackUsers?.data)) {
                docUsers = fallbackUsers.data;
            }
        }

        for (const u of docUsers) {
            const userStatus = String(u.status || "").trim().toLowerCase();
            if (userStatus === "active" || userStatus === "approved") {
                userNameMap.set(String(u.user_id), u.full_name);
                eligibleUserIds.add(String(u.user_id));
            }
        }

        const schedulesByDoctor = new Map();
        for (const row of scheduleRows) {
            const key = String(row.doctor_id);
            if (!schedulesByDoctor.has(key)) schedulesByDoctor.set(key, []);
            schedulesByDoctor.get(key).push(row);
        }

        const deptNameMap = new Map(activeDepartments.map((d) => [String(d.department_id), d.department_name]));
        const allEligibleDoctors = rawDoctors
            .filter((d) => {
                if (d.department_id == null || !activeDeptIds.has(String(d.department_id))) {
                    return false;
                }
                if (d.user_id != null && userIds.length > 0 && !eligibleUserIds.has(String(d.user_id))) {
                    return false;
                }
                return true;
            })
            .map((d) => {
                const docScheds = schedulesByDoctor.get(String(d.doctor_id)) || [];
                const blockedDates = [...new Set(docScheds.flatMap((r) => Array.isArray(r.blocked_dates) ? r.blocked_dates.filter(isValidDate) : []))];
                const unavailableDays = docScheds
                    .filter((r) => r.day_of_week != null && r.is_available === false)
                    .map((r) => Number(r.day_of_week));
                const defaultDisabled = docScheds.some((r) => (r.day_of_week === null || r.day_of_week === undefined) && r.is_available === false);
                return {
                    doctor_id: d.doctor_id,
                    user_id: d.user_id ?? null,
                    department_id: d.department_id,
                    department_name: deptNameMap.get(String(d.department_id)) || null,
                    specialization: d.specialization || null,
                    qualification: d.qualification || null,
                    experience_years: d.experience_years ?? null,
                    consultation_fee: d.consultation_fee ?? null,
                    full_name: userNameMap.get(String(d.user_id)) || `Doctor #${d.doctor_id}`,
                    blocked_dates: blockedDates,
                    unavailable_days: unavailableDays,
                    is_available: !defaultDisabled
                };
            });

        const catalog = {
            activeDepartments,
            allEligibleDoctors,
            schedulesByDoctor,
            scheduleConfig
        };

        if (useCache) {
            cachedCatalogEntry = {
                value: catalog,
                expiresAt: Date.now() + PUBLIC_CATALOG_CACHE_TTL_MS
            };
        }

        return catalog;
    };

    if (!useCache) return fetchCatalog();

    inFlightCatalogPromise = fetchCatalog().finally(() => {
        inFlightCatalogPromise = null;
    });
    return inFlightCatalogPromise;
};

const getPublicAppointmentOptions = async (req, res) => {
    try {
        const { createServiceClient } = require("./authController");
        const serviceClient = createServiceClient();
        const requestedDate = typeof req.query?.date === "string" && isValidDate(req.query.date.trim())
            ? req.query.date.trim()
            : null;

        const catalog = await loadPublicBookingCatalog(serviceClient);
        if (catalog.errorCode) {
            console.error("Public appointment options error:", catalog.errorCode);
            return res.status(503).json({
                success: false,
                message: "Appointment options are temporarily unavailable."
            });
        }

        const { activeDepartments, allEligibleDoctors, schedulesByDoctor, scheduleConfig } = catalog;

        const checkDateDow = requestedDate ? new Date(`${requestedDate}T00:00:00Z`).getUTCDay() : null;
        const isDoctorAvailableOnDate = (docSchedules, dateStr, dow) => {
            if (!dateStr) return true;
            if (!scheduleConfig.workingDays.includes(dow) && (!docSchedules || !docSchedules.some((r) => Number(r.day_of_week) === dow && r.is_available !== false))) {
                return false;
            }
            if (!docSchedules || docSchedules.length === 0) return true;
            const defaultRow = docSchedules.find((r) => r.day_of_week === null || r.day_of_week === undefined);
            const weekdayRow = docSchedules.find((r) => Number(r.day_of_week) === dow);
            const activeRow = weekdayRow || defaultRow;
            if (activeRow && activeRow.is_available === false) return false;
            const blocked = new Set();
            [defaultRow, weekdayRow].filter(Boolean).forEach((r) => {
                if (Array.isArray(r.blocked_dates)) {
                    r.blocked_dates.forEach((d) => {
                        if (typeof d === "string" && isValidDate(d)) blocked.add(d);
                    });
                }
            });
            return !blocked.has(dateStr);
        };

        const doctors = allEligibleDoctors
            .filter((d) => {
                const docScheds = schedulesByDoctor.get(String(d.doctor_id)) || [];
                return !requestedDate || isDoctorAvailableOnDate(docScheds, requestedDate, checkDateDow);
            })
            .map(({ user_id: _u, ...publicDoc }) => publicDoc);

        const eligibleDeptIds = new Set(doctors.map((d) => String(d.department_id)));
        const departments = activeDepartments.filter((d) => eligibleDeptIds.has(String(d.department_id)));

        const { todayIso } = getNowInTimeZone(scheduleConfig.timezone);
        const availableDates = buildUpcomingDates({
            todayIso,
            horizonDays: scheduleConfig.horizonDays,
            workingDays: scheduleConfig.workingDays
        });

        return res.status(200).json({
            success: true,
            departments,
            doctors,
            scheduleConfig: {
                slotMinutes: scheduleConfig.slotMinutes,
                horizonDays: scheduleConfig.horizonDays,
                minDate: todayIso,
                maxDate: availableDates[availableDates.length - 1]?.date || todayIso,
                startTime: scheduleConfig.startTime,
                endTime: scheduleConfig.endTime,
                workingDays: scheduleConfig.workingDays
            },
            availableDates
        });
    } catch (error) {
        console.error("Public appointment options exception:", error?.message || "unknown_error");
        return res.status(500).json({
            success: false,
            message: "Unable to load booking options."
        });
    }
};

const getPublicDoctorSlots = async (req, res) => {
    try {
        const doctorId = req.query?.doctor_id;
        const date = req.query?.date;

        if (!doctorId || !isValidId(doctorId)) {
            return res.status(400).json({
                success: false,
                message: "Valid doctor_id is required."
            });
        }

        if (!date || !isValidDate(date)) {
            return res.status(400).json({
                success: false,
                message: "Valid appointment date (YYYY-MM-DD) is required."
            });
        }

        const { createServiceClient } = require("./authController");
        const serviceClient = createServiceClient();
        const useCache = canCacheWithClient(serviceClient);
        const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();

        // Check warm catalog in RAM first so slot checks hit Supabase in 1 single live query when cached.
        const warmCatalog = useCache && cachedCatalogEntry && cachedCatalogEntry.expiresAt > Date.now()
            ? cachedCatalogEntry.value
            : null;
        const warmDoctor = warmCatalog
            ? warmCatalog.allEligibleDoctors.find((d) => String(d.doctor_id) === String(doctorId)) || null
            : null;

        let globalConfig;
        let doctor = null;
        let doctorError = null;
        let docUserStatusKnownActive = false;
        let scheduleRows = [];
        let bookedRes;

        if (warmCatalog) {
            globalConfig = warmCatalog.scheduleConfig;
            const { todayIso, currentMinutes } = getNowInTimeZone(globalConfig.timezone);
            const maxDateIso = addDaysIso(todayIso, Math.max(globalConfig.horizonDays - 1, 0));

            if (date < todayIso) {
                return res.status(400).json({
                    success: false,
                    message: "Past dates cannot be selected for appointments."
                });
            }
            if (date > maxDateIso) {
                return res.status(400).json({
                    success: false,
                    message: `Appointments can only be booked up to ${globalConfig.horizonDays} days in advance.`
                });
            }

            if (!warmDoctor) {
                return res.status(404).json({
                    success: false,
                    message: "Selected doctor was not found or is currently unavailable."
                });
            }

            doctor = warmDoctor;
            docUserStatusKnownActive = true;
            scheduleRows = warmCatalog.schedulesByDoctor.get(String(doctorId)) || [];

            bookedRes = await serviceClient
                .from("appointments")
                .select("appointment_time")
                .eq("doctor_id", Number(doctorId))
                .eq("appointment_date", date)
                .in("status", ["scheduled", "confirmed"]);

            if (bookedRes.error) {
                return res.status(503).json({
                    success: false,
                    message: "Unable to load slot availability right now."
                });
            }

            const schedule = mergeDoctorScheduleRows(doctorId, dayOfWeek, scheduleRows, globalConfig);
            const normalizeTime = (value) => {
                const parts = String(value || "").split(":");
                return `${String(parts[0] || "").padStart(2, "0")}:${String(parts[1] || "00").padStart(2, "0")}`;
            };
            const bookedTimesSet = new Set((bookedRes.data || []).map((row) => normalizeTime(row.appointment_time)));
            const generated = generateSlotsForDate({
                date,
                schedule,
                todayIso,
                currentMinutes,
                bookedTimesSet
            });
            const availableSlots = generated.slots.filter((slot) => slot.status === "Available");
            const onlyAvailable = String(req.query?.only_available || "").toLowerCase() === "true";

            return res.status(200).json({
                success: true,
                doctor_id: Number(doctorId),
                date,
                slotMinutes: schedule.slotMinutes,
                isDayAvailable: generated.isDayAvailable,
                workingHours: {
                    startTime: schedule.startTime,
                    endTime: schedule.endTime,
                    breakStart: schedule.breakStart,
                    breakEnd: schedule.breakEnd
                },
                availableSlots,
                slots: onlyAvailable ? availableSlots : generated.slots
            });
        }

        // Cold path: fire all independent lookups in 1 parallel Promise.all instead of 4 sequential roundtrips.
        const [configRes, docRes, rawSchedRows, apptRes] = await Promise.all([
            loadGlobalScheduleConfig(serviceClient),
            serviceClient
                .from("doctors")
                .select("doctor_id, user_id, department_id")
                .eq("doctor_id", Number(doctorId))
                .maybeSingle(),
            fetchDoctorScheduleRows(serviceClient, doctorId),
            serviceClient
                .from("appointments")
                .select("appointment_time")
                .eq("doctor_id", Number(doctorId))
                .eq("appointment_date", date)
                .in("status", ["scheduled", "confirmed"])
        ]);

        globalConfig = configRes;
        doctor = docRes?.data || null;
        doctorError = docRes?.error || null;
        scheduleRows = rawSchedRows;
        bookedRes = apptRes;

        const { todayIso, currentMinutes } = getNowInTimeZone(globalConfig.timezone);
        const maxDateIso = addDaysIso(todayIso, Math.max(globalConfig.horizonDays - 1, 0));

        if (date < todayIso) {
            return res.status(400).json({
                success: false,
                message: "Past dates cannot be selected for appointments."
            });
        }

        if (date > maxDateIso) {
            return res.status(400).json({
                success: false,
                message: `Appointments can only be booked up to ${globalConfig.horizonDays} days in advance.`
            });
        }

        if (doctorError) {
            return res.status(503).json({
                success: false,
                message: "Unable to load doctor schedule right now."
            });
        }

        if (!doctor) {
            return res.status(404).json({
                success: false,
                message: "Selected doctor was not found."
            });
        }

        if (!docUserStatusKnownActive && doctor.user_id != null) {
            const { data: docUser } = await serviceClient
                .from("users")
                .select("status")
                .eq("user_id", doctor.user_id)
                .maybeSingle();
            const docStatus = String(docUser?.status || "").trim().toLowerCase();
            if (docUser && !["active", "approved"].includes(docStatus)) {
                return res.status(404).json({
                    success: false,
                    message: "Selected doctor is not currently accepting appointments."
                });
            }
        }

        if (bookedRes.error) {
            return res.status(503).json({
                success: false,
                message: "Unable to load slot availability right now."
            });
        }

        const schedule = mergeDoctorScheduleRows(doctorId, dayOfWeek, scheduleRows, globalConfig);
        const normalizeTime = (value) => {
            const parts = String(value || "").split(":");
            return `${String(parts[0] || "").padStart(2, "0")}:${String(parts[1] || "00").padStart(2, "0")}`;
        };
        const bookedTimesSet = new Set((bookedRes.data || []).map((row) => normalizeTime(row.appointment_time)));

        const generated = generateSlotsForDate({
            date,
            schedule,
            todayIso,
            currentMinutes,
            bookedTimesSet
        });
        const availableSlots = generated.slots.filter((slot) => slot.status === "Available");
        const onlyAvailable = String(req.query?.only_available || "").toLowerCase() === "true";

        return res.status(200).json({
            success: true,
            doctor_id: Number(doctorId),
            date,
            slotMinutes: schedule.slotMinutes,
            isDayAvailable: generated.isDayAvailable,
            workingHours: {
                startTime: schedule.startTime,
                endTime: schedule.endTime,
                breakStart: schedule.breakStart,
                breakEnd: schedule.breakEnd
            },
            availableSlots,
            slots: onlyAvailable ? availableSlots : generated.slots
        });
    } catch (error) {
        console.error("Get public doctor slots error:", error?.message || "unknown_error");
        return res.status(500).json({
            success: false,
            message: "Unable to load doctor time slots."
        });
    }
};

const cleanupGuestPatient = async (serviceClient, { createdPatientId, createdUserId }) => {
    if (createdPatientId) {
        await serviceClient.from("patients").delete().eq("patient_id", createdPatientId).catch(() => {});
    }
    if (createdUserId) {
        await serviceClient.from("users").delete().eq("user_id", createdUserId).catch(() => {});
    }
};

const createPublicAppointment = async (req, res) => {
    let serviceClient = null;
    let createdPatientId = null;
    let createdUserId = null;

    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            patient_name,
            patient_email,
            patient_phone,
            date_of_birth,
            gender,
            address,
            doctor_id,
            department_id,
            appointment_date,
            appointment_time,
            reason
        } = body;

        const cleanName = typeof patient_name === "string" ? patient_name.trim() : "";
        const cleanEmail = typeof patient_email === "string" ? patient_email.trim().toLowerCase() : "";
        const cleanPhone = typeof patient_phone === "string" ? patient_phone.trim() : "";
        const normalizedMob = normalizeIndianMobile(cleanPhone);
        const normalizedPhone = formatPhoneForStorage(cleanPhone);
        const cleanDob = typeof date_of_birth === "string" && date_of_birth.trim() ? date_of_birth.trim() : null;
        const cleanGender = typeof gender === "string" && gender.trim() ? gender.trim().slice(0, 30) : null;
        const cleanAddress = typeof address === "string" && address.trim() ? address.trim().slice(0, 500) : null;
        const digitsOnly = cleanPhone.replace(/\D/g, "");

        if (cleanName.length < 2 || cleanName.length > 100) {
            return res.status(400).json({
                success: false,
                message: "Enter your full name (2 to 100 characters)."
            });
        }
        if (!cleanEmail || cleanEmail.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email address."
            });
        }
        if (!normalizedPhone || !/^\+?[0-9\s()-]{10,16}$/.test(cleanPhone) || digitsOnly.length < 10 || digitsOnly.length > 15) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid 10-digit mobile number."
            });
        }
        if (doctor_id === undefined || doctor_id === null || !isValidId(doctor_id) || !appointment_date || !appointment_time) {
            return res.status(400).json({
                success: false,
                message: "Doctor, appointment date, and appointment time are required."
            });
        }
        if (department_id !== undefined && department_id !== null && String(department_id).trim() !== "" && !isValidId(department_id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid department identifier."
            });
        }
        if (!isValidDate(appointment_date)) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment date. Use YYYY-MM-DD."
            });
        }
        if (!isValidTime(appointment_time)) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment time. Use HH:MM or HH:MM:SS."
            });
        }
        if (cleanDob && !isValidDate(cleanDob)) {
            return res.status(400).json({
                success: false,
                message: "Invalid date of birth. Use YYYY-MM-DD."
            });
        }
        if (reason !== undefined && reason !== null && (typeof reason !== "string" || reason.length > 2000)) {
            return res.status(400).json({
                success: false,
                message: "Reason must be text under 2000 characters."
            });
        }

        const { createServiceClient } = require("./authController");
        serviceClient = createServiceClient();

        const globalConfig = await loadGlobalScheduleConfig(serviceClient);
        const { todayIso, currentMinutes } = getNowInTimeZone(globalConfig.timezone);
        if (appointment_date < todayIso) {
            return res.status(400).json({
                success: false,
                message: "Please choose today or a future appointment date."
            });
        }
        const maxDateIso = addDaysIso(todayIso, Math.max(globalConfig.horizonDays - 1, 0));
        if (appointment_date > maxDateIso) {
            return res.status(400).json({
                success: false,
                message: `Appointments can only be booked up to ${globalConfig.horizonDays} days in advance.`
            });
        }

        const { data: doctor, error: doctorError } = await serviceClient
            .from("doctors")
            .select("doctor_id, user_id, department_id")
            .eq("doctor_id", Number(doctor_id))
            .maybeSingle();

        if (doctorError) {
            console.error("Public booking doctor lookup error:", doctorError.code || "database_error");
            return res.status(503).json({
                success: false,
                message: "Appointment booking service is temporarily unavailable."
            });
        }
        if (!doctor) {
            return res.status(404).json({
                success: false,
                message: "Selected doctor was not found."
            });
        }

        if (doctor.user_id != null) {
            const { data: docStatusRow } = await serviceClient
                .from("users")
                .select("status")
                .eq("user_id", doctor.user_id)
                .maybeSingle();
            const docStatus = String(docStatusRow?.status || "").trim().toLowerCase();
            if (docStatusRow && !["active", "approved"].includes(docStatus)) {
                return res.status(409).json({
                    success: false,
                    message: "Selected doctor is not currently available for bookings."
                });
            }
        }

        const resolvedDeptId = department_id !== undefined && department_id !== null && String(department_id).trim() !== ""
            ? Number(department_id)
            : doctor.department_id ?? null;

        let departmentName = null;
        if (resolvedDeptId !== null) {
            const { data: dept, error: deptError } = await serviceClient
                .from("departments")
                .select("department_id, department_name")
                .eq("department_id", resolvedDeptId)
                .maybeSingle();

            if (deptError) {
                console.error("Public booking department lookup error:", deptError.code || "database_error");
                return res.status(503).json({
                    success: false,
                    message: "Appointment booking service is temporarily unavailable."
                });
            }
            if (!dept) {
                return res.status(404).json({
                    success: false,
                    message: "Selected department was not found."
                });
            }
            if (doctor.department_id !== null && String(doctor.department_id) !== String(resolvedDeptId)) {
                return res.status(400).json({
                    success: false,
                    message: "Selected department does not match the chosen doctor."
                });
            }
            departmentName = dept.department_name;
        }

        const normalizeTime = (value) => {
            const parts = String(value || "").split(":");
            return `${String(parts[0] || "").padStart(2, "0")}:${String(parts[1] || "00").padStart(2, "0")}`;
        };

        const dayOfWeek = new Date(`${appointment_date}T00:00:00Z`).getUTCDay();
        const [sameDayRes, doctorSchedule] = await Promise.all([
            serviceClient
                .from("appointments")
                .select("appointment_id, appointment_time")
                .eq("doctor_id", Number(doctor_id))
                .eq("appointment_date", appointment_date)
                .in("status", ["scheduled", "confirmed"]),
            loadDoctorEffectiveSchedule(serviceClient, doctor_id, dayOfWeek, globalConfig)
        ]);

        if (sameDayRes.error) {
            console.error("Public booking conflict check error:", sameDayRes.error.code || "database_error");
            return res.status(503).json({
                success: false,
                message: "Unable to verify doctor availability right now."
            });
        }

        const targetTime = normalizeTime(appointment_time);
        const bookedSet = new Set((sameDayRes.data || []).map((item) => normalizeTime(item.appointment_time)));
        if (bookedSet.has(targetTime)) {
            return res.status(409).json({
                success: false,
                message: "The selected doctor already has an appointment at this time."
            });
        }

        const scheduleCheck = generateSlotsForDate({
            date: appointment_date,
            schedule: doctorSchedule,
            todayIso,
            currentMinutes,
            bookedTimesSet: bookedSet
        });
        const matchingSlot = scheduleCheck.slots.find((slot) => slot.time === targetTime);
        if (!scheduleCheck.isDayAvailable || !matchingSlot || matchingSlot.status !== "Available") {
            return res.status(409).json({
                success: false,
                message: "The selected appointment date or time slot is no longer available."
            });
        }

        // Resolve existing patient profile by email or create a linked guest patient row cleanly.
        const { data: existingUser, error: userLookupError } = await serviceClient
            .from("users")
            .select("user_id, role, auth_user_id, phone")
            .eq("email", cleanEmail)
            .maybeSingle();

        if (userLookupError) {
            console.error("Public booking user lookup error:", userLookupError.code || "database_error");
            return res.status(503).json({
                success: false,
                message: "Unable to process booking request."
            });
        }

        let patientId = null;
        let hasExistingAuthAccount = false;
        let savedPatientPhone = normalizedPhone;
        if (existingUser) {
            if (String(existingUser.role || "").trim().toLowerCase() !== "patient") {
                return res.status(409).json({
                    success: false,
                    message: "This email belongs to a hospital staff account. Enter a patient email address."
                });
            }
            const existingMob = normalizeIndianMobile(existingUser.phone || "");
            const existingDigits = String(existingUser.phone || "").replace(/\D/g, "");
            const phonesMatch = existingMob && normalizedMob
                ? existingMob.local10 === normalizedMob.local10
                : (existingDigits.length >= 10 && digitsOnly.length >= 10 && existingDigits.slice(-10) === digitsOnly.slice(-10));
            if (existingUser.phone && String(existingUser.phone).trim() && !phonesMatch) {
                return res.status(409).json({
                    success: false,
                    message: "An existing patient record uses this email with a different mobile number. Please log in or verify your mobile number."
                });
            }
            // Populate or canonicalize the existing user's mobile number when missing or un-normalized
            // (never overwrite a mismatched number; mismatched numbers already returned 409 above).
            if ((!existingUser.phone || String(existingUser.phone).trim() !== normalizedPhone) &&
                typeof serviceClient.from("users").update === "function") {
                await serviceClient
                    .from("users")
                    .update({ phone: normalizedPhone })
                    .eq("user_id", existingUser.user_id);
            }
            hasExistingAuthAccount = Boolean(existingUser.auth_user_id);

            const { data: existingPatient, error: patientLookupError } = await serviceClient
                .from("patients")
                .select("patient_id")
                .eq("user_id", existingUser.user_id)
                .maybeSingle();

            if (patientLookupError) {
                console.error("Public booking patient lookup error:", patientLookupError.code || "database_error");
                return res.status(500).json({
                    success: false,
                    message: "Unable to verify patient record."
                });
            }

            if (existingPatient) {
                patientId = existingPatient.patient_id;
            } else {
                const { data: newPatient, error: newPatientErr } = await serviceClient
                    .from("patients")
                    .insert({ user_id: existingUser.user_id })
                    .select("patient_id")
                    .single();
                if (newPatientErr || !newPatient) {
                    return res.status(500).json({
                        success: false,
                        message: "Unable to initialize patient booking profile."
                    });
                }
                createdPatientId = newPatient.patient_id;
                patientId = newPatient.patient_id;
            }
        } else {
            const phoneCandidates = normalizedMob?.candidates || [normalizedPhone];
            const phoneCheckQuery = serviceClient.from("users").select("user_id, email, role, auth_user_id, phone");
            if (typeof phoneCheckQuery.in === "function") {
                const { data: phoneMatches, error: phoneLookupErr } = await phoneCheckQuery.in("phone", phoneCandidates);
                if (!phoneLookupErr && Array.isArray(phoneMatches) && phoneMatches.length > 0) {
                    const conflicting = phoneMatches.find((u) => String(u.email || "").trim().toLowerCase() !== cleanEmail);
                    if (conflicting) {
                        return res.status(409).json({
                            success: false,
                            message: "An existing record already uses this mobile number with a different email. Please log in or enter the email linked to that mobile number."
                        });
                    }
                }
            }

            const { data: guestUser, error: guestUserErr } = await serviceClient
                .from("users")
                .insert({
                    full_name: cleanName,
                    email: cleanEmail,
                    phone: normalizedPhone,
                    role: "patient",
                    status: "active",
                    auth_user_id: null
                })
                .select("user_id")
                .single();

            if (guestUserErr || !guestUser) {
                console.error("Public booking guest user insert error:", guestUserErr?.code || "database_error");
                return res.status(500).json({
                    success: false,
                    message: "Unable to create patient booking record."
                });
            }
            createdUserId = guestUser.user_id;

            const { data: guestPatient, error: guestPatientErr } = await serviceClient
                .from("patients")
                .insert({
                    user_id: guestUser.user_id,
                    ...(cleanDob ? { date_of_birth: cleanDob } : {}),
                    ...(cleanGender ? { gender: cleanGender } : {}),
                    ...(cleanAddress ? { address: cleanAddress } : {})
                })
                .select("patient_id")
                .single();

            if (guestPatientErr || !guestPatient) {
                await cleanupGuestPatient(serviceClient, { createdUserId });
                return res.status(500).json({
                    success: false,
                    message: "Unable to create patient booking record."
                });
            }
            createdPatientId = guestPatient.patient_id;
            patientId = guestPatient.patient_id;
        }

        const { data: inserted, error: insertError } = await serviceClient
            .from("appointments")
            .insert({
                patient_id: patientId,
                doctor_id: Number(doctor_id),
                department_id: resolvedDeptId,
                appointment_date,
                appointment_time,
                reason: typeof reason === "string" && reason.trim() ? reason.trim() : null,
                status: "scheduled"
            })
            .select("appointment_id, doctor_id, department_id, appointment_date, appointment_time, status")
            .single();

        if (insertError || !inserted) {
            await cleanupGuestPatient(serviceClient, { createdPatientId, createdUserId });
            if (insertError?.code === "23505") {
                return res.status(409).json({
                    success: false,
                    message: "The selected doctor already has an appointment at this time."
                });
            }
            console.error("Public booking insert error:", insertError?.code || "database_error");
            return res.status(500).json({
                success: false,
                message: "Unable to book appointment."
            });
        }

        let doctorName = `Doctor #${doctor.doctor_id}`;
        if (doctor.user_id != null) {
            const { data: docUser } = await serviceClient
                .from("users")
                .select("full_name")
                .eq("user_id", doctor.user_id)
                .maybeSingle();
            if (docUser?.full_name) doctorName = docUser.full_name;
        }

        await recordAuditLog({
            req,
            action: "PUBLIC_APPOINTMENT_CREATED",
            resource: "appointments",
            resourceId: inserted.appointment_id,
            metadata: {
                doctor_id: inserted.doctor_id,
                department_id: inserted.department_id,
                appointment_date: inserted.appointment_date
            }
        });

        const publicPatientUserId = existingUser ? existingUser.user_id : createdUserId;
        const publicApptTag = `APT-${inserted.appointment_id}`;
        await Promise.all([
            publicPatientUserId != null
                ? emitNotification({
                    userId: publicPatientUserId,
                    title: "Appointment Booked",
                    message: `Appointment ${publicApptTag} with ${doctorName} is scheduled for ${inserted.appointment_date} at ${inserted.appointment_time}.`,
                    type: "appointment"
                })
                : Promise.resolve(false),
            doctor.user_id != null
                ? emitNotification({
                    userId: doctor.user_id,
                    title: "New Appointment Booked",
                    message: `Appointment ${publicApptTag} with ${cleanName} (PAT-${patientId}) is scheduled for ${inserted.appointment_date} at ${inserted.appointment_time}.`,
                    type: "appointment"
                })
                : Promise.resolve(false)
        ]);

        return res.status(201).json({
            success: true,
            message: "Appointment request submitted successfully.",
            canCreateAccount: !hasExistingAuthAccount,
            appointment: {
                appointment_id: inserted.appointment_id,
                appointment_code: `APT-${inserted.appointment_id}`,
                patient_id: patientId,
                patient_code: `PAT-${patientId}`,
                patient_name: cleanName,
                patient_email: cleanEmail,
                patient_phone: savedPatientPhone,
                doctor_id: inserted.doctor_id,
                doctor_code: `DOC-${inserted.doctor_id}`,
                doctor_name: doctorName,
                department_id: inserted.department_id,
                department_name: departmentName,
                appointment_date: inserted.appointment_date,
                appointment_time: inserted.appointment_time,
                status: inserted.status
            }
        });
    } catch (error) {
        if (serviceClient && (createdPatientId || createdUserId)) {
            await cleanupGuestPatient(serviceClient, { createdPatientId, createdUserId });
        }
        console.error("Create public appointment error:", error?.message || "unknown_error");
        return res.status(500).json({
            success: false,
            message: "Unable to submit appointment request."
        });
    }
};

const createPostBookingPatientAccount = async (req, res) => {
    let serviceClient = null;
    let createdAuthUserId = null;

    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            appointment_id: rawAppointmentId,
            email,
            phone,
            name,
            password: customPassword,
            send_activation_email: rawSendActivationEmail,
            use_temporary_password: rawUseTempPassword
        } = body;

        const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({
                success: false,
                message: "Enter the email address used for your appointment."
            });
        }

        const { captchaId, captchaAnswer } = extractCaptchaFields(body);
        const captchaResult = verifyCaptchaChallenge({
            captchaId,
            captchaAnswer,
            ip: getClientIp(req),
            identifier: cleanEmail
        });
        if (!captchaResult.ok) {
            return res.status(400).json({
                success: false,
                message: captchaResult.message || "Enter the verification characters correctly."
            });
        }

        const useActivationWorkflow =
            rawSendActivationEmail === true ||
            rawUseTempPassword === true ||
            (rawSendActivationEmail !== false && (customPassword === undefined || customPassword === null || String(customPassword) === ""));

        if (!useActivationWorkflow) {
            if (typeof customPassword !== "string" || customPassword.length < 8) {
                return res.status(400).json({
                    success: false,
                    message: "Password must contain at least 8 characters."
                });
            }
        }

        const { createServiceClient } = require("./authController");
        serviceClient = createServiceClient();

        const { data: guestUser, error: userError } = await serviceClient
            .from("users")
            .select("user_id, auth_user_id, full_name, email, phone, role")
            .eq("email", cleanEmail)
            .maybeSingle();

        if (userError) {
            return res.status(503).json({
                success: false,
                message: "Unable to verify patient booking right now. Your appointment remains saved."
            });
        }

        if (!guestUser) {
            return res.status(404).json({
                success: false,
                message: "No guest appointment booking found for this email address."
            });
        }

        if (String(guestUser.role || "").trim().toLowerCase() !== "patient" || guestUser.auth_user_id) {
            return res.status(409).json({
                success: false,
                message: "An account with this email already exists. Please log in instead."
            });
        }

        if (rawAppointmentId !== undefined && rawAppointmentId !== null && String(rawAppointmentId).trim() !== "") {
            if (!isValidId(rawAppointmentId)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid appointment reference."
                });
            }
            const { data: patientRow } = await serviceClient
                .from("patients")
                .select("patient_id")
                .eq("user_id", guestUser.user_id)
                .maybeSingle();
            if (!patientRow) {
                return res.status(404).json({
                    success: false,
                    message: "Patient booking record could not be verified."
                });
            }
            const { data: apptRow } = await serviceClient
                .from("appointments")
                .select("appointment_id")
                .eq("appointment_id", Number(rawAppointmentId))
                .eq("patient_id", patientRow.patient_id)
                .maybeSingle();
            if (!apptRow) {
                return res.status(403).json({
                    success: false,
                    message: "Appointment confirmation could not be verified for this email."
                });
            }
        }

        const formattedSuppliedPhone = typeof phone === "string" && phone.trim() ? formatPhoneForStorage(phone) : null;
        if (typeof phone === "string" && phone.trim() && !formattedSuppliedPhone) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid 10-digit mobile number."
            });
        }
        if (formattedSuppliedPhone && guestUser.phone) {
            const suppliedMob = normalizeIndianMobile(formattedSuppliedPhone);
            const storedMob = normalizeIndianMobile(guestUser.phone);
            const phonesMatch = suppliedMob && storedMob
                ? suppliedMob.local10 === storedMob.local10
                : formattedSuppliedPhone === formatPhoneForStorage(guestUser.phone);
            if (!phonesMatch) {
                return res.status(403).json({
                    success: false,
                    message: "Mobile number does not match the booked appointment record."
                });
            }
        }

        const accountName = typeof name === "string" && name.trim().length >= 2
            ? name.trim()
            : guestUser.full_name;
        const accountPhone = formattedSuppliedPhone || formatPhoneForStorage(guestUser.phone) || null;

        let setupRedirectUrl = null;
        const configuredRedirect = typeof process.env.PASSWORD_RESET_REDIRECT_URL === "string"
            ? process.env.PASSWORD_RESET_REDIRECT_URL.trim()
            : "";
        if (configuredRedirect) {
            try {
                const parsed = new URL(configuredRedirect);
                if (parsed.protocol === "http:" || parsed.protocol === "https:") {
                    setupRedirectUrl = parsed.toString();
                }
            } catch {
                // Ignore malformed redirect URL.
            }
        }

        let authUser = null;
        let activationEmailSent = false;

        if (useActivationWorkflow && typeof serviceClient.auth?.admin?.inviteUserByEmail === "function") {
            const { data: inviteData, error: inviteError } = await serviceClient.auth.admin.inviteUserByEmail(
                cleanEmail,
                {
                    data: {
                        full_name: accountName,
                        phone: accountPhone,
                        role: "patient"
                    },
                    ...(setupRedirectUrl ? { redirectTo: setupRedirectUrl } : {})
                }
            );
            if (!inviteError && inviteData?.user?.id) {
                authUser = inviteData.user;
                activationEmailSent = true;
            }
        }

        if (!authUser && typeof serviceClient.auth?.admin?.createUser === "function") {
            // Never return or log an internal secret; when activation workflow is used, trigger password-setup email.
            const accountSecret = useActivationWorkflow ? generateSecureTempPassword(24) : customPassword;
            const { data: adminAuthData, error: adminAuthError } = await serviceClient.auth.admin.createUser({
                email: cleanEmail,
                password: accountSecret,
                email_confirm: true,
                user_metadata: {
                    full_name: accountName,
                    phone: accountPhone,
                    role: "patient"
                },
                app_metadata: {
                    must_change_password: useActivationWorkflow
                }
            });

            if (adminAuthError || !adminAuthData?.user?.id) {
                const duplicate = adminAuthError?.code === "email_exists" || adminAuthError?.status === 422 || /already/i.test(adminAuthError?.message || "");
                return res.status(duplicate ? 409 : 502).json({
                    success: false,
                    message: duplicate
                        ? "An account with this email already exists. Please log in instead."
                        : "Account could not be created right now. Your appointment remains confirmed."
                });
            }
            authUser = adminAuthData.user;

            if (useActivationWorkflow) {
                try {
                    const { supabase } = require("../config/supabase");
                    if (supabase?.auth?.resetPasswordForEmail) {
                        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(
                            cleanEmail,
                            setupRedirectUrl ? { redirectTo: setupRedirectUrl } : {}
                        );
                        activationEmailSent = !resetErr;
                    }
                } catch {
                    activationEmailSent = false;
                }
            }
        } else if (!authUser) {
            return res.status(503).json({
                success: false,
                message: "Account creation service is temporarily unavailable. Your appointment remains confirmed."
            });
        }

        createdAuthUserId = authUser.id;

        let { data: linkedUser, error: linkError } = await serviceClient
            .from("users")
            .update({
                auth_user_id: authUser.id,
                full_name: accountName,
                ...(accountPhone ? { phone: accountPhone } : {}),
                status: "active"
            })
            .eq("user_id", guestUser.user_id)
            .is("auth_user_id", null)
            .select("user_id, auth_user_id, email, phone, role")
            .maybeSingle();

        // If an auth.users trigger already linked auth_user_id onto the guest row, verify ownership cleanly.
        if (!linkError && !linkedUser) {
            ({ data: linkedUser, error: linkError } = await serviceClient
                .from("users")
                .select("user_id, auth_user_id, email, phone, role")
                .eq("user_id", guestUser.user_id)
                .eq("auth_user_id", authUser.id)
                .maybeSingle());
        }

        if (linkError || !linkedUser || linkedUser.auth_user_id !== authUser.id) {
            await serviceClient.auth.admin.deleteUser(authUser.id).catch(() => {});
            createdAuthUserId = null;
            return res.status(500).json({
                success: false,
                message: "Could not link the new account cleanly, so no duplicate account was left behind. Your appointment remains confirmed."
            });
        }

        await recordAuditLog({
            req,
            userId: guestUser.user_id,
            actorRole: "patient",
            action: "POST_BOOKING_PATIENT_ACCOUNT_CREATED",
            resource: "users",
            resourceId: guestUser.user_id,
            metadata: {
                activation_email_workflow: useActivationWorkflow,
                activation_email_sent: activationEmailSent,
                appointment_id: rawAppointmentId ? Number(rawAppointmentId) : null
            }
        });

        return res.status(201).json({
            success: true,
            accountCreated: true,
            activationEmailSent,
            mustChangePassword: useActivationWorkflow,
            message: useActivationWorkflow
                ? (activationEmailSent
                    ? "Patient account created. Check your email to activate your account and set your password."
                    : "Patient account created. Use Forgot Password on the login page to complete your password setup.")
                : "Patient account created and linked to your appointment. You can now log in.",
            emailConfirmationRequired: false,
            user: {
                id: authUser.id,
                user_id: guestUser.user_id,
                email: cleanEmail,
                phone: accountPhone,
                role: "patient",
                status: "active"
            }
        });
    } catch (error) {
        if (serviceClient && createdAuthUserId) {
            await serviceClient.auth?.admin?.deleteUser?.(createdAuthUserId).catch(() => {});
        }
        console.error("Post-booking account creation error:", error?.message || "unknown_error");
        return res.status(500).json({
            success: false,
            message: "Unable to create patient account right now. Your appointment remains saved."
        });
    }
};

const getScheduleConfig = async (req, res) => {
    try {
        const globalConfig = await loadGlobalScheduleConfig(req.supabase);
        let doctorSchedules = [];
        const requestedDoctorId = req.query?.doctor_id;

        if (req.auth.role === "doctor") {
            const myDoctorId = await getCurrentDoctorId(req);
            if (myDoctorId) {
                const { data, error } = await req.supabase
                    .from("doctor_schedules")
                    .select("*")
                    .eq("doctor_id", myDoctorId)
                    .order("day_of_week", { ascending: true });
                if (!error && Array.isArray(data)) doctorSchedules = data;
            }
        } else {
            let query = req.supabase.from("doctor_schedules").select("*").order("doctor_id", { ascending: true });
            if (requestedDoctorId && isValidId(requestedDoctorId)) {
                query = query.eq("doctor_id", Number(requestedDoctorId));
            }
            const { data, error } = await query;
            if (!error && Array.isArray(data)) doctorSchedules = data;
        }

        return res.status(200).json({
            success: true,
            scheduleConfig: globalConfig,
            doctorSchedules
        });
    } catch (error) {
        console.error("Get schedule config error:", error?.message || "unknown_error");
        return res.status(500).json({
            success: false,
            message: "Unable to fetch appointment schedule configuration."
        });
    }
};

const updateScheduleConfig = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const isAdminOrReceptionist = ["administrator", "receptionist"].includes(req.auth.role);
        const {
            slotMinutes,
            horizonDays,
            workingDays,
            startTime,
            endTime,
            breakStart,
            breakEnd,
            doctorSchedule
        } = body;

        const hasGlobalUpdate =
            slotMinutes !== undefined ||
            horizonDays !== undefined ||
            workingDays !== undefined ||
            startTime !== undefined ||
            endTime !== undefined;

        if (hasGlobalUpdate && !isAdminOrReceptionist) {
            return res.status(403).json({
                success: false,
                message: "Only administrators or receptionists can modify hospital-wide booking settings."
            });
        }

        if (hasGlobalUpdate) {
            const upserts = [];
            if (slotMinutes !== undefined) {
                const minutes = Number.parseInt(slotMinutes, 10);
                if (!Number.isInteger(minutes) || minutes < 10 || minutes > 120) {
                    return res.status(400).json({
                        success: false,
                        message: "Slot duration must be between 10 and 120 minutes."
                    });
                }
                upserts.push({
                    setting_key: "appointment_slot_minutes",
                    setting_value: { minutes },
                    description: "Default consultation slot duration in minutes"
                });
            }

            if (horizonDays !== undefined) {
                const days = Number.parseInt(horizonDays, 10);
                if (!Number.isInteger(days) || days < 1 || days > 90) {
                    return res.status(400).json({
                        success: false,
                        message: "Booking horizon must be between 1 and 90 days."
                    });
                }
                upserts.push({
                    setting_key: "appointment_booking_horizon_days",
                    setting_value: { days },
                    description: "Number of upcoming days open for appointment booking"
                });
            }

            if (workingDays !== undefined || startTime !== undefined || endTime !== undefined || breakStart !== undefined || breakEnd !== undefined) {
                const cleanStart = startTime ? parseTimeToMinutes(startTime) : parseTimeToMinutes(DEFAULT_SCHEDULE_CONFIG.startTime);
                const cleanEnd = endTime ? parseTimeToMinutes(endTime) : parseTimeToMinutes(DEFAULT_SCHEDULE_CONFIG.endTime);
                if (cleanStart === null || cleanEnd === null || cleanStart >= cleanEnd) {
                    return res.status(400).json({
                        success: false,
                        message: "Hospital working start time must be earlier than end time."
                    });
                }

                const cleanDays = Array.isArray(workingDays)
                    ? [...new Set(workingDays.map((d) => Number.parseInt(d, 10)).filter((d) => d >= 0 && d <= 6))]
                    : [...DEFAULT_SCHEDULE_CONFIG.workingDays];
                if (cleanDays.length === 0) {
                    return res.status(400).json({
                        success: false,
                        message: "Select at least one active working day."
                    });
                }

                upserts.push({
                    setting_key: "appointment_working_hours",
                    setting_value: {
                        startTime: minutesToHhMm(cleanStart),
                        endTime: minutesToHhMm(cleanEnd),
                        breakStart: parseTimeToMinutes(breakStart) !== null ? minutesToHhMm(parseTimeToMinutes(breakStart)) : null,
                        breakEnd: parseTimeToMinutes(breakEnd) !== null ? minutesToHhMm(parseTimeToMinutes(breakEnd)) : null,
                        workingDays: cleanDays
                    },
                    description: "Hospital consultation hours and working days"
                });
            }

            if (upserts.length > 0) {
                const { error: upsertError } = await req.supabase
                    .from("hospital_settings")
                    .upsert(upserts, { onConflict: "setting_key" });

                if (upsertError) {
                    return res.status(500).json({
                        success: false,
                        message: "Unable to save hospital schedule settings."
                    });
                }
            }
        }

        let savedDoctorSchedule = null;
        if (doctorSchedule && typeof doctorSchedule === "object") {
            let targetDoctorId = doctorSchedule.doctor_id;
            if (req.auth.role === "doctor") {
                const myDoctorId = await getCurrentDoctorId(req);
                if (!myDoctorId) {
                    return res.status(404).json({ success: false, message: "Doctor profile not found." });
                }
                if (targetDoctorId !== undefined && targetDoctorId !== null && String(targetDoctorId) !== String(myDoctorId)) {
                    return res.status(403).json({ success: false, message: "Doctors may only update their own schedule." });
                }
                targetDoctorId = myDoctorId;
            } else if (!isValidId(targetDoctorId)) {
                return res.status(400).json({ success: false, message: "Valid doctor_id is required for doctor schedule update." });
            }

            const docStartMin = parseTimeToMinutes(doctorSchedule.start_time || DEFAULT_SCHEDULE_CONFIG.startTime);
            const docEndMin = parseTimeToMinutes(doctorSchedule.end_time || DEFAULT_SCHEDULE_CONFIG.endTime);
            if (docStartMin === null || docEndMin === null || docStartMin >= docEndMin) {
                return res.status(400).json({ success: false, message: "Doctor start_time must be earlier than end_time." });
            }
            const docSlotMin = Number.parseInt(doctorSchedule.slot_minutes ?? 30, 10);
            if (!Number.isInteger(docSlotMin) || docSlotMin < 10 || docSlotMin > 120) {
                return res.status(400).json({ success: false, message: "Doctor slot duration must be between 10 and 120 minutes." });
            }

            const cleanBlocked = Array.isArray(doctorSchedule.blocked_dates)
                ? doctorSchedule.blocked_dates.filter((d) => typeof d === "string" && isValidDate(d))
                : [];

            const rowPayload = {
                doctor_id: Number(targetDoctorId),
                day_of_week: doctorSchedule.day_of_week !== undefined && doctorSchedule.day_of_week !== null && doctorSchedule.day_of_week !== ""
                    ? Number.parseInt(doctorSchedule.day_of_week, 10)
                    : null,
                is_available: doctorSchedule.is_available !== false,
                start_time: minutesToHhMm(docStartMin),
                end_time: minutesToHhMm(docEndMin),
                break_start: parseTimeToMinutes(doctorSchedule.break_start) !== null
                    ? minutesToHhMm(parseTimeToMinutes(doctorSchedule.break_start))
                    : null,
                break_end: parseTimeToMinutes(doctorSchedule.break_end) !== null
                    ? minutesToHhMm(parseTimeToMinutes(doctorSchedule.break_end))
                    : null,
                slot_minutes: docSlotMin,
                blocked_dates: cleanBlocked
            };

            const existingQuery = rowPayload.day_of_week === null
                ? req.supabase.from("doctor_schedules").select("schedule_id").eq("doctor_id", rowPayload.doctor_id).is("day_of_week", null).maybeSingle()
                : req.supabase.from("doctor_schedules").select("schedule_id").eq("doctor_id", rowPayload.doctor_id).eq("day_of_week", rowPayload.day_of_week).maybeSingle();

            const { data: existingSched, error: existingErr } = await existingQuery;
            if (existingErr) {
                return res.status(503).json({
                    success: false,
                    message: "Doctor schedule storage is unavailable until the scheduling migration is applied."
                });
            }

            if (existingSched?.schedule_id) {
                const { data: updated, error: updateErr } = await req.supabase
                    .from("doctor_schedules")
                    .update(rowPayload)
                    .eq("schedule_id", existingSched.schedule_id)
                    .select("*")
                    .single();
                if (updateErr) {
                    return res.status(500).json({ success: false, message: "Unable to update doctor schedule." });
                }
                savedDoctorSchedule = updated;
            } else {
                const { data: inserted, error: insertErr } = await req.supabase
                    .from("doctor_schedules")
                    .insert(rowPayload)
                    .select("*")
                    .single();
                if (insertErr) {
                    return res.status(500).json({ success: false, message: "Unable to save doctor schedule." });
                }
                savedDoctorSchedule = inserted;
            }
        }

        const updatedConfig = await loadGlobalScheduleConfig(req.supabase, { bypassCache: true });
        invalidatePublicBookingCache();
        return res.status(200).json({
            success: true,
            message: "Appointment schedule configuration updated.",
            scheduleConfig: updatedConfig,
            doctorSchedule: savedDoctorSchedule
        });
    } catch (error) {
        console.error("Update schedule config error:", error?.message || "unknown_error");
        return res.status(500).json({
            success: false,
            message: "Unable to update schedule configuration."
        });
    }
};


// ==========================================
// EXPORT ALL APPOINTMENT CONTROLLERS
// ==========================================

module.exports = {
    invalidatePublicBookingCache,
    getPublicAppointmentOptions,
    getPublicDoctorSlots,
    createPublicAppointment,
    createPostBookingPatientAccount,
    getScheduleConfig,
    updateScheduleConfig,
    getAppointments,
    getAppointmentById,
    createAppointment,
    updateAppointment,
    deleteAppointment
};
