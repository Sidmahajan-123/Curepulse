const express = require("express");
const router = express.Router();

const createAuthRateLimit = require("../middleware/authRateLimit");
const {
    submitContactMessage,
    listPublicDepartments
} = require("../controllers/publicController");

const contactRateLimit = createAuthRateLimit({
    limit: 10,
    windowMs: 15 * 60 * 1000
});

router.get("/departments", listPublicDepartments);
router.post("/contact", contactRateLimit, submitContactMessage);

module.exports = router;
