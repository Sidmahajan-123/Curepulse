
const {
    getDepartmentScope,
    isDepartmentScoped,
    assertDepartmentAccess,
    assertDepartmentQueryAndBody
} = require("../middleware/departmentScope");
const {
    isValidId,
    requireBodyObject,
    escapeLikePattern,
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
// API 17 - GET ALL DEPARTMENTS
// GET /api/departments
// ==========================================

const getDepartments = async (req, res) => {
    try {
        const queryViolation = assertDepartmentQueryAndBody(req);
        if (queryViolation) {
            return res.status(queryViolation.status).json({
                success: false,
                message: queryViolation.message
            });
        }

        let query = req.supabase
            .from("departments")
            .select("*")
            .order("department_id", { ascending: true });

        if (isDepartmentScoped(req)) {
            query = query.eq("department_id", getDepartmentScope(req).departmentId);
        }

        const { data: departments, error } = await query;

        if (error) throw error;

        return res.status(200).json({
            success: true,
            message: "Departments fetched successfully.",
            count: departments.length,
            departments
        });

    } catch (error) {
        console.error("Get departments error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch departments."
        });
    }
};


// ==========================================
// API 18 - GET DEPARTMENT BY ID
// GET /api/departments/:id
// ==========================================

const getDepartmentById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid department ID."
            });
        }

        const denied = assertDepartmentAccess(req, id);
        if (denied) {
            return res.status(denied.status).json({
                success: false,
                message: denied.message
            });
        }

        const { data: department, error } = await req.supabase
            .from("departments")
            .select("*")
            .eq("department_id", id)
            .maybeSingle();

        if (error) throw error;

        if (!department) {
            return res.status(404).json({
                success: false,
                message: "Department not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Department fetched successfully.",
            department
        });

    } catch (error) {
        console.error("Get department by ID error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch department."
        });
    }
};


// ==========================================
// API 19 - CREATE DEPARTMENT
// POST /api/departments
// ==========================================

const createDepartment = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            department_name,
            description,
            status
        } = body;

        if (
            typeof department_name !== "string" ||
            !department_name.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Department name is required."
            });
        }

        if (
            description !== undefined &&
            description !== null &&
            typeof description !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Description must be a string."
            });
        }

        const departmentStatus = status === undefined
            ? "active"
            : status;

        if (
            typeof departmentStatus !== "string" ||
            !["active", "inactive"].includes(
                departmentStatus.toLowerCase()
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Status must be active or inactive."
            });
        }

        const departmentName = department_name.trim();

        const { data: existingDepartment, error: duplicateError } =
            await req.supabase
                .from("departments")
                .select("department_id")
                .ilike("department_name", escapeLikePattern(departmentName))
                .maybeSingle();

        if (duplicateError) throw duplicateError;

        if (existingDepartment) {
            return res.status(409).json({
                success: false,
                message: "Department already exists."
            });
        }

        const { data: newDepartment, error: insertError } =
            await req.supabase
                .from("departments")
                .insert({
                    department_name: departmentName,
                    description: description?.trim() || null,
                    status: departmentStatus.toLowerCase()
                })
                .select("*")
                .single();

        if (insertError) throw insertError;
        invalidatePublicBookingCacheSafely();

        return res.status(201).json({
            success: true,
            message: "Department created successfully.",
            department: newDepartment
        });

    } catch (error) {
        console.error("Create department error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to create department."
        });
    }
};


// ==========================================
// API 20 - UPDATE DEPARTMENT
// PUT /api/departments/:id
// ==========================================

const updateDepartment = async (req, res) => {
    try {
        const { id } = req.params;

        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            department_name,
            description,
            status
        } = body;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid department ID."
            });
        }

        const denied = assertDepartmentAccess(req, id);
        if (denied) {
            return res.status(denied.status).json({
                success: false,
                message: denied.message
            });
        }

        const { data: existingDepartment, error: fetchError } =
            await req.supabase
                .from("departments")
                .select("department_id")
                .eq("department_id", id)
                .maybeSingle();

        if (fetchError) throw fetchError;

        if (!existingDepartment) {
            return res.status(404).json({
                success: false,
                message: "Department not found."
            });
        }

        const updateData = {};

        if (department_name !== undefined) {
            if (
                typeof department_name !== "string" ||
                !department_name.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Department name cannot be empty."
                });
            }

            const departmentName = department_name.trim();

            const { data: duplicate, error: duplicateError } =
                await req.supabase
                    .from("departments")
                    .select("department_id")
                    .ilike("department_name", escapeLikePattern(departmentName))
                    .neq("department_id", id)
                    .maybeSingle();

            if (duplicateError) throw duplicateError;

            if (duplicate) {
                return res.status(409).json({
                    success: false,
                    message: "Another department already uses this name."
                });
            }

            updateData.department_name = departmentName;
        }

        if (description !== undefined) {
            if (
                description !== null &&
                typeof description !== "string"
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Description must be a string."
                });
            }

            updateData.description =
                description === null
                    ? null
                    : description.trim() || null;
        }

        if (status !== undefined) {
            if (
                typeof status !== "string" ||
                !["active", "inactive"].includes(status.toLowerCase())
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Status must be active or inactive."
                });
            }

            updateData.status = status.toLowerCase();
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({
                success: false,
                message: "Provide at least one field to update."
            });
        }

        const { data: updatedDepartment, error: updateError } =
            await req.supabase
                .from("departments")
                .update(updateData)
                .eq("department_id", id)
                .select("*")
                .single();

        if (updateError) throw updateError;
        invalidatePublicBookingCacheSafely();

        return res.status(200).json({
            success: true,
            message: "Department updated successfully.",
            department: updatedDepartment
        });

    } catch (error) {
        console.error("Update department error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update department."
        });
    }
};


// ==========================================
// API 21 - DELETE DEPARTMENT
// DELETE /api/departments/:id
// ==========================================

const deleteDepartment = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate department ID
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid department ID."
            });
        }

        const denied = assertDepartmentAccess(req, id);
        if (denied) {
            return res.status(denied.status).json({
                success: false,
                message: denied.message
            });
        }

        // Check department existence
        const { data: department, error: departmentError } =
            await req.supabase
                .from("departments")
                .select("department_id, department_name")
                .eq("department_id", id)
                .maybeSingle();

        if (departmentError) throw departmentError;

        if (!department) {
            return res.status(404).json({
                success: false,
                message: "Department not found."
            });
        }

        // Check whether doctors are assigned to this department
        const { count, error: doctorError } =
            await req.supabase
                .from("doctors")
                .select("doctor_id", {
                    count: "exact",
                    head: true
                })
                .eq("department_id", id);

        if (doctorError) throw doctorError;

        if (count > 0) {
            return res.status(409).json({
                success: false,
                message: "Cannot delete department because doctors are assigned to it.",
                assigned_doctors: count
            });
        }

        // Delete department
        const { error: deleteError } = await req.supabase
            .from("departments")
            .delete()
            .eq("department_id", id);

        if (deleteError) {
            const status = mapPostgresErrorStatus(deleteError, { foreignKeyStatus: 409 });
            if (status === 409) {
                return res.status(409).json({
                    success: false,
                    message: "Cannot delete department because related records depend on it."
                });
            }
            throw deleteError;
        }
        invalidatePublicBookingCacheSafely();

        return res.status(200).json({
            success: true,
            message: "Department deleted successfully.",
            deleted_department: department
        });

    } catch (error) {
        console.error("Delete department error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete department."
        });
    }
};


// ==========================================
// EXPORT ALL DEPARTMENT CONTROLLERS
// ==========================================

module.exports = {
    getDepartments,
    getDepartmentById,
    createDepartment,
    updateDepartment,
    deleteDepartment
};
