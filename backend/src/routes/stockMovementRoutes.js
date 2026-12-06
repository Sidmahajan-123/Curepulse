const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const { listMovements } = require("../controllers/inventoryController");

const router = express.Router();

router.get("/", authMiddleware, authorizeRoles("pharmacist", "admin"), listMovements);

module.exports = router;