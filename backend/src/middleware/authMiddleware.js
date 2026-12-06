
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");
const { supabase } = require("../config/supabase");
const { createSupabaseFetch, isUpstreamTimeoutError } = require("../config/supabaseTimeoutFetch");
const { isKnownRole, isAccountActive, normalizeRole } = require("./roles");

const getMiddlewareCorrelationId = (req) => {
    const header = req?.headers?.["x-request-id"];
    if (typeof header === "string" && header.trim()) {
        return header.trim().slice(0, 64);
    }
    return typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `req-${Date.now()}`;
};

const authMiddleware = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token is missing."
            });
        }

        const token = authHeader.substring(7).trim();

        if (!token) {
            return res.status(401).json({
                success: false,
                message: "Authorization token is empty."
            });
        }

        const { data, error } = await supabase.auth.getUser(token);

        if (error || !data.user) {
            if (isUpstreamTimeoutError(error)) {
                console.error("Authentication timeout:", error?.message || "timeout");
                return res.status(504).json({
                    success: false,
                    message: "Authentication verification timed out while contacting the database. Please try again."
                });
            }

            console.error("Authentication error:", error?.message);

            return res.status(401).json({
                success: false,
                message: "Authentication failed."
            });
        }

        req.supabase = createClient(
            process.env.SUPABASE_URL,
            process.env.SUPABASE_PUBLISHABLE_KEY,
            {
                global: {
                    fetch: createSupabaseFetch(),
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                },
                auth: {
                    persistSession: false,
                    autoRefreshToken: false,
                    detectSessionInUrl: false
                }
            }
        );

        req.user = data.user;
        const { data: profile, error: profileError } = await req.supabase
            .from("users")
            .select("user_id, auth_user_id, role, status")
            .eq("auth_user_id", data.user.id)
            .maybeSingle();

        if (profileError) {
            const correlationId = getMiddlewareCorrelationId(req);
            if (isUpstreamTimeoutError(profileError)) {
                console.error("[AuthDiagnostic]", JSON.stringify({
                    correlationId,
                    operation: "authMiddleware.profileTimeout",
                    status: 504,
                    code: profileError.code || null,
                    message: profileError.message || "Profile verification timeout",
                    details: profileError.details || null,
                    hint: profileError.hint || null
                }));
                return res.status(504).json({
                    success: false,
                    message: "Profile verification timed out while contacting the database. Please try again."
                });
            }

            console.error("[AuthDiagnostic]", JSON.stringify({
                correlationId,
                operation: "authMiddleware.profileLookup",
                status: 503,
                code: profileError.code || null,
                message: profileError.message || "Application profile lookup error",
                details: profileError.details || null,
                hint: profileError.hint || null
            }));

            return res.status(503).json({
                success: false,
                message: "Unable to verify application access."
            });
        }

        if (!profile || profile.auth_user_id !== data.user.id) {
            return res.status(403).json({
                success: false,
                message: "Application profile not found."
            });
        }

        const accountStatus = String(profile.status || "").trim().toLowerCase();
        if (!isAccountActive(accountStatus)) {
            return res.status(403).json({
                success: false,
                message: accountStatus === "rejected"
                    ? "Your registration request was rejected."
                    : "Your account is inactive."
            });
        }

        const role = normalizeRole(profile.role);

        if (!isKnownRole(role)) {
            return res.status(403).json({
                success: false,
                message: "The account role is not authorized."
            });
        }

        if (role === "department_head" && profile.department_id === undefined) {
            try {
                const { data: deptRow, error: deptError } = await req.supabase
                    .from("users")
                    .select("department_id")
                    .eq("user_id", profile.user_id)
                    .maybeSingle();
                if (!deptError && deptRow && deptRow.department_id !== undefined) {
                    profile.department_id = deptRow.department_id;
                }
            } catch {
                // Pre-migration schema: users.department_id may not exist yet.
            }
        }

        req.auth = {
            userId: data.user.id,
            profile,
            role
        };

        return next();

    } catch (error) {
        if (isUpstreamTimeoutError(error)) {
            console.error("Authentication middleware timeout:", error.message);
            return res.status(504).json({
                success: false,
                message: "Authentication request timed out. Please try again."
            });
        }

        console.error("Authentication middleware error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Authentication service error."
        });
    }
};

module.exports = authMiddleware;
