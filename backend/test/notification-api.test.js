const test = require("node:test");
const assert = require("node:assert/strict");
const {
    listNotifications,
    unreadCount,
    markRead,
    markAllRead
} = require("../src/controllers/notificationController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

const profile = { user_id: "20" };

test("list returns only the caller's notifications", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            notifications: [
                { notification_id: 1, user_id: 20, title: "A", is_read: false },
                { notification_id: 2, user_id: 21, title: "B", is_read: false }
            ]
        }
    });
    const res = createResponse();
    await listNotifications(createRequest({ role: "patient", profile, supabase }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].user_id, 20);
});

test("unread-count returns the caller's unread total", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            notifications: [
                { notification_id: 1, user_id: 20, is_read: false },
                { notification_id: 2, user_id: 20, is_read: false },
                { notification_id: 3, user_id: 20, is_read: true }
            ]
        }
    });
    const res = createResponse();
    await unreadCount(createRequest({ role: "patient", profile, supabase }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.count, 2);
});

test("markRead updates own notification and 404s for another user's", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            notifications: [
                { notification_id: 1, user_id: 20, is_read: false },
                { notification_id: 2, user_id: 21, is_read: false }
            ]
        }
    });
    const ok = createResponse();
    await markRead(createRequest({ role: "patient", profile, params: { id: "1" }, supabase }), ok);
    assert.equal(ok.statusCode, 200);
    assert.equal(state.tables.notifications[0].is_read, true);

    const denied = createResponse();
    await markRead(createRequest({ role: "patient", profile, params: { id: "2" }, supabase }), denied);
    assert.equal(denied.statusCode, 404);
});

test("markAllRead only affects the caller's unread notifications", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            notifications: [
                { notification_id: 1, user_id: 20, is_read: false },
                { notification_id: 2, user_id: 20, is_read: false },
                { notification_id: 3, user_id: 21, is_read: false }
            ]
        }
    });
    const res = createResponse();
    await markAllRead(createRequest({ role: "patient", profile, supabase }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(state.tables.notifications[0].is_read, true);
    assert.equal(state.tables.notifications[1].is_read, true);
    assert.equal(state.tables.notifications[2].is_read, false);
});

test("list failures return a safe 500", async () => {
    const { supabase } = createMockSupabase({
        tables: { notifications: [] },
        errors: { notifications: new Error("db") }
    });
    const res = createResponse();
    await listNotifications(createRequest({ role: "patient", profile, supabase }), res);
    assert.equal(res.statusCode, 500);
});