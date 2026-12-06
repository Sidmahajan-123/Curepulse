const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const reports = require("../controllers/reportController");

const router = express.Router();
router.use(authMiddleware);
router.get("/revenue-trend", authorizeRoles("admin", "billing_staff"), reports.getRevenueTrend);
router.get("/department-revenue", authorizeRoles("admin", "billing_staff", "department_head"), reports.getDepartmentRevenue);
router.get("/patient-statistics", authorizeRoles("admin"), reports.getPatientStatistics);
router.get("/appointment-statistics", authorizeRoles("admin", "department_head"), reports.getAppointmentStatistics);

module.exports = router;
