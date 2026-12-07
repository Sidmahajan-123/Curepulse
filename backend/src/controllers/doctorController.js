
const {
    getDepartmentScope,
    isDepartmentScoped,
    assertDepartmentAccess,
    assertDepartmentQueryAndBody
} = require("../middleware/departmentScope");
const {
    isValidId,
    requireBodyObject,
    parseOptionalStrictNumber,
    mapPostgresErrorStatus
} = require("../utils/validation");

const invalidatePublicBookingCacheSafely = () => {
    try {
        require("./appointmentController").invalidatePublicBookingCache?.();
    } catch (cacheError) {
        if (cacheError?.code !== "MODULE_NOT_FOUND") {
            console.warn("Public booking cache invalidation warning:", cacheError?.message || "unknown");
        }
    }
};

// ==========================================
// API 13 - GET ALL DOCTORS
// ==========================================
const getDoctors = async (req, res) => {
    try {
        const queryViolation = assertDepartmentQueryAndBody(req);
        if (queryViolation) {
            return res.status(queryViolation.status).json({
                success: false,
                message: queryViolation.message
            });
        }

        // Patients only need directory-level information. Contact and internal
        // status fields are withheld from patient accounts.
        const isPatient = req.auth?.role === "patient";
        const userColumns = isPatient
            ? "user_id, full_name"
            : "user_id, full_name, email, phone, role, status";

        let query = req.supabase
            .from("doctors")
            .select(`
                doctor_id,
                user_id,
                department_id,
                specialization,
                qualification,
                experience_years,
                consultation_fee
            `)
            .order("doctor_id", { ascending: true });

        if (isDepartmentScoped(req)) {
            query = query.eq("department_id", getDepartmentScope(req).departmentId);
        } else if (req.query?.department_id !== undefined && String(req.query.department_id).trim() !== "") {
            if (!isValidId(req.query.department_id)) {
                return res.status(400).json({ success: false, message: "Invalid department_id filter." });
            }
            query = query.eq("department_id", Number(req.query.department_id));
        }

        const { data: doctors, error } = await query;

        if (error) throw error;

        if (!doctors || doctors.length === 0) {
            return res.status(200).json({
                success: true,
                count: 0,
                doctors: []
            });
        }

        const userIds = [
            ...new Set(doctors.map(d => d.user_id).filter(id => id !== null))
        ];

        const departmentIds = [
            ...new Set(doctors.map(d => d.department_id).filter(id => id !== null))
        ];

        let users = [];
        let departments = [];

        if (userIds.length > 0) {
            const { data, error } = await req.supabase
                .from("users")
                .select(userColumns)
                .in("user_id", userIds);

            if (error) throw error;
            users = data || [];
        }

        if (departmentIds.length > 0) {
            const { data, error } = await req.supabase
                .from("departments")
                .select("department_id, department_name")
                .in("department_id", departmentIds);

            if (error) throw error;
            departments = data || [];
        }

        const userMap = new Map(
            users.map(user => [String(user.user_id), user])
        );

        const departmentMap = new Map(
            departments.map(dept => [String(dept.department_id), dept])
        );

        const result = doctors.map(doctor => {
            const user = userMap.get(String(doctor.user_id));
            const department = departmentMap.get(
                String(doctor.department_id)
            );

            const entry = {
                ...doctor,
                full_name: user?.full_name || null,
                department_name: department?.department_name || null
            };

            if (!isPatient) {
                entry.email = user?.email || null;
                entry.phone = user?.phone || null;
                entry.role = user?.role || null;
                entry.status = user?.status || null;
            }

            return entry;
        });

        return res.status(200).json({
            success: true,
            count: result.length,
            doctors: result
        });

    } catch (error) {
        console.error("Get doctors error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch doctors."
        });
    }
};


// ==========================================
// API 14 - GET DOCTOR BY ID
// ==========================================
const getDoctorById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid doctor ID."
            });
        }

        const { data: doctor, error } = await req.supabase
            .from("doctors")
            .select("*")
            .eq("doctor_id", id)
            .maybeSingle();

        if (error) throw error;

        if (!doctor) {
            return res.status(404).json({
                success: false,
                message: "Doctor not found."
            });
        }

        if (isDepartmentScoped(req)) {
            const denied = doctor.department_id == null
                ? { status: 403, message: "You are not authorized for this department." }
                : assertDepartmentAccess(req, doctor.department_id);
            if (denied) {
                return res.status(denied.status).json({
                    success: false,
                    message: denied.message
                });
            }
        }

        let user = null;
        let department = null;
        const isPatient = req.auth?.role === "patient";

        if (doctor.user_id !== null) {
            const { data, error } = await req.supabase
                .from("users")
                .select(isPatient
                    ? "user_id, full_name"
                    : "user_id, full_name, email, phone, role, status")
                .eq("user_id", doctor.user_id)
                .maybeSingle();

            if (error) throw error;
            user = data;
        }

        if (doctor.department_id !== null) {
            const { data, error } = await req.supabase
                .from("departments")
                .select("department_id, department_name")
                .eq("department_id", doctor.department_id)
                .maybeSingle();

            if (error) throw error;
            department = data;
        }

        const doctorPayload = {
            ...doctor,
            full_name: user?.full_name || null,
            department_name: department?.department_name || null
        };

        if (!isPatient) {
            doctorPayload.email = user?.email || null;
            doctorPayload.phone = user?.phone || null;
            doctorPayload.role = user?.role || null;
            doctorPayload.status = user?.status || null;
        }

        return res.status(200).json({
            success: true,
            doctor: doctorPayload
        });

    } catch (error) {
        console.error("Get doctor by ID error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch doctor."
        });
    }
};


// ==========================================
// API 15 - CREATE DOCTOR
// ==========================================
const createDoctor = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            user_id,
            department_id,
            specialization,
            qualification,
            experience_years,
            consultation_fee
        } = body;

        if (!isValidId(user_id)) {
            return res.status(400).json({
                success: false,
                message: "A valid user_id is required."
            });
        }

        if (
            department_id !== undefined &&
            department_id !== null &&
            !isValidId(department_id)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid department_id."
            });
        }

        if (
            specialization !== undefined &&
            specialization !== null &&
            typeof specialization !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Specialization must be a string."
            });
        }

        if (
            qualification !== undefined &&
            qualification !== null &&
            typeof qualification !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Qualification must be a string."
            });
        }

        const experience = experience_years === undefined
            ? 0
            : parseOptionalStrictNumber(experience_years);

        if (experience === null || !Number.isInteger(experience) || experience < 0) {
            return res.status(400).json({
                success: false,
                message: "Experience must be a non-negative integer."
            });
        }

        const fee = consultation_fee === undefined
            ? 0
            : parseOptionalStrictNumber(consultation_fee);

        if (fee === null || !Number.isFinite(fee) || fee < 0) {
            return res.status(400).json({
                success: false,
                message: "Consultation fee must be a non-negative number."
            });
        }

        // Verify user
        const { data: user, error: userError } = await req.supabase
            .from("users")
            .select("user_id, role, status")
            .eq("user_id", user_id)
            .maybeSingle();

        if (userError) throw userError;

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found."
            });
        }

        if (user.role !== "doctor") {
            return res.status(400).json({
                success: false,
                message: "Selected user must have the doctor role."
            });
        }

        const doctorStatus = String(user.status || "").trim().toLowerCase();
        if (doctorStatus !== "active" && doctorStatus !== "approved") {
            return res.status(400).json({
                success: false,
                message: "Doctor user account is not active."
            });
        }

        // Check duplicate profile
        const { data: existingDoctor, error: duplicateError } =
            await req.supabase
                .from("doctors")
                .select("doctor_id")
                .eq("user_id", user_id)
                .maybeSingle();

        if (duplicateError) throw duplicateError;

        if (existingDoctor) {
            return res.status(409).json({
                success: false,
                message: "Doctor profile already exists."
            });
        }

        // Verify department
        if (department_id !== undefined && department_id !== null) {
            const { data: department, error: departmentError } =
                await req.supabase
                    .from("departments")
                    .select("department_id")
                    .eq("department_id", department_id)
                    .maybeSingle();

            if (departmentError) throw departmentError;

            if (!department) {
                return res.status(404).json({
                    success: false,
                    message: "Department not found."
                });
            }
        }

        const { data: newDoctor, error: insertError } =
            await req.supabase
                .from("doctors")
                .insert({
                    user_id,
                    department_id: department_id ?? null,
                    specialization: specialization?.trim() || null,
                    qualification: qualification?.trim() || null,
                    experience_years: experience,
                    consultation_fee: fee
                })
                .select()
                .single();

        if (insertError) {
            if (insertError.code === "23505") {
                return res.status(409).json({
                    success: false,
                    message: "Doctor profile already exists."
                });
            }
            throw insertError;
        }
        invalidatePublicBookingCacheSafely();

        return res.status(201).json({
            success: true,
            message: "Doctor created successfully.",
            doctor: newDoctor
        });

    } catch (error) {
        console.error("Create doctor error:", error);
        const status = mapPostgresErrorStatus(error);
        return res.status(status).json({
            success: false,
            message: status === 409 ? "Doctor profile already exists." : "Unable to create doctor."
        });
    }
};


// ==========================================
// API 16 - UPDATE DOCTOR
// ==========================================
const updateDoctor = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid doctor ID."
            });
        }

        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            department_id,
            specialization,
            qualification,
            experience_years,
            consultation_fee
        } = body;

        // Check doctor existence
        const { data: existingDoctor, error: doctorError } =
            await req.supabase
                .from("doctors")
                .select("doctor_id")
                .eq("doctor_id", id)
                .maybeSingle();

        if (doctorError) throw doctorError;

        if (!existingDoctor) {
            return res.status(404).json({
                success: false,
                message: "Doctor not found."
            });
        }

        const updateData = {};

        // Department validation
        if (department_id !== undefined) {
            if (department_id !== null && !isValidId(department_id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid department_id."
                });
            }

            if (department_id !== null) {
                const { data: department, error } = await req.supabase
                    .from("departments")
                    .select("department_id")
                    .eq("department_id", department_id)
                    .maybeSingle();

                if (error) throw error;

                if (!department) {
                    return res.status(404).json({
                        success: false,
                        message: "Department not found."
                    });
                }
            }

            updateData.department_id = department_id;
        }

        // Specialization validation
        if (specialization !== undefined) {
            if (
                specialization !== null &&
                typeof specialization !== "string"
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Specialization must be a string."
                });
            }

            updateData.specialization =
                specialization === null
                    ? null
                    : specialization.trim() || null;
        }

        // Qualification validation
        if (qualification !== undefined) {
            if (
                qualification !== null &&
                typeof qualification !== "string"
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Qualification must be a string."
                });
            }

            updateData.qualification =
                qualification === null
                    ? null
                    : qualification.trim() || null;
        }

        // Experience validation
        if (experience_years !== undefined) {
            const experience = Number(experience_years);

            if (
                experience_years === null ||
                !Number.isInteger(experience) ||
                experience < 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Experience must be a non-negative integer."
                });
            }

            updateData.experience_years = experience;
        }

        // Consultation fee validation
        if (consultation_fee !== undefined) {
            const fee = Number(consultation_fee);

            if (
                consultation_fee === null ||
                consultation_fee === "" ||
                !Number.isFinite(fee) ||
                fee < 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Consultation fee must be a non-negative number."
                });
            }

            updateData.consultation_fee = fee;
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({
                success: false,
                message: "Provide at least one field to update."
            });
        }

        // Update doctor
        const { data: updatedDoctor, error: updateError } =
            await req.supabase
                .from("doctors")
                .update(updateData)
                .eq("doctor_id", id)
                .select()
                .single();

        if (updateError) throw updateError;
        invalidatePublicBookingCacheSafely();

        return res.status(200).json({
            success: true,
            message: "Doctor updated successfully.",
            doctor: updatedDoctor
        });

    } catch (error) {
        console.error("Update doctor error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update doctor."
        });
    }
};


// ==========================================
// EXPORT CONTROLLERS
// ==========================================
module.exports = {
    getDoctors,
    getDoctorById,
    createDoctor,
    updateDoctor
};
