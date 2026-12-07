const { getAuthenticatedDoctorId } = require("../services/doctorPatientAccess");
const { recordAuditLog } = require("../services/auditLogService");
const { emitNotification, emitRoleNotifications, resolvePatientUserId } = require("./notificationController");
const { isValidId, requireBodyObject, parseOptionalStrictNumber, escapeLikePattern } = require("../utils/validation");

const PRESCRIPTION_ROLES = ["doctor", "patient", "pharmacist", "admin", "administrator"];

const serializePrescription = (row) => {
    if (!row || typeof row !== "object") return row;
    const text = row.instructions ?? row.notes ?? null;
    const dateVal = row.prescription_date ?? row.created_at ?? null;
    return {
        ...row,
        instructions: text,
        notes: text,
        prescription_date: dateVal,
        created_at: dateVal
    };
};

const isMissingColumnError = (error) => {
    const code = String(error?.code || "").trim();
    return code === "PGRST204" || code === "42703";
};

const resolveMedicineIds = async (supabase, items) => {
    const missingNames = [...new Set(
        items
            .filter((item) => item.medicine_id == null && item.medicine_name)
            .map((item) => item.medicine_name)
    )];
    if (!missingNames.length) return items;

    const resolvedMap = new Map();
    for (const name of missingNames) {
        try {
            const { data } = await supabase
                .from("medicines")
                .select("medicine_id, medicine_name")
                .ilike("medicine_name", escapeLikePattern(name))
                .limit(1)
                .maybeSingle();
            if (data?.medicine_id != null) {
                resolvedMap.set(name.toLowerCase(), data.medicine_id);
            }
        } catch {
            // Non-blocking lookup; medicine_name remains supported after migration.
        }
    }

    return items.map((item) => {
        if (item.medicine_id != null || !item.medicine_name) return item;
        const foundId = resolvedMap.get(item.medicine_name.toLowerCase());
        return foundId != null ? { ...item, medicine_id: foundId } : item;
    });
};

const resolvePatientIdForUser = async (req) => {
    const userId = req.auth?.profile?.user_id;
    if (userId === undefined || userId === null) return null;
    const { data, error } = await req.supabase
        .from("patients")
        .select("patient_id")
        .eq("user_id", userId)
        .maybeSingle();
    if (error) throw error;
    return data?.patient_id ?? null;
};

const normalizeItems = (items) => {
    if (!Array.isArray(items) || items.length === 0) return null;
    const normalized = [];
    for (const item of items) {
        if (!item || typeof item !== "object" || Array.isArray(item)) return null;
        const { medicine_id, medicine_name, dosage, frequency, duration, quantity, instructions } = item;
        const hasMedId = medicine_id !== undefined && medicine_id !== null && String(medicine_id).trim() !== "";
        const cleanName = typeof medicine_name === "string" ? medicine_name.trim() : "";
        if (!hasMedId && !cleanName) return null;
        if (hasMedId && !isValidId(medicine_id)) return null;
        if (typeof dosage !== "string" || !dosage.trim() || typeof frequency !== "string" || !frequency.trim()) return null;

        let qty = 1;
        if (quantity !== undefined && quantity !== null && String(quantity).trim() !== "") {
            const parsedQty = parseOptionalStrictNumber(quantity);
            if (parsedQty === null || !Number.isInteger(parsedQty) || parsedQty < 1) return null;
            qty = parsedQty;
        }

        const entry = { dosage: dosage.trim(), frequency: frequency.trim(), quantity: qty };
        if (hasMedId) entry.medicine_id = Number(medicine_id);
        if (cleanName) entry.medicine_name = cleanName;
        if (typeof duration === "string" && duration.trim()) entry.duration = duration.trim();
        if (typeof instructions === "string" && instructions.trim()) entry.instructions = instructions.trim();
        normalized.push(entry);
    }
    return normalized;
};

const createPrescription = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const role = req.auth.role;
        const { patient_id, doctor_id, record_id, notes, instructions, items } = body;
        const rawText = instructions !== undefined ? instructions : notes;
        if (rawText !== undefined && rawText !== null && typeof rawText !== "string") {
            return res.status(400).json({ success: false, message: "Notes must be a string or null." });
        }
        if (record_id !== undefined && record_id !== null && !isValidId(record_id)) {
            return res.status(400).json({ success: false, message: "Invalid record_id." });
        }
        if (!isValidId(patient_id)) {
            return res.status(400).json({ success: false, message: "A valid patient is required." });
        }
        const patientId = Number(patient_id);

        const normalizedItems = normalizeItems(items);
        if (!normalizedItems) {
            return res.status(400).json({
                success: false,
                message: "Provide at least one item with medicine, dosage and frequency."
            });
        }

        let doctorId;
        if (role === "doctor") {
            doctorId = await getAuthenticatedDoctorId(req);
            if (!doctorId) {
                return res.status(403).json({ success: false, message: "Doctor profile not found." });
            }
            if (doctor_id !== undefined && Number(doctor_id) !== Number(doctorId)) {
                return res.status(403).json({ success: false, message: "You can only prescribe as yourself." });
            }
        } else {
            doctorId = Number(doctor_id);
            if (!Number.isInteger(doctorId) || doctorId < 1) {
                return res.status(400).json({ success: false, message: "A valid doctor is required." });
            }
        }

        const { data: doctor, error: doctorError } = await req.supabase
            .from("doctors")
            .select("doctor_id")
            .eq("doctor_id", doctorId)
            .maybeSingle();
        if (doctorError) throw doctorError;
        if (!doctor) {
            return res.status(404).json({ success: false, message: "Doctor not found." });
        }

        const { data: patient, error: patientError } = await req.supabase
            .from("patients")
            .select("patient_id, user_id")
            .eq("patient_id", patientId)
            .maybeSingle();
        if (patientError) throw patientError;
        if (!patient) {
            return res.status(404).json({ success: false, message: "Patient not found." });
        }

        const cleanText = rawText === undefined || rawText === null ? null : rawText.trim() || null;
        const rxPayload = {
            patient_id: patientId,
            doctor_id: doctorId,
            instructions: cleanText
        };
        if (record_id !== undefined && record_id !== null) {
            rxPayload.record_id = Number(record_id);
        }

        let { data: prescription, error } = await req.supabase
            .from("prescriptions")
            .insert([rxPayload])
            .select("*")
            .single();
        if (error && isMissingColumnError(error)) {
            const fallbackPayload = { patient_id: patientId, doctor_id: doctorId, notes: cleanText };
            ({ data: prescription, error } = await req.supabase
                .from("prescriptions")
                .insert([fallbackPayload])
                .select("*")
                .single());
        }
        if (error) {
            console.error("Prescription creation failed:", error.code || "database_error");
            return res.status(500).json({ success: false, message: "Unable to create prescription." });
        }

        const enrichedItems = await resolveMedicineIds(req.supabase, normalizedItems);
        const itemRows = enrichedItems.map((item) => ({ prescription_id: prescription.prescription_id, ...item }));
        let { error: itemError } = await req.supabase.from("prescription_items").insert(itemRows);
        if (itemError && isMissingColumnError(itemError) && itemRows.every((r) => r.medicine_id != null)) {
            const stripped = itemRows.map(({ medicine_name, ...rest }) => rest);
            ({ error: itemError } = await req.supabase.from("prescription_items").insert(stripped));
        }
        if (itemError) {
            console.error("Prescription items creation failed:", itemError.code || "database_error");
            await req.supabase.from("prescriptions").delete().eq("prescription_id", prescription.prescription_id);
            return res.status(500).json({ success: false, message: "Unable to create prescription." });
        }

        await recordAuditLog({
            req,
            action: "PRESCRIPTION_CREATED",
            resource: "prescriptions",
            resourceId: prescription.prescription_id,
            metadata: { patient_id: patientId, doctor_id: doctorId, item_count: itemRows.length }
        });

        if (patient?.user_id != null) {
            await emitNotification({
                userId: patient.user_id,
                title: "New Prescription Issued",
                message: `Prescription #RX-${prescription.prescription_id} (#${prescription.prescription_id}) with ${itemRows.length} medication item(s) has been issued.`,
                type: "prescription"
            });
        }
        await emitRoleNotifications({
            roles: ["pharmacist"],
            title: "New Prescription for Dispensing",
            message: `Prescription #RX-${prescription.prescription_id} for Patient #PAT-${patientId} (${itemRows.length} item(s)) has been issued.`,
            type: "prescription"
        });

        return res.status(201).json({
            success: true,
            message: "Prescription created.",
            data: { ...serializePrescription(prescription), items: itemRows }
        });
    } catch (error) {
        console.error("Prescription creation error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to create prescription." });
    }
};

const listPrescriptions = async (req, res) => {
    try {
        const role = req.auth.role;
        const rawPatientId = req.query?.patient_id;
        let requestedPatient = null;
        if (rawPatientId !== undefined && rawPatientId !== null && String(rawPatientId).trim() !== "") {
            if (!isValidId(rawPatientId)) {
                return res.status(400).json({ success: false, message: "Invalid patient_id filter." });
            }
            requestedPatient = Number(rawPatientId);
        }

        let query = req.supabase.from("prescriptions").select("*");

        if (role === "doctor") {
            const doctorId = await getAuthenticatedDoctorId(req);
            if (!doctorId) return res.status(403).json({ success: false, message: "Doctor profile not found." });
            query = query.eq("doctor_id", doctorId);
        } else if (role === "patient") {
            const patientId = await resolvePatientIdForUser(req);
            if (!patientId) return res.status(403).json({ success: false, message: "Patient profile not found." });
            query = query.eq("patient_id", patientId);
        } else if (requestedPatient) {
            query = query.eq("patient_id", requestedPatient);
        }

        const { data, error } = await query.order("prescription_id", { ascending: false });
        if (error) throw error;
        return res.status(200).json({ success: true, data: (data || []).map(serializePrescription) });
    } catch (error) {
        console.error("Prescription list error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load prescriptions." });
    }
};

const authorizePrescription = async (req, prescription) => {
    const role = req.auth.role;
    if (role === "administrator" || role === "admin" || role === "pharmacist") return true;
    if (role === "doctor") {
        const doctorId = await getAuthenticatedDoctorId(req);
        return doctorId !== null && Number(prescription.doctor_id) === Number(doctorId);
    }
    if (role === "patient") {
        const patientId = await resolvePatientIdForUser(req);
        return patientId !== null && Number(prescription.patient_id) === Number(patientId);
    }
    return false;
};

const getPrescription = async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: "Invalid prescription identifier." });
        }

        const { data: prescription, error } = await req.supabase
            .from("prescriptions")
            .select("*")
            .eq("prescription_id", id)
            .maybeSingle();
        if (error) throw error;
        if (!prescription) {
            return res.status(404).json({ success: false, message: "Prescription not found." });
        }

        if (!await authorizePrescription(req, prescription)) {
            return res.status(403).json({ success: false, message: "You are not authorized to view this prescription." });
        }

        const { data: items, error: itemsError } = await req.supabase
            .from("prescription_items")
            .select("*")
            .eq("prescription_id", id);
        if (itemsError) throw itemsError;

        return res.status(200).json({ success: true, data: { ...serializePrescription(prescription), items: items || [] } });
    } catch (error) {
        console.error("Prescription lookup error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load prescription." });
    }
};

const updatePrescription = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid prescription identifier." });
        }
        const id = Number(req.params.id);

        const body = requireBodyObject(req, res);
        if (!body) return;

        const rawUpdateText = body.instructions !== undefined ? body.instructions : body.notes;
        if (rawUpdateText === undefined && body.items === undefined) {
            return res.status(400).json({ success: false, message: "Provide notes or items to update." });
        }
        if (rawUpdateText !== undefined && rawUpdateText !== null && typeof rawUpdateText !== "string") {
            return res.status(400).json({ success: false, message: "Notes must be a string or null." });
        }
        let normalizedItems = null;
        if (body.items !== undefined) {
            normalizedItems = normalizeItems(body.items);
            if (!normalizedItems) {
                return res.status(400).json({ success: false, message: "Provide valid prescription items." });
            }
        }

        const { data: existing, error: lookupError } = await req.supabase
            .from("prescriptions")
            .select("*")
            .eq("prescription_id", id)
            .maybeSingle();
        if (lookupError) throw lookupError;
        if (!existing) {
            return res.status(404).json({ success: false, message: "Prescription not found." });
        }
        if (!await authorizePrescription(req, existing)) {
            return res.status(403).json({ success: false, message: "You are not authorized to update this prescription." });
        }

        const updates = {};
        if (rawUpdateText !== undefined) {
            const cleanUpdateText = rawUpdateText === null ? null : rawUpdateText.trim() || null;
            if (Object.prototype.hasOwnProperty.call(existing, "notes") && !Object.prototype.hasOwnProperty.call(existing, "instructions")) {
                updates.notes = cleanUpdateText;
            } else {
                updates.instructions = cleanUpdateText;
            }
        }
        if (Object.keys(updates).length) {
            let { error: updateError } = await req.supabase
                .from("prescriptions")
                .update(updates)
                .eq("prescription_id", id);
            if (updateError && isMissingColumnError(updateError) && updates.instructions !== undefined) {
                ({ error: updateError } = await req.supabase
                    .from("prescriptions")
                    .update({ notes: updates.instructions })
                    .eq("prescription_id", id));
            }
            if (updateError) throw updateError;
        }

        if (normalizedItems !== null) {
            const { data: previousItems } = await req.supabase
                .from("prescription_items")
                .select("*")
                .eq("prescription_id", id);

            const { error: deleteError } = await req.supabase
                .from("prescription_items")
                .delete()
                .eq("prescription_id", id);
            if (deleteError) throw deleteError;

            const enrichedItems = await resolveMedicineIds(req.supabase, normalizedItems);
            const itemRows = enrichedItems.map((item) => ({ prescription_id: id, ...item }));
            let { error: itemError } = await req.supabase.from("prescription_items").insert(itemRows);
            if (itemError && isMissingColumnError(itemError) && itemRows.every((r) => r.medicine_id != null)) {
                const stripped = itemRows.map(({ medicine_name, ...rest }) => rest);
                ({ error: itemError } = await req.supabase.from("prescription_items").insert(stripped));
            }
            if (itemError) {
                if (Array.isArray(previousItems) && previousItems.length > 0) {
                    const restoreRows = previousItems.map(({ prescription_item_id, item_id, ...rest }) => ({ prescription_id: id, ...rest }));
                    try {
                        await req.supabase.from("prescription_items").insert(restoreRows);
                    } catch {
                        // Best-effort restore.
                    }
                }
                throw itemError;
            }
        }

        await recordAuditLog({
            req,
            action: "PRESCRIPTION_UPDATED",
            resource: "prescriptions",
            resourceId: id,
            metadata: {
                updated_notes: rawUpdateText !== undefined,
                updated_items: body.items !== undefined
            }
        });

        return res.status(200).json({ success: true, message: "Prescription updated." });
    } catch (error) {
        console.error("Prescription update error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update prescription." });
    }
};

const dispensePrescription = async (req, res) => {
    const appliedBatchUpdates = [];
    const insertedMovementIds = [];

    const rollbackDispense = async (supabase) => {
        for (const movId of insertedMovementIds) {
            try {
                await supabase.from("stock_movements").delete().eq("movement_id", movId);
            } catch (cleanupErr) {
                console.error("Dispense movement rollback warning:", cleanupErr?.message || "unknown");
            }
        }
        for (const upd of appliedBatchUpdates) {
            try {
                await supabase
                    .from("medicine_batches")
                    .update({ quantity: upd.previousQuantity })
                    .eq("batch_id", upd.batch_id);
            } catch (cleanupErr) {
                console.error("Dispense batch rollback warning:", cleanupErr?.message || "unknown");
            }
        }
    };

    try {
        if (!isValidId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid prescription identifier." });
        }
        const id = Number(req.params.id);
        const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};

        const { data: prescription, error: rxError } = await req.supabase
            .from("prescriptions")
            .select("*")
            .eq("prescription_id", id)
            .maybeSingle();
        if (rxError) throw rxError;
        if (!prescription) {
            return res.status(404).json({ success: false, message: "Prescription not found." });
        }

        const currentStatus = String(prescription.status || "").trim().toLowerCase();
        if (currentStatus === "dispensed") {
            return res.status(409).json({ success: false, message: "This prescription has already been dispensed." });
        }
        if (currentStatus === "cancelled") {
            return res.status(409).json({ success: false, message: "Cancelled prescriptions cannot be dispensed." });
        }

        const dispenseRemarkTag = `Dispensed for RX-${id}`;
        const { data: priorMovements } = await req.supabase
            .from("stock_movements")
            .select("movement_id")
            .eq("movement_type", "OUT")
            .ilike("remarks", `${dispenseRemarkTag}%`)
            .limit(1);
        if (Array.isArray(priorMovements) && priorMovements.length > 0) {
            return res.status(409).json({ success: false, message: "This prescription has already been dispensed." });
        }

        const { data: storedItems, error: itemsError } = await req.supabase
            .from("prescription_items")
            .select("*")
            .eq("prescription_id", id);
        if (itemsError) throw itemsError;

        let dispenseItems = Array.isArray(body.items) && body.items.length > 0
            ? body.items
            : (storedItems || []);
        if (!dispenseItems.length) {
            return res.status(400).json({ success: false, message: "No medication items found on this prescription." });
        }

        const normalizedDispense = [];
        for (const item of dispenseItems) {
            if (!item || typeof item !== "object" || Array.isArray(item)) {
                return res.status(400).json({ success: false, message: "Invalid dispense item payload." });
            }
            const qty = parseOptionalStrictNumber(item.quantity ?? 1);
            if (qty === null || !Number.isInteger(qty) || qty < 1) {
                return res.status(400).json({ success: false, message: "Dispense quantity must be a positive integer." });
            }
            const hasMedId = item.medicine_id !== undefined && item.medicine_id !== null && String(item.medicine_id).trim() !== "";
            if (hasMedId && !isValidId(item.medicine_id)) {
                return res.status(400).json({ success: false, message: "Invalid medicine_id in dispense items." });
            }
            normalizedDispense.push({
                medicine_id: hasMedId ? Number(item.medicine_id) : null,
                medicine_name: typeof item.medicine_name === "string" ? item.medicine_name.trim() : "",
                quantity: qty
            });
        }

        const resolvedDispense = await resolveMedicineIds(req.supabase, normalizedDispense);
        const unmapped = resolvedDispense.filter((item) => item.medicine_id == null);
        if (unmapped.length > 0) {
            return res.status(400).json({
                success: false,
                message: `Map catalog medicine(s) before dispensing: ${unmapped.map((i) => i.medicine_name || "Unknown").join(", ")}.`
            });
        }

        const requiredByMed = new Map();
        for (const item of resolvedDispense) {
            requiredByMed.set(item.medicine_id, (requiredByMed.get(item.medicine_id) || 0) + item.quantity);
        }
        const medicineIds = [...requiredByMed.keys()];

        const { data: allBatches, error: batchError } = await req.supabase
            .from("medicine_batches")
            .select("*")
            .in("medicine_id", medicineIds);
        if (batchError) throw batchError;

        const { data: medRows } = await req.supabase
            .from("medicines")
            .select("medicine_id, medicine_name, reorder_level")
            .in("medicine_id", medicineIds);
        const medMap = new Map((medRows || []).map((m) => [Number(m.medicine_id), m]));

        const todayStr = new Date().toISOString().slice(0, 10);
        const plan = [];

        for (const [medId, requestedQty] of requiredByMed.entries()) {
            const candidateBatches = (allBatches || [])
                .filter((b) =>
                    Number(b.medicine_id) === medId &&
                    Number(b.quantity) > 0 &&
                    (!b.expiry_date || String(b.expiry_date).slice(0, 10) >= todayStr)
                )
                .sort((a, b) => {
                    const expA = String(a.expiry_date || "9999-12-31").slice(0, 10);
                    const expB = String(b.expiry_date || "9999-12-31").slice(0, 10);
                    if (expA !== expB) return expA.localeCompare(expB);
                    return Number(a.batch_id) - Number(b.batch_id);
                });

            const totalAvailable = candidateBatches.reduce((sum, b) => sum + (Number(b.quantity) || 0), 0);
            if (totalAvailable < requestedQty) {
                const medLabel = medMap.get(medId)?.medicine_name || `Medicine #${medId}`;
                return res.status(409).json({
                    success: false,
                    message: `Insufficient non-expired stock for ${medLabel} (available: ${totalAvailable}, requested: ${requestedQty}).`
                });
            }

            let remaining = requestedQty;
            for (const batch of candidateBatches) {
                if (remaining <= 0) break;
                const currentQty = Number(batch.quantity) || 0;
                const deduct = Math.min(currentQty, remaining);
                plan.push({
                    batch,
                    medicine_id: medId,
                    previousQuantity: currentQty,
                    nextQuantity: currentQty - deduct,
                    deduct
                });
                remaining -= deduct;
            }
        }

        const deductions = [];
        for (const step of plan) {
            const { data: updatedRows, error: updateErr } = await req.supabase
                .from("medicine_batches")
                .update({ quantity: step.nextQuantity })
                .eq("batch_id", step.batch.batch_id)
                .eq("quantity", step.previousQuantity)
                .select("batch_id");

            if (updateErr || !updatedRows || updatedRows.length === 0) {
                await rollbackDispense(req.supabase);
                return res.status(409).json({
                    success: false,
                    message: "Inventory changed concurrently during dispensing. Please refresh and retry."
                });
            }
            appliedBatchUpdates.push({ batch_id: step.batch.batch_id, previousQuantity: step.previousQuantity });

            const { data: movRow, error: movErr } = await req.supabase
                .from("stock_movements")
                .insert({
                    batch_id: step.batch.batch_id,
                    movement_type: "OUT",
                    quantity: step.deduct,
                    user_id: req.auth?.profile?.user_id ?? null,
                    remarks: `${dispenseRemarkTag} (${medMap.get(step.medicine_id)?.medicine_name || `MED-${step.medicine_id}`})`
                })
                .select("movement_id")
                .maybeSingle();

            if (movErr) {
                await rollbackDispense(req.supabase);
                throw movErr;
            }
            if (movRow?.movement_id != null) insertedMovementIds.push(movRow.movement_id);
            deductions.push({
                batch_id: step.batch.batch_id,
                batch_number: step.batch.batch_number || null,
                medicine_id: step.medicine_id,
                quantity_dispensed: step.deduct,
                remaining_batch_quantity: step.nextQuantity
            });
        }

        // Best-effort status update when dispensing metadata columns exist
        try {
            await req.supabase
                .from("prescriptions")
                .update({
                    status: "dispensed",
                    dispensed_at: new Date().toISOString(),
                    dispensed_by: req.auth?.profile?.user_id ?? null
                })
                .eq("prescription_id", id);
        } catch (statusErr) {
            if (!isMissingColumnError(statusErr)) {
                console.warn("Prescription status update warning:", statusErr?.message || "unknown");
            }
        }

        await recordAuditLog({
            req,
            action: "PRESCRIPTION_DISPENSED",
            resource: "prescriptions",
            resourceId: id,
            metadata: {
                patient_id: prescription.patient_id,
                deductions
            }
        });

        const patientUserId = await resolvePatientUserId(prescription.patient_id);
        const alertJobs = [];
        if (patientUserId != null) {
            alertJobs.push(emitNotification({
                userId: patientUserId,
                title: "Prescription Dispensed",
                message: `Your prescription #RX-${id} has been dispensed by the pharmacy.`,
                type: "pharmacy"
            }));
        }
        for (const step of plan) {
            const med = medMap.get(step.medicine_id);
            const threshold = Number(med?.reorder_level) || 10;
            if (step.nextQuantity <= threshold) {
                alertJobs.push(emitRoleNotifications({
                    roles: ["pharmacist", "administrator"],
                    title: "Low Medicine Stock Alert",
                    message: `${med?.medicine_name || `Medicine #MED-${step.medicine_id}`} batch ${step.batch.batch_number || `BAT-${step.batch.batch_id}`} is low (${step.nextQuantity} remaining).`,
                    type: "pharmacy"
                }));
            }
        }
        await Promise.all(alertJobs);

        return res.status(200).json({
            success: true,
            message: "Prescription dispensed and stock updated.",
            data: {
                prescription_id: id,
                status: "dispensed",
                deductions
            }
        });
    } catch (error) {
        console.error("Prescription dispense error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to dispense prescription." });
    }
};

module.exports = {
    PRESCRIPTION_ROLES,
    createPrescription,
    listPrescriptions,
    getPrescription,
    updatePrescription,
    dispensePrescription
};