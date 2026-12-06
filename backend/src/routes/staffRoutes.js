const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const {
    inviteStaff,
    listStaff,
    listPendingRegistrations,
    getStaff,
    updateStaff,
    setStaffStatus,
    approveRegistration,
    rejectRegistration,
    reviewRegistration
} = require("../controllers/staffController");

const router = express.Router();

// Read access: administrator (global) and department_head (scoped to assigned department).
// Write and registration approval operations remain administrator-only.
router.get("/", authMiddleware, authorizeRoles("administrator", "department_head"), listStaff);
router.get("/pending", authMiddleware, authorizeRoles("administrator"), listPendingRegistrations);
router.get("/:id", authMiddleware, authorizeRoles("administrator", "department_head"), getStaff);
router.put("/:id", authMiddleware, authorizeRoles("administrator"), updateStaff);
router.patch("/:id/status", authMiddleware, authorizeRoles("administrator"), setStaffStatus);
router.post("/:id/approve", authMiddleware, authorizeRoles("administrator"), approveRegistration);
router.post("/:id/reject", authMiddleware, authorizeRoles("administrator"), rejectRegistration);
router.patch("/:id/approval", authMiddleware, authorizeRoles("administrator"), reviewRegistration);
router.post("/", authMiddleware, authorizeRoles("administrator"), inviteStaff);

module.exports = router;