
const express = require("express");
const router = express.Router();

const {
    getPatients,
    getPatientById,
    getMyPatientProfile,
    createPatient,
    updatePatient,
    deletePatient
} = require("../controllers/patientController");

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");

router.use(authMiddleware);

router.get("/me", authorizeRoles("patient"), getMyPatientProfile);
router.get("/", authorizeRoles("admin", "receptionist", "doctor"), getPatients);
router.get("/:id", authorizeRoles("admin", "receptionist", "doctor"), getPatientById);
router.post("/", authorizeRoles("admin", "receptionist"), createPatient);
router.put("/:id", authorizeRoles("admin", "receptionist"), updatePatient);
router.delete("/:id", authorizeRoles("admin"), deletePatient);

module.exports = router;
