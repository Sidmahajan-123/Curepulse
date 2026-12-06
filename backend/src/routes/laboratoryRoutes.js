
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const requirePatientScope = require("../middleware/patientScope");

const {
    getAllLabTests,
    getAllLabReports,
    createLabReport,
    updateLabReport
} = require("../controllers/laboratoryController");

// Authentication middleware
router.use(authMiddleware);

// API 49: Get all laboratory tests
router.get(
    "/tests",
    authorizeRoles("laboratory_staff", "doctor", "admin"),
    getAllLabTests
);

// API 50: Get all laboratory reports
router.get(
    "/reports",
    authorizeRoles("laboratory_staff", "doctor", "admin", "patient"),
    requirePatientScope,
    getAllLabReports
);

router.post(
    "/reports",
    authorizeRoles("laboratory_staff", "doctor", "admin"),
    createLabReport
);

router.put(
    "/reports/:id",
    authorizeRoles("laboratory_staff", "admin"),
    updateLabReport
);

router.patch(
    "/reports/:id",
    authorizeRoles("laboratory_staff", "admin"),
    updateLabReport
);

module.exports = router;
