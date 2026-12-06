const { recordAuditLog } = require("../services/auditLogService");
const { requireBodyObject } = require("../utils/validation");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?[0-9\s-]{7,20}$/;

const submitContactMessage = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const fullName = typeof body.full_name === "string"
            ? body.full_name.trim()
            : typeof body.name === "string"
                ? body.name.trim()
                : "";
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const phone = typeof body.phone === "string" && body.phone.trim() ? body.phone.trim() : null;
        const subject = typeof body.subject === "string" ? body.subject.trim() : "";
        const message = typeof body.message === "string" ? body.message.trim() : "";

        if (fullName.length < 2 || fullName.length > 120) {
            return res.status(400).json({
                success: false,
                message: "Full name must be between 2 and 120 characters."
            });
        }

        if (!email || email.length > 150 || !EMAIL_REGEX.test(email)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid email address."
            });
        }

        if (phone && (!PHONE_REGEX.test(phone) || phone.replace(/\D/g, "").length < 7)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid contact phone number."
            });
        }

        if (subject.length < 2 || subject.length > 180) {
            return res.status(400).json({
                success: false,
                message: "Subject must be between 2 and 180 characters."
            });
        }

        if (message.length < 10 || message.length > 3000) {
            return res.status(400).json({
                success: false,
                message: "Message must be between 10 and 3000 characters."
            });
        }

        const { createServiceClient } = require("./authController");
        const serviceClient = createServiceClient();

        const { data: saved, error } = await serviceClient
            .from("contact_messages")
            .insert({
                full_name: fullName,
                email,
                phone,
                subject,
                message,
                status: "new"
            })
            .select("message_id, full_name, email, subject, status, created_at")
            .single();

        if (error || !saved) {
            const code = error?.code || "";
            const isSchemaPending = ["42P01", "PGRST205", "42501"].includes(code);
            console.error("Public contact submission error:", code || "database_error");
            return res.status(isSchemaPending ? 503 : 500).json({
                success: false,
                message: isSchemaPending
                    ? "Contact form storage is awaiting database migration approval."
                    : "Unable to save your message right now. Please try again later."
            });
        }

        await recordAuditLog({
            req,
            action: "PUBLIC_CONTACT_SUBMITTED",
            resource: "contact_messages",
            resourceId: saved.message_id,
            metadata: { subject }
        });

        return res.status(201).json({
            success: true,
            message: "Thank you for contacting CurePulse. Your message has been received.",
            contactMessage: saved
        });
    } catch (error) {
        console.error("Submit contact message error:", error?.message || "unknown_error");
        return res.status(500).json({
            success: false,
            message: "Unable to process your contact request."
        });
    }
};

const listPublicDepartments = async (_req, res) => {
    try {
        const { createServiceClient } = require("./authController");
        const serviceClient = createServiceClient();

        const { data, error } = await serviceClient
            .from("departments")
            .select("department_id, department_name, description, status")
            .order("department_name", { ascending: true });

        if (error) {
            console.error("Public departments list error:", error.code || "database_error");
            return res.status(503).json({
                success: false,
                message: "Departments are temporarily unavailable."
            });
        }

        const departments = (data || [])
            .filter((dept) => !dept.status || String(dept.status).trim().toLowerCase() === "active")
            .map((dept) => ({
                department_id: dept.department_id,
                department_name: dept.department_name,
                description: dept.description || null
            }));

        return res.status(200).json({
            success: true,
            departments
        });
    } catch (error) {
        console.error("Public departments list exception:", error?.message || "unknown_error");
        return res.status(500).json({
            success: false,
            message: "Unable to load departments."
        });
    }
};

module.exports = {
    submitContactMessage,
    listPublicDepartments
};
