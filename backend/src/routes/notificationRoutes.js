const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const {
    listNotifications,
    unreadCount,
    markRead,
    markAllRead,
    createNotification
} = require("../controllers/notificationController");

const router = express.Router();

router.get("/", authMiddleware, listNotifications);
router.get("/unread-count", authMiddleware, unreadCount);
router.post("/", authMiddleware, authorizeRoles("admin"), createNotification);
router.patch("/read-all", authMiddleware, markAllRead);
router.patch("/:id/read", authMiddleware, markRead);

module.exports = router;
