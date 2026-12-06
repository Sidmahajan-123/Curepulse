const test = require("node:test");
const assert = require("node:assert/strict");
const authorizeRoles = require("../src/middleware/authorizeRoles");
const {
    getAllSettings,
    createSetting,
    updateSetting,
    deleteSetting
} = require("../src/controllers/settingsController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");
const {
    EDITABLE_SETTING_KEYS,
    isEditableSettingKey
} = require("../src/config/settingsAllowlist");

test("allowlist exposes only non-sensitive operational keys", () => {
    assert.equal(isEditableSettingKey("hospital_name"), true);
    assert.equal(isEditableSettingKey("currency"), true);
    assert.equal(isEditableSettingKey("service_role_key"), false);
    assert.equal(isEditableSettingKey("database_url"), false);
    assert.equal(EDITABLE_SETTING_KEYS.includes("secret"), false);
});

test("admin can update an allowlisted setting", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            hospital_settings: [
                { setting_key: "hospital_name", setting_value: { value: "Old" }, description: "Name" }
            ]
        }
    });
    const res = createResponse();

    await updateSetting(
        createRequest({
            role: "admin",
            params: { key: "hospital_name" },
            body: { setting_value: { value: "CurePulse" }, description: "Updated" },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 200);
    assert.deepEqual(
        state.tables.hospital_settings[0].setting_value,
        { value: "CurePulse" }
    );
});

test("admin can create an allowlisted setting", async () => {
    const { supabase } = createMockSupabase({ tables: { hospital_settings: [] } });
    const res = createResponse();

    await createSetting(
        createRequest({
            role: "admin",
            body: { setting_key: "hospital_email", setting_value: { value: "a@b.test" } },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 201);
});

test("non-object setting values are rejected with 400", async () => {
    for (const value of [["a"], "string", 5, null]) {
        const { state, supabase } = createMockSupabase({
            tables: { hospital_settings: [] }
        });
        const res = createResponse();

        await createSetting(
            createRequest({
                role: "admin",
                body: { setting_key: "hospital_name", setting_value: value },
                supabase
            }),
            res
        );

        assert.equal(res.statusCode, 400, JSON.stringify(value));
        assert.equal(state.writes.length, 0);
    }
});

test("unsupported setting keys are rejected on create, update and delete", async () => {
    const createDb = createMockSupabase({
        tables: { hospital_settings: [] }
    });
    const createRes = createResponse();
    await createSetting(
        createRequest({
            role: "admin",
            body: { setting_key: "service_role_key", setting_value: { value: "x" } },
            supabase: createDb.supabase
        }),
        createRes
    );
    assert.equal(createRes.statusCode, 400);
    assert.equal(createDb.state.writes.length, 0);

    const updateDb = createMockSupabase({
        tables: {
            hospital_settings: [
                { setting_key: "service_role_key", setting_value: { value: "x" } }
            ]
        }
    });
    const updateRes = createResponse();
    await updateSetting(
        createRequest({
            role: "admin",
            params: { key: "service_role_key" },
            body: { setting_value: { value: "y" } },
            supabase: updateDb.supabase
        }),
        updateRes
    );
    assert.equal(updateRes.statusCode, 400);
    assert.equal(
        updateDb.state.writes.some((write) => write.operation === "update"),
        false
    );

    const deleteDb = createMockSupabase({
        tables: {
            hospital_settings: [
                { setting_key: "service_role_key", setting_value: { value: "x" } }
            ]
        }
    });
    const deleteRes = createResponse();
    await deleteSetting(
        createRequest({
            role: "admin",
            params: { key: "service_role_key" },
            supabase: deleteDb.supabase
        }),
        deleteRes
    );
    assert.equal(deleteRes.statusCode, 400);
    assert.equal(
        deleteDb.state.writes.some((write) => write.operation === "delete"),
        false
    );
});

test("invalid setting key format is rejected with 400", async () => {
    const { state, supabase } = createMockSupabase({
        tables: { hospital_settings: [] }
    });
    const res = createResponse();

    await createSetting(
        createRequest({
            role: "admin",
            body: { setting_key: "Bad-Key", setting_value: { value: "x" } },
            supabase
        }),
        res
    );

    assert.equal(res.statusCode, 400);
    assert.equal(state.writes.length, 0);
});

test("only administrators may modify settings", () => {
    const middleware = authorizeRoles("admin");

    const patientReq = { auth: { role: "patient", profile: { role: "patient" } } };
    const patientRes = createResponse();
    let patientNext = false;
    middleware(patientReq, patientRes, () => {
        patientNext = true;
    });
    assert.equal(patientRes.statusCode, 403);
    assert.equal(patientNext, false);

    const adminReq = { auth: { role: "admin", profile: { role: "admin" } } };
    const adminRes = createResponse();
    let adminNext = false;
    middleware(adminReq, adminRes, () => {
        adminNext = true;
    });
    assert.equal(adminNext, true);
    assert.equal(adminRes.statusCode, null);
});

test("settings listing still returns stored rows for admins", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            hospital_settings: [
                { setting_key: "hospital_name", setting_value: { value: "X" } }
            ]
        }
    });
    const res = createResponse();

    await getAllSettings(createRequest({ role: "admin", supabase }), res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.count, 1);
});