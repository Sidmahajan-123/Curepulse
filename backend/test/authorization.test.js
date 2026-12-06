const test = require("node:test");
const assert = require("node:assert/strict");
const authorizeRoles = require("../src/middleware/authorizeRoles");
const { ROLES } = require("../src/middleware/roles");

const createResponse = () => ({
    statusCode: null,
    body: null,
    status(code) {
        this.statusCode = code;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    }
});

test("all supported database roles can pass an exact role authorization", () => {
    for (const role of ROLES) {
        const middleware = authorizeRoles(role);
        const req = { auth: { profile: { role } } };
        const res = createResponse();
        let nextCalled = false;

        middleware(req, res, () => {
            nextCalled = true;
        });

        assert.equal(nextCalled, true, role);
        assert.equal(req.auth.role, role);
        assert.equal(res.statusCode, null);
    }
});

test("unauthenticated requests receive 401", () => {
    const res = createResponse();
    let nextCalled = false;

    authorizeRoles("admin")({}, res, () => {
        nextCalled = true;
    });

    assert.equal(res.statusCode, 401);
    assert.equal(nextCalled, false);
});

test("unknown database roles receive 403", () => {
    const res = createResponse();
    let nextCalled = false;

    authorizeRoles("admin")(
        { auth: { profile: { role: "superuser" } } },
        res,
        () => {
            nextCalled = true;
        }
    );

    assert.equal(res.statusCode, 403);
    assert.equal(nextCalled, false);
});

test("invalid permitted roles are rejected when middleware is created", () => {
    assert.throws(() => authorizeRoles("superuser"), /valid application roles/);
});
