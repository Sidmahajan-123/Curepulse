const test = require("node:test");
const assert = require("node:assert/strict");
const {
    listNotifications,
    unreadCount,
    markRead,
    markAllRead,
    createNotification,
    recordNotification
} = require("../src/controllers/notificationController");
const {
    createResponse,
    createMockSupabase,
    createRequest
} = require("./helpers/mockSupabase");

test("notifications list and unread count are scoped to the authenticated user", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            notifications: [
                { notification_id: 1, user_id: 20, title: "Mine", message: "Hello", type: "appointment", is_read: false },
                { notification_id: 2, user_id: 21, title: "Theirs", message: "Secret", type: "appointment", is_read: false }
            ]
        }
    });

    const listRes = createResponse();
    await listNotifications(createRequest({ role: "patient", profile: { user_id: 20 }, supabase }), listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.length, 1);
    assert.equal(listRes.body.data[0].title, "Mine");

    const countRes = createResponse();
    await unreadCount(createRequest({ role: "patient", profile: { user_id: 20 }, supabase }), countRes);
    assert.equal(countRes.statusCode, 200);
    assert.equal(countRes.body.count, 1);
});

test("user cannot mark another user's notification as read", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            notifications: [
                { notification_id: 2, user_id: 21, title: "Theirs", message: "Secret", type: "general", is_read: false }
            ]
        }
    });

    const res = createResponse();
    await markRead(createRequest({ role: "patient", profile: { user_id: 20 }, params: { id: "2" }, supabase }), res);
    assert.equal(res.statusCode, 404);
    assert.equal(state.tables.notifications[0].is_read, false);
});

test("markAllRead marks only the authenticated user's notifications read", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            notifications: [
                { notification_id: 1, user_id: 20, is_read: false },
                { notification_id: 2, user_id: 21, is_read: false }
            ]
        }
    });

    const res = createResponse();
    await markAllRead(createRequest({ role: "patient", profile: { user_id: 20 }, supabase }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(state.tables.notifications[0].is_read, true);
    assert.equal(state.tables.notifications[1].is_read, false);
});

test("admin can create targeted or role-based notifications and duplicates are avoided", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            users: [
                { user_id: 10, role: "doctor", status: "active" },
                { user_id: 11, role: "doctor", status: "active" },
                { user_id: 12, role: "patient", status: "active" }
            ],
            notifications: []
        }
    });

    const res = createResponse();
    await createNotification(
        createRequest({
            role: "admin",
            profile: { user_id: 1 },
            body: { role: "doctor", title: "Shift update", message: "Check schedule", type: "announcement" },
            supabase
        }),
        res
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.created, 2);
    assert.equal(state.tables.notifications.length, 2);

    // Sending identical unread notification again is deduplicated
    const dupInserted = await recordNotification(supabase, {
        userId: 10,
        title: "Shift update",
        message: "Check schedule",
        type: "announcement",
        dedupe: true
    });
    assert.equal(dupInserted, false);
    assert.equal(state.tables.notifications.length, 2);
});

test("invalid notification type filter is rejected", async () => {
    const { supabase } = createMockSupabase({ tables: { notifications: [] } });
    const req = createRequest({ role: "patient", profile: { user_id: 20 }, supabase });
    req.query = { type: "invalid_type" };
    const res = createResponse();
    await listNotifications(req, res);
    assert.equal(res.statusCode, 400);
});
