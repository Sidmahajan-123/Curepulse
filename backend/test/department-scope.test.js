const test = require("node:test");
const assert = require("node:assert/strict");
const {
    getDepartmentScope,
    isDepartmentScoped,
    assertDepartmentAccess
} = require("../src/middleware/departmentScope");

const reqFor = (role, departmentId) => ({
    auth: { role, profile: departmentId === undefined ? {} : { department_id: departmentId } }
});

test("administrators are never department-scoped", () => {
    const req = reqFor("admin", 2);
    assert.equal(isDepartmentScoped(req), false);
    assert.equal(assertDepartmentAccess(req, 3), null);
});

test("department head with a department is scoped to that department", () => {
    const req = reqFor("department_head", 2);
    assert.equal(isDepartmentScoped(req), true);
    assert.deepEqual(getDepartmentScope(req), { departmentId: 2 });
    assert.equal(assertDepartmentAccess(req, 2), null);
    const denied = assertDepartmentAccess(req, 3);
    assert.equal(denied.status, 403);
});

test("department head without a mapping remains unscoped (pre-migration)", () => {
    const req = reqFor("department_head", undefined);
    assert.equal(isDepartmentScoped(req), false);
    assert.equal(assertDepartmentAccess(req, 3), null);
});

test("doctors and other roles are not department-scoped by this helper", () => {
    assert.equal(isDepartmentScoped(reqFor("doctor", 2)), false);
    assert.equal(assertDepartmentAccess(reqFor("doctor", 2), 3), null);
});