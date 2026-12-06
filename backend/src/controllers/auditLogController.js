const { createClient } = require("@supabase/supabase-js");
const { createSupabaseFetch } = require("../config/supabaseTimeoutFetch");
const { sanitizeMetadata } = require("../services/auditLogService");
const { isValidCalendarDate } = require("../utils/validation");

const getServiceClient = () => {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
        throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured.");
    }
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

const parsePagination = (query) => {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(query.pageSize, 10) || 25));
    return { page, pageSize };
};

const isValidDate = (value) => isValidCalendarDate(String(value || ""));

// Admin-only read-only listing of audit logs.
const listAuditLogs = async (req, res) => {
    try {
        const { page, pageSize } = parsePagination(req.query || {});
        const action = typeof req.query?.action === "string" ? req.query.action.trim() : "";
        const resource = typeof req.query?.resource === "string" ? req.query.resource.trim() : "";
        const search = typeof req.query?.search === "string" ? req.query.search.trim() : "";
        const rawUserId = req.query?.user_id;
        const startDate = typeof req.query?.start_date === "string" ? req.query.start_date.trim() : "";
        const endDate = typeof req.query?.end_date === "string" ? req.query.end_date.trim() : "";

        if ((startDate && !isValidDate(startDate)) || (endDate && !isValidDate(endDate))) {
            return res.status(400).json({ success: false, message: "Dates must use YYYY-MM-DD." });
        }
        if (startDate && endDate && startDate > endDate) {
            return res.status(400).json({ success: false, message: "Start date must be on or before end date." });
        }

        let userIdFilter = null;
        if (rawUserId !== undefined && rawUserId !== null && String(rawUserId).trim() !== "") {
            const parsed = Number(rawUserId);
            if (!Number.isInteger(parsed) || parsed < 1) {
                return res.status(400).json({ success: false, message: "Invalid user_id filter." });
            }
            userIdFilter = parsed;
        }

        const client = req.supabase || getServiceClient();
        const buildQuery = (resourceCol) => {
            let q = client.from("audit_logs").select("*", { count: "exact" });
            if (action) q = q.eq("action", action);
            if (resource) q = q.eq(resourceCol, resource);
            if (userIdFilter !== null) q = q.eq("user_id", userIdFilter);
            if (startDate) q = q.gte("created_at", `${startDate}T00:00:00Z`);
            if (endDate) q = q.lte("created_at", `${endDate}T23:59:59Z`);
            if (search) {
                const safe = search.replace(/[%,()]/g, " ");
                q = q.or(`action.ilike.%${safe}%,${resourceCol}.ilike.%${safe}%`);
            }
            const from = (page - 1) * pageSize;
            const to = from + pageSize - 1;
            return q.order("created_at", { ascending: false }).range(from, to);
        };

        let { data, error, count } = await buildQuery("resource");
        if (error && (error.code === "42703" || error.code === "PGRST204")) {
            ({ data, error, count } = await buildQuery("table_name"));
        }

        if (error) {
            console.error("Audit log query failed:", error.code || "database_error");
            return res.status(500).json({ success: false, message: "Unable to load audit logs." });
        }

        const sanitized = (data || []).map((row) => ({
            ...row,
            resource: row.resource ?? row.table_name ?? null,
            resource_id: row.resource_id ?? (row.record_id != null ? String(row.record_id) : null),
            metadata: sanitizeMetadata(row.metadata ?? row.new_values ?? {})
        }));

        return res.status(200).json({
            success: true,
            data: sanitized,
            pagination: {
                page,
                pageSize,
                total: count ?? sanitized.length
            }
        });
    } catch (error) {
        console.error("Audit log list error:", error?.code || "audit_error");
        return res.status(500).json({ success: false, message: "Audit logs are temporarily unavailable." });
    }
};

module.exports = {
    listAuditLogs
};
