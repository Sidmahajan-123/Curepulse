const test = require("node:test");
const assert = require("node:assert/strict");
const reports = require("../src/controllers/reportController");

const harness = (tables, errors = {}) => {
    const queries = [];
    const supabase = {
        from(table) {
            const query = {
                table, filters: [],
                select(columns) { this.columns = columns; return this; },
                eq(column, value) { this.filters.push(["eq", column, value]); return this; },
                in(column, values) { this.filters.push(["in", column, values]); return this; },
                gte(column, value) { this.filters.push(["gte", column, value]); return this; },
                lte(column, value) { this.filters.push(["lte", column, value]); return this; },
                then(resolve, reject) {
                    queries.push({ table, columns: this.columns, filters: this.filters });
                    if (errors[table]) return Promise.reject(errors[table]).then(resolve, reject);
                    const data = (tables[table] || []).filter((row) =>
                        this.filters.every(([operator, column, value]) => {
                            if (operator === "eq") return row[column] === value;
                            if (operator === "in") return value.includes(row[column]);
                            if (operator === "gte") return String(row[column] || "") >= String(value);
                            if (operator === "lte") return String(row[column] || "") <= String(value);
                            throw new Error(`Unsupported mock filter: ${operator}`);
                        })
                    );
                    return Promise.resolve({ data, error: null }).then(resolve, reject);
                }
            };
            return query;
        }
    };
    const response = {
        statusCode: null, body: null,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; }
    };
    return { req: { supabase, query: {} }, res: response, queries };
};

test("revenue trend aggregates completed payments using integer cents", async () => {
    const h = harness({ payments: [
        { amount: "10.10", payment_date: "2026-01-04", payment_status: "completed" },
        { amount: "2.20", payment_date: "2026-01-20", payment_status: "completed" }
    ] });
    await reports.getRevenueTrend(h.req, h.res);
    assert.equal(h.res.statusCode, 200);
    assert.deepEqual(h.res.body.data, [{ label: "2026-01", revenue: "12.30" }]);
});

test("revenue trend excludes pending payments from collected revenue", async () => {
    const h = harness({ payments: [
        { amount: "12.30", payment_date: "2026-01-20", payment_status: "completed" },
        { amount: "50.00", payment_date: "2026-01-21", payment_status: "pending" }
    ] });
    await reports.getRevenueTrend(h.req, h.res);
    assert.equal(h.res.statusCode, 200);
    assert.deepEqual(h.res.body.data, [{ label: "2026-01", revenue: "12.30" }]);
    assert.deepEqual(h.queries[0].filters, [["eq", "payment_status", "completed"]]);
});

test("revenue trend validates period values", async () => {
    const h = harness({});
    h.req.query.period = "unsupported";
    await reports.getRevenueTrend(h.req, h.res);
    assert.equal(h.res.statusCode, 400);
    assert.equal(h.queries.length, 0);
});

test("revenue trend validates and applies date ranges", async () => {
    const invalid = harness({});
    invalid.req.query.start_date = "01/01/2026";
    await reports.getRevenueTrend(invalid.req, invalid.res);
    assert.equal(invalid.res.statusCode, 400);
    assert.equal(invalid.queries.length, 0);

    const reversed = harness({});
    reversed.req.query.start_date = "2026-02-01";
    reversed.req.query.end_date = "2026-01-01";
    await reports.getRevenueTrend(reversed.req, reversed.res);
    assert.equal(reversed.res.statusCode, 400);

    const h = harness({ payments: [
        { amount: "10.00", payment_date: "2026-01-10", payment_status: "completed" },
        { amount: "25.00", payment_date: "2026-03-10", payment_status: "completed" }
    ] });
    h.req.query.start_date = "2026-02-01";
    h.req.query.end_date = "2026-03-31";
    await reports.getRevenueTrend(h.req, h.res);
    assert.equal(h.res.statusCode, 200);
    assert.deepEqual(h.res.body.data, [{ label: "2026-03", revenue: "25.00" }]);
    assert.deepEqual(h.queries[0].filters, [
        ["eq", "payment_status", "completed"],
        ["gte", "payment_date", "2026-02-01"],
        ["lte", "payment_date", "2026-03-31"]
    ]);
});

test("department revenue groups completed payments through appointment and admission links", async () => {
    const h = harness({
        payments: [{ invoice_id: 1, amount: "20.00", payment_status: "completed" }, { invoice_id: 2, amount: "5.00", payment_status: "completed" }],
        invoices: [{ invoice_id: 1, appointment_id: 10, admission_id: null }, { invoice_id: 2, appointment_id: null, admission_id: 20 }],
        appointments: [{ appointment_id: 10, department_id: 3 }],
        admissions: [{ admission_id: 20, doctor_id: 30 }],
        doctors: [{ doctor_id: 30, department_id: 3 }],
        departments: [{ department_id: 3, department_name: "Synthetic Department" }]
    });
    await reports.getDepartmentRevenue(h.req, h.res);
    assert.equal(h.res.statusCode, 200);
    assert.deepEqual(h.res.body.data, [{ department_id: 3, department_name: "Synthetic Department", revenue: "25.00" }]);
});

test("patient statistics return monthly counts without patient names", async () => {
    const h = harness({
        patients: [{ user_id: 1 }, { user_id: 2 }],
        users: [{ user_id: 1, created_at: "2026-03-04T00:00:00Z", role: "patient" }, { user_id: 2, created_at: "2026-03-19T00:00:00Z", role: "patient" }]
    });
    await reports.getPatientStatistics(h.req, h.res);
    assert.equal(h.res.statusCode, 200);
    assert.deepEqual(h.res.body.data, [{ month: "2026-03", total_patients: 2 }]);
    assert.doesNotMatch(JSON.stringify(h.res.body), /Synthetic|email|full_name/i);
});

test("appointment statistics count known statuses and fail with safe errors", async () => {
    const h = harness({ appointments: [{ status: "scheduled" }, { status: "confirmed" }, { status: "completed" }, { status: "cancelled" }, { status: "no_show" }] });
    await reports.getAppointmentStatistics(h.req, h.res);
    assert.deepEqual(h.res.body.data, { scheduled: 1, confirmed: 1, completed: 1, cancelled: 1, pending: 1 });

    const failed = harness({}, { payments: { code: "42501", message: "private database details" } });
    await reports.getRevenueTrend(failed.req, failed.res);
    assert.equal(failed.res.statusCode, 500);
    assert.doesNotMatch(JSON.stringify(failed.res.body), /private database details/);
});
