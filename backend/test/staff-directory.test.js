const test = require("node:test");
const assert = require("node:assert/strict");

const authControllerPath = require.resolve("../src/controllers/authController");
const staffControllerPath = require.resolve("../src/controllers/staffController");
const previousAuth = require.cache[authControllerPath];
const previousStaff = require.cache[staffControllerPath];

const makeDb = (users, { error = null } = {}) => {
    const state = { users: users.map((user) => ({ ...user })), writes: [] };
    const matches = (row, filters) =>
        filters.every((filter) => {
            if (filter.type === "eq") return String(row[filter.col]) === String(filter.val);
            if (filter.type === "neq") return String(row[filter.col]) !== String(filter.val);
            if (filter.type === "or") {
                return filter.clauses.some((clause) =>
                    String(row[clause.col] || "").toLowerCase().includes(String(clause.val).toLowerCase())
                );
            }
            return true;
        });

    const client = {
        from(table) {
            const query = {
                table,
                filters: [],
                op: "select",
                values: null,
                rangeSpec: null,
                select(columns, options) {
                    this.columns = columns;
                    this.count = options?.count;
                    return this;
                },
                eq(col, val) {
                    this.filters.push({ type: "eq", col, val });
                    return this;
                },
                neq(col, val) {
                    this.filters.push({ type: "neq", col, val });
                    return this;
                },
                or(expr) {
                    const clauses = expr.split(",").map((part) => {
                        const [col, raw] = part.trim().split(".ilike.");
                        return { col, val: (raw || "").replace(/%/g, "") };
                    });
                    this.filters.push({ type: "or", clauses });
                    return this;
                },
                order() {
                    return this;
                },
                range(from, to) {
                    this.rangeSpec = { from, to };
                    return this;
                },
                update(values) {
                    this.op = "update";
                    this.values = values;
                    return this;
                },
                async exec() {
                    if (error) return { data: null, error, count: null };
                    const rows = state.users.filter((row) => matches(row, query.filters));
                    if (query.op === "update") {
                        rows.forEach((row) => Object.assign(row, query.values));
                        state.writes.push({ op: "update", values: query.values });
                        return { data: rows, error: null, count: rows.length };
                    }
                    if (query.rangeSpec) {
                        const { from, to } = query.rangeSpec;
                        return { data: rows.slice(from, to + 1), error: null, count: rows.length };
                    }
                    return { data: rows, error: null, count: rows.length };
                },
                maybeSingle: async function () {
                    const result = await this.exec();
                    return { data: result.data?.[0] ?? null, error: result.error };
                },
                single: async function () {
                    const result = await this.exec();
                    return { data: result.data?.[0] ?? null, error: result.error };
                },
                then(resolve, reject) {
                    return this.exec().then(resolve, reject);
                }
            };
            return query;
        }
    };
    return { state, client };
};

const loadController = (db) => {
    require.cache[authControllerPath] = {
        id: authControllerPath,
        filename: authControllerPath,
        loaded: true,
        exports: { createServiceClient: () => db.client }
    };
    delete require.cache[staffControllerPath];
    return require("../src/controllers/staffController");
};

test.after(() => {
    if (previousAuth) require.cache[authControllerPath] = previousAuth;
    else delete require.cache[authControllerPath];
    if (previousStaff) require.cache[staffControllerPath] = previousStaff;
    else delete require.cache[staffControllerPath];
});

const res = () => ({
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
});

const baseUsers = [
    { user_id: 1, full_name: "Dr A", email: "a@x.test", phone: "111", role: "doctor", status: "active", created_at: "2026-01-01" },
    { user_id: 2, full_name: "Pat B", email: "b@x.test", phone: "222", role: "patient", status: "active", created_at: "2026-01-02" },
    { user_id: 3, full_name: "Rec C", email: "c@x.test", phone: "333", role: "receptionist", status: "inactive", created_at: "2026-01-03" }
];

test("listStaff returns only non-patient accounts with pagination", async () => {
    const db = makeDb(baseUsers);
    const { listStaff } = loadController(db);
    const response = res();
    await listStaff({ query: {} }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.data.length, 2);
    assert.equal(response.body.pagination.total, 2);
    assert.equal(response.body.data.some((row) => row.role === "patient"), false);
});

test("listStaff filters by role and search", async () => {
    const db = makeDb(baseUsers);
    const { listStaff } = loadController(db);
    const byRole = res();
    await listStaff({ query: { role: "doctor" } }, byRole);
    assert.equal(byRole.body.data.length, 1);
    assert.equal(byRole.body.data[0].role, "doctor");

    const bySearch = res();
    await listStaff({ query: { search: "Rec" } }, bySearch);
    assert.equal(bySearch.body.data.length, 1);
    assert.equal(bySearch.body.data[0].user_id, 3);
});

test("listStaff rejects invalid filters with 400", async () => {
    const db = makeDb(baseUsers);
    const { listStaff } = loadController(db);
    const badRole = res();
    await listStaff({ query: { role: "nurse" } }, badRole);
    assert.equal(badRole.statusCode, 400);
    const badStatus = res();
    await listStaff({ query: { status: "unknown" } }, badStatus);
    assert.equal(badStatus.statusCode, 400);
});

test("getStaff returns a member and 404 for unknown ids", async () => {
    const db = makeDb(baseUsers);
    const { getStaff } = loadController(db);
    const found = res();
    await getStaff({ params: { id: "1" } }, found);
    assert.equal(found.statusCode, 200);
    assert.equal(found.body.data.email, "a@x.test");

    const missing = res();
    await getStaff({ params: { id: "99" } }, missing);
    assert.equal(missing.statusCode, 404);
});

test("updateStaff validates and persists changes", async () => {
    const db = makeDb(baseUsers);
    const { updateStaff } = loadController(db);
    const ok = res();
    await updateStaff({ params: { id: "1" }, body: { full_name: "Dr A2", role: "doctor" } }, ok);
    assert.equal(ok.statusCode, 200);
    assert.equal(db.state.users[0].full_name, "Dr A2");

    const badRole = res();
    await updateStaff({ params: { id: "1" }, body: { role: "patient" } }, badRole);
    assert.equal(badRole.statusCode, 400);

    const empty = res();
    await updateStaff({ params: { id: "1" }, body: {} }, empty);
    assert.equal(empty.statusCode, 400);
});

test("setStaffStatus activates and deactivates staff", async () => {
    const db = makeDb(baseUsers);
    const { setStaffStatus } = loadController(db);
    const deactivate = res();
    await setStaffStatus({ params: { id: "1" }, body: { status: "inactive" } }, deactivate);
    assert.equal(deactivate.statusCode, 200);
    assert.equal(db.state.users[0].status, "inactive");

    const invalid = res();
    await setStaffStatus({ params: { id: "1" }, body: { status: "unknown" } }, invalid);
    assert.equal(invalid.statusCode, 400);
});

test("directory query failures return a safe 500", async () => {
    const db = makeDb(baseUsers, { error: { code: "42501" } });
    const { listStaff } = loadController(db);
    const response = res();
    await listStaff({ query: {} }, response);
    assert.equal(response.statusCode, 500);
});