const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const authControllerPath = require.resolve("../src/controllers/authController");
const staffControllerPath = require.resolve("../src/controllers/staffController");
const originalAuthController = require.cache[authControllerPath];
const originalStaffController = require.cache[staffControllerPath];
const state = {
    invited: [], deletedAuthUsers: [], deletedProfiles: [], inserted: null, updated: null,
    inviteError: null, insertError: null, cleanupError: null, existingOnConflict: null
};

const serviceClient = {
    auth: { admin: {
        async inviteUserByEmail(email) {
            state.invited.push(email);
            return state.inviteError
                ? { data: null, error: state.inviteError }
                : { data: { user: { id: "new-auth-user" } }, error: null };
        },
        async deleteUser(id) { state.deletedAuthUsers.push(id); return { error: state.cleanupError }; }
    } },
    from(table) {
        let op = null;
        const query = {
            insert(values) { op = "insert"; state.inserted = { table, values }; return this; },
            update(values) { op = "update"; state.updated = { table, values }; return this; },
            select() { op = "select"; return this; },
            delete() { op = "delete"; return this; },
            eq(column, value) {
                if (op === "delete") state.deletedProfiles.push({ table, column, value });
                return this;
            },
            maybeSingle: async () => ({ data: state.existingOnConflict, error: null }),
            then(resolve) {
                const error = op === "insert" ? state.insertError : op === "update" ? null : state.cleanupError;
                return Promise.resolve({ data: null, error }).then(resolve);
            }
        };
        return query;
    }
};
const mockModule = new Module(authControllerPath);
mockModule.filename = authControllerPath;
mockModule.loaded = true;
mockModule.exports = { createServiceClient: () => serviceClient };
require.cache[authControllerPath] = mockModule;
delete require.cache[staffControllerPath];
const { inviteStaff } = require("../src/controllers/staffController");

const reset = () => {
    state.invited.length = 0; state.deletedAuthUsers.length = 0; state.deletedProfiles.length = 0;
    state.inserted = null; state.updated = null; state.inviteError = null; state.insertError = null;
    state.cleanupError = null; state.existingOnConflict = null;
};
const invoke = async (body) => {
    const res = { statusCode: null, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await inviteStaff({ body }, res);
    return res;
};

test.beforeEach(reset);
test.after(() => {
    if (originalStaffController) require.cache[staffControllerPath] = originalStaffController;
    else delete require.cache[staffControllerPath];
    if (originalAuthController) require.cache[authControllerPath] = originalAuthController;
    else delete require.cache[authControllerPath];
});

test("admin staff invite creates an Auth invite and linked application profile", async () => {
    const response = await invoke({ full_name: "Synthetic Staff", email: "STAFF@example.test", phone: "+919876543210", role: "laboratory_staff", role_override: "admin" });
    assert.equal(response.statusCode, 201);
    assert.deepEqual(state.invited, ["staff@example.test"]);
    assert.deepEqual(state.inserted, { table: "users", values: {
        auth_user_id: "new-auth-user", full_name: "Synthetic Staff", email: "staff@example.test",
        phone: "+919876543210", role: "laboratory_staff", status: "active"
    } });
    assert.equal(response.body.data.role, "laboratory_staff");
    assert.doesNotMatch(JSON.stringify(response.body), /new-auth-user/);
});

test("staff onboarding rejects patient and unknown roles before creating Auth accounts", async () => {
    const patient = await invoke({ full_name: "Synthetic Person", email: "p@example.test", role: "patient" });
    assert.equal(patient.statusCode, 400);
    assert.equal(state.invited.length, 0);
    const alias = await invoke({ full_name: "Synthetic Person", email: "p@example.test", role: "lab_technician" });
    assert.equal(alias.statusCode, 400);
    assert.equal(state.invited.length, 0);
});

test("duplicate Auth email returns conflict without database insertion", async () => {
    state.inviteError = { code: "email_exists", status: 422 };
    const response = await invoke({ full_name: "Synthetic Staff", email: "exists@example.test", role: "pharmacist" });
    assert.equal(response.statusCode, 409);
    assert.equal(state.inserted, null);
});

test("Auth invitation failures do not create application profiles or leak provider details", async () => {
    state.inviteError = { code: "provider_failure", message: "private provider detail" };
    const response = await invoke({ full_name: "Synthetic Staff", email: "new@example.test", role: "doctor" });
    assert.equal(response.statusCode, 502);
    assert.equal(state.inserted, null);
    assert.doesNotMatch(JSON.stringify(response.body), /private provider detail/);
});

test("failed profile insert cleans up only the newly invited account", async () => {
    state.insertError = { code: "42501" };
    const response = await invoke({ full_name: "Synthetic Staff", email: "new@example.test", role: "doctor" });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(state.deletedProfiles, [{ table: "users", column: "auth_user_id", value: "new-auth-user" }]);
    assert.deepEqual(state.deletedAuthUsers, ["new-auth-user"]);
});

test("cleanup failures remain generic and do not trigger duplicate cleanup attempts", async () => {
    state.insertError = { code: "42501" };
    state.cleanupError = { code: "private_failure" };
    const response = await invoke({ full_name: "Synthetic Staff", email: "new@example.test", role: "doctor" });
    assert.equal(response.statusCode, 500);
    assert.equal(state.deletedProfiles.length, 1);
    assert.deepEqual(state.deletedAuthUsers, ["new-auth-user"]);
    assert.doesNotMatch(JSON.stringify(response.body), /private_failure/);
});

test("staff invite reconciles trigger-created public.users row on 23505 without deleting Auth account", async () => {
    state.insertError = { code: "23505" };
    state.existingOnConflict = { user_id: 55, auth_user_id: "new-auth-user" };
    const response = await invoke({
        full_name: "Dept Head Trigger",
        email: "depthead@mediflow.com",
        role: "department_head",
        department_id: 1
    });
    assert.equal(response.statusCode, 201);
    assert.equal(state.deletedAuthUsers.length, 0);
    assert.deepEqual(state.updated, {
        table: "users",
        values: {
            full_name: "Dept Head Trigger",
            phone: null,
            role: "department_head",
            status: "active",
            department_id: 1
        }
    });
});
