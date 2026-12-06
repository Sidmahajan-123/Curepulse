const { normalizeRole, isKnownRole } = require("./roles");
const { recordAuditLog } = require("../services/auditLogService");

const authorizeRoles = (...permittedRoles) => {
    const normalizedRoles = permittedRoles.map(normalizeRole);

    if (
        normalizedRoles.length === 0 ||
        normalizedRoles.some((role) => !isKnownRole(role))
    ) {
        throw new Error("authorizeRoles requires valid application roles.");
    }

    const allowed = new Set(normalizedRoles);

    return (req, res, next) => {
        if (!req.auth || !req.auth.profile) {
            return res.status(401).json({
                success: false,
                message: "Authentication is required."
            });
        }

        const role = normalizeRole(req.auth.profile.role);

        if (!isKnownRole(role)) {
            return res.status(403).json({
                success: false,
                message: "The account role is not authorized."
            });
        }

        if (!allowed.has(role)) {
            void recordAuditLog({
                req,
                action: "PERMISSION_DENIED",
                resource: "authorization",
                metadata: { required_roles: normalizedRoles, actor_role: role }
            });
            return res.status(403).json({
                success: false,
                message: "You do not have permission to access this resource."
            });
        }

        req.auth.role = role;
        return next();
    };
};

module.exports = authorizeRoles;
