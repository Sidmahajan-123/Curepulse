
const {
    CLINICAL_APPOINTMENT_STATUSES,
    getAuthenticatedDoctorId,
    hasDoctorPatientAppointment
} = require("../services/doctorPatientAccess");

const isValidId = (id) => {
    return (
        /^[1-9]\d*$/.test(String(id)) &&
        Number.isSafeInteger(Number(id))
    );
};

const isValidDate = (date) => {
    if (
        typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
        return false;
    }

    const parsedDate = new Date(`${date}T00:00:00Z`);

    return (
        !Number.isNaN(parsedDate.getTime()) &&
        parsedDate.toISOString().slice(0, 10) === date
    );
};

// API 39: Get All Medical Records
const getAllMedicalRecords = async (req, res) => {
    try {
        let doctorId = null;

        if (req.auth.role === "doctor") {
            doctorId = await getAuthenticatedDoctorId(req);

            if (doctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
        }

        let query = req.supabase
            .from("medical_records")
            .select("*")
            .order("record_id", { ascending: false });

        if (req.auth.role === "patient") {
            query = query.eq("patient_id", req.auth.patientId);
        } else if (doctorId !== null) {
            query = query.eq("doctor_id", doctorId);
        }

        const { data, error } = await query;

        if (error) {
            console.error("Get all medical records error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch medical records."
            });
        }

        let records = data || [];

        if (doctorId !== null) {
            const assignmentChecks = await Promise.all(records.map((record) =>
                hasDoctorPatientAppointment(
                    req,
                    record.patient_id,
                    doctorId,
                    CLINICAL_APPOINTMENT_STATUSES
                )
            ));
            records = records.filter((record, index) => assignmentChecks[index]);
        }

        return res.status(200).json({
            success: true,
            message: "Medical records fetched successfully.",
            count: records.length,
            data: records
        });

    } catch (error) {
        console.error("Get all medical records error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 40: Get Medical Record by ID
const getMedicalRecordById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid medical record ID."
            });
        }

        let doctorId = null;

        if (req.auth.role === "doctor") {
            doctorId = await getAuthenticatedDoctorId(req);

            if (doctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
        }

        let query = req.supabase
            .from("medical_records")
            .select("*")
            .eq("record_id", Number(id));

        if (req.auth.role === "patient") {
            query = query.eq("patient_id", req.auth.patientId);
        } else if (doctorId !== null) {
            query = query.eq("doctor_id", doctorId);
        }

        const { data, error } = await query.maybeSingle();

        if (error) {
            console.error("Get medical record by ID error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch medical record."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Medical record not found."
            });
        }

        if (
            doctorId !== null &&
            !await hasDoctorPatientAppointment(
                req,
                data.patient_id,
                doctorId,
                CLINICAL_APPOINTMENT_STATUSES
            )
        ) {
            return res.status(404).json({
                success: false,
                message: "Medical record not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Medical record fetched successfully.",
            data
        });

    } catch (error) {
        console.error("Get medical record by ID error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 41: Create Medical Record
const {
    requireBodyObject
} = require("../utils/validation");

const createMedicalRecord = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            patient_id,
            doctor_id,
            appointment_id,
            diagnosis,
            symptoms,
            treatment,
            notes,
            record_date
        } = body;

        if (!isValidId(patient_id)) {
            return res.status(400).json({
                success: false,
                message: "A valid patient_id is required."
            });
        }

        if (!["doctor", "admin", "administrator"].includes(req.auth?.role)) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to create medical records."
            });
        }

        let recordDoctorId = doctor_id;

        if (req.auth.role === "doctor") {
            const authenticatedDoctorId = await getAuthenticatedDoctorId(req);

            if (authenticatedDoctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }

            if (
                doctor_id !== undefined &&
                (!isValidId(doctor_id) ||
                    String(doctor_id) !== String(authenticatedDoctorId))
            ) {
                return res.status(403).json({
                    success: false,
                    message: "Doctors may only create records under their own profile."
                });
            }

            recordDoctorId = authenticatedDoctorId;

            if (!await hasDoctorPatientAppointment(
                req,
                patient_id,
                recordDoctorId,
                CLINICAL_APPOINTMENT_STATUSES
            )) {
                return res.status(403).json({
                    success: false,
                    message: "The patient is not assigned to this doctor."
                });
            }
        } else if (!isValidId(recordDoctorId)) {
            return res.status(400).json({
                success: false,
                message: "A valid doctor_id is required."
            });
        }

        if (
            appointment_id !== undefined &&
            appointment_id !== null &&
            !isValidId(appointment_id)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid appointment_id."
            });
        }

        if (
            appointment_id !== undefined &&
            appointment_id !== null &&
            !await hasDoctorPatientAppointment(
                req,
                patient_id,
                recordDoctorId,
                CLINICAL_APPOINTMENT_STATUSES,
                appointment_id
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "The appointment must belong to the selected patient and doctor."
            });
        }

        const textFields = {
            diagnosis,
            symptoms,
            treatment,
            notes
        };

        for (const [field, value] of Object.entries(textFields)) {
            if (
                value !== undefined &&
                value !== null &&
                typeof value !== "string"
            ) {
                return res.status(400).json({
                    success: false,
                    message: `${field} must be a string.`
                });
            }
        }

        const recordData = {
            patient_id: Number(patient_id),
            doctor_id: Number(recordDoctorId),
            appointment_id:
                appointment_id === undefined || appointment_id === null
                    ? null
                    : Number(appointment_id),
            diagnosis: diagnosis ?? null,
            symptoms: symptoms ?? null,
            treatment: treatment ?? null,
            notes: notes ?? null
        };

        if (record_date !== undefined) {
            if (record_date !== null && !isValidDate(record_date)) {
                return res.status(400).json({
                    success: false,
                    message: "record_date must be a valid date in YYYY-MM-DD format."
                });
            }

            if (record_date !== null) {
                recordData.record_date = record_date;
            }
        }

        const { data, error } = await req.supabase
            .from("medical_records")
            .insert([recordData])
            .select("*")
            .single();

        if (error) {
            console.error("Create medical record error:", error);

            if (error.code === "23503") {
                return res.status(400).json({
                    success: false,
                    message: "Invalid patient, doctor, or appointment reference."
                });
            }

            if (error.code === "23502") {
                return res.status(400).json({
                    success: false,
                    message: "A required database field is missing."
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to create medical record."
            });
        }

        return res.status(201).json({
            success: true,
            message: "Medical record created successfully.",
            data
        });

    } catch (error) {
        console.error("Create medical record error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 42: Update Medical Record
const updateMedicalRecord = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid medical record ID."
            });
        }

        if (![
            "doctor",
            "admin",
            "administrator"
        ].includes(req.auth?.role)) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to update medical records."
            });
        }

        let authenticatedDoctorId = null;

        if (req.auth.role === "doctor") {
            authenticatedDoctorId = await getAuthenticatedDoctorId(req);

            if (authenticatedDoctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
        }

        let existingRecordQuery = req.supabase
            .from("medical_records")
            .select("record_id, patient_id, doctor_id, appointment_id")
            .eq("record_id", Number(id));

        if (authenticatedDoctorId !== null) {
            existingRecordQuery = existingRecordQuery.eq(
                "doctor_id",
                authenticatedDoctorId
            );
        }

        const { data: existingRecord, error: existingRecordError } =
            await existingRecordQuery.maybeSingle();

        if (existingRecordError) throw existingRecordError;

        if (!existingRecord) {
            return res.status(404).json({
                success: false,
                message: "Medical record not found or not accessible."
            });
        }

        if (
            authenticatedDoctorId !== null &&
            !await hasDoctorPatientAppointment(
                req,
                existingRecord.patient_id,
                authenticatedDoctorId,
                CLINICAL_APPOINTMENT_STATUSES
            )
        ) {
            return res.status(403).json({
                success: false,
                message: "The patient is not assigned to this doctor."
            });
        }

        const body = requireBodyObject(req, res);
        if (!body) return;

        const allowedFields = [
            "patient_id",
            "doctor_id",
            "appointment_id",
            "diagnosis",
            "symptoms",
            "treatment",
            "notes",
            "record_date"
        ];

        const updateData = {};

        for (const field of allowedFields) {
            if (!Object.prototype.hasOwnProperty.call(body, field)) {
                continue;
            }

            const value = body[field];

            if (field === "patient_id" || field === "doctor_id") {
                if (!isValidId(value)) {
                    return res.status(400).json({
                        success: false,
                        message: `${field} must be a valid positive integer.`
                    });
                }

                if (
                    authenticatedDoctorId !== null &&
                    String(value) !== String(existingRecord[field])
                ) {
                    return res.status(403).json({
                        success: false,
                        message: `Doctors may not reassign ${field} on a medical record.`
                    });
                }

                if (authenticatedDoctorId !== null) {
                    continue;
                }

                updateData[field] = Number(value);
                continue;
            }

            if (field === "appointment_id") {
                if (value !== null && !isValidId(value)) {
                    return res.status(400).json({
                        success: false,
                        message: "appointment_id must be a valid positive integer or null."
                    });
                }

                updateData[field] =
                    value === null ? null : Number(value);

                continue;
            }

            if (
                ["diagnosis", "symptoms", "treatment", "notes"].includes(field)
            ) {
                if (value !== null && typeof value !== "string") {
                    return res.status(400).json({
                        success: false,
                        message: `${field} must be a string or null.`
                    });
                }

                updateData[field] = value;
                continue;
            }

            if (field === "record_date") {
                if (value !== null && !isValidDate(value)) {
                    return res.status(400).json({
                        success: false,
                        message: "record_date must be a valid date in YYYY-MM-DD format."
                    });
                }

                updateData[field] = value;
            }
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({
                success: false,
                message: "Provide at least one valid field to update."
            });
        }

        const nextPatientId = updateData.patient_id ?? existingRecord.patient_id;
        const nextDoctorId = updateData.doctor_id ?? existingRecord.doctor_id;
        const nextAppointmentId = Object.prototype.hasOwnProperty.call(
            updateData,
            "appointment_id"
        )
            ? updateData.appointment_id
            : existingRecord.appointment_id;

        if (
            authenticatedDoctorId !== null &&
            !await hasDoctorPatientAppointment(
                req,
                nextPatientId,
                authenticatedDoctorId,
                CLINICAL_APPOINTMENT_STATUSES
            )
        ) {
            return res.status(403).json({
                success: false,
                message: "The patient is not assigned to this doctor."
            });
        }

        if (
            nextAppointmentId !== null &&
            nextAppointmentId !== undefined &&
            (Object.prototype.hasOwnProperty.call(updateData, "appointment_id") ||
                Object.prototype.hasOwnProperty.call(updateData, "patient_id") ||
                Object.prototype.hasOwnProperty.call(updateData, "doctor_id")) &&
            !await hasDoctorPatientAppointment(
                req,
                nextPatientId,
                nextDoctorId,
                CLINICAL_APPOINTMENT_STATUSES,
                nextAppointmentId
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "The appointment must belong to the selected patient and doctor."
            });
        }

        let updateQuery = req.supabase
            .from("medical_records")
            .update(updateData)
            .eq("record_id", Number(id));

        if (authenticatedDoctorId !== null) {
            updateQuery = updateQuery.eq("doctor_id", authenticatedDoctorId);
        }

        const { data, error } = await updateQuery
            .select("*")
            .maybeSingle();

        if (error) {
            console.error("Update medical record error:", error);

            if (error.code === "23503") {
                return res.status(400).json({
                    success: false,
                    message: "Invalid patient, doctor, or appointment reference."
                });
            }

            if (error.code === "23502") {
                return res.status(400).json({
                    success: false,
                    message: "A required database field cannot be empty."
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to update medical record."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Medical record not found or not accessible."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Medical record updated successfully.",
            data
        });

    } catch (error) {
        console.error("Update medical record error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 43: Delete Medical Record
const deleteMedicalRecord = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate record ID
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid medical record ID."
            });
        }

        // Delete medical record
        const { data, error } = await req.supabase
            .from("medical_records")
            .delete()
            .eq("record_id", Number(id))
            .select("record_id")
            .maybeSingle();

        if (error) {
            console.error("Delete medical record error:", error);

            if (error.code === "23503") {
                return res.status(409).json({
                    success: false,
                    message: "This medical record is referenced by another record and cannot be deleted."
                });
            }

            return res.status(500).json({
                success: false,
                message: "Failed to delete medical record."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Medical record not found or not accessible."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Medical record deleted successfully.",
            deleted_record_id: data.record_id
        });

    } catch (error) {
        console.error("Delete medical record error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

module.exports = {
    getAllMedicalRecords,
    getMedicalRecordById,
    createMedicalRecord,
    updateMedicalRecord,
    deleteMedicalRecord
};
