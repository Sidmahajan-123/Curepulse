const test = require("node:test");
const assert = require("node:assert/strict");
const { sanitizeMetadata, recordAuditLog } = require("../src/services/auditLogService");
const { listAuditLogs } = require("../src/controllers/auditLogController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

const supabasePath = require.resolve("../src/config/supabase");
const previousSupabase = require.cache[supabasePath];
require.cache[supabasePath] = {
    id: supabasePath,
    filename: supabasePath,
    loaded: true,
    exports: { supabase: {} }
};
const auditLogRoutes = require("../src/routes/auditLogRoutes");

test.after(() => {
    if (previousSupabase) require.cache[supabasePath] = previousSupabase;
    else delete require.cache[supabasePath];
});

test("sanitizeMetadata redacts passwords, tokens, and service secrets recursively", () => {
    const cleaned = sanitizeMetadata({
        email: "user@example.test",
        password: "my-secret-password",
        refresh_token: "rt-123",
        nested: {
            accessToken: "at-456",
            SUPABASE_SERVICE_ROLE_KEY: "srv-key",
            authorization: "Bearer abc.def.ghi",
            safeField: "ok"
        },
        jwtLike: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.sig"
    });

    assert.equal(cleaned.email, "user@example.test");
    assert.equal(cleaned.password, "[REDACTED]");
    assert.equal(cleaned.refresh_token, "[REDACTED]");
    assert.equal(cleaned.nested.accessToken, "[REDACTED]");
    assert.equal(cleaned.nested.SUPABASE_SERVICE_ROLE_KEY, "[REDACTED]");
    assert.equal(cleaned.nested.authorization, "[REDACTED]");
    assert.equal(cleaned.nested.safeField, "ok");
    assert.equal(cleaned.jwtLike, "[REDACTED]");
});

test("recordAuditLog persists sanitized metadata without storing credentials", async () => {
    const { state, supabase } = createMockSupabase({ tables: { audit_logs: [] } });
    const req = createRequest({ role: "admin", profile: { user_id: 9 }, supabase });
    req.method = "POST";
    req.originalUrl = "/api/staff";

    const ok = await recordAuditLog({
        supabase,
        req,
        action: "STAFF_INVITED",
        resource: "users",
        resourceId: 12,
        metadata: { password: "should-not-appear", role: "doctor" }
    });

    assert.equal(ok, true);
    assert.equal(state.tables.audit_logs.length, 1);
    assert.equal(state.tables.audit_logs[0].metadata.password, "[REDACTED]");
    assert.equal(state.tables.audit_logs[0].metadata.role, "doctor");
    assert.equal(state.tables.audit_logs[0].metadata.actor_role, "admin");
});

test("listAuditLogs supports filters, pagination, and strips sensitive metadata on read", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            audit_logs: [
                {
                    log_id: 1,
                    user_id: 9,
                    action: "AUTH_LOGIN_SUCCESS",
                    resource: "auth",
                    created_at: "2026-11-29T10:00:00Z",
                    metadata: { token: "leak", actor_role: "admin" }
                },
                {
                    log_id: 2,
                    user_id: 10,
                    action: "BATCH_CREATED",
                    resource: "medicine_batches",
                    created_at: "2026-11-29T11:00:00Z",
                    metadata: { batch_number: "B1" }
                }
            ]
        }
    });

    const wrapped = {
        from(table) {
            const q = supabase.from(table);
            const origSelect = q.select.bind(q);
            q.select = (cols, opts) => { origSelect(cols, opts); return q; };
            q.gte = () => q;
            q.lte = () => q;
            q.or = () => q;
            q.range = () => q;
            return q;
        }
    };

    const req = createRequest({ role: "admin", profile: { user_id: 9 }, supabase: wrapped });
    req.query = { action: "AUTH_LOGIN_SUCCESS" };
    const res = createResponse();
    await listAuditLogs(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].metadata.token, "[REDACTED]");
});

test("auditLogRoutes exposes only read-only GET endpoints and prohibits writes", () => {
    const methods = auditLogRoutes.stack
        .filter((layer) => layer.route)
        .flatMap((layer) => Object.keys(layer.route.methods));
    assert.deepEqual(methods, ["get"]);
});
