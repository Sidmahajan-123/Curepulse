
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const { ROLES } = require("../middleware/roles");

const {
    getDepartments,
    getDepartmentById,
    createDepartment,
    updateDepartment,
    deleteDepartment
} = require("../controllers/departmentController");


// Authentication middleware
router.use(authMiddleware);


// API 17 - Get All Departments
router.get("/", authorizeRoles(...ROLES), getDepartments);


// API 18 - Get Department By ID
router.get("/:id", authorizeRoles(...ROLES), getDepartmentById);


// API 19 - Create Department
router.post("/", authorizeRoles("admin"), createDepartment);


// API 20 - Update Department
router.put("/:id", authorizeRoles("admin"), updateDepartment);


// API 21 - Delete Department
router.delete("/:id", authorizeRoles("admin"), deleteDepartment);


module.exports = router;
