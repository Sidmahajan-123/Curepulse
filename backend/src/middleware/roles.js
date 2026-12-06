const ROLES = Object.freeze([
    "patient",
    "doctor",
    "administrator",
    "receptionist",
    "pharmacist",
    "laboratory_staff",
    "department_head",
    "billing_staff"
]);

const STAFF_ROLES = Object.freeze([
    "administrator",
    "doctor",
    "receptionist",
    "pharmacist",
    "laboratory_staff",
    "department_head",
    "billing_staff"
]);

const STAFF_REGISTRATION_ROLES = Object.freeze([
    "doctor",
    "receptionist",
    "pharmacist",
    "laboratory_staff",
    "department_head",
    "billing_staff"
]);

const roleAliases = Object.freeze({
    admin: "administrator",
    billing: "billing_staff",
    billing_person: "billing_staff",
    lab_staff: "laboratory_staff",
    laboratory: "laboratory_staff",
    departmenthead: "department_head"
});

const normalizeRole = (role) => {
    const normalized = String(role || "")
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, "_");

    return roleAliases[normalized] || normalized;
};

const isKnownRole = (role) => ROLES.includes(normalizeRole(role));

const isAdminRole = (role) => normalizeRole(role) === "administrator";

const isAccountActive = (status) => {
    const normalized = String(status || "").trim().toLowerCase();
    return normalized === "active" || normalized === "approved";
};

module.exports = {
    ROLES,
    STAFF_ROLES,
    STAFF_REGISTRATION_ROLES,
    isKnownRole,
    isAdminRole,
    isAccountActive,
    normalizeRole
};
