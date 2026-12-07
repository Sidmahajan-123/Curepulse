const { normalizeRole } = require("../middleware/roles");
const {
    emitNotification,
    emitRoleNotifications,
    resolvePatientUserId,
    resolveDoctorUserId
} = require("./notificationController");
const ALLOWED_ROLES = new Set(["administrator", "receptionist", "doctor"]);
const READ_ADMISSION_ROLES = new Set(["administrator", "receptionist", "doctor", "patient"]);
const DOCTOR_ASSIGNMENT_APPOINTMENT_STATUSES = Object.freeze([
    "scheduled",
    "confirmed",
    "completed"
]);
// These are the only admission status values evidenced by the existing
// admission workflow and tests. No doctor status transition is defined there.
const SUPPORTED_ADMISSION_STATUSES = new Set(["admitted", "discharged"]);

const isValidId = (id) => /^[1-9]\d*$/.test(String(id)) &&
    Number.isSafeInteger(Number(id));

const requireAdmissionRole = (req, res, allowedRoles = ALLOWED_ROLES) => {
    if (!req.auth?.profile) {
        res.status(401).json({
            success: false,
            message: "Authentication is required."
        });
        return null;
    }

    const role = normalizeRole(req.auth.role);
    if (!allowedRoles.has(role)) {
        res.status(403).json({
            success: false,
            message: "You do not have permission to manage admissions."
        });
        return null;
    }

    return role;
};

const getAuthenticatedDoctorId = async (req) => {
    const userId = req.auth?.profile?.user_id;

    if (userId === undefined || userId === null) return null;

    const { data, error } = await req.supabase
        .from("doctors")
        .select("doctor_id")
        .eq("user_id", userId)
        .maybeSingle();

    if (error) throw error;
    return data?.doctor_id ?? null;
};

// Appointments are the existing doctor-patient relationship in this project.
const hasDoctorPatientAssignment = async (req, patientId, doctorId) => {
    const { data, error } = await req.supabase
        .from("appointments")
        .select("appointment_id")
        .eq("patient_id", patientId)
        .eq("doctor_id", doctorId)
        .in("status", DOCTOR_ASSIGNMENT_APPOINTMENT_STATUSES)
        .limit(1)
        .maybeSingle();

    if (error) throw error;
    return Boolean(data);
};

const getDoctorIdOrReject = async (req, res, requestedDoctorId) => {
    const doctorId = await getAuthenticatedDoctorId(req);

    if (doctorId === null) {
        res.status(403).json({
            success: false,
            message: "A linked doctor profile is required."
        });
        return null;
    }

    if (
        requestedDoctorId !== undefined &&
        (!isValidId(requestedDoctorId) ||
            String(requestedDoctorId) !== String(doctorId))
    ) {
        res.status(403).json({
            success: false,
            message: "Doctors may only manage admissions under their own profile."
        });
        return null;
    }

    return doctorId;
};

const isValidAdmissionDate = (date) =>
    typeof date === "string" && !Number.isNaN(Date.parse(date));

// Best-effort bed status synchronization. Returns a Supabase error when the
// update fails, or null on success (including when no bed is linked). A
// database-level trigger/constraint is required to guarantee atomicity under
// concurrency; this application-level update keeps the common path consistent.
const setBedStatus = async (req, bedId, status) => {
    if (bedId === undefined || bedId === null) return null;

    const { error } = await req.supabase
        .from("beds")
        .update({ status })
        .eq("bed_id", Number(bedId));

    return error || null;
};

// API 27 - Create Admission
const createAdmission = async (req, res) => {
    try {
        const role = requireAdmissionRole(req, res);
        if (!role) return;

        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const {
            patient_id,
            doctor_id: requestedDoctorId,
            bed_id,
            admission_date,
            reason
        } = req.body;

        if (!isValidId(patient_id) || !isValidId(bed_id)) {
            return res.status(400).json({
                success: false,
                message: "Valid patient_id and bed_id are required."
            });
        }

        let admissionDoctorId = requestedDoctorId;

        if (role === "doctor") {
            admissionDoctorId = await getDoctorIdOrReject(
                req,
                res,
                requestedDoctorId
            );
            if (admissionDoctorId === null) return;

            const assigned = await hasDoctorPatientAssignment(
                req,
                Number(patient_id),
                admissionDoctorId
            );

            if (!assigned) {
                return res.status(403).json({
                    success: false,
                    message: "The patient is not assigned to this doctor."
                });
            }
        } else if (!isValidId(admissionDoctorId)) {
            return res.status(400).json({
                success: false,
                message: "A valid doctor_id is required."
            });
        }

        if (
            admission_date !== undefined &&
            admission_date !== null &&
            !isValidAdmissionDate(admission_date)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid admission_date."
            });
        }

        if (reason !== undefined && reason !== null && typeof reason !== "string") {
            return res.status(400).json({
                success: false,
                message: "Reason must be a string or null."
            });
        }

        const { data: bedRow, error: bedLookupError } = await req.supabase
            .from("beds")
            .select("bed_id, status")
            .eq("bed_id", Number(bed_id))
            .maybeSingle();

        if (!bedLookupError && bedRow && bedRow.status !== undefined) {
            if (String(bedRow.status).toLowerCase() !== "available") {
                return res.status(409).json({
                    success: false,
                    message: "Selected bed is not available."
                });
            }
        }

        const admissionData = {
            patient_id: Number(patient_id),
            doctor_id: Number(admissionDoctorId),
            bed_id: Number(bed_id),
            ...(admission_date !== undefined && { admission_date }),
            ...(reason !== undefined && { reason })
        };

        const { data, error } = await req.supabase
            .from("admissions")
            .insert([admissionData])
            .select("*")
            .single();

        if (error) {
            console.error("Create admission error:", error);

            if (error.code === "23503") {
                return res.status(400).json({
                    success: false,
                    message: "Invalid patient, doctor or bed reference."
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to create admission."
            });
        }

        // Mark the assigned bed as occupied. If this fails, remove the just
        // created admission so an admission cannot exist without its bed state.
        const bedError = await setBedStatus(req, admissionData.bed_id, "occupied");
        if (bedError) {
            console.error("Create admission bed update error:", bedError);

            try {
                await req.supabase
                    .from("admissions")
                    .delete()
                    .eq("admission_id", data.admission_id);
            } catch (cleanupError) {
                console.error(
                    "Admission rollback after bed update failure failed:",
                    cleanupError?.message
                );
            }

            return res.status(500).json({
                success: false,
                message: "Failed to create admission."
            });
        }

        const [admPatientUserId, admDoctorUserId] = await Promise.all([
            resolvePatientUserId(data.patient_id),
            resolveDoctorUserId(data.doctor_id)
        ]);
        const admTag = `ADM-${data.admission_id}`;
        await Promise.all([
            admPatientUserId != null
                ? emitNotification({
                    userId: admPatientUserId,
                    title: "Hospital Admission Recorded",
                    message: `Admission ${admTag} (Bed #${data.bed_id}) has been recorded for your care.`,
                    type: "general"
                })
                : Promise.resolve(false),
            admDoctorUserId != null
                ? emitNotification({
                    userId: admDoctorUserId,
                    title: "New Patient Admission",
                    message: `Patient #PAT-${data.patient_id} has been admitted under your care (${admTag}, Bed #${data.bed_id}).`,
                    type: "general"
                })
                : Promise.resolve(false),
            emitRoleNotifications({
                roles: ["receptionist", "administrator"],
                title: "Patient Admitted",
                message: `Admission ${admTag} created for Patient #PAT-${data.patient_id} in Bed #${data.bed_id}.`,
                type: "general"
            })
        ]);

        return res.status(201).json({
            success: true,
            message: "Admission created successfully.",
            data
        });
    } catch (error) {
        console.error("Create admission error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 28 - Get All Admissions
const getAdmissions = async (req, res) => {
    try {
        const role = requireAdmissionRole(req, res, READ_ADMISSION_ROLES);
        if (!role) return;

        let doctorId = null;
        if (role === "doctor") {
            doctorId = await getDoctorIdOrReject(req, res);
            if (doctorId === null) return;
        }

        let patientId = null;
        if (role === "patient") {
            patientId = req.auth?.patientId ?? null;
            if (patientId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked patient profile is required."
                });
            }
        }

        let query = req.supabase
            .from("admissions")
            .select("*")
            .order("admission_date", { ascending: false });

        if (doctorId !== null) {
            query = query.eq("doctor_id", doctorId);
        } else if (patientId !== null) {
            query = query.eq("patient_id", patientId);
        }

        const { data, error } = await query;

        if (error) {
            console.error("Get admissions error:", error);
            return res.status(500).json({
                success: false,
                message: "Failed to fetch admissions."
            });
        }

        let admissions = data || [];

        if (doctorId !== null) {
            const assignments = await Promise.all(admissions.map((admission) =>
                hasDoctorPatientAssignment(req, admission.patient_id, doctorId)
            ));
            admissions = admissions.filter((admission, index) => assignments[index]);
        }

        return res.status(200).json({
            success: true,
            message: admissions.length
                ? "Admissions fetched successfully."
                : "No admissions found.",
            count: admissions.length,
            data: admissions
        });
    } catch (error) {
        console.error("Get admissions error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 29 - Get Admission by ID
const getAdmissionById = async (req, res) => {
    try {
        const role = requireAdmissionRole(req, res, READ_ADMISSION_ROLES);
        if (!role) return;

        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid admission ID."
            });
        }

        let doctorId = null;
        if (role === "doctor") {
            doctorId = await getDoctorIdOrReject(req, res);
            if (doctorId === null) return;
        }

        let patientId = null;
        if (role === "patient") {
            patientId = req.auth?.patientId ?? null;
            if (patientId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked patient profile is required."
                });
            }
        }

        let query = req.supabase
            .from("admissions")
            .select("*")
            .eq("admission_id", Number(id));

        if (doctorId !== null) {
            query = query.eq("doctor_id", doctorId);
        } else if (patientId !== null) {
            query = query.eq("patient_id", patientId);
        }

        const { data, error } = await query.maybeSingle();

        if (error) {
            console.error("Get admission by ID error:", error);
            return res.status(500).json({
                success: false,
                message: "Failed to fetch admission."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Admission not found."
            });
        }

        if (
            doctorId !== null &&
            !await hasDoctorPatientAssignment(req, data.patient_id, doctorId)
        ) {
            return res.status(404).json({
                success: false,
                message: "Admission not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Admission fetched successfully.",
            data
        });
    } catch (error) {
        console.error("Get admission by ID error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 30 - Update Admission
const updateAdmission = async (req, res) => {
    try {
        const role = requireAdmissionRole(req, res);
        if (!role) return;

        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid admission ID."
            });
        }

        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        let doctorId = null;
        if (role === "doctor") {
            doctorId = await getDoctorIdOrReject(req, res);
            if (doctorId === null) return;
        }

        let existingQuery = req.supabase
            .from("admissions")
            .select("admission_id, patient_id, doctor_id, bed_id, status")
            .eq("admission_id", Number(id));

        if (doctorId !== null) {
            existingQuery = existingQuery.eq("doctor_id", doctorId);
        }

        const { data: existing, error: lookupError } =
            await existingQuery.maybeSingle();

        if (lookupError) {
            console.error("Admission lookup error:", lookupError);
            return res.status(500).json({
                success: false,
                message: "Failed to verify admission."
            });
        }

        if (!existing) {
            return res.status(404).json({
                success: false,
                message: "Admission not found."
            });
        }

        if (
            doctorId !== null &&
            !await hasDoctorPatientAssignment(req, existing.patient_id, doctorId)
        ) {
            return res.status(403).json({
                success: false,
                message: "The patient is not assigned to this doctor."
            });
        }

        if (doctorId !== null) {
            const doctorProhibitedFields = [
                "patient_id",
                "doctor_id",
                "bed_id",
                "admission_date"
            ];
            if (doctorProhibitedFields.some((field) =>
                Object.prototype.hasOwnProperty.call(req.body, field)
            )) {
                return res.status(403).json({
                    success: false,
                    message: "Doctors may not change admission ownership, bed or date."
                });
            }

            if (Object.prototype.hasOwnProperty.call(req.body, "status")) {
                return res.status(403).json({
                    success: false,
                    message: "Doctors may not change admission status."
                });
            }
        }

        const allowedFields = [
            "patient_id",
            "doctor_id",
            "bed_id",
            "admission_date",
            "reason",
            "status"
        ];
        if (!allowedFields.some((field) =>
            Object.prototype.hasOwnProperty.call(req.body, field)
        )) {
            return res.status(400).json({
                success: false,
                message: "At least one field is required for update."
            });
        }

        const updateData = {};

        if (req.body.patient_id !== undefined) {
            if (!isValidId(req.body.patient_id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid patient_id."
                });
            }
            if (
                doctorId !== null &&
                String(req.body.patient_id) !== String(existing.patient_id)
            ) {
                return res.status(403).json({
                    success: false,
                    message: "Doctors may not reassign an admission to another patient."
                });
            }
            if (doctorId === null) updateData.patient_id = Number(req.body.patient_id);
        }

        if (req.body.doctor_id !== undefined) {
            if (!isValidId(req.body.doctor_id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid doctor_id."
                });
            }
            if (
                doctorId !== null &&
                String(req.body.doctor_id) !== String(doctorId)
            ) {
                return res.status(403).json({
                    success: false,
                    message: "Doctors may not reassign an admission to another doctor."
                });
            }
            if (doctorId === null) updateData.doctor_id = Number(req.body.doctor_id);
        }

        if (req.body.bed_id !== undefined) {
            if (!isValidId(req.body.bed_id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid bed_id."
                });
            }
            updateData.bed_id = Number(req.body.bed_id);
        }

        if (req.body.admission_date !== undefined) {
            if (
                req.body.admission_date !== null &&
                !isValidAdmissionDate(req.body.admission_date)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid admission_date."
                });
            }
            updateData.admission_date = req.body.admission_date;
        }

        if (req.body.reason !== undefined) {
            if (req.body.reason !== null && typeof req.body.reason !== "string") {
                return res.status(400).json({
                    success: false,
                    message: "Reason must be a string or null."
                });
            }
            updateData.reason = req.body.reason;
        }

        if (req.body.status !== undefined) {
            if (
                typeof req.body.status !== "string" ||
                !SUPPORTED_ADMISSION_STATUSES.has(
                    req.body.status.trim().toLowerCase()
                )
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid admission status."
                });
            }
            updateData.status = req.body.status.trim().toLowerCase();
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({
                success: false,
                message: "Provide at least one field to update."
            });
        }

        const resultingPatientId = updateData.patient_id ?? existing.patient_id;
        const resultingDoctorId = doctorId ?? updateData.doctor_id ?? existing.doctor_id;

        if (
            doctorId !== null &&
            !await hasDoctorPatientAssignment(req, resultingPatientId, resultingDoctorId)
        ) {
            return res.status(403).json({
                success: false,
                message: "The patient is not assigned to this doctor."
            });
        }

        // Determine bed status changes so the bed stays consistent with the
        // admission. Bed updates run before the admission write so the
        // admission row is the final write; on failure the bed changes are
        // reverted on a best-effort basis.
        const bedChanges = [];
        const existingBedId = existing.bed_id;
        const nextBedId =
            updateData.bed_id !== undefined ? updateData.bed_id : existingBedId;
        const existingStatus = String(existing.status || "").toLowerCase();
        const nextStatus =
            updateData.status !== undefined
                ? String(updateData.status).toLowerCase()
                : existingStatus;

        if (
            updateData.bed_id !== undefined &&
            String(updateData.bed_id) !== String(existingBedId)
        ) {
            if (existingBedId !== undefined && existingBedId !== null) {
                bedChanges.push({
                    bedId: existingBedId,
                    status: "available",
                    previousStatus: existingStatus === "discharged" ? "available" : "occupied"
                });
            }
            if (nextStatus !== "discharged") {
                bedChanges.push({
                    bedId: updateData.bed_id,
                    status: "occupied",
                    previousStatus: "available"
                });
            }
        } else if (updateData.status !== undefined) {
            const wasDischarged = existingStatus === "discharged";
            if (nextStatus === "discharged" && !wasDischarged) {
                bedChanges.push({ bedId: nextBedId, status: "available", previousStatus: "occupied" });
            } else if (nextStatus === "admitted" && wasDischarged) {
                bedChanges.push({ bedId: nextBedId, status: "occupied", previousStatus: "available" });
            }
        }

        const appliedBedChanges = [];
        for (const change of bedChanges) {
            const bedError = await setBedStatus(req, change.bedId, change.status);
            if (bedError) {
                console.error("Admission bed update error:", bedError);
                for (const applied of appliedBedChanges.reverse()) {
                    await setBedStatus(req, applied.bedId, applied.previousStatus).catch(() => {});
                }

                return res.status(500).json({
                    success: false,
                    message: "Failed to update admission."
                });
            }
            appliedBedChanges.push(change);
        }

        let updateQuery = req.supabase
            .from("admissions")
            .update(updateData)
            .eq("admission_id", Number(id));

        if (doctorId !== null) {
            updateQuery = updateQuery.eq("doctor_id", doctorId);
        }

        const { data, error } = await updateQuery
            .select("*")
            .maybeSingle();

        if (error) {
            console.error("Update admission error:", error);

            for (const change of bedChanges) {
                const revertStatus =
                    change.status === "available" ? "occupied" : "available";
                try {
                    await setBedStatus(req, change.bedId, revertStatus);
                } catch (revertError) {
                    console.error(
                        "Admission bed revert failed:",
                        revertError?.message
                    );
                }
            }

            if (error.code === "23503") {
                return res.status(400).json({
                    success: false,
                    message: "Invalid patient, doctor or bed reference."
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to update admission."
            });
        }

        if (!data) {
            for (const change of bedChanges) {
                const revertStatus =
                    change.status === "available" ? "occupied" : "available";
                try {
                    await setBedStatus(req, change.bedId, revertStatus);
                } catch (revertError) {
                    console.error(
                        "Admission bed revert failed:",
                        revertError?.message
                    );
                }
            }

            return res.status(404).json({
                success: false,
                message: "Admission not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Admission updated successfully.",
            data
        });
    } catch (error) {
        console.error("Update admission error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

module.exports = {
    createAdmission,
    getAdmissions,
    getAdmissionById,
    updateAdmission
};
