
const express = require("express");
const router = express.Router();

const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const requirePatientScope = require("../middleware/patientScope");
const createAuthRateLimit = require("../middleware/authRateLimit");

const {
    getPublicAppointmentOptions,
    getPublicDoctorSlots,
    createPublicAppointment,
    createPostBookingPatientAccount,
    getScheduleConfig,
    updateScheduleConfig,
    getAppointments,
    getAppointmentById,
    createAppointment,
    updateAppointment,
    deleteAppointment
} = require("../controllers/appointmentController");

const publicBookingRateLimit = createAuthRateLimit({
    limit: 10,
    windowMs: 15 * 60 * 1000
});

// Public booking endpoints (no login required; strict validation + rate-limited)
router.get("/public/options", getPublicAppointmentOptions);
router.get("/public/slots", getPublicDoctorSlots);
router.post("/public", publicBookingRateLimit, createPublicAppointment);
router.post("/public/create-account", publicBookingRateLimit, createPostBookingPatientAccount);

// Authentication middleware for all portal appointment endpoints
router.use(authMiddleware);

// Staff / doctor scheduling & slot configuration (placed before /:id route)
router.get(
    "/schedule-config",
    authorizeRoles("doctor", "receptionist", "admin"),
    getScheduleConfig
);
router.put(
    "/schedule-config",
    authorizeRoles("doctor", "receptionist", "admin"),
    updateScheduleConfig
);


// API 22 - Get All Appointments
router.get(
    "/",
    authorizeRoles("patient", "doctor", "receptionist", "department_head", "admin"),
    requirePatientScope,
    getAppointments
);


// API 23 - Get Appointment By ID
router.get(
    "/:id",
    authorizeRoles("patient", "doctor", "receptionist", "department_head", "admin"),
    requirePatientScope,
    getAppointmentById
);


// API 24 - Create Appointment
router.post(
    "/",
    authorizeRoles("patient", "doctor", "receptionist", "admin"),
    requirePatientScope,
    createAppointment
);


// API 25 - Update Appointment
router.put(
    "/:id",
    authorizeRoles("patient", "doctor", "receptionist", "admin"),
    requirePatientScope,
    updateAppointment
);


// API 26 - Delete Appointment
router.delete(
    "/:id",
    authorizeRoles("doctor", "receptionist", "admin"),
    deleteAppointment
);


module.exports = router;
