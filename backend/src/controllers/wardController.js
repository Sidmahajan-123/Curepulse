
const isValidId = (id) => {
    return (
        /^[1-9]\d*$/.test(String(id)) &&
        Number.isSafeInteger(Number(id))
    );
};

// API 36: Get All Wards
const getAllWards = async (req, res) => {
    try {
        const { data, error } = await req.supabase
            .from("wards")
            .select("*")
            .order("ward_id", { ascending: true });

        if (error) {
            console.error("Get all wards error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch wards."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Wards fetched successfully.",
            count: data.length,
            data
        });

    } catch (error) {
        console.error("Get all wards error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

const getAllBeds = async (req, res) => {
    try {
        const { data, error } = await req.supabase
            .from("beds")
            .select("bed_id, status")
            .order("bed_id", { ascending: true });

        if (error) {
            console.error("Get all beds error:", error);
            return res.status(500).json({
                success: false,
                message: "Failed to fetch beds."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Beds fetched successfully.",
            count: data.length,
            data
        });
    } catch (error) {
        console.error("Get all beds error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 37: Get Beds by Ward
const getBedsByWard = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate ward ID
        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid ward ID."
            });
        }

        const wardId = Number(id);

        // Check whether the ward exists
        const { data: ward, error: wardError } = await req.supabase
            .from("wards")
            .select("*")
            .eq("ward_id", wardId)
            .maybeSingle();

        if (wardError) {
            console.error("Get ward error:", wardError);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch ward details."
            });
        }

        if (!ward) {
            return res.status(404).json({
                success: false,
                message: "Ward not found."
            });
        }

        // Fetch beds belonging to the ward
        const { data: beds, error: bedsError } = await req.supabase
            .from("beds")
            .select("*")
            .eq("ward_id", wardId)
            .order("bed_id", { ascending: true });

        if (bedsError) {
            console.error("Get beds by ward error:", bedsError);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch beds."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Beds fetched successfully.",
            ward: ward,
            count: beds.length,
            data: beds
        });

    } catch (error) {
        console.error("Get beds by ward error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

module.exports = {
    getAllWards,
    getAllBeds,
    getBedsByWard
};
