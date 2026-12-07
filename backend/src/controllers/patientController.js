
const {
    DIRECTORY_APPOINTMENT_STATUSES,
    CLINICAL_APPOINTMENT_STATUSES,
    getAuthenticatedDoctorId,
    getDoctorPatientIds,
    hasDoctorPatientAppointment
} = require("../services/doctorPatientAccess");
const { recordAuditLog } = require("../services/auditLogService");
const {
    requireBodyObject,
    isValidCalendarDate,
    mapPostgresErrorStatus
} = require("../utils/validation");

const PATIENT_COLUMNS = [
    "patient_id",
    "user_id",
    "date_of_birth",
    "gender",
    "blood_group",
    "address",
    "emergency_contact"
].join(", ");

const isValidId = (id) => /^[1-9]\d*$/.test(String(id)) &&
    Number.isSafeInteger(Number(id));

const getLinkedUser = async (req, userId, select = "user_id, full_name") => {
    if (userId === undefined || userId === null) return null;

    const { data, error } = await req.supabase
        .from("users")
        .select(select)
        .eq("user_id", userId)
        .maybeSingle();

    if (error) throw error;
    return data;
};

const serializePatient = (patient, user, role, view = "detail") => {
    const result = {
        patient_id: patient.patient_id,
        full_name: user?.full_name || null
    };

    if (view === "list") {
        if (role === "administrator" || role === "admin" || role === "receptionist") {
            result.email = user?.email || null;
            result.phone = user?.phone || null;
            result.status = user?.status || null;
            result.registered_at = user?.created_at || null;
        }
        return result;
    }

    if (role === "doctor") {
        return {
            ...result,
            date_of_birth: patient.date_of_birth,
            gender: patient.gender,
            blood_group: patient.blood_group
        };
    }

    if (role === "receptionist") {
        return {
            ...result,
            email: user?.email || null,
            phone: user?.phone || null,
            status: user?.status || null,
            date_of_birth: patient.date_of_birth,
            gender: patient.gender,
            address: patient.address
        };
    }

    if (role === "patient") {
        return {
            ...result,
            email: user?.email || null,
            phone: user?.phone || null,
            date_of_birth: patient.date_of_birth,
            gender: patient.gender,
            blood_group: patient.blood_group,
            address: patient.address,
            emergency_contact: patient.emergency_contact
        };
    }

    return {
        ...result,
        email: user?.email || null,
        phone: user?.phone || null,
        status: user?.status || null,
        date_of_birth: patient.date_of_birth,
        gender: patient.gender,
        blood_group: patient.blood_group,
        address: patient.address,
        emergency_contact: patient.emergency_contact
    };
};

const getPatientListColumns = () => {
    return "patient_id, user_id";
};

const getPatientListUserColumns = (role) => {
    if (role === "doctor") return "user_id, full_name";

    const columns = ["user_id", "full_name", "email", "phone", "status"];
    if (["administrator", "admin", "receptionist"].includes(role)) {
        columns.push("created_at");
    }
    return columns.join(", ");
};

const getPatientDetailColumns = (role) => {
    if (role === "doctor") {
        return "patient_id, user_id, date_of_birth, gender, blood_group";
    }
    if (role === "receptionist") {
        return "patient_id, user_id, date_of_birth, gender, address";
    }
    return PATIENT_COLUMNS;
};

const getPatients = async (req, res) => {
    try {
        const role = req.auth?.role;
        let patientIds = null;

        if (role === "doctor") {
            const doctorId = await getAuthenticatedDoctorId(req);
            if (doctorId === null) {
                return res.status(403).json({
                    success: false,
                    message: "A linked doctor profile is required."
                });
            }
            patientIds = await getDoctorPatientIds(
                req,
                doctorId,
                DIRECTORY_APPOINTMENT_STATUSES
            );
            if (patientIds.length === 0) {
                return res.status(200).json({
                    success: true,
                    count: 0,
                    patients: []
                });
            }
        }

        let patientQuery = req.supabase
            .from("patients")
            .select(getPatientListColumns())
            .order("patient_id", { ascending: true });

        if (patientIds !== null) {
            patientQuery = patientQuery.in("patient_id", patientIds);
        }

        const { data: patients, error: patientError } = await patientQuery;

        if (patientError) {
            console.error("Patient fetch error:", patientError);

            return res.status(500).json({
                success: false,
                message: "Unable to fetch patients."
            });
        }

        if (!patients || patients.length === 0) {
            return res.status(200).json({
                success: true,
                count: 0,
                patients: []
            });
        }

        const userIds = [
            ...new Set(
                patients
                    .map(patient => patient.user_id)
                    .filter(id => id !== null)
            )
        ];

        let users = [];

        // Fetch user information without password_hash
        if (userIds.length > 0) {
            const { data: userData, error: userError } =
                await req.supabase
                    .from("users")
                    .select(getPatientListUserColumns(role))
                    .in("user_id", userIds);

            if (userError) {
                console.error("User fetch error:", userError);

                return res.status(500).json({
                    success: false,
                    message: "Unable to fetch linked user details."
                });
            }

            users = userData || [];
        }

        const userMap = new Map(
            users.map(user => [String(user.user_id), user])
        );

        const result = patients.map(patient => {
            const user = userMap.get(String(patient.user_id)) || null;
            return serializePatient(patient, user, role, "list");
        });

        return res.status(200).json({
            success: true,
            count: result.length,
            patients: result
        });

    } catch (error) {
        console.error("Get patients exception:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


// GET PATIENT BY ID
const getPatientById = async (req, res) => {
    try {
        const { id } = req.params;
        const role = req.auth?.role;

        if (!isValidId(id)) {
            return res.status(404).json({
                success: false,
                message: "Patient not found."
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
            const authorized = await hasDoctorPatientAppointment(
                req,
                Number(id),
                doctorId,
                CLINICAL_APPOINTMENT_STATUSES
            );
            if (!authorized) {
                return res.status(404).json({
                    success: false,
                    message: "Patient not found."
                });
            }
        }

        const { data: patient, error } = await req.supabase
            .from("patients")
            .select(getPatientDetailColumns(role))
            .eq("patient_id", Number(id))
            .maybeSingle();

        if (error) {
            console.error("Get patient error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to fetch patient."
            });
        }

        if (!patient) {
            return res.status(404).json({
                success: false,
                message: "Patient not found."
            });
        }

        const userSelect = role === "doctor"
            ? "user_id, full_name"
            : "user_id, full_name, email, phone, status";
        const user = await getLinkedUser(req, patient.user_id, userSelect);

        return res.status(200).json({
            success: true,
            patient: serializePatient(patient, user, role)
        });

    } catch (error) {
        console.error("Get patient by ID exception:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

const getMyPatientProfile = async (req, res) => {
    try {
        const userId = req.auth?.profile?.user_id;
        if (req.auth?.role !== "patient" || userId === undefined || userId === null) {
            return res.status(403).json({
                success: false,
                message: "A linked patient profile is required."
            });
        }

        const { data: patient, error } = await req.supabase
            .from("patients")
            .select(PATIENT_COLUMNS)
            .eq("user_id", userId)
            .maybeSingle();

        if (error) throw error;
        if (!patient) {
            return res.status(404).json({
                success: false,
                code: "PATIENT_PROFILE_MISSING",
                message: "Patient profile not found. Contact reception or an administrator to link your patient profile."
            });
        }

        const user = await getLinkedUser(
            req,
            userId,
            "user_id, full_name, email, phone"
        );

        return res.status(200).json({
            success: true,
            patient: serializePatient(patient, user, "patient")
        });
    } catch (error) {
        console.error("Get patient self-profile error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to fetch patient profile."
        });
    }
};


// CREATE PATIENT
const createPatient = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            user_id,
            date_of_birth,
            gender,
            blood_group,
            address,
            emergency_contact
        } = body;

        if (!isValidId(user_id)) {
            return res.status(400).json({
                success: false,
                message: "A valid user_id is required."
            });
        }

        if (
            date_of_birth !== undefined &&
            date_of_birth !== null &&
            String(date_of_birth).trim() !== "" &&
            !isValidCalendarDate(String(date_of_birth))
        ) {
            return res.status(400).json({
                success: false,
                message: "date_of_birth must be a valid YYYY-MM-DD date."
            });
        }

        for (const [field, value] of Object.entries({ gender, blood_group, address, emergency_contact })) {
            if (value !== undefined && value !== null && typeof value !== "string") {
                return res.status(400).json({
                    success: false,
                    message: `${field} must be a string.`
                });
            }
        }

        // Check whether the user exists
        const { data: user, error: userError } = await req.supabase
            .from("users")
            .select("user_id, role")
            .eq("user_id", user_id)
            .maybeSingle();

        if (userError) {
            console.error("User verification error:", userError);

            return res.status(500).json({
                success: false,
                message: "Unable to verify user."
            });
        }

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found."
            });
        }

        if (user.role !== "patient") {
            return res.status(400).json({
                success: false,
                message: "Selected user does not have the patient role."
            });
        }

        // Prevent duplicate patient profiles
        const { data: existingPatient, error: existingError } =
            await req.supabase
                .from("patients")
                .select("patient_id")
                .eq("user_id", user_id)
                .maybeSingle();

        if (existingError) {
            console.error("Duplicate check error:", existingError);

            return res.status(500).json({
                success: false,
                message: "Unable to check existing patient."
            });
        }

        if (existingPatient) {
            return res.status(409).json({
                success: false,
                message: "Patient profile already exists."
            });
        }

        const { data: newPatient, error: insertError } =
            await req.supabase
                .from("patients")
                .insert([{
                    user_id,
                    date_of_birth: date_of_birth || null,
                    gender: gender || null,
                    blood_group: blood_group || null,
                    address: address || null,
                    emergency_contact: emergency_contact || null
                }])
                .select(req.auth.role === "administrator" || req.auth.role === "admin"
                    ? PATIENT_COLUMNS
                    : "patient_id, user_id, date_of_birth, gender, address")
                .single();

        if (insertError) {
            console.error("Create patient error:", insertError);

            return res.status(500).json({
                success: false,
                message: "Unable to create patient."
            });
        }

        await recordAuditLog({
            req,
            action: "PATIENT_CREATED",
            resource: "patients",
            resourceId: newPatient.patient_id,
            metadata: { user_id }
        });

        return res.status(201).json({
            success: true,
            message: "Patient created successfully.",
            patient: newPatient
        });

    } catch (error) {
        console.error("Create patient exception:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


// UPDATE PATIENT
const updatePatient = async (req, res) => {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid patient ID."
            });
        }

        const body = requireBodyObject(req, res);
        if (!body) return;

        const allowedFields = req.auth.role === "administrator" || req.auth.role === "admin"
            ? ["date_of_birth", "gender", "blood_group", "address", "emergency_contact"]
            : ["date_of_birth", "gender", "address"];

        const updates = {};

        for (const field of allowedFields) {
            if (Object.prototype.hasOwnProperty.call(body, field)) {
                const value = body[field];
                if (field === "date_of_birth") {
                    if (value !== null && String(value).trim() !== "" && !isValidCalendarDate(String(value))) {
                        return res.status(400).json({
                            success: false,
                            message: "date_of_birth must be a valid YYYY-MM-DD date."
                        });
                    }
                    updates[field] = value === null || String(value).trim() === "" ? null : String(value).trim();
                } else {
                    if (value !== null && typeof value !== "string") {
                        return res.status(400).json({
                            success: false,
                            message: `${field} must be a string.`
                        });
                    }
                    updates[field] = value === null ? null : value.trim() || null;
                }
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                success: false,
                message: "No valid fields provided for update."
            });
        }

        const { data: patient, error } = await req.supabase
            .from("patients")
            .update(updates)
            .eq("patient_id", id)
            .select(req.auth.role === "administrator" || req.auth.role === "admin"
                ? PATIENT_COLUMNS
                : "patient_id, date_of_birth, gender, address")
            .maybeSingle();

        if (error) {
            console.error("Update patient error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to update patient."
            });
        }

        if (!patient) {
            return res.status(404).json({
                success: false,
                message: "Patient not found or update not permitted."
            });
        }

        await recordAuditLog({
            req,
            action: "PATIENT_UPDATED",
            resource: "patients",
            resourceId: id,
            metadata: { updated_fields: Object.keys(updates) }
        });

        return res.status(200).json({
            success: true,
            message: "Patient updated successfully.",
            patient
        });

    } catch (error) {
        console.error("Update patient exception:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


// DELETE PATIENT
const deletePatient = async (req, res) => {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid patient ID."
            });
        }

        const { data: patient, error } = await req.supabase
            .from("patients")
            .delete()
            .eq("patient_id", id)
            .select("patient_id")
            .maybeSingle();

        if (error) {
            console.error("Delete patient error:", error);
            const status = mapPostgresErrorStatus(error, { foreignKeyStatus: 409 });
            return res.status(status).json({
                success: false,
                message: status === 409
                    ? "Cannot delete patient because linked clinical or billing records exist."
                    : "Unable to delete patient."
            });
        }

        if (!patient) {
            return res.status(404).json({
                success: false,
                message: "Patient not found or deletion not permitted."
            });
        }

        await recordAuditLog({
            req,
            action: "PATIENT_DELETED",
            resource: "patients",
            resourceId: id
        });

        return res.status(200).json({
            success: true,
            message: "Patient deleted successfully."
        });

    } catch (error) {
        console.error("Delete patient exception:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};


module.exports = {
    getPatients,
    getPatientById,
    getMyPatientProfile,
    createPatient,
    updatePatient,
    deletePatient
};
