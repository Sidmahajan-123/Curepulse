const test = require("node:test");
const assert = require("node:assert/strict");
const {
    listBatches,
    createBatch,
    stockIn,
    adjustStock,
    listMovements
} = require("../src/controllers/inventoryController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

test("pharmacist can create batch and list expiry and low-stock flags", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            medicine_batches: [],
            stock_movements: []
        }
    });

    const createRes = createResponse();
    await createBatch(
        createRequest({
            role: "pharmacist",
            profile: { user_id: 5 },
            body: { medicine_id: 1, batch_number: "B-101", quantity: 8, expiry_date: "2020-01-01" },
            supabase
        }),
        createRes
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(createRes.body.data.is_low_stock, true);
    assert.equal(createRes.body.data.is_expired, true);
    assert.equal(state.tables.stock_movements.length, 1);

    const dupRes = createResponse();
    await createBatch(
        createRequest({
            role: "pharmacist",
            profile: { user_id: 5 },
            body: { medicine_id: 1, batch_number: "B-101", quantity: 5 },
            supabase
        }),
        dupRes
    );
    assert.equal(dupRes.statusCode, 409);

    const listReq = createRequest({ role: "pharmacist", profile: { user_id: 5 }, supabase });
    listReq.query = { expired: "true" };
    const listRes = createResponse();
    await listBatches(listReq, listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.length, 1);
});

test("stock-in and adjustment update quantity, record movements, and block negative stock", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            medicine_batches: [{ batch_id: 1, medicine_id: 2, batch_number: "B-200", quantity: 10 }],
            stock_movements: []
        }
    });

    const inRes = createResponse();
    await stockIn(
        createRequest({ role: "pharmacist", profile: { user_id: 5 }, params: { id: "1" }, body: { quantity: 15 }, supabase }),
        inRes
    );
    assert.equal(inRes.statusCode, 200);
    assert.equal(inRes.body.data.quantity, 25);
    assert.equal(state.tables.stock_movements.length, 1);
    assert.equal(state.tables.stock_movements[0].movement_type, "IN");
    assert.equal(state.tables.stock_movements[0].quantity, 15);

    const badIn = createResponse();
    await stockIn(
        createRequest({ role: "pharmacist", profile: { user_id: 5 }, params: { id: "1" }, body: { quantity: 0 }, supabase }),
        badIn
    );
    assert.equal(badIn.statusCode, 400);

    const negAdjust = createResponse();
    await adjustStock(
        createRequest({ role: "pharmacist", profile: { user_id: 5 }, params: { id: "1" }, body: { quantity: -3 }, supabase }),
        negAdjust
    );
    assert.equal(negAdjust.statusCode, 400);
    assert.equal(state.tables.medicine_batches[0].quantity, 25);

    const validAdjust = createResponse();
    await adjustStock(
        createRequest({ role: "admin", profile: { user_id: 1 }, params: { id: "1" }, body: { quantity: 20 }, supabase }),
        validAdjust
    );
    assert.equal(validAdjust.statusCode, 200);
    assert.equal(validAdjust.body.data.quantity, 20);
    assert.equal(state.tables.stock_movements[1].movement_type, "ADJUSTMENT");
    assert.equal(state.tables.stock_movements[1].quantity, 5);

    const movRes = createResponse();
    await listMovements(createRequest({ role: "pharmacist", profile: { user_id: 5 }, supabase }), movRes);
    assert.equal(movRes.statusCode, 200);
    assert.equal(movRes.body.data.length, 2);
});

test("stock change rolls back if stock_movements insert fails", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            medicine_batches: [{ batch_id: 1, medicine_id: 2, batch_number: "B-200", quantity: 10 }],
            stock_movements: []
        },
        errors: {
            stock_movements: { code: "42501", message: "denied" }
        }
    });

    const res = createResponse();
    await stockIn(
        createRequest({ role: "pharmacist", profile: { user_id: 5 }, params: { id: "1" }, body: { quantity: 5 }, supabase }),
        res
    );
    assert.equal(res.statusCode, 500);
    assert.equal(state.tables.medicine_batches[0].quantity, 10);
});
