const { createClient } = require("@supabase/supabase-js");
const { createSupabaseFetch } = require("../config/supabaseTimeoutFetch");

const SENSITIVE_KEY_PATTERN = /pass(word)?|token|secret|service_role|apikey|api_key|authorization|cookie|credential|jwt/i;

const sanitizeValue = (value, depth = 0) => {
    if (depth > 4) return "[Truncated]";
    if (value === null || value === undefined) return value;
    if (typeof value === "string") {
        if (/^bearer\s+/i.test(value) || /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(value)) {
            return "[REDACTED]";
        }
        return value.length > 500 ? `${value.slice(0, 500)}…` : value;
    }
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (Array.isArray(value)) return value.slice(0, 25).map((item) => sanitizeValue(item, depth + 1));
    if (typeof value === "object") {
        const cleaned = {};
        for (const [key, entry] of Object.entries(value)) {
            if (SENSITIVE_KEY_PATTERN.test(key)) {
                cleaned[key] = "[REDACTED]";
            } else {
                cleaned[key] = sanitizeValue(entry, depth + 1);
            }
        }
        return cleaned;
    }
    return String(value);
};

const sanitizeMetadata = (metadata) => {
    if (!metadata || typeof metadata !== "object") return {};
    return sanitizeValue(metadata, 0);
};

const getAuditWriteClient = (explicitClient) => {
    if (explicitClient && typeof explicitClient.from === "function") {
        return explicitClient;
    }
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

// Best-effort audit logger. Never throws or exposes credentials/secrets.
const recordAuditLog = async (options = {}) => {
    try {
        const {
            supabase = null,
            req = null,
            userId = null,
            actorRole = null,
            action,
            resource,
            resourceId = null,
            metadata = {}
        } = options;

        if (!action || !resource) return false;

        const client = getAuditWriteClient(supabase);
        if (!client) return false;

        const resolvedUserId = userId ?? req?.auth?.profile?.user_id ?? null;
        const resolvedRole = actorRole ?? req?.auth?.role ?? null;

        const cleanMeta = sanitizeMetadata({
            ...metadata,
            ...(resolvedRole ? { actor_role: resolvedRole } : {}),
            ...(req?.method ? { method: req.method } : {}),
            ...(req?.originalUrl ? { path: req.originalUrl.split("?")[0] } : {})
        });

        let { error } = await client.from("audit_logs").insert({
            user_id: resolvedUserId,
            action: String(action).slice(0, 120),
            resource: String(resource).slice(0, 120),
            resource_id: resourceId === undefined || resourceId === null ? null : String(resourceId).slice(0, 120),
            metadata: cleanMeta
        });

        // Pre-migration live audit_logs uses table_name, record_id (bigint), new_values (jsonb).
        if (error && (error.code === "PGRST204" || error.code === "42703")) {
            const numericRecordId = /^[1-9]\d*$/.test(String(resourceId ?? "").trim()) &&
                Number.isSafeInteger(Number(resourceId))
                ? Number(resourceId)
                : null;
            ({ error } = await client.from("audit_logs").insert({
                user_id: resolvedUserId,
                action: String(action).slice(0, 120),
                table_name: String(resource).slice(0, 120),
                record_id: numericRecordId,
                new_values: {
                    ...cleanMeta,
                    ...(numericRecordId === null && resourceId != null ? { resource_id: String(resourceId).slice(0, 120) } : {})
                }
            }));
        }

        if (error) {
            console.error("Audit log insert failed:", error.code || "database_error");
            return false;
        }
        return true;
    } catch (error) {
        console.error("Audit log error:", error?.code || "audit_error");
        return false;
    }
};

module.exports = {
    SENSITIVE_KEY_PATTERN,
    sanitizeMetadata,
    recordAuditLog
};
