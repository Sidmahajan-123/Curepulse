
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");

const {
    updateBedStatus
} = require("../controllers/bedController");

// Authentication middleware
router.use(authMiddleware);

// API 38: Update bed status
router.put(
    "/:id/status",
    authorizeRoles("receptionist", "admin"),
    updateBedStatus
);

module.exports = router;
