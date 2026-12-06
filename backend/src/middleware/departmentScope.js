// Department-head scoping helpers (P1-3).
//
// The live schema does not yet contain a user -> department mapping (see
// supabase/migrations/202611300001_department_head_scoping_review_only.sql).
// Until that review-only migration is approved and applied, department heads
// have no department_id and therefore remain unscoped. Once the column exists,
// these helpers enforce same-department access without weakening other roles.

const { isValidId } = require("../utils/validation");

const getDepartmentScope = (req) => {
    const profile = req.auth?.profile || {};
    const raw = profile.department_id;
    if (!isValidId(raw)) {
        return { departmentId: null };
    }
    return { departmentId: Number(raw) };
};

const isDepartmentScoped = (req) => {
    const role = String(req.auth?.role || "").toLowerCase();
    return role === "department_head" && getDepartmentScope(req).departmentId !== null;
};

// Returns a 400/403 descriptor when a department head requests an invalid or
// unauthorized department, otherwise null. Non-department-head roles and
// unscoped heads are unaffected.
const assertDepartmentAccess = (req, requestedDepartmentId) => {
    if (!isDepartmentScoped(req)) return null;
    if (requestedDepartmentId === undefined || requestedDepartmentId === null || String(requestedDepartmentId).trim() === "") {
        return null;
    }

    if (!isValidId(requestedDepartmentId)) {
        return { status: 400, message: "Valid department ID is required." };
    }

    const { departmentId } = getDepartmentScope(req);
    if (Number(requestedDepartmentId) !== departmentId) {
        return { status: 403, message: "You are not authorized for this department." };
    }
    return null;
};

// Validates optional department_id in query/body to prevent ID manipulation.
const assertDepartmentQueryAndBody = (req) => {
    if (!isDepartmentScoped(req)) return null;
    const queryDept = req?.query?.department_id;
    if (queryDept !== undefined && queryDept !== null && String(queryDept).trim() !== "") {
        const denied = assertDepartmentAccess(req, queryDept);
        if (denied) return denied;
    }
    const bodyDept = req?.body?.department_id;
    if (bodyDept !== undefined && bodyDept !== null && String(bodyDept).trim() !== "") {
        const denied = assertDepartmentAccess(req, bodyDept);
        if (denied) return denied;
    }
    return null;
};

module.exports = {
    getDepartmentScope,
    isDepartmentScoped,
    assertDepartmentAccess,
    assertDepartmentQueryAndBody
};