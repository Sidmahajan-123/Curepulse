
const {
    CLINICAL_APPOINTMENT_STATUSES,
    getAuthenticatedDoctorId,
    hasDoctorPatientAppointment
} = require("../services/doctorPatientAccess");
const { recordAuditLog } = require("../services/auditLogService");
const { requireBodyObject, isValidCalendarDate, mapPostgresErrorStatus } = require("../utils/validation");
const {
    emitNotification,
    emitRoleNotifications,
    resolvePatientUserId,
    resolveDoctorUserId
} = require("./notificationController");

const RELEASED_REPORT_STATUSES = new Set(["completed", "verified", "released"]);
const ALLOWED_REPORT_STATUSES = new Set(["pending", "requested", "in_progress", "processing", "sample_collected", "completed", "verified", "released"]);

const isValidId = (id) => {
    return (
        /^[1-9]\d*$/.test(String(id)) &&
        Number.isSafeInteger(Number(id))
    );
};

// API 49: Get All Laboratory Tests
const getAllLabTests = async (req, res) => {
    try {
        const { data, error } = await req.supabase
            .from("lab_tests")
            .select("*")
            .order("test_id", { ascending: true });

        if (error) {
            console.error("Get all lab tests error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch laboratory tests."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Laboratory tests fetched successfully.",
            count: data.length,
            data
        });

    } catch (error) {
        console.error("Get all lab tests error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

// API 50: Get All Laboratory Reports
const getAllLabReports = async (req, res) => {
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
            .from("lab_reports")
            .select("*")
            .order("report_id", { ascending: false });

        if (req.auth.role === "patient") {
            query = query.eq("patient_id", req.auth.patientId);
        } else if (doctorId !== null) {
            query = query.eq("doctor_id", doctorId);
        }

        const { data, error } = await query;

        if (error) {
            console.error("Get all lab reports error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch laboratory reports."
            });
        }

        let reports = data || [];
        if (doctorId !== null) {
            const authorized = await Promise.all(reports.map((report) =>
                hasDoctorPatientAppointment(
                    req,
                    report.patient_id,
                    doctorId,
                    CLINICAL_APPOINTMENT_STATUSES
                )
            ));
            reports = reports.filter((report, index) => authorized[index]);
        }

        const testIds = [...new Set(reports.map((r) => r.test_id).filter((id) => id != null))];
        const testNameMap = new Map();
        if (testIds.length > 0) {
            try {
                const { data: tests, error: testErr } = await req.supabase
                    .from("lab_tests")
                    .select("test_id, test_name")
                    .in("test_id", testIds);
                if (!testErr && Array.isArray(tests)) {
                    for (const t of tests) {
                        testNameMap.set(String(t.test_id), t.test_name);
                    }
                }
            } catch {
                // Non-blocking: test_id remains available if lab_tests is restricted.
            }
        }

        const normalizedReports = reports.map((report) => ({
            ...report,
            test_name: report.test_name ?? testNameMap.get(String(report.test_id)) ?? null,
            report_date: report.report_date ?? report.test_date ?? report.created_at ?? null,
            status: report.status ?? report.report_status ?? null,
            result_summary: report.result_summary ?? ([report.result, report.remarks].filter(Boolean).join(" — ") || null)
        }));

        return res.status(200).json({
            success: true,
            message: "Laboratory reports fetched successfully.",
            count: normalizedReports.length,
            data: normalizedReports
        });

    } catch (error) {
        console.error("Get all lab reports error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
};

const notifyLabReportReleased = async (report) => {
    if (!report) return;
    const statusLower = String(report.report_status || report.status || "").trim().toLowerCase();
    if (!RELEASED_REPORT_STATUSES.has(statusLower)) return;

    const [patientUserId, doctorUserId] = await Promise.all([
        report.patient_id != null ? resolvePatientUserId(report.patient_id) : Promise.resolve(null),
        report.doctor_id != null ? resolveDoctorUserId(report.doctor_id) : Promise.resolve(null)
    ]);
    const labTag = `LAB-${report.report_id}`;
    await Promise.all([
        patientUserId != null
            ? emitNotification({
                userId: patientUserId,
                title: "Laboratory Report Released",
                message: `Your laboratory report ${labTag} is now ${statusLower}. View results in your dashboard.`,
                type: "laboratory"
            })
            : Promise.resolve(false),
        doctorUserId != null
            ? emitNotification({
                userId: doctorUserId,
                title: "Laboratory Report Released",
                message: `Laboratory report ${labTag} for Patient #PAT-${report.patient_id ?? "—"} is now ${statusLower}.`,
                type: "laboratory"
            })
            : Promise.resolve(false)
    ]);
};

const createLabReport = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            patient_id,
            test_id,
            doctor_id = null,
            record_id = null,
            test_date = null,
            result = null,
            remarks = null,
            report_status = "pending"
        } = body;

        if (!isValidId(patient_id) || !isValidId(test_id)) {
            return res.status(400).json({ success: false, message: "Valid patient_id and test_id are required." });
        }
        if (doctor_id !== null && doctor_id !== "" && !isValidId(doctor_id)) {
            return res.status(400).json({ success: false, message: "Invalid doctor_id." });
        }
        if (record_id !== null && record_id !== "" && !isValidId(record_id)) {
            return res.status(400).json({ success: false, message: "Invalid record_id." });
        }
        const cleanStatus = String(report_status || "pending").trim().toLowerCase();
        if (!ALLOWED_REPORT_STATUSES.has(cleanStatus)) {
            return res.status(400).json({ success: false, message: "Unsupported laboratory report status." });
        }
        if (test_date !== null && String(test_date).trim() !== "" && !isValidCalendarDate(String(test_date).slice(0, 10))) {
            return res.status(400).json({ success: false, message: "Invalid test_date." });
        }

        const insertPayload = {
            patient_id: Number(patient_id),
            test_id: Number(test_id),
            ...(doctor_id != null && doctor_id !== "" ? { doctor_id: Number(doctor_id) } : {}),
            ...(record_id != null && record_id !== "" ? { record_id: Number(record_id) } : {}),
            ...(test_date != null && String(test_date).trim() !== "" ? { test_date: String(test_date).trim() } : {}),
            ...(typeof result === "string" ? { result: result.trim() || null } : {}),
            ...(typeof remarks === "string" ? { remarks: remarks.trim() || null } : {}),
            technician_id: req.auth?.profile?.user_id ?? null,
            report_status: cleanStatus
        };

        const { data: created, error } = await req.supabase
            .from("lab_reports")
            .insert([insertPayload])
            .select("*")
            .single();

        if (error) {
            if (error.code === "42501") {
                return res.status(403).json({
                    success: false,
                    message: "Laboratory report write access is restricted by database policy. Apply migration 202612080001."
                });
            }
            const status = mapPostgresErrorStatus(error);
            return res.status(status).json({
                success: false,
                message: status === 400 ? "Invalid patient, test, doctor, or medical record reference." : "Unable to create laboratory report."
            });
        }

        await recordAuditLog({
            req,
            action: "LAB_REPORT_CREATED",
            resource: "lab_reports",
            resourceId: created.report_id,
            metadata: { patient_id: created.patient_id, test_id: created.test_id, report_status: created.report_status }
        });

        if (typeof emitRoleNotifications === "function" && ["pending", "requested"].includes(cleanStatus)) {
            await emitRoleNotifications({
                roles: ["laboratory_staff"],
                title: "New Laboratory Test Request",
                message: `Laboratory request #LAB-${created.report_id} (Test #${created.test_id}) for Patient #PAT-${created.patient_id} is awaiting sample collection.`,
                type: "laboratory"
            });
        }
        await notifyLabReportReleased(created);

        return res.status(201).json({
            success: true,
            message: "Laboratory report created successfully.",
            data: created
        });
    } catch (error) {
        console.error("Create lab report error:", error?.message || "database_error");
        return res.status(500).json({ success: false, message: "Unable to create laboratory report." });
    }
};

const updateLabReport = async (req, res) => {
    try {
        const { id } = req.params;
        if (!isValidId(id)) {
            return res.status(400).json({ success: false, message: "Invalid laboratory report identifier." });
        }
        const body = requireBodyObject(req, res);
        if (!body) return;

        const { data: existing, error: fetchError } = await req.supabase
            .from("lab_reports")
            .select("*")
            .eq("report_id", Number(id))
            .maybeSingle();

        if (fetchError) {
            if (fetchError.code === "42501") {
                return res.status(403).json({ success: false, message: "Laboratory report access denied." });
            }
            throw fetchError;
        }
        if (!existing) {
            return res.status(404).json({ success: false, message: "Laboratory report not found." });
        }

        const updates = {};
        if (body.result !== undefined) {
            if (body.result !== null && typeof body.result !== "string") {
                return res.status(400).json({ success: false, message: "Result must be a string or null." });
            }
            updates.result = body.result === null ? null : body.result.trim() || null;
        }
        if (body.remarks !== undefined) {
            if (body.remarks !== null && typeof body.remarks !== "string") {
                return res.status(400).json({ success: false, message: "Remarks must be a string or null." });
            }
            updates.remarks = body.remarks === null ? null : body.remarks.trim() || null;
        }
        const rawNextStatus = body.report_status ?? body.status;
        if (rawNextStatus !== undefined) {
            const cleanStatus = String(rawNextStatus).trim().toLowerCase();
            if (!ALLOWED_REPORT_STATUSES.has(cleanStatus)) {
                return res.status(400).json({ success: false, message: "Unsupported laboratory report status." });
            }
            updates.report_status = cleanStatus;
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ success: false, message: "Provide result, remarks, or report_status to update." });
        }

        const { data: updated, error: updateError } = await req.supabase
            .from("lab_reports")
            .update(updates)
            .eq("report_id", Number(id))
            .select("*")
            .maybeSingle();

        if (updateError) {
            if (updateError.code === "42501") {
                return res.status(403).json({
                    success: false,
                    message: "Laboratory report write access is restricted by database policy. Apply migration 202612080001."
                });
            }
            throw updateError;
        }
        if (!updated) {
            return res.status(404).json({ success: false, message: "Laboratory report not found." });
        }

        const prevStatus = String(existing.report_status || existing.status || "").trim().toLowerCase();
        const nextStatus = String(updated.report_status || updated.status || "").trim().toLowerCase();

        await recordAuditLog({
            req,
            action: ["verified", "released"].includes(nextStatus) && prevStatus !== nextStatus
                ? "LAB_REPORT_VERIFIED"
                : "LAB_REPORT_UPDATED",
            resource: "lab_reports",
            resourceId: updated.report_id,
            metadata: { updated_fields: Object.keys(updates), report_status: updated.report_status }
        });

        if (!RELEASED_REPORT_STATUSES.has(prevStatus) && RELEASED_REPORT_STATUSES.has(nextStatus)) {
            await notifyLabReportReleased(updated);
        }

        return res.status(200).json({
            success: true,
            message: "Laboratory report updated successfully.",
            data: updated
        });
    } catch (error) {
        console.error("Update lab report error:", error?.message || "database_error");
        return res.status(500).json({ success: false, message: "Unable to update laboratory report." });
    }
};

module.exports = {
    getAllLabTests,
    getAllLabReports,
    createLabReport,
    updateLabReport
};
