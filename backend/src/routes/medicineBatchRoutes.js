const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const {
    listBatches,
    getBatch,
    createBatch,
    updateBatch,
    stockIn,
    adjustStock
} = require("../controllers/inventoryController");

const router = express.Router();

router.get("/", authMiddleware, authorizeRoles("pharmacist", "admin"), listBatches);
router.post("/", authMiddleware, authorizeRoles("pharmacist", "admin"), createBatch);
router.get("/:id", authMiddleware, authorizeRoles("pharmacist", "admin"), getBatch);
router.put("/:id", authMiddleware, authorizeRoles("pharmacist", "admin"), updateBatch);
router.post("/:id/stock-in", authMiddleware, authorizeRoles("pharmacist", "admin"), stockIn);
router.patch("/:id/stock", authMiddleware, authorizeRoles("pharmacist", "admin"), adjustStock);

module.exports = router;