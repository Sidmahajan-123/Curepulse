
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const requirePatientScope = require("../middleware/patientScope");

const {
    getAllMedicalRecords,
    getMedicalRecordById,
    createMedicalRecord,
    updateMedicalRecord,
    deleteMedicalRecord
} = require("../controllers/medicalRecordController");

// Authentication middleware
router.use(authMiddleware);

// API 39: Get all medical records
router.get(
    "/",
    authorizeRoles("doctor", "admin", "patient"),
    requirePatientScope,
    getAllMedicalRecords
);

// API 40: Get medical record by ID
router.get(
    "/:id",
    authorizeRoles("doctor", "admin", "patient"),
    requirePatientScope,
    getMedicalRecordById
);

// API 41: Create medical record
router.post("/", authorizeRoles("doctor", "admin"), createMedicalRecord);

// API 42: Update medical record
router.put("/:id", authorizeRoles("doctor", "admin"), updateMedicalRecord);

// API 43: Delete medical record
router.delete("/:id", authorizeRoles("admin"), deleteMedicalRecord);

module.exports = router;
