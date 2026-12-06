const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const { listAuditLogs } = require("../controllers/auditLogController");

const router = express.Router();

// Audit logs are immutable through the API: read-only and administrator-only.
router.get("/", authMiddleware, authorizeRoles("admin"), listAuditLogs);

module.exports = router;
