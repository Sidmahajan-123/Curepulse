
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");

const {
    getAllMedicines,
    getMedicineById,
    createMedicine,
    updateMedicine,
    deleteMedicine
} = require("../controllers/medicineController");

router.use(authMiddleware);

// API 44: Get all medicines
router.get("/", authorizeRoles("pharmacist", "admin"), getAllMedicines);

// API 45: Get medicine by ID
router.get("/:id", authorizeRoles("pharmacist", "admin"), getMedicineById);

// API 46: Add new medicine
router.post("/", authorizeRoles("pharmacist", "admin"), createMedicine);

// API 47: Update medicine
router.put("/:id", authorizeRoles("pharmacist", "admin"), updateMedicine);

// API 48: Delete medicine
router.delete("/:id", authorizeRoles("admin"), deleteMedicine);

module.exports = router;
