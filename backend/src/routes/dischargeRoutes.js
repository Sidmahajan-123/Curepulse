
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const requirePatientScope = require("../middleware/patientScope");

const {
    createDischarge,
    getAllDischarges,
    getDischargeById,
    updateDischarge,
    deleteDischarge
} = require("../controllers/dischargeController");

// Authentication middleware
router.use(authMiddleware);

const canManageDischarges = authorizeRoles(
    "receptionist",
    "doctor",
    "admin"
);

const canReadDischarges = authorizeRoles(
    "patient",
    "receptionist",
    "doctor",
    "admin"
);

// API 31 - Create Discharge
router.post("/", canManageDischarges, createDischarge);

// API 32 - Get All Discharges
router.get("/", canReadDischarges, requirePatientScope, getAllDischarges);

// API 33 - Get Discharge by ID
router.get("/:id", canReadDischarges, requirePatientScope, getDischargeById);

// API 34 - Update Discharge
router.put("/:id", canManageDischarges, updateDischarge);

// API 35 - Delete Discharge
router.delete("/:id", authorizeRoles("admin"), deleteDischarge);

module.exports = router;
