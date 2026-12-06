const requirePatientScope = async (req, res, next) => {
    if (req.auth?.role !== "patient") {
        return next();
    }

    const userId = req.auth.profile.user_id;

    if (userId === undefined || userId === null) {
        return res.status(403).json({
            success: false,
            message: "A linked patient profile is required."
        });
    }

    try {
        const { data: patient, error } = await req.supabase
            .from("patients")
            .select("patient_id")
            .eq("user_id", userId)
            .maybeSingle();

        if (error) {
            console.error("Patient scope lookup error:", error.message);

            return res.status(503).json({
                success: false,
                message: "Unable to verify patient access."
            });
        }

        if (!patient) {
            return res.status(403).json({
                success: false,
                message: "A linked patient profile is required."
            });
        }

        req.auth.patientId = patient.patient_id;
        return next();
    } catch (error) {
        console.error("Patient scope middleware error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to verify patient access."
        });
    }
};

module.exports = requirePatientScope;
