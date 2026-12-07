const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const {
    createPrescription,
    listPrescriptions,
    getPrescription,
    updatePrescription,
    dispensePrescription
} = require("../controllers/prescriptionController");

const router = express.Router();

router.post("/", authMiddleware, authorizeRoles("doctor", "admin"), createPrescription);
router.get("/", authMiddleware, authorizeRoles("doctor", "patient", "pharmacist", "admin"), listPrescriptions);
router.get("/:id", authMiddleware, authorizeRoles("doctor", "patient", "pharmacist", "admin"), getPrescription);
router.put("/:id", authMiddleware, authorizeRoles("doctor", "admin"), updatePrescription);
router.post("/:id/dispense", authMiddleware, authorizeRoles("pharmacist", "admin"), dispensePrescription);

module.exports = router;