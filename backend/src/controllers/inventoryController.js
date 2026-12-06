// Medicine batch inventory and stock movements (P2-3).
//
// Uses optimistic concurrency (.eq("quantity", current)) on stock mutations to
// prevent silent lost updates; full multi-statement transactions require a
// database RPC/function if desired later.

const { recordAuditLog } = require("../services/auditLogService");
const { emitRoleNotifications } = require("./notificationController");
const {
    isValidId,
    requireBodyObject,
    parseOptionalStrictNumber,
    mapPostgresErrorStatus
} = require("../utils/validation");

const isValidDate = (value) =>
    typeof value === "string" && !Number.isNaN(Date.parse(value));

const nonNegativeInt = (value) => {
    const number = parseOptionalStrictNumber(value);
    return number !== null && Number.isInteger(number) && number >= 0 ? number : null;
};

const annotateBatch = (batch, threshold = 10, expiringDays = 30) => {
    const qty = Number(batch?.quantity) || 0;
    const now = Date.now();
    const expiryMs = batch?.expiry_date ? Date.parse(batch.expiry_date) : NaN;
    const isExpired = Number.isFinite(expiryMs) && expiryMs < now;
    const isExpiringSoon =
        Number.isFinite(expiryMs) &&
        !isExpired &&
        expiryMs <= now + expiringDays * 86400000;
    return {
        ...batch,
        is_low_stock: qty <= threshold,
        is_expired: isExpired,
        is_expiring_soon: isExpiringSoon
    };
};

const emitBatchAlertsIfNeeded = async (supabase, batch) => {
    try {
        if (!batch) return;
        const annotated = annotateBatch(batch);
        if (!annotated.is_expired && !annotated.is_low_stock) return;

        let medLabel = `Medicine #MED-${batch.medicine_id}`;
        try {
            if (supabase && batch.medicine_id != null) {
                const { data: med } = await supabase
                    .from("medicines")
                    .select("medicine_name")
                    .eq("medicine_id", batch.medicine_id)
                    .maybeSingle();
                if (med?.medicine_name) medLabel = `${med.medicine_name} (MED-${batch.medicine_id})`;
            }
        } catch {
            // Optional name enrichment.
        }

        const batchTag = batch.batch_number ? `${batch.batch_number} (BAT-${batch.batch_id})` : `BAT-${batch.batch_id}`;
        const jobs = [];
        if (annotated.is_expired) {
            jobs.push(emitRoleNotifications({
                roles: ["pharmacist", "administrator"],
                title: "Medicine Batch Expired",
                message: `${medLabel} batch ${batchTag} expired on ${String(batch.expiry_date).slice(0, 10)}. Quarantine or remove expired stock.`,
                type: "pharmacy"
            }));
        }
        if (annotated.is_low_stock) {
            jobs.push(emitRoleNotifications({
                roles: ["pharmacist", "administrator"],
                title: "Low Medicine Stock Alert",
                message: `${medLabel} batch ${batchTag} is low on stock (${batch.quantity} unit(s) remaining).`,
                type: "pharmacy"
            }));
        }
        await Promise.all(jobs);
    } catch {
        // Non-blocking alert helper.
    }
};

const listBatches = async (req, res) => {
    try {
        const rawMedicineId = req.query?.medicine_id;
        let medicineId = null;
        if (rawMedicineId !== undefined && rawMedicineId !== null && String(rawMedicineId).trim() !== "") {
            if (!isValidId(rawMedicineId)) {
                return res.status(400).json({ success: false, message: "Invalid medicine_id filter." });
            }
            medicineId = Number(rawMedicineId);
        }

        const lowStock = String(req.query?.low_stock || "").toLowerCase() === "true";
        const expiredOnly = String(req.query?.expired || "").toLowerCase() === "true";

        let expiringDays = 30;
        if (req.query?.expiring_days !== undefined && req.query?.expiring_days !== null && String(req.query.expiring_days).trim() !== "") {
            const parsedDays = parseOptionalStrictNumber(req.query.expiring_days);
            if (parsedDays === null || !Number.isInteger(parsedDays) || parsedDays < 1) {
                return res.status(400).json({ success: false, message: "expiring_days must be a positive integer." });
            }
            expiringDays = parsedDays;
        }

        let threshold = 10;
        if (req.query?.threshold !== undefined && req.query?.threshold !== null && String(req.query.threshold).trim() !== "") {
            const parsedThreshold = nonNegativeInt(req.query.threshold);
            if (parsedThreshold === null) {
                return res.status(400).json({ success: false, message: "threshold must be a non-negative integer." });
            }
            threshold = parsedThreshold;
        }

        const search = typeof req.query?.search === "string" ? req.query.search.trim().toLowerCase() : "";

        let query = req.supabase.from("medicine_batches").select("*");
        if (medicineId) query = query.eq("medicine_id", medicineId);
        if (lowStock) query = query.lte("quantity", threshold);

        const { data, error } = await query.order("batch_id", { ascending: false });
        if (error) throw error;

        let rows = (data || []).map((row) => annotateBatch(row, threshold, expiringDays));
        if (expiredOnly) rows = rows.filter((row) => row.is_expired);
        if (req.query?.expiring_days) rows = rows.filter((row) => row.is_expiring_soon || row.is_expired);
        if (search) {
            rows = rows.filter((row) =>
                String(row.batch_number || "").toLowerCase().includes(search) ||
                String(row.medicine_id || "").includes(search)
            );
        }

        return res.status(200).json({ success: true, data: rows });
    } catch (error) {
        console.error("Batch list error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load inventory." });
    }
};

const getBatch = async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: "Invalid batch identifier." });
        }
        const { data, error } = await req.supabase
            .from("medicine_batches")
            .select("*")
            .eq("batch_id", id)
            .maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ success: false, message: "Batch not found." });
        return res.status(200).json({ success: true, data: annotateBatch(data) });
    } catch (error) {
        console.error("Batch lookup error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load batch." });
    }
};

const createBatch = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const { medicine_id, batch_number, quantity, expiry_date } = body;
        if (!isValidId(medicine_id)) {
            return res.status(400).json({ success: false, message: "A valid medicine is required." });
        }
        const medicineId = Number(medicine_id);
        const qty = nonNegativeInt(quantity);
        if (batch_number !== undefined && batch_number !== null && typeof batch_number !== "string") {
            return res.status(400).json({ success: false, message: "Batch number must be a string or null." });
        }
        const cleanBatchNumber = typeof batch_number === "string" ? batch_number.trim() : "";

        if (!cleanBatchNumber) {
            return res.status(400).json({ success: false, message: "Batch number is required." });
        }
        if (qty === null) {
            return res.status(400).json({ success: false, message: "Quantity must be a non-negative integer." });
        }
        if (expiry_date && !isValidDate(expiry_date)) {
            return res.status(400).json({ success: false, message: "Enter a valid expiry date." });
        }

        const { data: dupBatch, error: dupError } = await req.supabase
            .from("medicine_batches")
            .select("batch_id")
            .eq("medicine_id", medicineId)
            .eq("batch_number", cleanBatchNumber)
            .maybeSingle();
        if (dupError) throw dupError;
        if (dupBatch) {
            return res.status(409).json({ success: false, message: "A batch with this number already exists for this medicine." });
        }

        if (!expiry_date) {
            return res.status(400).json({ success: false, message: "Expiry date is required." });
        }

        const { data, error } = await req.supabase
            .from("medicine_batches")
            .insert([{
                medicine_id: medicineId,
                batch_number: cleanBatchNumber,
                quantity: qty,
                expiry_date
            }])
            .select("*")
            .single();
        if (error) {
            console.error("Batch creation failed:", error.code || "database_error");
            const statusCode = mapPostgresErrorStatus(error);
            return res.status(statusCode).json({
                success: false,
                message: statusCode === 409
                    ? "A batch with this number already exists for this medicine."
                    : statusCode === 400
                        ? "Invalid medicine reference or batch values."
                        : "Unable to create batch."
            });
        }

        if (qty > 0) {
            const { error: movementError } = await req.supabase.from("stock_movements").insert({
                batch_id: data.batch_id,
                movement_type: "IN",
                quantity: qty,
                user_id: req.auth?.profile?.user_id ?? null,
                remarks: "Initial batch stock"
            });
            if (movementError) {
                console.error("Initial stock movement record failed:", movementError.code || "database_error");
                try {
                    await req.supabase.from("medicine_batches").delete().eq("batch_id", data.batch_id);
                } catch {
                    // Best-effort rollback if batch cleanup fails.
                }
                return res.status(500).json({ success: false, message: "Unable to record initial stock movement." });
            }
        }

        await recordAuditLog({
            req,
            action: "BATCH_CREATED",
            resource: "medicine_batches",
            resourceId: data.batch_id,
            metadata: { medicine_id: medicineId, batch_number: cleanBatchNumber || null, quantity: qty }
        });

        await emitBatchAlertsIfNeeded(req.supabase, data);

        return res.status(201).json({ success: true, message: "Batch created.", data: annotateBatch(data) });
    } catch (error) {
        console.error("Batch creation error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to create batch." });
    }
};

const updateBatch = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid batch identifier." });
        }
        const id = Number(req.params.id);

        const body = requireBodyObject(req, res);
        if (!body) return;

        const updates = {};
        if (body.batch_number !== undefined) {
            if (body.batch_number !== null && typeof body.batch_number !== "string") {
                return res.status(400).json({ success: false, message: "Batch number must be a string or null." });
            }
            if (typeof body.batch_number === "string" && !body.batch_number.trim()) {
                return res.status(400).json({ success: false, message: "Batch number cannot be blank." });
            }
            updates.batch_number = body.batch_number === null ? null : body.batch_number.trim();
        }
        if (body.expiry_date !== undefined) {
            if (body.expiry_date && !isValidDate(body.expiry_date)) {
                return res.status(400).json({ success: false, message: "Enter a valid expiry date." });
            }
            updates.expiry_date = body.expiry_date || null;
        }
        if (body.quantity !== undefined) {
            const qty = nonNegativeInt(body.quantity);
            if (qty === null) {
                return res.status(400).json({ success: false, message: "Quantity must be a non-negative integer." });
            }
            updates.quantity = qty;
        }
        if (!Object.keys(updates).length) {
            return res.status(400).json({ success: false, message: "Provide at least one field to update." });
        }
        const { data, error } = await req.supabase
            .from("medicine_batches")
            .update(updates)
            .eq("batch_id", id)
            .select("*")
            .maybeSingle();
        if (error) {
            const statusCode = mapPostgresErrorStatus(error);
            if (statusCode === 409) {
                return res.status(409).json({ success: false, message: "A batch with this number already exists for this medicine." });
            }
            throw error;
        }
        if (!data) return res.status(404).json({ success: false, message: "Batch not found." });

        await recordAuditLog({
            req,
            action: "BATCH_UPDATED",
            resource: "medicine_batches",
            resourceId: id,
            metadata: { updated_fields: Object.keys(updates) }
        });

        await emitBatchAlertsIfNeeded(req.supabase, data);

        return res.status(200).json({ success: true, message: "Batch updated.", data: annotateBatch(data) });
    } catch (error) {
        console.error("Batch update error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update batch." });
    }
};

const applyStockChange = async (req, res, mode) => {
    if (!isValidId(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid batch identifier." });
    }
    const id = Number(req.params.id);
    const body = requireBodyObject(req, res);
    if (!body) return;

    const quantity = parseOptionalStrictNumber(body.quantity);
    if (quantity === null || !Number.isInteger(quantity)) {
        return res.status(400).json({ success: false, message: "Quantity must be an integer." });
    }
    if (mode === "stock_in" && quantity <= 0) {
        return res.status(400).json({ success: false, message: "Stock-in quantity must be positive." });
    }

    const { data: batch, error: lookupError } = await req.supabase
        .from("medicine_batches")
        .select("*")
        .eq("batch_id", id)
        .maybeSingle();
    if (lookupError) throw lookupError;
    if (!batch) return res.status(404).json({ success: false, message: "Batch not found." });

    const current = Number(batch.quantity) || 0;
    const nextQuantity = mode === "stock_in" ? current + quantity : quantity;
    if (nextQuantity < 0) {
        return res.status(400).json({ success: false, message: "Stock cannot be negative." });
    }

    const { data: updatedRows, error: updateError } = await req.supabase
        .from("medicine_batches")
        .update({ quantity: nextQuantity })
        .eq("batch_id", id)
        .eq("quantity", current)
        .select("batch_id");
    if (updateError) throw updateError;
    if (!updatedRows || updatedRows.length === 0) {
        return res.status(409).json({ success: false, message: "Stock was modified concurrently. Refresh and retry." });
    }

    const delta = mode === "stock_in" ? quantity : quantity - current;
    if (delta !== 0) {
        const { error: movementError } = await req.supabase.from("stock_movements").insert({
            batch_id: id,
            movement_type: mode === "stock_in" ? "IN" : "ADJUSTMENT",
            quantity: Math.abs(delta),
            user_id: req.auth?.profile?.user_id ?? null,
            remarks: mode === "stock_in"
                ? (typeof body.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : "Stock received")
                : `Stock adjusted from ${current} to ${nextQuantity}`
        });
        if (movementError) {
            console.error("Stock movement record failed:", movementError.code || "database_error");
            // Roll back the quantity change to avoid an untracked stock change.
            try {
                await req.supabase.from("medicine_batches").update({ quantity: current }).eq("batch_id", id);
            } catch {
                // Best-effort rollback.
            }
            return res.status(500).json({ success: false, message: "Unable to record stock movement." });
        }
    }

    await recordAuditLog({
        req,
        action: mode === "stock_in" ? "STOCK_IN" : "STOCK_ADJUSTED",
        resource: "medicine_batches",
        resourceId: id,
        metadata: { previous_quantity: current, new_quantity: nextQuantity, delta }
    });

    await emitBatchAlertsIfNeeded(req.supabase, { ...batch, quantity: nextQuantity });

    return res.status(200).json({
        success: true,
        message: mode === "stock_in" ? "Stock added." : "Stock adjusted.",
        data: { batch_id: id, quantity: nextQuantity }
    });
};

const stockIn = async (req, res) => {
    try {
        return await applyStockChange(req, res, "stock_in");
    } catch (error) {
        console.error("Stock-in error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to add stock." });
    }
};

const adjustStock = async (req, res) => {
    try {
        return await applyStockChange(req, res, "adjust");
    } catch (error) {
        console.error("Stock adjustment error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to adjust stock." });
    }
};

const listMovements = async (req, res) => {
    try {
        const rawBatchId = req.query?.batch_id;
        let batchId = null;
        if (rawBatchId !== undefined && rawBatchId !== null && String(rawBatchId).trim() !== "") {
            if (!isValidId(rawBatchId)) {
                return res.status(400).json({ success: false, message: "Invalid batch_id filter." });
            }
            batchId = Number(rawBatchId);
        }
        let query = req.supabase.from("stock_movements").select("*");
        if (batchId) query = query.eq("batch_id", batchId);
        const { data, error } = await query.order("movement_id", { ascending: false }).limit(500);
        if (error) throw error;
        const normalized = (data || []).map((row) => ({
            ...row,
            movement_date: row.movement_date ?? row.created_at ?? null,
            created_at: row.created_at ?? row.movement_date ?? null
        }));
        return res.status(200).json({ success: true, data: normalized });
    } catch (error) {
        console.error("Stock movement list error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load stock movements." });
    }
};

module.exports = {
    listBatches,
    getBatch,
    createBatch,
    updateBatch,
    stockIn,
    adjustStock,
    listMovements
};
