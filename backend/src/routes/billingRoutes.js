const express = require("express");
const router = express.Router();

const billingController = require("../controllers/billingController");
const authMiddleware = require("../middleware/authMiddleware");
const authorizeRoles = require("../middleware/authorizeRoles");
const requirePatientScope = require("../middleware/patientScope");

// Invoices
router.get(
    "/invoices",
    authMiddleware,
    authorizeRoles("billing_staff", "admin", "patient"),
    requirePatientScope,
    billingController.getAllInvoices
);
router.get(
    "/invoices/:id",
    authMiddleware,
    authorizeRoles("billing_staff", "admin", "patient"),
    requirePatientScope,
    billingController.getInvoiceById
);
router.post(
    "/invoices",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.createInvoice
);
router.put(
    "/invoices/:id",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.updateInvoice
);
router.post(
    "/invoices/:id/adjust",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.adjustInvoice
);
router.post(
    "/invoices/:id/remind",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.remindPendingInvoice
);
router.delete(
    "/invoices/:id",
    authMiddleware,
    authorizeRoles("admin"),
    billingController.deleteInvoice
);

// Invoice items
router.get(
    "/invoices/:id/items",
    authMiddleware,
    authorizeRoles("billing_staff", "admin", "patient"),
    requirePatientScope,
    billingController.getInvoiceItems
);

router.post(
    "/invoices/:id/items",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.addInvoiceItem
);

router.put(
    "/items/:itemId",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.updateInvoiceItem
);

router.delete(
    "/items/:itemId",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.deleteInvoiceItem
);

// Payments
router.get(
    "/payments",
    authMiddleware,
    authorizeRoles("billing_staff", "admin", "patient"),
    requirePatientScope,
    billingController.getAllPayments
);
router.get(
    "/payments/:id",
    authMiddleware,
    authorizeRoles("billing_staff", "admin", "patient"),
    requirePatientScope,
    billingController.getPaymentById
);
router.post(
    "/payments",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.createPayment
);
router.post(
    "/payments/:id/refund",
    authMiddleware,
    authorizeRoles("billing_staff", "admin"),
    billingController.refundPayment
);

module.exports = router;