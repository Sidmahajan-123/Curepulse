const express = require("express");
const router = express.Router();

const settingsController = require("../controllers/settingsController");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");

router.get(
    "/",
    authMiddleware,
    authorizeRoles("admin"),
    settingsController.getAllSettings
);
router.get(
    "/:key",
    authMiddleware,
    authorizeRoles("admin"),
    settingsController.getSettingByKey
);
router.post(
    "/",
    authMiddleware,
    authorizeRoles("admin"),
    settingsController.createSetting
);
router.put(
    "/:key",
    authMiddleware,
    authorizeRoles("admin"),
    settingsController.updateSetting
);
router.delete(
    "/:key",
    authMiddleware,
    authorizeRoles("admin"),
    settingsController.deleteSetting
);

module.exports = router;