
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");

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

router.post("/", canManageAdmissions, createAdmission);
router.get("/", canManageAdmissions, getAdmissions);
router.get("/:id", canManageAdmissions, getAdmissionById);
router.put("/:id", canManageAdmissions, updateAdmission);

module.exports = router;
