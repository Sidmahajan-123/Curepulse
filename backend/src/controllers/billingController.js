const { recordAuditLog } = require("../services/auditLogService");
const {
    emitNotification,
    emitRoleNotifications,
    resolvePatientUserId
} = require("./notificationController");
const {
    isValidId,
    isPlainObject,
    parseOptionalStrictNumber,
    mapPostgresErrorStatus
} = require("../utils/validation");

const moneyToCents = (value) => {
    const amount = parseOptionalStrictNumber(value);

    if (amount === null || !Number.isFinite(amount) || amount < 0) {
        throw Object.assign(new Error("Invalid money amount."), {
            status: 400
        });
    }

    return Math.round(amount * 100);
};

const centsToMoney = (cents) => (cents / 100).toFixed(2);

const handleError = (res, error) => {
    console.error("Billing API error:", error);

    const status = error.status || mapPostgresErrorStatus(error);
    const message = error.status
        ? error.message
        : status === 404
            ? "Billing record not found."
            : status === 409
                ? "Billing conflict."
                : status === 400
                    ? "Invalid billing reference or data."
                    : "Billing operation failed.";

    return res.status(status).json({
        success: false,
        message
    });
};

const validateId = (id) => {
    if (!isValidId(id)) {
        throw Object.assign(new Error("Invalid ID."), {
            status: 400
        });
    }
};

const verifyOwnInvoice = async (req, invoiceId) => {
    if (req.auth.role !== "patient") return;

    const { data, error } = await req.supabase
        .from("invoices")
        .select("invoice_id")
        .eq("invoice_id", invoiceId)
        .eq("patient_id", req.auth.patientId)
        .maybeSingle();

    if (error) throw error;

    if (!data) {
        throw Object.assign(new Error("Invoice not found."), {
            status: 404
        });
    }
};

const getOwnInvoiceIds = async (req) => {
    const { data, error } = await req.supabase
        .from("invoices")
        .select("invoice_id")
        .eq("patient_id", req.auth.patientId);

    if (error) throw error;
    return (data || []).map((invoice) => invoice.invoice_id);
};

// Recalculate invoice totals and payment status.
const recalculateInvoice = async (supabase, invoiceId) => {
    const { data: invoice, error: invoiceError } = await supabase
        .from("invoices")
        .select("invoice_id, discount, tax")
        .eq("invoice_id", invoiceId)
        .maybeSingle();

    if (invoiceError) throw invoiceError;
    if (!invoice) {
        throw Object.assign(new Error("Invoice not found."), { status: 404 });
    }

    const { data: items, error: itemsError } = await supabase
        .from("invoice_items")
        .select("subtotal")
        .eq("invoice_id", invoiceId);

    if (itemsError) throw itemsError;

    const { data: payments, error: paymentsError } = await supabase
        .from("payments")
        .select("amount, payment_status")
        .eq("invoice_id", invoiceId);

    if (paymentsError) throw paymentsError;

    const totalCents = (items || []).reduce(
        (sum, item) => sum + moneyToCents(item.subtotal),
        0
    );

    const discountCents = moneyToCents(invoice.discount || 0);
    const taxCents = moneyToCents(invoice.tax || 0);

    if (discountCents > totalCents) {
        throw Object.assign(
            new Error("Discount cannot exceed the invoice subtotal."),
            { status: 400 }
        );
    }

    const grandTotalCents = totalCents - discountCents + taxCents;

    const paidCents = (payments || [])
        .filter((payment) => payment.payment_status === "completed")
        .reduce(
            (sum, payment) => sum + moneyToCents(payment.amount),
            0
        );

    let paymentStatus = "unpaid";

    if (grandTotalCents > 0 && paidCents >= grandTotalCents) {
        paymentStatus = "paid";
    } else if (paidCents > 0) {
        paymentStatus = "partial";
    }

    const { data: updatedInvoice, error: updateError } = await supabase
        .from("invoices")
        .update({
            total_amount: centsToMoney(totalCents),
            grand_total: centsToMoney(grandTotalCents),
            payment_status: paymentStatus
        })
        .eq("invoice_id", invoiceId)
        .select()
        .single();

    if (updateError) throw updateError;

    return updatedInvoice;
};

// API 51: GET all invoices
exports.getAllInvoices = async (req, res) => {
    try {
        let query = req.supabase
            .from("invoices")
            .select("*")
            .order("invoice_date", { ascending: false });

        if (req.auth.role === "patient") {
            query = query.eq("patient_id", req.auth.patientId);
        }

        const { data, error } = await query;

        if (error) throw error;

        return res.status(200).json({
            success: true,
            count: data.length,
            data
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 52: GET invoice by ID, including items and payments
exports.getInvoiceById = async (req, res) => {
    try {
        const { id } = req.params;
        validateId(id);

        let query = req.supabase
            .from("invoices")
            .select("*")
            .eq("invoice_id", id);

        if (req.auth.role === "patient") {
            query = query.eq("patient_id", req.auth.patientId);
        }

        const { data: invoice, error } = await query.maybeSingle();

        if (error) throw error;
        if (!invoice) {
            return res.status(404).json({
                success: false,
                message: "Invoice not found."
            });
        }

        const { data: items, error: itemsError } = await req.supabase
            .from("invoice_items")
            .select("*")
            .eq("invoice_id", id)
            .order("invoice_item_id", { ascending: true });

        if (itemsError) throw itemsError;

        const { data: payments, error: paymentsError } = await req.supabase
            .from("payments")
            .select("*")
            .eq("invoice_id", id)
            .order("payment_date", { ascending: false });

        if (paymentsError) throw paymentsError;

        return res.status(200).json({
            success: true,
            data: {
                ...invoice,
                items,
                payments
            }
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 53: CREATE invoice with invoice items
exports.createInvoice = async (req, res) => {
    let createdInvoiceId = null;

    try {
        if (!isPlainObject(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const {
            patient_id,
            appointment_id,
            admission_id,
            discount = 0,
            tax = 0,
            items
        } = req.body;

        validateId(patient_id);

        if (appointment_id != null && admission_id != null) {
            return res.status(400).json({
                success: false,
                message: "Provide either appointment_id or admission_id, not both."
            });
        }
        if (appointment_id != null) validateId(appointment_id);
        if (admission_id != null) validateId(admission_id);

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
                success: false,
                message: "At least one invoice item is required."
            });
        }

        const discountCents = moneyToCents(discount);
        const taxCents = moneyToCents(tax);

        const preparedItems = items.map((item) => {
            const description = String(item.item_description || "").trim();
            const quantity = Number(item.quantity ?? 1);
            const unitPriceCents = moneyToCents(item.unit_price);

            if (!description || description.length > 500) {
                throw Object.assign(
                    new Error("Each item needs a description of up to 500 characters."),
                    { status: 400 }
                );
            }

            if (!Number.isSafeInteger(quantity) || quantity < 1) {
                throw Object.assign(
                    new Error("Item quantity must be a positive integer."),
                    { status: 400 }
                );
            }

            const subtotalCents = quantity * unitPriceCents;

            if (!Number.isSafeInteger(subtotalCents)) {
                throw Object.assign(new Error("Item amount is too large."), {
                    status: 400
                });
            }

            return {
                item_description: description,
                quantity,
                unit_price: centsToMoney(unitPriceCents),
                subtotal: centsToMoney(subtotalCents),
                subtotalCents
            };
        });

        const totalCents = preparedItems.reduce(
            (sum, item) => sum + item.subtotalCents,
            0
        );

        if (discountCents > totalCents) {
            return res.status(400).json({
                success: false,
                message: "Discount cannot exceed the invoice subtotal."
            });
        }

        const grandTotalCents = totalCents - discountCents + taxCents;

        // Create invoice header.
        const { data: invoice, error: invoiceError } = await req.supabase
            .from("invoices")
            .insert({
                patient_id,
                appointment_id: appointment_id || null,
                admission_id: admission_id || null,
                total_amount: centsToMoney(totalCents),
                discount: centsToMoney(discountCents),
                tax: centsToMoney(taxCents),
                grand_total: centsToMoney(grandTotalCents),
                payment_status: "unpaid"
            })
            .select()
            .single();

        if (invoiceError) throw invoiceError;

        createdInvoiceId = invoice.invoice_id;

        // Create invoice items.
        const invoiceItems = preparedItems.map((item) => ({
            invoice_id: invoice.invoice_id,
            item_description: item.item_description,
            quantity: item.quantity,
            unit_price: item.unit_price,
            subtotal: item.subtotal
        }));

        const { data: savedItems, error: itemsError } = await req.supabase
            .from("invoice_items")
            .insert(invoiceItems)
            .select();

        if (itemsError) {
            // Remove invoice header if item insertion fails.
            await req.supabase
                .from("invoices")
                .delete()
                .eq("invoice_id", createdInvoiceId);

            throw itemsError;
        }

        await recordAuditLog({
            req,
            action: "INVOICE_CREATED",
            resource: "invoices",
            resourceId: invoice.invoice_id,
            metadata: { patient_id, grand_total: invoice.grand_total }
        });

        const invPatientUserId = await resolvePatientUserId(patient_id);
        const invTag = `INV-${invoice.invoice_id}`;
        await Promise.all([
            invPatientUserId != null
                ? emitNotification({
                    userId: invPatientUserId,
                    title: "New Invoice Generated",
                    message: `Invoice ${invTag} for ₹${invoice.grand_total} has been generated for your visit.`,
                    type: "billing"
                })
                : Promise.resolve(false),
            emitRoleNotifications({
                roles: ["billing_staff"],
                title: "Invoice Generated",
                message: `Invoice ${invTag} for Patient #PAT-${patient_id} (Total: ₹${invoice.grand_total}) has been created.`,
                type: "billing"
            })
        ]);

        return res.status(201).json({
            success: true,
            message: "Invoice created successfully.",
            data: {
                ...invoice,
                items: savedItems
            }
        });
    } catch (error) {
        // Best-effort cleanup if invoice creation was only partially completed.
        if (createdInvoiceId) {
            await req.supabase
                .from("invoice_items")
                .delete()
                .eq("invoice_id", createdInvoiceId);

            await req.supabase
                .from("invoices")
                .delete()
                .eq("invoice_id", createdInvoiceId);
        }

        return handleError(res, error);
    }
};

// API 54: UPDATE invoice details
exports.updateInvoice = async (req, res) => {
    try {
        const { id } = req.params;
        validateId(id);

        if (!isPlainObject(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const allowedFields = [
            "patient_id",
            "appointment_id",
            "admission_id",
            "discount",
            "tax"
        ];

        const updates = {};

        for (const field of allowedFields) {
            if (Object.prototype.hasOwnProperty.call(req.body, field)) {
                updates[field] = req.body[field];
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                success: false,
                message: "No valid invoice fields provided."
            });
        }

        if (
            Object.prototype.hasOwnProperty.call(updates, "patient_id") &&
            !["admin", "administrator"].includes(req.auth.role)
        ) {
            return res.status(403).json({
                success: false,
                message: "Only an administrator may reassign an invoice to another patient."
            });
        }

        if (updates.patient_id != null) validateId(updates.patient_id);
        if (updates.appointment_id != null) validateId(updates.appointment_id);
        if (updates.admission_id != null) validateId(updates.admission_id);

        if (updates.appointment_id === null) {
            updates.appointment_id = null;
        }

        if (updates.admission_id === null) {
            updates.admission_id = null;
        }

        if (updates.discount !== undefined) {
            updates.discount = centsToMoney(moneyToCents(updates.discount));
        }

        if (updates.tax !== undefined) {
            updates.tax = centsToMoney(moneyToCents(updates.tax));
        }

        const { error } = await req.supabase
            .from("invoices")
            .update(updates)
            .eq("invoice_id", id);

        if (error) throw error;

        const invoice = await recalculateInvoice(req.supabase, id);

        return res.status(200).json({
            success: true,
            message: "Invoice updated successfully.",
            data: invoice
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 55: DELETE invoice, only when no payments exist
exports.deleteInvoice = async (req, res) => {
    try {
        const { id } = req.params;
        validateId(id);

        const { data: payments, error: paymentsError } = await req.supabase
            .from("payments")
            .select("payment_id")
            .eq("invoice_id", id);

        if (paymentsError) throw paymentsError;

        if (payments.length > 0) {
            return res.status(409).json({
                success: false,
                message: "Invoice cannot be deleted because payment records exist."
            });
        }

        const { error: itemsError } = await req.supabase
            .from("invoice_items")
            .delete()
            .eq("invoice_id", id);

        if (itemsError) throw itemsError;

        const { data, error } = await req.supabase
            .from("invoices")
            .delete()
            .eq("invoice_id", id)
            .select()
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Invoice not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Invoice deleted successfully."
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 56: GET items for an invoice
exports.getInvoiceItems = async (req, res) => {
    try {
        const { id } = req.params;
        validateId(id);
        await verifyOwnInvoice(req, id);

        const { data, error } = await req.supabase
            .from("invoice_items")
            .select("*")
            .eq("invoice_id", id)
            .order("invoice_item_id", { ascending: true });

        if (error) throw error;

        return res.status(200).json({
            success: true,
            count: data.length,
            data
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 57: ADD item to invoice
exports.addInvoiceItem = async (req, res) => {
    let createdItemId = null;

    try {
        const { id } = req.params;
        validateId(id);

        if (!isPlainObject(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const {
            item_description,
            quantity = 1,
            unit_price
        } = req.body;

        const description = String(item_description || "").trim();
        const qty = Number(quantity);
        const unitPriceCents = moneyToCents(unit_price);

        if (!description || description.length > 500) {
            return res.status(400).json({
                success: false,
                message: "A valid item description is required."
            });
        }

        if (!Number.isSafeInteger(qty) || qty < 1) {
            return res.status(400).json({
                success: false,
                message: "Quantity must be a positive integer."
            });
        }

        const subtotalCents = qty * unitPriceCents;

        const { data: item, error } = await req.supabase
            .from("invoice_items")
            .insert({
                invoice_id: id,
                item_description: description,
                quantity: qty,
                unit_price: centsToMoney(unitPriceCents),
                subtotal: centsToMoney(subtotalCents)
            })
            .select()
            .single();

        if (error) throw error;

        createdItemId = item.invoice_item_id;

        try {
            await recalculateInvoice(req.supabase, id);
        } catch (recalculateError) {
            await req.supabase
                .from("invoice_items")
                .delete()
                .eq("invoice_item_id", createdItemId);

            throw recalculateError;
        }

        return res.status(201).json({
            success: true,
            message: "Invoice item added successfully.",
            data: item
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 58: UPDATE invoice item
exports.updateInvoiceItem = async (req, res) => {
    try {
        const { itemId } = req.params;
        validateId(itemId);

        if (!isPlainObject(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const { data: oldItem, error: fetchError } = await req.supabase
            .from("invoice_items")
            .select("*")
            .eq("invoice_item_id", itemId)
            .maybeSingle();

        if (fetchError) throw fetchError;
        if (!oldItem) {
            return res.status(404).json({
                success: false,
                message: "Invoice item not found."
            });
        }

        const updates = {};

        if (req.body.item_description !== undefined) {
            const description = String(req.body.item_description).trim();

            if (!description || description.length > 500) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid item description."
                });
            }

            updates.item_description = description;
        }

        const quantity = req.body.quantity !== undefined
            ? Number(req.body.quantity)
            : oldItem.quantity;

        const unitPriceCents = req.body.unit_price !== undefined
            ? moneyToCents(req.body.unit_price)
            : moneyToCents(oldItem.unit_price);

        if (!Number.isSafeInteger(quantity) || quantity < 1) {
            return res.status(400).json({
                success: false,
                message: "Quantity must be a positive integer."
            });
        }

        updates.quantity = quantity;
        updates.unit_price = centsToMoney(unitPriceCents);
        updates.subtotal = centsToMoney(quantity * unitPriceCents);

        const { data: updatedItem, error } = await req.supabase
            .from("invoice_items")
            .update(updates)
            .eq("invoice_item_id", itemId)
            .select()
            .single();

        if (error) throw error;

        try {
            await recalculateInvoice(req.supabase, oldItem.invoice_id);
        } catch (recalculateError) {
            await req.supabase
                .from("invoice_items")
                .update({
                    item_description: oldItem.item_description,
                    quantity: oldItem.quantity,
                    unit_price: oldItem.unit_price,
                    subtotal: oldItem.subtotal
                })
                .eq("invoice_item_id", itemId);

            throw recalculateError;
        }

        return res.status(200).json({
            success: true,
            message: "Invoice item updated successfully.",
            data: updatedItem
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 59: DELETE invoice item
exports.deleteInvoiceItem = async (req, res) => {
    try {
        const { itemId } = req.params;
        validateId(itemId);

        const { data: item, error: fetchError } = await req.supabase
            .from("invoice_items")
            .select("*")
            .eq("invoice_item_id", itemId)
            .maybeSingle();

        if (fetchError) throw fetchError;
        if (!item) {
            return res.status(404).json({
                success: false,
                message: "Invoice item not found."
            });
        }

        const { error } = await req.supabase
            .from("invoice_items")
            .delete()
            .eq("invoice_item_id", itemId);

        if (error) throw error;

        try {
            await recalculateInvoice(req.supabase, item.invoice_id);
        } catch (recalculateError) {
            // Restore the item if invoice recalculation fails.
            await req.supabase
                .from("invoice_items")
                .insert(item);

            throw recalculateError;
        }

        return res.status(200).json({
            success: true,
            message: "Invoice item deleted successfully."
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 60: GET all payments
exports.getAllPayments = async (req, res) => {
    try {
        let ownInvoiceIds = null;

        if (req.auth.role === "patient") {
            if (req.query.invoice_id !== undefined) {
                validateId(req.query.invoice_id);
                await verifyOwnInvoice(req, req.query.invoice_id);
                ownInvoiceIds = [req.query.invoice_id];
            } else {
                ownInvoiceIds = await getOwnInvoiceIds(req);
            }

            if (ownInvoiceIds.length === 0) {
                return res.status(200).json({
                    success: true,
                    count: 0,
                    data: []
                });
            }
        }

        let query = req.supabase
            .from("payments")
            .select("*")
            .order("payment_date", { ascending: false });

        if (req.query.invoice_id !== undefined) {
            validateId(req.query.invoice_id);
            query = query.eq("invoice_id", req.query.invoice_id);
        }

        if (ownInvoiceIds) {
            query = query.in("invoice_id", ownInvoiceIds);
        }

        const { data, error } = await query;

        if (error) throw error;

        return res.status(200).json({
            success: true,
            count: data.length,
            data
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 61: GET payment by ID
exports.getPaymentById = async (req, res) => {
    try {
        const { id } = req.params;
        validateId(id);

        const { data, error } = await req.supabase
            .from("payments")
            .select("*")
            .eq("payment_id", id)
            .maybeSingle();

        if (error) throw error;
        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Payment not found."
            });
        }

        await verifyOwnInvoice(req, data.invoice_id);

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 62: RECORD payment
exports.createPayment = async (req, res) => {
    let createdPaymentId = null;

    try {
        if (!isPlainObject(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const {
            invoice_id,
            amount,
            payment_method,
            transaction_reference
        } = req.body;

        validateId(invoice_id);

        const amountCents = moneyToCents(amount);

        if (amountCents <= 0) {
            return res.status(400).json({
                success: false,
                message: "Payment amount must be greater than zero."
            });
        }

        if (
            payment_method != null &&
            (typeof payment_method !== "string" || payment_method.trim().length > 50)
        ) {
            return res.status(400).json({
                success: false,
                message: "Payment method must be a string up to 50 characters."
            });
        }

        if (
            transaction_reference != null &&
            (typeof transaction_reference !== "string" || transaction_reference.trim().length > 150)
        ) {
            return res.status(400).json({
                success: false,
                message: "Transaction reference must be a string up to 150 characters."
            });
        }

        const invoice = await recalculateInvoice(
            req.supabase,
            invoice_id
        );

        const { data: payments, error: paymentsError } = await req.supabase
            .from("payments")
            .select("amount, payment_status")
            .eq("invoice_id", invoice_id);

        if (paymentsError) throw paymentsError;

        const paidCents = (payments || [])
            .filter((payment) => payment.payment_status === "completed")
            .reduce(
                (sum, payment) => sum + moneyToCents(payment.amount),
                0
            );

        const grandTotalCents = moneyToCents(invoice.grand_total);
        const dueCents = grandTotalCents - paidCents;

        if (dueCents <= 0) {
            return res.status(400).json({
                success: false,
                message: "This invoice is already fully paid."
            });
        }

        if (amountCents > dueCents) {
            return res.status(400).json({
                success: false,
                message: `Payment exceeds the outstanding amount of ${centsToMoney(dueCents)}.`
            });
        }

        const { data: payment, error } = await req.supabase
            .from("payments")
            .insert({
                invoice_id,
                amount: centsToMoney(amountCents),
                payment_method: payment_method
                    ? String(payment_method).trim()
                    : null,
                transaction_reference: transaction_reference
                    ? String(transaction_reference).trim()
                    : null,
                payment_status: "completed"
            })
            .select()
            .single();

        if (error) throw error;

        createdPaymentId = payment.payment_id;

        let updatedInvoice = invoice;
        try {
            updatedInvoice = await recalculateInvoice(req.supabase, invoice_id);
        } catch (recalculateError) {
            // Best-effort rollback if invoice status cannot be updated.
            await req.supabase
                .from("payments")
                .delete()
                .eq("payment_id", createdPaymentId);

            throw recalculateError;
        }

        await recordAuditLog({
            req,
            action: "PAYMENT_RECORDED",
            resource: "payments",
            resourceId: payment.payment_id,
            metadata: { invoice_id, amount: payment.amount }
        });

        const payPatientUserId = await resolvePatientUserId(updatedInvoice?.patient_id ?? invoice?.patient_id);
        const payTag = `PAY-${payment.payment_id}`;
        const payInvTag = `INV-${invoice_id}`;
        await Promise.all([
            payPatientUserId != null
                ? emitNotification({
                    userId: payPatientUserId,
                    title: "Payment Received",
                    message: `Payment ${payTag} of ₹${payment.amount} for ${payInvTag} was received (Status: ${updatedInvoice?.payment_status || "updated"}).`,
                    type: "billing"
                })
                : Promise.resolve(false),
            emitRoleNotifications({
                roles: ["billing_staff"],
                title: "Payment Received",
                message: `Payment ${payTag} of ₹${payment.amount} (${payment.payment_method || "payment"}) recorded for ${payInvTag}.`,
                type: "billing"
            })
        ]);

        return res.status(201).json({
            success: true,
            message: "Payment recorded successfully.",
            data: payment
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 63: ADJUST invoice (discount, tax, or adjustment reason)
exports.adjustInvoice = async (req, res) => {
    try {
        const { id } = req.params;
        validateId(id);

        if (!isPlainObject(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }

        const { discount, tax, reason } = req.body;
        if (discount === undefined && tax === undefined) {
            return res.status(400).json({
                success: false,
                message: "Provide discount or tax to adjust."
            });
        }
        if (reason !== undefined && reason !== null && (typeof reason !== "string" || reason.trim().length > 500)) {
            return res.status(400).json({
                success: false,
                message: "Adjustment reason must be a string up to 500 characters."
            });
        }

        const updates = {};
        if (discount !== undefined) updates.discount = centsToMoney(moneyToCents(discount));
        if (tax !== undefined) updates.tax = centsToMoney(moneyToCents(tax));

        const { error: updateErr } = await req.supabase
            .from("invoices")
            .update(updates)
            .eq("invoice_id", id);
        if (updateErr) throw updateErr;

        const adjustedInvoice = await recalculateInvoice(req.supabase, id);

        await recordAuditLog({
            req,
            action: "INVOICE_ADJUSTED",
            resource: "invoices",
            resourceId: id,
            metadata: {
                discount: adjustedInvoice.discount,
                tax: adjustedInvoice.tax,
                grand_total: adjustedInvoice.grand_total,
                reason: typeof reason === "string" ? reason.trim() || null : null
            }
        });

        const adjPatientUserId = await resolvePatientUserId(adjustedInvoice.patient_id);
        if (adjPatientUserId != null) {
            await emitNotification({
                userId: adjPatientUserId,
                title: "Invoice Adjusted",
                message: `Invoice INV-${id} has been adjusted. Updated total: ₹${adjustedInvoice.grand_total} (Status: ${adjustedInvoice.payment_status}).`,
                type: "billing"
            });
        }

        return res.status(200).json({
            success: true,
            message: "Invoice adjusted successfully.",
            data: adjustedInvoice
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 64: REFUND payment
exports.refundPayment = async (req, res) => {
    try {
        const { id } = req.params;
        validateId(id);

        const body = req.body == null ? {} : req.body;
        if (!isPlainObject(body)) {
            return res.status(400).json({
                success: false,
                message: "Request body must be a JSON object."
            });
        }
        const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";

        const { data: payment, error: lookupError } = await req.supabase
            .from("payments")
            .select("*")
            .eq("payment_id", id)
            .maybeSingle();

        if (lookupError) throw lookupError;
        if (!payment) {
            return res.status(404).json({
                success: false,
                message: "Payment not found."
            });
        }

        if (String(payment.payment_status || "").toLowerCase() === "refunded") {
            return res.status(409).json({
                success: false,
                message: "This payment has already been refunded."
            });
        }

        const { data: refundedPayment, error: updateError } = await req.supabase
            .from("payments")
            .update({ payment_status: "refunded" })
            .eq("payment_id", id)
            .select("*")
            .maybeSingle();

        if (updateError) {
            if (updateError.code === "42501") {
                return res.status(403).json({
                    success: false,
                    message: "Payment refund requires migration 202612090001."
                });
            }
            throw updateError;
        }

        const updatedInvoice = await recalculateInvoice(req.supabase, payment.invoice_id);

        await recordAuditLog({
            req,
            action: "PAYMENT_REFUNDED",
            resource: "payments",
            resourceId: id,
            metadata: {
                invoice_id: payment.invoice_id,
                amount: payment.amount,
                reason: reason || null
            }
        });

        const patientUserId = await resolvePatientUserId(updatedInvoice?.patient_id);
        await Promise.all([
            patientUserId != null
                ? emitNotification({
                    userId: patientUserId,
                    title: "Payment Refunded",
                    message: `Payment PAY-${id} of ₹${payment.amount} for INV-${payment.invoice_id} has been refunded.`,
                    type: "billing"
                })
                : Promise.resolve(false),
            emitRoleNotifications({
                roles: ["billing_staff"],
                title: "Payment Refunded",
                message: `Payment PAY-${id} (₹${payment.amount}) on INV-${payment.invoice_id} was marked refunded.`,
                type: "billing"
            })
        ]);

        return res.status(200).json({
            success: true,
            message: "Payment refunded and invoice updated.",
            data: {
                payment: refundedPayment || { ...payment, payment_status: "refunded" },
                invoice: updatedInvoice
            }
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 65: SEND pending payment reminder
exports.remindPendingInvoice = async (req, res) => {
    try {
        const { id } = req.params;
        validateId(id);

        const invoice = await recalculateInvoice(req.supabase, id);
        if (String(invoice.payment_status || "").toLowerCase() === "paid") {
            return res.status(400).json({
                success: false,
                message: "This invoice is already fully paid."
            });
        }

        const { data: payments, error: payErr } = await req.supabase
            .from("payments")
            .select("amount, payment_status")
            .eq("invoice_id", id);
        if (payErr) throw payErr;

        const paidCents = (payments || [])
            .filter((p) => p.payment_status === "completed")
            .reduce((sum, p) => sum + moneyToCents(p.amount), 0);
        const dueCents = Math.max(0, moneyToCents(invoice.grand_total) - paidCents);

        let patientUserId = await resolvePatientUserId(invoice.patient_id);
        if (patientUserId == null && invoice.patient_id != null) {
            const { data: patientRow } = await req.supabase
                .from("patients")
                .select("user_id")
                .eq("patient_id", invoice.patient_id)
                .maybeSingle();
            patientUserId = patientRow?.user_id ?? null;
        }
        if (patientUserId == null) {
            return res.status(404).json({
                success: false,
                message: "Patient user account not found for notification."
            });
        }

        await emitNotification({
            userId: patientUserId,
            title: "Pending Payment Reminder",
            message: `Invoice INV-${id} has an outstanding balance of ₹${centsToMoney(dueCents)}. Please settle payment at the billing desk.`,
            type: "billing"
        });

        await recordAuditLog({
            req,
            action: "PAYMENT_REMINDER_SENT",
            resource: "invoices",
            resourceId: id,
            metadata: { due_amount: centsToMoney(dueCents) }
        });

        return res.status(200).json({
            success: true,
            message: "Payment reminder sent to patient."
        });
    } catch (error) {
        return handleError(res, error);
    }
};
