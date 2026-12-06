
const express = require("express");
const router = express.Router();

const createAuthRateLimit = require("../middleware/authRateLimit");
const {
    getCaptcha,
    register,
    registerAdministrator,
    login,
    getProfile,
    updateProfile,
    changePassword,
    forgotPassword,
    resetPassword,
    logout,
    refreshToken
} = require("../controllers/authController");

const authMiddleware = require("../middleware/authMiddleware");

const captchaRateLimit = createAuthRateLimit({
    limit: 60,
    windowMs: 15 * 60 * 1000
});
const registrationRateLimit = createAuthRateLimit({
    limit: 5,
    windowMs: 60 * 60 * 1000
});
const loginRateLimit = createAuthRateLimit({
    limit: 10,
    windowMs: 15 * 60 * 1000
});
const recoveryRateLimit = createAuthRateLimit({
    limit: 5,
    windowMs: 60 * 60 * 1000
});
const resetRateLimit = createAuthRateLimit({
    limit: 10,
    windowMs: 15 * 60 * 1000
});
const refreshRateLimit = createAuthRateLimit({
    limit: 30,
    windowMs: 15 * 60 * 1000
});

// Public authentication routes
router.get("/captcha", captchaRateLimit, getCaptcha);
router.post("/register", registrationRateLimit, register);
router.post("/register-administrator", registrationRateLimit, registerAdministrator);
router.post("/login", loginRateLimit, login);
router.post("/forgot-password", recoveryRateLimit, forgotPassword);
router.post("/reset-password", resetRateLimit, resetPassword);

// Protected authentication routes
router.get("/profile", authMiddleware, getProfile);
router.put("/profile", authMiddleware, updateProfile);
router.post("/change-password", authMiddleware, changePassword);
router.post("/logout", authMiddleware, logout);

// Token refresh
router.post("/refresh", refreshRateLimit, refreshToken);

module.exports = router;
