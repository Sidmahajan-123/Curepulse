
const isValidId = (id) => {
    return (
        /^[1-9]\d*$/.test(String(id)) &&
        Number.isSafeInteger(Number(id))
    );
};

// API 44: Get All Pharmacy Medicines
const getAllMedicines = async (req, res) => {
    try {
        const { data, error } = await req.supabase
            .from("medicines")
            .select("*");

        if (error) {
            console.error("Get all medicines error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch medicines."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Medicines fetched successfully.",
            count: data.length,
            data
        });
    } catch (error) {
        console.error("Get all medicines error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 45: Get Medicine by ID
const getMedicineById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid medicine ID."
            });
        }

        const { data, error } = await req.supabase
            .from("medicines")
            .select("*")
            .eq("medicine_id", Number(id))
            .maybeSingle();

        if (error) {
            console.error("Get medicine by ID error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch medicine."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Medicine not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Medicine fetched successfully.",
            data
        });
    } catch (error) {
        console.error("Get medicine by ID error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 46: Add New Pharmacy Medicine
const {
    requireBodyObject,
    parseOptionalStrictNumber,
    mapPostgresErrorStatus
} = require("../utils/validation");

const createMedicine = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            medicine_name,
            category,
            manufacturer,
            description,
            unit_price,
            status
        } = body;

        if (
            typeof medicine_name !== "string" ||
            !medicine_name.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Medicine name is required."
            });
        }

        const optionalTextFields = {
            category,
            manufacturer,
            description,
            status
        };

        for (const [field, value] of Object.entries(optionalTextFields)) {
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

        let price = 0;

        if (unit_price !== undefined) {
            const parsedPrice = parseOptionalStrictNumber(unit_price);
            if (parsedPrice === null || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
                return res.status(400).json({
                    success: false,
                    message: "Unit price must be a valid non-negative number."
                });
            }

            price = parsedPrice;
        }

        const medicineData = {
            medicine_name: medicine_name.trim(),
            unit_price: price
        };

        if (category !== undefined) {
            medicineData.category = category === null ? null : category.trim() || null;
        }

        if (manufacturer !== undefined) {
            medicineData.manufacturer = manufacturer === null ? null : manufacturer.trim() || null;
        }

        if (description !== undefined) {
            medicineData.description = description === null ? null : description.trim() || null;
        }

        if (status !== undefined) {
            const normalizedMedStatus = status === null ? null : status.trim().toLowerCase() || null;
            if (normalizedMedStatus !== null && !["active", "available", "inactive", "out_of_stock", "discontinued"].includes(normalizedMedStatus)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid medicine status."
                });
            }
            medicineData.status = normalizedMedStatus;
        }

        const { data, error } = await req.supabase
            .from("medicines")
            .insert([medicineData])
            .select("*")
            .single();

        if (error) {
            console.error("Create medicine error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to add medicine."
            });
        }

        return res.status(201).json({
            success: true,
            message: "Medicine added successfully.",
            data
        });
    } catch (error) {
        console.error("Create medicine error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 47: Update Pharmacy Medicine
const updateMedicine = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid medicine ID."
            });
        }

        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            medicine_name,
            category,
            manufacturer,
            description,
            unit_price,
            status
        } = body;

        const medicineData = {};

        if (medicine_name !== undefined) {
            if (
                typeof medicine_name !== "string" ||
                !medicine_name.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Medicine name must be a non-empty string."
                });
            }

            medicineData.medicine_name = medicine_name.trim();
        }

        const optionalTextFields = {
            category,
            manufacturer,
            description,
            status
        };

        for (const [field, value] of Object.entries(optionalTextFields)) {
            if (value !== undefined) {
                if (value !== null && typeof value !== "string") {
                    return res.status(400).json({
                        success: false,
                        message: `${field} must be a string or null.`
                    });
                }

                if (field === "status" && value !== null) {
                    const normalizedMedStatus = value.trim().toLowerCase() || null;
                    if (normalizedMedStatus !== null && !["active", "available", "inactive", "out_of_stock", "discontinued"].includes(normalizedMedStatus)) {
                        return res.status(400).json({
                            success: false,
                            message: "Invalid medicine status."
                        });
                    }
                    medicineData[field] = normalizedMedStatus;
                } else {
                    medicineData[field] = value === null ? null : value.trim() || null;
                }
            }
        }

        if (unit_price !== undefined) {
            const parsedPrice = parseOptionalStrictNumber(unit_price);
            if (parsedPrice === null || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
                return res.status(400).json({
                    success: false,
                    message: "Unit price must be a valid non-negative number."
                });
            }

            medicineData.unit_price = parsedPrice;
        }

        if (Object.keys(medicineData).length === 0) {
            return res.status(400).json({
                success: false,
                message: "Provide at least one field to update."
            });
        }

        const { data, error } = await req.supabase
            .from("medicines")
            .update(medicineData)
            .eq("medicine_id", Number(id))
            .select("*")
            .maybeSingle();

        if (error) {
            console.error("Update medicine error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to update medicine."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Medicine not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Medicine updated successfully.",
            data
        });
    } catch (error) {
        console.error("Update medicine error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 48: Delete Pharmacy Medicine
const deleteMedicine = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid medicine ID."
            });
        }

        const { data, error } = await req.supabase
            .from("medicines")
            .delete()
            .eq("medicine_id", Number(id))
            .select("medicine_id, medicine_name")
            .maybeSingle();

        if (error) {
            console.error("Delete medicine error:", error);
            const statusCode = mapPostgresErrorStatus(error, { foreignKeyStatus: 409 });
            return res.status(statusCode).json({
                success: false,
                message: "Failed to delete medicine. It may be referenced by other records."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Medicine not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Medicine deleted successfully.",
            data
        });
    } catch (error) {
        console.error("Delete medicine error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

module.exports = {
    getAllMedicines,
    getMedicineById,
    createMedicine,
    updateMedicine,
    deleteMedicine
};
