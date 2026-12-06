const { createClient } = require("@supabase/supabase-js");
const { createSupabaseFetch } = require("../config/supabaseTimeoutFetch");
const { normalizeRole, isKnownRole } = require("../middleware/roles");
const { isValidId, requireBodyObject } = require("../utils/validation");

const NOTIFICATION_TYPES = Object.freeze([
    "appointment",
    "prescription",
    "laboratory",
    "billing",
    "pharmacy",
    "announcement",
    "general"
]);

const getServiceClient = () => {
    if (process.env.NODE_ENV === "test") return null;
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return null;
    return createClient(url, key, {
        global: {
            fetch: createSupabaseFetch()
        },
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false
        }
    });
};

const listNotifications = async (req, res) => {
    try {
        const userId = req.auth?.profile?.user_id;
        if (userId === undefined || userId === null) {
            return res.status(403).json({ success: false, message: "User profile not found." });
        }
        const unreadOnly = String(req.query?.unread || "").toLowerCase() === "true";
        const typeFilter = typeof req.query?.type === "string" ? req.query.type.trim().toLowerCase() : "";
        if (typeFilter && !NOTIFICATION_TYPES.includes(typeFilter)) {
            return res.status(400).json({ success: false, message: "Invalid notification type filter." });
        }

        let query = req.supabase
            .from("notifications")
            .select("*")
            .eq("user_id", userId);
        if (unreadOnly) query = query.eq("is_read", false);
        if (typeFilter) query = query.eq("type", typeFilter);

        const { data, error } = await query.order("notification_id", { ascending: false }).limit(200);
        if (error) throw error;
        return res.status(200).json({ success: true, data: data || [] });
    } catch (error) {
        console.error("Notification list error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load notifications." });
    }
};

const unreadCount = async (req, res) => {
    try {
        const userId = req.auth?.profile?.user_id;
        if (userId === undefined || userId === null) {
            return res.status(403).json({ success: false, message: "User profile not found." });
        }
        const { count, error } = await req.supabase
            .from("notifications")
            .select("notification_id", { count: "exact", head: true })
            .eq("user_id", userId)
            .eq("is_read", false);
        if (error) throw error;
        return res.status(200).json({ success: true, count: count ?? 0 });
    } catch (error) {
        console.error("Notification count error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load notification count." });
    }
};

const markRead = async (req, res) => {
    try {
        const userId = req.auth?.profile?.user_id;
        if (userId === undefined || userId === null) {
            return res.status(403).json({ success: false, message: "User profile not found." });
        }
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: "Invalid notification identifier." });
        }
        const { data, error } = await req.supabase
            .from("notifications")
            .update({ is_read: true })
            .eq("notification_id", id)
            .eq("user_id", userId)
            .select("*")
            .maybeSingle();
        if (error) throw error;
        if (!data) {
            return res.status(404).json({ success: false, message: "Notification not found." });
        }
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("Notification mark-read error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update notification." });
    }
};

const markAllRead = async (req, res) => {
    try {
        const userId = req.auth?.profile?.user_id;
        if (userId === undefined || userId === null) {
            return res.status(403).json({ success: false, message: "User profile not found." });
        }
        const { error } = await req.supabase
            .from("notifications")
            .update({ is_read: true })
            .eq("user_id", userId)
            .eq("is_read", false);
        if (error) throw error;
        return res.status(200).json({ success: true, message: "All notifications marked as read." });
    } catch (error) {
        console.error("Notification mark-all error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update notifications." });
    }
};

const createNotification = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const { user_id, role: targetRole, title, message, type = "announcement" } = body;
        const normalizedType = String(type || "general").trim().toLowerCase();
        if (!NOTIFICATION_TYPES.includes(normalizedType)) {
            return res.status(400).json({ success: false, message: "Unsupported notification type." });
        }
        if (typeof title !== "string" || !title.trim() || typeof message !== "string" || !message.trim()) {
            return res.status(400).json({ success: false, message: "Title and message are required." });
        }

        const cleanTitle = title.trim().slice(0, 200);
        const cleanMessage = message.trim().slice(0, 1000);
        let recipientIds = [];

        if (user_id !== undefined && user_id !== null && String(user_id).trim() !== "") {
            if (!isValidId(user_id)) {
                return res.status(400).json({ success: false, message: "Invalid target user ID." });
            }
            const parsedId = Number(user_id);
            const { data: targetUser, error: targetErr } = await req.supabase
                .from("users")
                .select("user_id")
                .eq("user_id", parsedId)
                .maybeSingle();
            if (targetErr) throw targetErr;
            if (!targetUser) {
                return res.status(404).json({ success: false, message: "Recipient user not found." });
            }
            recipientIds = [parsedId];
        } else if (typeof targetRole === "string" && targetRole.trim()) {
            const rawRole = targetRole.trim().toLowerCase();
            let userQuery = req.supabase.from("users").select("user_id");
            userQuery = typeof userQuery.in === "function"
                ? userQuery.in("status", ["active", "approved"])
                : userQuery.eq("status", "active");
            if (rawRole !== "all") {
                const resolvedRole = normalizeRole(rawRole);
                if (!isKnownRole(resolvedRole)) {
                    return res.status(400).json({ success: false, message: "Unsupported recipient role." });
                }
                userQuery = userQuery.eq("role", resolvedRole);
            }
            const { data: users, error: userError } = await userQuery;
            if (userError) throw userError;
            recipientIds = (users || []).map((u) => u.user_id);
        } else {
            return res.status(400).json({ success: false, message: "Specify a target user_id or role." });
        }

        if (!recipientIds.length) {
            return res.status(404).json({ success: false, message: "No matching active recipients found." });
        }

        let created = 0;
        const BATCH_CONCURRENCY = 8;
        for (let i = 0; i < recipientIds.length; i += BATCH_CONCURRENCY) {
            const batch = recipientIds.slice(i, i + BATCH_CONCURRENCY);
            const results = await Promise.all(
                batch.map((recipientId) =>
                    recordNotification(req.supabase, {
                        userId: recipientId,
                        title: cleanTitle,
                        message: cleanMessage,
                        type: normalizedType,
                        dedupe: true
                    })
                )
            );
            created += results.filter(Boolean).length;
        }

        return res.status(201).json({
            success: true,
            message: `Notification sent to ${created} recipient(s).`,
            created
        });
    } catch (error) {
        console.error("Notification create error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to create notification." });
    }
};

// Internal helper for other modules to record a notification. Best-effort:
// callers should not fail when notification creation fails.
const recordNotification = async (supabase, { userId, title, message, type = "general", dedupe = true }) => {
    try {
        if (!supabase || userId === undefined || userId === null) return false;
        const normalizedType = NOTIFICATION_TYPES.includes(String(type).toLowerCase())
            ? String(type).toLowerCase()
            : "general";

        if (dedupe && title && message) {
            const { data: existing } = await supabase
                .from("notifications")
                .select("notification_id")
                .eq("user_id", userId)
                .eq("type", normalizedType)
                .eq("title", title)
                .eq("message", message)
                .eq("is_read", false)
                .maybeSingle();
            if (existing) return false;
        }

        const { error } = await supabase.from("notifications").insert({
            user_id: userId,
            title: title || null,
            message: message || null,
            type: normalizedType,
            is_read: false
        });
        if (error) {
            console.error("Notification record failed:", error.code || "database_error");
            return false;
        }
        return true;
    } catch (error) {
        console.error("Notification record error:", error.message);
        return false;
    }
};

const emitNotification = async ({ userId, title, message, type = "general", client = null }) => {
    const db = client || getServiceClient();
    if (!db || userId === undefined || userId === null) return false;
    return recordNotification(db, { userId, title, message, type, dedupe: true });
};

const emitNotificationsBatch = async ({ userIds = [], title, message, type = "general", client = null }) => {
    const db = client || getServiceClient();
    const uniqueIds = [...new Set((Array.isArray(userIds) ? userIds : []).filter((id) => id !== undefined && id !== null))];
    if (!db || uniqueIds.length === 0) return 0;

    let created = 0;
    const BATCH_CONCURRENCY = 8;
    for (let i = 0; i < uniqueIds.length; i += BATCH_CONCURRENCY) {
        const batch = uniqueIds.slice(i, i + BATCH_CONCURRENCY);
        const results = await Promise.all(
            batch.map((recipientId) =>
                recordNotification(db, { userId: recipientId, title, message, type, dedupe: true })
            )
        );
        created += results.filter(Boolean).length;
    }
    return created;
};

const emitRoleNotifications = async ({
    roles = [],
    excludeUserIds = [],
    departmentId = null,
    title,
    message,
    type = "general",
    client = null
}) => {
    try {
        const db = client || getServiceClient();
        if (!db || !Array.isArray(roles) || roles.length === 0) return 0;

        const normalizedRoles = [...new Set(roles.map((r) => normalizeRole(r)).filter(isKnownRole))];
        if (normalizedRoles.includes("administrator") && !normalizedRoles.includes("admin")) {
            normalizedRoles.push("admin");
        }
        if (normalizedRoles.length === 0) return 0;

        let query = db.from("users").select("user_id");
        if (typeof query.in === "function") {
            query = query.in("role", normalizedRoles).in("status", ["active", "approved"]);
        } else {
            query = query.eq("role", normalizedRoles[0]).eq("status", "active");
        }
        if (departmentId !== undefined && departmentId !== null && typeof query.eq === "function") {
            query = query.eq("department_id", departmentId);
        }
        const { data: users, error } = await query;
        if (error || !Array.isArray(users) || users.length === 0) return 0;

        const excluded = new Set((excludeUserIds || []).map((id) => String(id)));
        const recipientIds = users
            .map((u) => u.user_id)
            .filter((id) => id != null && !excluded.has(String(id)));

        return emitNotificationsBatch({ userIds: recipientIds, title, message, type, client: db });
    } catch (error) {
        console.error("Role notification dispatch warning:", error?.message || "database_error");
        return 0;
    }
};

const resolvePatientUserId = async (patientId, client = null) => {
    try {
        const db = client || getServiceClient();
        if (!db || patientId === undefined || patientId === null) return null;
        const { data, error } = await db
            .from("patients")
            .select("user_id")
            .eq("patient_id", Number(patientId))
            .maybeSingle();
        if (error) return null;
        return data?.user_id ?? null;
    } catch {
        return null;
    }
};

const resolveDoctorUserId = async (doctorId, client = null) => {
    try {
        const db = client || getServiceClient();
        if (!db || doctorId === undefined || doctorId === null) return null;
        const { data, error } = await db
            .from("doctors")
            .select("user_id")
            .eq("doctor_id", Number(doctorId))
            .maybeSingle();
        if (error) return null;
        return data?.user_id ?? null;
    } catch {
        return null;
    }
};

module.exports = {
    NOTIFICATION_TYPES,
    listNotifications,
    unreadCount,
    markRead,
    markAllRead,
    createNotification,
    recordNotification,
    emitNotification,
    emitNotificationsBatch,
    emitRoleNotifications,
    resolvePatientUserId,
    resolveDoctorUserId
};
