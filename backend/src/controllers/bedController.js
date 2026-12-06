
const { requireBodyObject } = require("../utils/validation");

const isValidId = (id) => {
    return (
        /^[1-9]\d*$/.test(String(id)) &&
        Number.isSafeInteger(Number(id))
    );
};

// API 38: Update Bed Status
const updateBedStatus = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const { id } = req.params;
        const { status } = body;

        // Validate bed ID
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid bed ID."
            });
        }

        // Normalize before validation so "Available", " AVAILABLE " etc. are accepted.
        const normalizedStatus =
            typeof status === "string" ? status.trim().toLowerCase() : status;

        // Validate status
        const allowedStatuses = [
            "available",
            "occupied",
            "maintenance"
        ];

        if (
            typeof normalizedStatus !== "string" ||
            !allowedStatuses.includes(normalizedStatus)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid bed status. Allowed values: available, occupied, maintenance."
            });
        }

        // Prevent freeing a bed that still has an active admission. This is a
        // best-effort application-level guard; a database-level constraint or
        // trigger is required to fully guarantee consistency under concurrency.
        if (normalizedStatus === "available") {
            const { data: activeAdmission, error: admissionError } = await req.supabase
                .from("admissions")
                .select("admission_id")
                .eq("bed_id", Number(id))
                .eq("status", "admitted")
                .limit(1)
                .maybeSingle();

            if (admissionError) {
                console.error("Bed availability check error:", admissionError);

                return res.status(500).json({
                    success: false,
                    message: "Failed to verify bed availability."
                });
            }

            if (activeAdmission) {
                return res.status(409).json({
                    success: false,
                    message: "This bed still has an active admission and cannot be marked available."
                });
            }
        }

        // Update bed status
        const { data, error } = await req.supabase
            .from("beds")
            .update({
                status: normalizedStatus
            })
            .eq("bed_id", Number(id))
            .select("*")
            .maybeSingle();

        if (error) {
            console.error("Update bed status error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to update bed status."
            });
        }

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Bed not found or not accessible."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Bed status updated successfully.",
            data: data
        });

    } catch (error) {
        console.error("Update bed status error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

module.exports = {
    updateBedStatus
};
