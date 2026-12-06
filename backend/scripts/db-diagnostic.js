"use strict";

const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const { createClient } = require("@supabase/supabase-js");

const EXPECTED_TABLES = Object.freeze([
    "users",
    "patients",
    "doctors",
    "departments",
    "appointments",
    "admissions",
    "discharges",
    "wards",
    "beds",
    "medical_records",
    "prescriptions",
    "prescription_items",
    "lab_tests",
    "lab_reports",
    "medicines",
    "medicine_batches",
    "stock_movements",
    "invoices",
    "invoice_items",
    "payments",
    "notifications",
    "audit_logs",
    "hospital_settings",
    "doctor_schedules",
    "contact_messages"
]);

// All tables accessed via createServiceClient() / getServiceClient() in backend controllers/services.
const SERVICE_ROLE_REQUIRED_TABLES = Object.freeze([
    "users",
    "patients",
    "doctors",
    "departments",
    "appointments",
    "notifications",
    "audit_logs",
    "hospital_settings",
    "doctor_schedules",
    "contact_messages"
]);

const checkEnv = (env = process.env) => {
    const required = [
        "SUPABASE_URL",
        "SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SERVICE_ROLE_KEY"
    ];
    const missing = required.filter((k) => !env[k] || !String(env[k]).trim());
    let host = null;
    if (env.SUPABASE_URL) {
        try {
            host = new URL(env.SUPABASE_URL).host;
        } catch {
            host = "invalid-url";
        }
    }
    return { ok: missing.length === 0, missing, host };
};

const classifyResult = (res) => {
    if (!res) return "unknown";
    if (!res.error) return "ok";
    const msg = String(res.error.message || "");
    const code = String(res.error.code || "");
    if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i.test(msg)) {
        return "connection_error";
    }
    if (code === "42501" || /permission denied/i.test(msg)) {
        return "permission_denied";
    }
    if (code === "PGRST205" || /could not find the table/i.test(msg)) {
        return "missing_table";
    }
    return `error:${code || res.status || "unknown"}`;
};

const probeAnonTables = async (pubClient, tables = EXPECTED_TABLES) => {
    const results = [];
    for (const table of tables) {
        const res = await pubClient.from(table).select("*").limit(0);
        const status = classifyResult(res);
        results.push({
            table,
            status,
            protectedOk: status === "permission_denied",
            exposed: status === "ok"
        });
    }
    return results;
};

const probeServiceRoleRequiredTables = async (
    svcClient,
    tables = SERVICE_ROLE_REQUIRED_TABLES
) => {
    const results = [];
    for (const table of tables) {
        const res = await svcClient.from(table).select("*").limit(0);
        const status = classifyResult(res);
        results.push({
            table,
            status,
            ok: status === "ok"
        });
    }
    return results;
};

const probeAuthenticatedRls = async (createUserClient, jwtEntries = []) => {
    const tokens = jwtEntries.filter((entry) => entry && typeof entry.jwt === "string" && entry.jwt.trim());
    if (tokens.length === 0) {
        return {
            status: "skipped_no_jwt",
            checked: 0,
            passed: 0,
            failed: 0,
            details: []
        };
    }

    const details = [];
    let passed = 0;
    let failed = 0;

    for (const entry of tokens) {
        const userClient = createUserClient(entry.jwt.trim());
        const ownUserRes = await userClient
            .from("users")
            .select("user_id, auth_user_id, role, status")
            .limit(2);
        const ownStatus = classifyResult(ownUserRes);

        const apptRes = await userClient.from("appointments").select("appointment_id").limit(1);
        const apptStatus = classifyResult(apptRes);

        const auditRes = await userClient.from("audit_logs").select("log_id").limit(1);
        const auditStatus = classifyResult(auditRes);

        const resolvedRole = Array.isArray(ownUserRes?.data) && ownUserRes.data.length === 1
            ? String(ownUserRes.data[0].role || "").trim().toLowerCase()
            : null;
        const isAdmin = resolvedRole === "administrator" || resolvedRole === "admin";
        const ownProfileReadable = ownStatus === "ok" && Array.isArray(ownUserRes?.data) && ownUserRes.data.length <= 1;
        const nonAdminBlockedFromAudit = isAdmin || auditStatus === "permission_denied" || (auditStatus === "ok" && Array.isArray(auditRes?.data) && auditRes.data.length === 0);

        const entryPassed = ownProfileReadable && apptStatus !== "connection_error" && nonAdminBlockedFromAudit;
        if (entryPassed) passed += 1;
        else failed += 1;

        details.push({
            label: entry.label || "user_jwt",
            ownUsersProbe: ownStatus,
            appointmentsProbe: apptStatus,
            auditLogsProbe: auditStatus,
            rlsOk: entryPassed
        });
    }

    return {
        status: failed === 0 ? "ok" : "failed",
        checked: tokens.length,
        passed,
        failed,
        details
    };
};

const evaluateDiagnosticSummary = ({ anonResults, serviceRoleResults, rlsResult }) => {
    const anonExposedTables = anonResults.filter((r) => r.exposed).map((r) => r.table);
    const anonMissingTables = anonResults.filter((r) => r.status === "missing_table").map((r) => r.table);
    const anonConnectionErrors = anonResults.filter((r) => r.status === "connection_error").length;

    const serviceRolePermissionDenied = serviceRoleResults.filter((r) => r.status === "permission_denied").length;
    const serviceRoleMissingTables = serviceRoleResults.filter((r) => r.status === "missing_table").length;
    const serviceRoleConnectionErrors = serviceRoleResults.filter((r) => r.status === "connection_error").length;

    return {
        anonTablesChecked: anonResults.length,
        anonProtectedDenied: anonResults.filter((r) => r.protectedOk).length,
        anonExposedCount: anonExposedTables.length,
        anonExposedTables,
        missingTablesCount: anonMissingTables.length,
        missingTables: anonMissingTables,
        serviceRoleTablesChecked: serviceRoleResults.length,
        serviceRoleReadyCount: serviceRoleResults.filter((r) => r.ok).length,
        serviceRolePermissionDenied,
        serviceRoleMissingTables,
        authenticatedRlsStatus: rlsResult.status,
        authenticatedRlsChecked: rlsResult.checked,
        authenticatedRlsFailed: rlsResult.failed,
        connectionErrors: anonConnectionErrors + serviceRoleConnectionErrors
    };
};

const runDiagnostic = async (options = {}) => {
    const env = options.env || process.env;
    const envStatus = checkEnv(env);
    console.log("=== CurePulse Supabase Connectivity Diagnostic ===");
    console.log("Environment:", envStatus.ok ? `OK (${envStatus.host})` : `MISSING: ${envStatus.missing.join(", ")}`);
    if (!envStatus.ok) {
        process.exitCode = 1;
        return null;
    }

    const clientOpts = {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    };
    const factory = options.createClient || createClient;
    const pubClient = factory(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, clientOpts);
    const svcClient = factory(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, clientOpts);
    const createUserClient = (jwt) => factory(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
        ...clientOpts,
        global: { headers: { Authorization: `Bearer ${jwt}` } }
    });

    // 1. Auth API reachability (non-mutating, metadata only)
    try {
        const authRes = await svcClient.auth.admin.listUsers({ perPage: 1 });
        if (authRes.error) {
            console.log("Auth service:", `ERROR (${authRes.error.status || authRes.error.code || "auth_error"})`);
        } else {
            console.log("Auth service: REACHABLE");
        }
    } catch (err) {
        console.log("Auth service: UNREACHABLE", err?.message || "");
    }

    // 2. PostgREST OpenAPI reachability
    const fetchFn = options.fetchImpl || fetch;
    try {
        const specRes = await fetchFn(`${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/`, {
            headers: {
                apikey: env.SUPABASE_PUBLISHABLE_KEY
            }
        });
        console.log(`PostgREST endpoint: HTTP ${specRes.status}`);
    } catch (err) {
        console.log("PostgREST endpoint: UNREACHABLE -", err?.cause?.code || err?.message);
        process.exitCode = 1;
        return null;
    }

    // 3. Anon probe across all public CurePulse tables (must deny unauthenticated access)
    console.log("--- Anon Access Check (Expect permission_denied) ---");
    const anonResults = await probeAnonTables(pubClient, EXPECTED_TABLES);
    for (const row of anonResults) {
        const note = row.exposed ? " [SECURITY WARNING: EXPOSED TO ANON]" : "";
        console.log(`${row.table.padEnd(20)} | anon=${row.status}${note}`);
    }

    // 4. Scoped service_role probe ONLY on required backend service-client tables
    console.log("--- Service-Role Required Tables Check ---");
    const serviceRoleResults = await probeServiceRoleRequiredTables(svcClient, SERVICE_ROLE_REQUIRED_TABLES);
    for (const row of serviceRoleResults) {
        console.log(`${row.table.padEnd(20)} | service_role=${row.status}`);
    }

    // 5. Authenticated JWT & RLS validation (optional env-provided test JWTs)
    const jwtEntries = options.userJwts || [
        env.CUREPULSE_DIAGNOSTIC_JWT ? { label: "primary_jwt", jwt: env.CUREPULSE_DIAGNOSTIC_JWT } : null,
        env.CUREPULSE_DIAGNOSTIC_SECONDARY_JWT ? { label: "secondary_jwt", jwt: env.CUREPULSE_DIAGNOSTIC_SECONDARY_JWT } : null
    ].filter(Boolean);
    const rlsResult = await probeAuthenticatedRls(createUserClient, jwtEntries);
    console.log("--- Authenticated JWT & RLS Check ---");
    if (rlsResult.status === "skipped_no_jwt") {
        console.log("Authenticated RLS probes: SKIPPED (set CUREPULSE_DIAGNOSTIC_JWT to verify user-JWT RLS)");
    } else {
        for (const item of rlsResult.details) {
            console.log(
                `${item.label.padEnd(20)} | users=${item.ownUsersProbe} | appointments=${item.appointmentsProbe} | audit_logs=${item.auditLogsProbe} | rlsOk=${item.rlsOk}`
            );
        }
    }

    const summary = evaluateDiagnosticSummary({ anonResults, serviceRoleResults, rlsResult });
    console.log("--- Summary ---");
    console.log(summary);

    if (summary.connectionErrors > 0) {
        process.exitCode = 2;
    } else if (summary.anonExposedCount > 0 || summary.authenticatedRlsFailed > 0) {
        process.exitCode = 1;
    }

    return summary;
};

if (require.main === module) {
    runDiagnostic().catch((err) => {
        console.error("Diagnostic failed:", err?.message || err);
        process.exitCode = 1;
    });
}

module.exports = {
    EXPECTED_TABLES,
    SERVICE_ROLE_REQUIRED_TABLES,
    checkEnv,
    classifyResult,
    probeAnonTables,
    probeServiceRoleRequiredTables,
    probeAuthenticatedRls,
    evaluateDiagnosticSummary,
    runDiagnostic
};
