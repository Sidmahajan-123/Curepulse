
const {
    CLINICAL_APPOINTMENT_STATUSES,
    getAuthenticatedDoctorId,
    getDoctorPatientIds,
    hasDoctorPatientAppointment
} = require("../services/doctorPatientAccess");

const { normalizeRole } = require("../middleware/roles");
const {
    emitNotification,
    emitRoleNotifications,
    resolvePatientUserId,
    resolveDoctorUserId
} = require("./notificationController");
const DISCHARGE_ROLES = new Set(["administrator", "receptionist", "doctor"]);
const READ_DISCHARGE_ROLES = new Set(["administrator", "receptionist", "doctor", "patient"]);

const isValidId = (id) => {
    return /^[1-9]\d*$/.test(String(id)) &&
        Number.isSafeInteger(Number(id));
};

const requireDischargeRole = (req, res, allowed = DISCHARGE_ROLES) => {
    if (!req.auth?.profile) {
        res.status(401).json({
            success: false,
            message: "Authentication is required."
        });
        return null;
    }

    const role = normalizeRole(req.auth.role);
    if (!allowed.has(role)) {
        res.status(403).json({
            success: false,
            message: "You do not have permission to manage discharge records."
        });
        return null;
    }

    return role;
};

const getDoctorAdmission = async (req, admissionId, doctorId) => {
    const { data: admission, error } = await req.supabase
        .from("admissions")
        .select("admission_id, patient_id, doctor_id, bed_id")
        .eq("admission_id", Number(admissionId))
        .eq("doctor_id", doctorId)
        .maybeSingle();

    if (error) throw error;
    if (!admission) return null;

    const assigned = await hasDoctorPatientAppointment(
        req,
        admission.patient_id,
        doctorId,
        CLINICAL_APPOINTMENT_STATUSES
    );

    return assigned ? admission : null;
};

const getDoctorAdmissionIds = async (req, doctorId) => {
    const { data: admissions, error } = await req.supabase
        .from("admissions")
        .select("admission_id, patient_id, doctor_id")
        .eq("doctor_id", doctorId);

    if (error) throw error;
    if (!admissions?.length) return [];

    const patientIds = new Set((await getDoctorPatientIds(
        req,
        doctorId,
        CLINICAL_APPOINTMENT_STATUSES
    )).map(String));

    return admissions
        .filter((admission) => patientIds.has(String(admission.patient_id)))
        .map((admission) => admission.admission_id);
};

// Best-effort bed status synchronization used when a discharge frees the bed.
// Returns a Supabase error when the update fails, or null on success (including
// when no bed is linked). Database-level constraints/triggers are required to
// guarantee atomicity under concurrency.
const setBedStatus = async (req, bedId, status) => {
    if (bedId === undefined || bedId === null) return null;

    const { error } = await req.supabase
        .from("beds")
        .update({ status })
        .eq("bed_id", Number(bedId));

    return error || null;
};


// API 31 - Create Discharge
const createDischarge = async (req, res) => {
    try {
        const role = requireDischargeRole(req, res);
        if (!role) return;

        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const {
            admission_id,
            discharge_date,
            discharge_summary,
            follow_up_instructions,
            final_diagnosis
        } = req.body;

        if (!isValidId(admission_id)) {
            return res.status(400).json({
                success: false,
                message: "Valid admission_id is required."
            });
        }

        const doctorCreateFields = new Set([
            "admission_id",
            "discharge_date",
            "discharge_summary",
            "follow_up_instructions",
            "final_diagnosis"
        ]);
        if (role === "doctor" && Object.keys(req.body).some((field) => !doctorCreateFields.has(field))) {
            return res.status(403).json({
                success: false,
                message: "Doctors may only submit discharge fields supported by this workflow."
            });
        }

        if (
            discharge_date !== undefined &&
            discharge_date !== null &&
            (
                typeof discharge_date !== "string" ||
                Number.isNaN(Date.parse(discharge_date))
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid discharge_date."
            });
        }

        const textFields = {
            discharge_summary,
            follow_up_instructions,
            final_diagnosis
        };

        for (const [field, value] of Object.entries(textFields)) {
            if (
                value !== undefined &&
                value !== null &&
                typeof value !== "string"
            ) {
                return res.status(400).json({
                    success: false,
                    message: `${field} must be a string or null.`
                });
            }
        }

        let admission;
        if (role === "doctor") {
            const doctorId = await getAuthenticatedDoctorId(req);
            if (doctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
            admission = await getDoctorAdmission(req, admission_id, doctorId);
            if (!admission) {
                return res.status(404).json({
                    success: false,
                    message: "Admission not found."
                });
            }
        } else {
            const { data, error: admissionError } = await req.supabase
                .from("admissions")
                .select("admission_id, patient_id, doctor_id, bed_id")
                .eq("admission_id", Number(admission_id))
                .maybeSingle();

            if (admissionError) {
                console.error("Admission lookup error:", admissionError);
                return res.status(500).json({
                    success: false,
                    message: "Failed to verify admission."
                });
            }
            admission = data;
        }

        if (!admission) {
            return res.status(404).json({
                success: false,
                message: "Admission not found."
            });
        }

        // Check for existing discharge
        const { data: existingDischarge, error: checkError } =
            await req.supabase
                .from("discharges")
                .select("discharge_id")
                .eq("admission_id", Number(admission_id))
                .limit(1)
                .maybeSingle();

        if (checkError) {
            console.error("Discharge check error:", checkError);

            return res.status(500).json({
                success: false,
                message: "Failed to check existing discharge."
            });
        }

        if (existingDischarge) {
            return res.status(409).json({
                success: false,
                message: "A discharge record already exists for this admission."
            });
        }

        const dischargeData = {
            admission_id: Number(admission_id)
        };

        if (discharge_date !== undefined) {
            dischargeData.discharge_date = discharge_date;
        }

        if (discharge_summary !== undefined) {
            dischargeData.discharge_summary = discharge_summary;
        }

        if (follow_up_instructions !== undefined) {
            dischargeData.follow_up_instructions =
                follow_up_instructions;
        }

        if (final_diagnosis !== undefined) {
            dischargeData.final_diagnosis = final_diagnosis;
        }

        const { data, error } = await req.supabase
            .from("discharges")
            .insert([dischargeData])
            .select("*")
            .single();

        if (error) {
            console.error("Create discharge error:", error);

            if (error.code === "23503") {
                return res.status(400).json({
                    success: false,
                    message: "Invalid admission reference."
                });
            }

            if (error.code === "23505") {
                return res.status(409).json({
                    success: false,
                    message: "A discharge record already exists."
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to create discharge."
            });
        }

        // Free the bed linked to the admission and mark admission discharged.
        // If freeing the bed fails, remove the just created discharge so a
        // discharge cannot exist without the bed update.
        const bedError = await setBedStatus(req, admission.bed_id, "available");
        if (bedError) {
            console.error("Discharge bed update error:", bedError);

            try {
                await req.supabase
                    .from("discharges")
                    .delete()
                    .eq("discharge_id", data.discharge_id);
            } catch (cleanupError) {
                console.error(
                    "Discharge rollback after bed update failure failed:",
                    cleanupError?.message
                );
            }

            return res.status(500).json({
                success: false,
                message: "Failed to create discharge."
            });
        }

        const { error: admissionUpdateError } = await req.supabase
            .from("admissions")
            .update({ status: "discharged" })
            .eq("admission_id", Number(admission_id));

        if (admissionUpdateError) {
            console.warn(
                "Discharge created but admission status update failed:",
                admissionUpdateError.message || admissionUpdateError
            );
        }

        const [dscPatientUserId, dscDoctorUserId] = await Promise.all([
            admission.patient_id != null ? resolvePatientUserId(admission.patient_id) : Promise.resolve(null),
            admission.doctor_id != null ? resolveDoctorUserId(admission.doctor_id) : Promise.resolve(null)
        ]);
        const dscTag = `DSC-${data.discharge_id}`;
        const admTag = `ADM-${admission.admission_id}`;
        await Promise.all([
            dscPatientUserId != null
                ? emitNotification({
                    userId: dscPatientUserId,
                    title: "Hospital Discharge Completed",
                    message: `Your discharge ${dscTag} for admission ${admTag} has been completed.`,
                    type: "general"
                })
                : Promise.resolve(false),
            dscDoctorUserId != null
                ? emitNotification({
                    userId: dscDoctorUserId,
                    title: "Patient Discharged",
                    message: `Discharge ${dscTag} for Patient #PAT-${admission.patient_id ?? "—"} (${admTag}) is complete.`,
                    type: "general"
                })
                : Promise.resolve(false),
            emitRoleNotifications({
                roles: ["receptionist", "administrator"],
                title: "Discharge Completed",
                message: `Discharge ${dscTag} completed for admission ${admTag} (Bed #${admission.bed_id ?? "—"} released).`,
                type: "general"
            })
        ]);

        return res.status(201).json({
            success: true,
            message: "Discharge created successfully.",
            data
        });

    } catch (error) {
        console.error("Create discharge error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


// API 32 - Get All Discharges
const getAllDischarges = async (req, res) => {
    try {
        const role = requireDischargeRole(req, res, READ_DISCHARGE_ROLES);
        if (!role) return;

        let query = req.supabase
            .from("discharges")
            .select("*");

        if (role === "patient") {
            const patientId = req.auth?.patientId ?? null;
            if (patientId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked patient profile is required."
                });
            }
            const { data: patientAdmissions, error: admErr } = await req.supabase
                .from("admissions")
                .select("admission_id")
                .eq("patient_id", patientId);
            if (admErr) throw admErr;
            const admissionIds = (patientAdmissions || []).map((a) => a.admission_id);
            if (!admissionIds.length) {
                return res.status(200).json({
                    success: true,
                    message: "No discharge records found.",
                    count: 0,
                    data: []
                });
            }
            query = query.in("admission_id", admissionIds);
        } else if (role === "doctor") {
            const doctorId = await getAuthenticatedDoctorId(req);
            if (doctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
            const admissionIds = await getDoctorAdmissionIds(req, doctorId);
            if (!admissionIds.length) {
                return res.status(200).json({
                    success: true,
                    message: "No discharge records found.",
                    count: 0,
                    data: []
                });
            }
            query = query.in("admission_id", admissionIds);
        }

        const { data, error } = await query.order("discharge_date", {
            ascending: false
        });

        if (error) {
            console.error("Get all discharges error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch discharge records."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Discharge records fetched successfully.",
            count: data.length,
            data
        });

    } catch (error) {
        console.error("Get all discharges error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


// API 33 - Get Discharge by ID
const getDischargeById = async (req, res) => {
    try {
        const role = requireDischargeRole(req, res, READ_DISCHARGE_ROLES);
        if (!role) return;

        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid discharge ID."
            });
        }

        const { data, error } = await req.supabase
            .from("discharges")
            .select("*")
            .eq("discharge_id", Number(id))
            .maybeSingle();

        if (error) {
            console.error("Get discharge by ID error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch discharge record."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Discharge record not found."
            });
        }

        if (role === "patient") {
            const patientId = req.auth?.patientId ?? null;
            if (patientId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked patient profile is required."
                });
            }
            const { data: patientAdm, error: admErr } = await req.supabase
                .from("admissions")
                .select("admission_id")
                .eq("admission_id", data.admission_id)
                .eq("patient_id", patientId)
                .maybeSingle();
            if (admErr) throw admErr;
            if (!patientAdm) {
                return res.status(404).json({
                    success: false,
                    message: "Discharge record not found."
                });
            }
        } else if (role === "doctor") {
            const doctorId = await getAuthenticatedDoctorId(req);
            if (doctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
            const admission = await getDoctorAdmission(req, data.admission_id, doctorId);
            if (!admission) {
                return res.status(404).json({
                    success: false,
                    message: "Discharge record not found."
                });
            }
        }

        return res.status(200).json({
            success: true,
            message: "Discharge record fetched successfully.",
            data
        });

    } catch (error) {
        console.error("Get discharge by ID error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


// API 34 - Update Discharge
const updateDischarge = async (req, res) => {
    try {
        const role = requireDischargeRole(req, res);
        if (!role) return;

        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const { id } = req.params;

        const {
            discharge_date,
            discharge_summary,
            follow_up_instructions,
            final_diagnosis
        } = req.body;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid discharge ID."
            });
        }

        const doctorUpdateFields = new Set([
            "discharge_date",
            "discharge_summary",
            "follow_up_instructions",
            "final_diagnosis"
        ]);
        if (role === "doctor" && Object.keys(req.body).some((field) => !doctorUpdateFields.has(field))) {
            return res.status(403).json({
                success: false,
                message: "Doctors may not change discharge or ownership identifiers."
            });
        }

        const allowedFields = [
            "discharge_date",
            "discharge_summary",
            "follow_up_instructions",
            "final_diagnosis"
        ];

        const hasUpdate = allowedFields.some(field =>
            Object.prototype.hasOwnProperty.call(req.body, field)
        );

        if (!hasUpdate) {
            return res.status(400).json({
                success: false,
                message: "At least one field is required for update."
            });
        }

        const updateData = {};

        if (discharge_date !== undefined) {
            if (
                discharge_date !== null &&
                (
                    typeof discharge_date !== "string" ||
                    Number.isNaN(Date.parse(discharge_date))
                )
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid discharge_date."
                });
            }

            updateData.discharge_date = discharge_date;
        }

        const textFields = {
            discharge_summary,
            follow_up_instructions,
            final_diagnosis
        };

        for (const [field, value] of Object.entries(textFields)) {
            if (value !== undefined) {
                if (value !== null && typeof value !== "string") {
                    return res.status(400).json({
                        success: false,
                        message: `${field} must be a string or null.`
                    });
                }

                updateData[field] = value;
            }
        }

        // Check whether discharge exists
        const { data: existingDischarge, error: checkError } =
            await req.supabase
                .from("discharges")
                .select("discharge_id, admission_id")
                .eq("discharge_id", Number(id))
                .maybeSingle();

        if (checkError) {
            console.error("Discharge lookup error:", checkError);

            return res.status(500).json({
                success: false,
                message: "Failed to verify discharge record."
            });
        }

        if (!existingDischarge) {
            return res.status(404).json({
                success: false,
                message: "Discharge record not found."
            });
        }

        let doctorId = null;
        if (role === "doctor") {
            doctorId = await getAuthenticatedDoctorId(req);
            if (doctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
            const admission = await getDoctorAdmission(req, existingDischarge.admission_id, doctorId);
            if (!admission) {
                return res.status(404).json({
                    success: false,
                    message: "Discharge record not found."
                });
            }
        }

        let updateQuery = req.supabase
            .from("discharges")
            .update(updateData)
            .eq("discharge_id", Number(id));

        if (role === "doctor") {
            updateQuery = updateQuery.eq("admission_id", existingDischarge.admission_id);
        }

        const { data, error } = await updateQuery.select("*").single();

        if (error) {
            console.error("Update discharge error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to update discharge record."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Discharge updated successfully.",
            data
        });

    } catch (error) {
        console.error("Update discharge error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


// API 35 - Delete Discharge
const deleteDischarge = async (req, res) => {
    try {
        const role = requireDischargeRole(req, res, new Set(["administrator"]));
        if (!role) return;

        const { id } = req.params;

        // Validate discharge ID
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid discharge ID."
            });
        }

        // Check whether discharge exists
        const { data: existingDischarge, error: checkError } =
            await req.supabase
                .from("discharges")
                .select("discharge_id")
                .eq("discharge_id", Number(id))
                .maybeSingle();

        if (checkError) {
            console.error("Discharge lookup error:", checkError);

            return res.status(500).json({
                success: false,
                message: "Failed to verify discharge record."
            });
        }

        if (!existingDischarge) {
            return res.status(404).json({
                success: false,
                message: "Discharge record not found."
            });
        }

        // Delete discharge record
        const { data, error } = await req.supabase
            .from("discharges")
            .delete()
            .eq("discharge_id", Number(id))
            .select("discharge_id")
            .maybeSingle();

        if (error) {
            console.error("Delete discharge error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to delete discharge record."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Discharge record not found or could not be deleted."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Discharge deleted successfully.",
            deleted_discharge_id: data.discharge_id
        });

    } catch (error) {
        console.error("Delete discharge error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


// Export all discharge APIs
module.exports = {
    createDischarge,
    getAllDischarges,
    getDischargeById,
    updateDischarge,
    deleteDischarge
};
