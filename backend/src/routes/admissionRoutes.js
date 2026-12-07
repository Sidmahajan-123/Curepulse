
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const requirePatientScope = require("../middleware/patientScope");

const {
    createAdmission,
    getAdmissions,
    getAdmissionById,
    updateAdmission
} = require("../controllers/admissionController");

router.use(authMiddleware);

const canManageAdmissions = authorizeRoles(
    "receptionist",
    "doctor",
    "admin"
);

const canReadAdmissions = authorizeRoles(
    "patient",
    "receptionist",
    "doctor",
    "admin"
);

router.post("/", canManageAdmissions, createAdmission);
router.get("/", canReadAdmissions, requirePatientScope, getAdmissions);
router.get("/:id", canReadAdmissions, requirePatientScope, getAdmissionById);
router.put("/:id", canManageAdmissions, updateAdmission);

module.exports = router;
