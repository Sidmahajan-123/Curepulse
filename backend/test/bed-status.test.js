const test = require("node:test");
const assert = require("node:assert/strict");
const { updateBedStatus } = require("../src/controllers/bedController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

test("bed status validation is case-insensitive and normalizes the stored value", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            beds: [{ bed_id: 7, status: "occupied" }],
            admissions: []
        }
    });
    const res = createResponse();

    await updateBedStatus(
        createRequest({ role: "admin", params: { id: "7" }, body: { status: "Available" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(state.tables.beds[0].status, "available");
});

test("freeing a bed with an active admission is rejected with 409", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            beds: [{ bed_id: 7, status: "occupied" }],
            admissions: [{ admission_id: 50, bed_id: 7, status: "admitted" }]
        }
    });
    const res = createResponse();

    await updateBedStatus(
        createRequest({ role: "receptionist", params: { id: "7" }, body: { status: "available" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 409);
    assert.equal(state.tables.beds[0].status, "occupied");
    assert.equal(
        state.writes.some((write) => write.table === "beds" && write.operation === "update"),
        false
    );
});

test("occupied and maintenance updates are allowed even with an active admission", async () => {
    for (const status of ["occupied", "maintenance"]) {
        const { state, supabase } = createMockSupabase({
            tables: {
                beds: [{ bed_id: 7, status: "available" }],
                admissions: [{ admission_id: 50, bed_id: 7, status: "admitted" }]
            }
        });
        const res = createResponse();

        await updateBedStatus(
            createRequest({ role: "admin", params: { id: "7" }, body: { status }, supabase }),
            res
        );

        assert.equal(res.statusCode, 200, status);
        assert.equal(state.tables.beds[0].status, status);
    }
});

test("invalid bed status values are rejected without writing", async () => {
    const { state, supabase } = createMockSupabase({
        tables: { beds: [{ bed_id: 7, status: "occupied" }], admissions: [] }
    });
    const res = createResponse();

    await updateBedStatus(
        createRequest({ role: "admin", params: { id: "7" }, body: { status: "unknown" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 400);
    assert.equal(state.writes.length, 0);
});

test("active-admission lookup failures fail closed with 500", async () => {
    const { state, supabase } = createMockSupabase({
        tables: { beds: [{ bed_id: 7, status: "occupied" }], admissions: [] },
        errors: { admissions: new Error("lookup failed") }
    });
    const res = createResponse();

    await updateBedStatus(
        createRequest({ role: "admin", params: { id: "7" }, body: { status: "available" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 500);
    assert.equal(
        state.writes.some((write) => write.table === "beds"),
        false
    );
});

test("bed update failures surface as 500", async () => {
    const { supabase } = createMockSupabase({
        tables: { beds: [{ bed_id: 7, status: "occupied" }], admissions: [] },
        updateErrors: { beds: new Error("update failed") }
    });
    const res = createResponse();

    await updateBedStatus(
        createRequest({ role: "admin", params: { id: "7" }, body: { status: "maintenance" }, supabase }),
        res
    );

    assert.equal(res.statusCode, 500);
});