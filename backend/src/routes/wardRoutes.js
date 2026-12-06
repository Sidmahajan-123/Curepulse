
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");

const {
    getAllWards,
    getBedsByWard
} = require("../controllers/wardController");

// Authentication middleware
router.use(authMiddleware);

// API 36: Get all wards
router.get("/", authorizeRoles("receptionist", "admin"), getAllWards);

// API 37: Get beds by ward ID
router.get(
    "/:id/beds",
    authorizeRoles("receptionist", "admin"),
    getBedsByWard
);

module.exports = router;
