
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");

const {
    getAllWards,
    getAllBeds,
    getBedsByWard
} = require("../controllers/wardController");

// Authentication middleware
router.use(authMiddleware);

// API 36: Get all wards
router.get("/", authorizeRoles("receptionist", "admin"), getAllWards);

// Existing beds are exposed in one authorized collection request for dashboard summaries.
router.get("/beds", authorizeRoles("receptionist", "admin"), getAllBeds);

// API 37: Get beds by ward ID
router.get(
    "/:id/beds",
    authorizeRoles("receptionist", "admin"),
    getBedsByWard
);

module.exports = router;
