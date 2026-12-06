
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const { ROLES } = require("../middleware/roles");

const {
    getDoctors,
    getDoctorById,
    createDoctor,
    updateDoctor
} = require("../controllers/doctorController");


// Authentication
router.use(authMiddleware);


router.get("/", authorizeRoles(...ROLES), getDoctors);

router.get("/:id", authorizeRoles(...ROLES), getDoctorById);
router.post("/", authorizeRoles("admin"), createDoctor);
router.put("/:id", authorizeRoles("admin"), updateDoctor);


module.exports = router;
