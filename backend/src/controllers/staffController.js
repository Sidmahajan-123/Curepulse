const { createServiceClient } = require("./authController");
const { STAFF_ROLES, normalizeRole } = require("../middleware/roles");
const {
    getDepartmentScope,
    isDepartmentScoped,
    assertDepartmentAccess,
    assertDepartmentQueryAndBody
} = require("../middleware/departmentScope");
const { recordAuditLog } = require("../services/auditLogService");
const { emitNotification } = require("./notificationController");
const { requireBodyObject, isPlainObject, formatPhoneForStorage } = require("../utils/validation");

const ensureDoctorProfileForUser = async (serviceClient, userId, departmentId = null) => {
    if (!serviceClient || typeof serviceClient.from !== "function" || !userId) return null;
    try {
        const existingDocQuery = serviceClient
            .from("doctors")
            ?.select?.("doctor_id, user_id, department_id")
            ?.eq?.("user_id", userId);

        if (!existingDocQuery || typeof existingDocQuery.maybeSingle !== "function") {
            return null;
        }
        const { data: docRow, error: docLookupErr } = await existingDocQuery.maybeSingle();
        if (!docLookupErr && docRow && docRow.doctor_id) {
            if (departmentId !== null && departmentId !== undefined && String(docRow.department_id ?? "") !== String(departmentId)) {
                const updateDocBuilder = serviceClient.from("doctors")?.update?.({ department_id: departmentId });
                if (updateDocBuilder && typeof updateDocBuilder.eq === "function") {
                    await updateDocBuilder.eq("doctor_id", docRow.doctor_id);
                }
            }
            return docRow;
        }
        if (!docLookupErr && !docRow) {
            const docInsertPayload = {
                user_id: userId,
                ...(departmentId !== null && departmentId !== undefined ? { department_id: departmentId } : {})
            };
            const insertDocBuilder = serviceClient.from("doctors");
            if (insertDocBuilder && typeof insertDocBuilder.insert === "function") {
                const insertRes = insertDocBuilder.insert(docInsertPayload);
                if (insertRes && typeof insertRes.select === "function") {
                    const { data: created } = await insertRes.select("doctor_id, user_id, department_id").maybeSingle();
                    return created || null;
                }
                await insertRes;
            }
        }
    } catch (docSyncError) {
        console.error("Doctor profile sync warning:", docSyncError?.message || "database_error");
    }
    return null;
};

const STAFF_STATUSES = Object.freeze(["active", "inactive", "pending", "rejected"]);

const STAFF_COLUMNS = "user_id, full_name, email, phone, role, status, created_at";

const parsePagination = (query) => {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(query.pageSize, 10) || 20));
    return { page, pageSize };
};

// List staff (non-patient) accounts. Admin sees all; department_head sees assigned department only.
const listStaff = async (req, res) => {
    try {
        const queryViolation = assertDepartmentQueryAndBody(req);
        if (queryViolation) {
            return res.status(queryViolation.status).json({
                success: false,
                message: queryViolation.message
            });
        }

        const { page, pageSize } = parsePagination(req.query || {});
        const rawRole = typeof req.query.role === "string" ? req.query.role.trim() : "";
        const role = rawRole ? normalizeRole(rawRole) : "";
        const status = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "";
        const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
        const rawDept = req.query.department_id;
        let departmentFilter = null;

        if (rawDept !== undefined && rawDept !== null && String(rawDept).trim() !== "") {
            const parsedDept = Number(rawDept);
            if (!Number.isInteger(parsedDept) || parsedDept < 1) {
                return res.status(400).json({ success: false, message: "Invalid department filter." });
            }
            departmentFilter = parsedDept;
        }

        if (rawRole && !STAFF_ROLES.includes(role)) {
            return res.status(400).json({ success: false, message: "Invalid role filter." });
        }
        if (status && !STAFF_STATUSES.includes(status)) {
            return res.status(400).json({ success: false, message: "Invalid status filter." });
        }

        const serviceClient = createServiceClient();
        const runListQuery = async (withDept) => {
            const cols = withDept ? `${STAFF_COLUMNS}, department_id` : STAFF_COLUMNS;
            let q = serviceClient
                .from("users")
                .select(cols, { count: "exact" })
                .neq("role", "patient");

            if (isDepartmentScoped(req)) {
                q = q.eq("department_id", getDepartmentScope(req).departmentId);
            } else if (departmentFilter !== null) {
                q = q.eq("department_id", departmentFilter);
            }
            if (role) {
                if (role === "administrator" && typeof q.in === "function") {
                    q = q.in("role", ["administrator", "admin"]);
                } else {
                    q = q.eq("role", role);
                }
            }
            if (status) q = q.eq("status", status);
            if (search) {
                const safe = search.replace(/[%,()]/g, " ");
                q = q.or(`full_name.ilike.%${safe}%,email.ilike.%${safe}%`);
            }
            const from = (page - 1) * pageSize;
            const to = from + pageSize - 1;
            return q.order("user_id", { ascending: true }).range(from, to);
        };

        let { data, error, count } = await runListQuery(true);
        if (error && error.code === "42703" && !isDepartmentScoped(req) && departmentFilter === null) {
            ({ data, error, count } = await runListQuery(false));
        }

        if (error) {
            console.error("Staff directory query failed:", error.code || "database_error");
            return res.status(500).json({ success: false, message: "Unable to load staff." });
        }

        const staffRows = data || [];
        if (staffRows.length > 0) {
            // For pre-migration pending doctor registrations where users.department_id is absent, recover from auth user_metadata if available.
            if (status === "pending" && typeof serviceClient.auth?.admin?.getUserById === "function") {
                await Promise.all(
                    staffRows
                        .filter((member) => member.department_id == null && member.auth_user_id)
                        .map(async (member) => {
                            try {
                                const authRes = await serviceClient.auth.admin.getUserById(member.auth_user_id);
                                const metaDept = authRes?.data?.user?.user_metadata?.department_id;
                                if (metaDept != null) {
                                    member.department_id = Number(metaDept);
                                }
                            } catch {
                                // Ignore metadata lookup failures gracefully.
                            }
                        })
                );
            }

            const deptIds = [...new Set(staffRows.map((row) => row.department_id).filter((val) => val != null))];
            if (deptIds.length > 0) {
                try {
                    const deptBuilder = serviceClient.from("departments")?.select?.("department_id, department_name");
                    if (deptBuilder && typeof deptBuilder.in === "function") {
                        const deptRes = await deptBuilder.in("department_id", deptIds);
                        if (!deptRes?.error && Array.isArray(deptRes?.data)) {
                            const deptMap = new Map(deptRes.data.map((d) => [String(d.department_id), d.department_name]));
                            staffRows.forEach((member) => {
                                if (member.department_id != null && deptMap.has(String(member.department_id))) {
                                    member.department_name = deptMap.get(String(member.department_id));
                                }
                            });
                        }
                    }
                } catch {
                    // Preserve staff list if optional department enrichment is unavailable.
                }
            }
        }

        return res.status(200).json({
            success: true,
            data: staffRows,
            pagination: { page, pageSize, total: count ?? staffRows.length }
        });
    } catch (error) {
        console.error("Staff directory error:", error.code || "configuration_or_service_error");
        return res.status(500).json({ success: false, message: "Staff directory is temporarily unavailable." });
    }
};

// Get a single staff member. Admin (global) or department_head (same department only).
const getStaff = async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: "Invalid staff identifier." });
        }

        const serviceClient = createServiceClient();
        const fetchStaffMember = (withDept) => serviceClient
            .from("users")
            .select(withDept ? `${STAFF_COLUMNS}, department_id` : STAFF_COLUMNS)
            .eq("user_id", id)
            .neq("role", "patient")
            .maybeSingle();

        let { data, error } = await fetchStaffMember(true);
        if (error && error.code === "42703" && !isDepartmentScoped(req)) {
            ({ data, error } = await fetchStaffMember(false));
        }

        if (error) {
            console.error("Staff lookup failed:", error.code || "database_error");
            return res.status(500).json({ success: false, message: "Unable to load staff member." });
        }
        if (!data) {
            return res.status(404).json({ success: false, message: "Staff member not found." });
        }

        if (isDepartmentScoped(req)) {
            const denied = data.department_id == null
                ? { status: 403, message: "You are not authorized for this department." }
                : assertDepartmentAccess(req, data.department_id);
            if (denied) {
                return res.status(denied.status).json({
                    success: false,
                    message: denied.message
                });
            }
        }

        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("Staff lookup error:", error.code || "configuration_or_service_error");
        return res.status(500).json({ success: false, message: "Staff lookup is temporarily unavailable." });
    }
};

// Update a staff member's profile fields. Admin only.
const updateStaff = async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: "Invalid staff identifier." });
        }

        const body = requireBodyObject(req, res);
        if (!body) return;

        const { full_name: fullName, email, phone, role, status, department_id: departmentId } = body;
        const updates = {};

        if (fullName !== undefined) {
            if (typeof fullName !== "string" || fullName.trim().length < 2) {
                return res.status(400).json({ success: false, message: "A valid staff name is required." });
            }
            updates.full_name = fullName.trim();
        }
        if (email !== undefined) {
            if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
                return res.status(400).json({ success: false, message: "A valid staff email is required." });
            }
            updates.email = email.trim().toLowerCase();
        }
        if (phone !== undefined) {
            const normalizedPhone = typeof phone === "string" && phone.trim() === "" ? null : phone;
            const formattedPhone = normalizedPhone === null ? null : formatPhoneForStorage(normalizedPhone);
            if (normalizedPhone !== null && (typeof normalizedPhone !== "string" || !formattedPhone)) {
                return res.status(400).json({ success: false, message: "Enter a valid phone number." });
            }
            updates.phone = formattedPhone;
        }
        if (role !== undefined) {
            const normalizedRole = typeof role === "string" ? normalizeRole(role) : "";
            if (!normalizedRole || !STAFF_ROLES.includes(normalizedRole)) {
                return res.status(400).json({ success: false, message: "Select a supported staff role." });
            }
            if (
                req.auth?.profile?.user_id &&
                String(req.auth.profile.user_id) === String(id) &&
                normalizedRole !== normalizeRole(req.auth.role)
            ) {
                return res.status(400).json({ success: false, message: "You cannot change your own role." });
            }
            updates.role = normalizedRole;
        }
        if (status !== undefined) {
            if (!STAFF_STATUSES.includes(status)) {
                return res.status(400).json({ success: false, message: "Invalid staff status." });
            }
            if (req.auth?.profile?.user_id && String(req.auth.profile.user_id) === String(id) && status !== "active") {
                return res.status(400).json({ success: false, message: "You cannot deactivate your own account." });
            }
            updates.status = status;
        }
        if (departmentId !== undefined) {
            if (departmentId !== null && (!Number.isInteger(Number(departmentId)) || Number(departmentId) < 1)) {
                return res.status(400).json({ success: false, message: "Invalid department identifier." });
            }
            updates.department_id = departmentId === null ? null : Number(departmentId);
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ success: false, message: "Provide at least one field to update." });
        }

        const serviceClient = createServiceClient();
        const { data, error } = await serviceClient
            .from("users")
            .update(updates)
            .eq("user_id", id)
            .neq("role", "patient")
            .select(STAFF_COLUMNS)
            .maybeSingle();

        if (error) {
            console.error("Staff update failed:", error.code || "database_error");
            if (error.code === "23505") {
                return res.status(409).json({ success: false, message: "An account with this email already exists." });
            }
            return res.status(500).json({ success: false, message: "Unable to update staff member." });
        }
        if (!data) {
            return res.status(404).json({ success: false, message: "Staff member not found." });
        }

        if (normalizeRole(data.role) === "doctor" && String(data.status || "").toLowerCase() === "active") {
            await ensureDoctorProfileForUser(serviceClient, data.user_id, data.department_id ?? departmentId ?? null);
        }

        await recordAuditLog({
            req,
            action: "STAFF_UPDATED",
            resource: "users",
            resourceId: id,
            metadata: { updated_fields: Object.keys(updates) }
        });

        return res.status(200).json({ success: true, message: "Staff member updated.", data });
    } catch (error) {
        console.error("Staff update error:", error.code || "configuration_or_service_error");
        return res.status(500).json({ success: false, message: "Staff update is temporarily unavailable." });
    }
};

// Activate or deactivate a staff member. Admin only.
const setStaffStatus = async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: "Invalid staff identifier." });
        }

        const body = requireBodyObject(req, res);
        if (!body) return;

        const { status } = body;
        if (!STAFF_STATUSES.includes(status)) {
            return res.status(400).json({ success: false, message: "Invalid staff status." });
        }
        if (req.auth?.profile?.user_id && String(req.auth.profile.user_id) === String(id) && status !== "active") {
            return res.status(400).json({ success: false, message: "You cannot deactivate your own account." });
        }

        const serviceClient = createServiceClient();
        const { data, error } = await serviceClient
            .from("users")
            .update({ status })
            .eq("user_id", id)
            .neq("role", "patient")
            .select(STAFF_COLUMNS)
            .maybeSingle();

        if (error) {
            console.error("Staff status update failed:", error.code || "database_error");
            return res.status(500).json({ success: false, message: "Unable to update staff status." });
        }
        if (!data) {
            return res.status(404).json({ success: false, message: "Staff member not found." });
        }

        if (status === "active" && normalizeRole(data.role) === "doctor") {
            await ensureDoctorProfileForUser(serviceClient, data.user_id, data.department_id ?? null);
        }

        await recordAuditLog({
            req,
            action: "STAFF_STATUS_CHANGED",
            resource: "users",
            resourceId: id,
            metadata: { status }
        });

        return res.status(200).json({ success: true, message: `Staff member ${status === "active" ? "activated" : "deactivated"}.`, data });
    } catch (error) {
        console.error("Staff status error:", error.code || "configuration_or_service_error");
        return res.status(500).json({ success: false, message: "Staff status update is temporarily unavailable." });
    }
};

const inviteStaff = async (req, res) => {
    const body = requireBodyObject(req, res);
    if (!body) return;

    const { full_name: fullName, email, phone = null, role, department_id: departmentId } = body;
    if (typeof fullName !== "string" || fullName.trim().length < 2) {
        return res.status(400).json({ success: false, message: "A valid staff name is required." });
    }
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        return res.status(400).json({ success: false, message: "A valid staff email is required." });
    }
    const normalizedPhone = typeof phone === "string" && phone.trim() === "" ? null : phone;
    const formattedPhone = normalizedPhone === null ? null : formatPhoneForStorage(normalizedPhone);
    if (normalizedPhone !== null && (typeof normalizedPhone !== "string" || !formattedPhone)) {
        return res.status(400).json({ success: false, message: "Enter a valid phone number." });
    }
    const normalizedRole = typeof role === "string" ? normalizeRole(role) : "";
    if (!normalizedRole || !STAFF_ROLES.includes(normalizedRole)) {
        return res.status(400).json({ success: false, message: "Select a supported staff role." });
    }
    if (departmentId !== undefined && departmentId !== null && (!Number.isInteger(Number(departmentId)) || Number(departmentId) < 1)) {
        return res.status(400).json({ success: false, message: "Invalid department identifier." });
    }

    let serviceClient;
    let authUserId = null;
    let cleanupAttempted = false;
    try {
        serviceClient = createServiceClient();
        const { data: invitation, error: inviteError } = await serviceClient.auth.admin.inviteUserByEmail(email.trim().toLowerCase());
        if (inviteError || !invitation?.user?.id) {
            const duplicate = inviteError?.code === "email_exists" || inviteError?.status === 422;
            if (!duplicate) console.error("Staff invitation failed:", inviteError?.code || "auth_error");
            return res.status(duplicate ? 409 : 502).json({
                success: false,
                message: duplicate ? "An account with this email already exists." : "Staff invitation could not be sent."
            });
        }

        authUserId = invitation.user.id;
        const cleanEmail = email.trim().toLowerCase();
        const insertPayload = {
            auth_user_id: authUserId,
            full_name: fullName.trim(),
            email: cleanEmail,
            phone: formattedPhone,
            role: normalizedRole,
            status: "active"
        };
        if (departmentId !== undefined && departmentId !== null) {
            insertPayload.department_id = Number(departmentId);
        }

        let { error: profileError } = await serviceClient
            .from("users")
            .insert(insertPayload);

        if (profileError?.code === "23505") {
            const { data: existingProfile, error: lookupErr } = await serviceClient
                .from("users")
                .select("user_id, auth_user_id")
                .eq("email", cleanEmail)
                .maybeSingle();

            if (!lookupErr && existingProfile?.auth_user_id === authUserId) {
                const { auth_user_id: _ignoredAuthId, email: _ignoredEmail, ...reconcileFields } = insertPayload;
                const { error: syncError } = await serviceClient
                    .from("users")
                    .update(reconcileFields)
                    .eq("user_id", existingProfile.user_id)
                    .eq("auth_user_id", authUserId);
                profileError = syncError || null;
            }
        }

        if (profileError) {
            console.error("Staff profile creation failed:", profileError.code || "database_error");
            cleanupAttempted = true;
            const { error: profileCleanupError } = await serviceClient
                .from("users")
                .delete()
                .eq("auth_user_id", authUserId);
            const { error: authCleanupError } = await serviceClient.auth.admin.deleteUser(authUserId);
            if (profileCleanupError || authCleanupError) {
                console.error("Staff invitation cleanup was incomplete.");
            }
            return res.status(500).json({ success: false, message: "Staff account could not be created. The invitation was revoked where possible." });
        }

        if (normalizedRole === "doctor") {
            const docUserRes = serviceClient.from("users")?.select?.("user_id")?.eq?.("auth_user_id", authUserId);
            if (docUserRes && typeof docUserRes.maybeSingle === "function") {
                const { data: docUser } = await docUserRes.maybeSingle();
                if (docUser?.user_id) {
                    await ensureDoctorProfileForUser(serviceClient, docUser.user_id, insertPayload.department_id ?? null);
                }
            }
        }

        await recordAuditLog({
            req,
            action: "STAFF_INVITED",
            resource: "users",
            resourceId: authUserId,
            metadata: { role: normalizedRole, ...(insertPayload.department_id ? { department_id: insertPayload.department_id } : {}) }
        });

        return res.status(201).json({
            success: true,
            message: "Staff invitation sent. The account can sign in after accepting the invitation.",
            data: { full_name: fullName.trim(), email: email.trim().toLowerCase(), role: normalizedRole, status: "active" }
        });
    } catch (error) {
        console.error("Staff onboarding failed:", error.code || "configuration_or_service_error");
        if (serviceClient && authUserId && !cleanupAttempted) {
            try {
                cleanupAttempted = true;
                await serviceClient.from("users").delete().eq("auth_user_id", authUserId);
                await serviceClient.auth.admin.deleteUser(authUserId);
            } catch (cleanupError) {
                console.error("Staff invitation cleanup was incomplete.");
            }
        }
        return res.status(500).json({ success: false, message: "Staff onboarding is temporarily unavailable." });
    }
};

const listPendingRegistrations = async (req, res) => {
    const query = { ...(req.query || {}), status: "pending" };
    return listStaff({ ...req, query }, res);
};

const processRegistrationDecision = async (req, res, explicitDecision = null) => {
    try {
        if (!req.auth?.profile || normalizeRole(req.auth.role) !== "administrator") {
            return res.status(403).json({
                success: false,
                message: "Only administrators can review registration requests."
            });
        }

        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: "Invalid staff identifier." });
        }

        if (req.auth?.profile?.user_id && String(req.auth.profile.user_id) === String(id)) {
            return res.status(403).json({
                success: false,
                message: "You cannot approve or reject your own registration."
            });
        }

        const rawBody = req.body === undefined ? {} : requireBodyObject(req, res);
        if (!rawBody) return;

        const rawDecision = explicitDecision ?? rawBody.decision ?? rawBody.status;
        const normalizedDecision = String(rawDecision || "").trim().toLowerCase();

        let nextStatus = null;
        let auditAction = null;
        if (["approve", "approved", "active"].includes(normalizedDecision)) {
            nextStatus = "active";
            auditAction = "REGISTRATION_APPROVED";
        } else if (["reject", "rejected"].includes(normalizedDecision)) {
            nextStatus = "rejected";
            auditAction = "REGISTRATION_REJECTED";
        } else {
            return res.status(400).json({
                success: false,
                message: "Approval decision must be approve or reject."
            });
        }

        const departmentId = rawBody.department_id;
        if (departmentId !== undefined && departmentId !== null && String(departmentId).trim() !== "") {
            if (!Number.isInteger(Number(departmentId)) || Number(departmentId) < 1) {
                return res.status(400).json({ success: false, message: "Invalid department identifier." });
            }
        }

        const reason = typeof rawBody.reason === "string" ? rawBody.reason.trim().slice(0, 500) : null;

        const serviceClient = createServiceClient();
        const { data: existing, error: lookupError } = await serviceClient
            .from("users")
            .select(STAFF_COLUMNS)
            .eq("user_id", id)
            .neq("role", "patient")
            .maybeSingle();

        if (lookupError) {
            console.error("Registration lookup failed:", lookupError.code || "database_error");
            return res.status(500).json({ success: false, message: "Unable to load registration request." });
        }
        if (!existing) {
            return res.status(404).json({ success: false, message: "Registration request not found." });
        }

        const currentStatus = String(existing.status || "").trim().toLowerCase();
        if (currentStatus !== "pending") {
            return res.status(409).json({
                success: false,
                message: "Only pending registration requests can be reviewed."
            });
        }

        const reviewedAt = new Date().toISOString();
        let resolvedDepartmentId =
            nextStatus === "active" && departmentId !== undefined && departmentId !== null && String(departmentId).trim() !== ""
                ? Number(departmentId)
                : existing.department_id ?? null;

        if (
            nextStatus === "active" &&
            resolvedDepartmentId == null &&
            existing.auth_user_id &&
            typeof serviceClient.auth?.admin?.getUserById === "function"
        ) {
            try {
                const authRes = await serviceClient.auth.admin.getUserById(existing.auth_user_id);
                const metaDept = authRes?.data?.user?.user_metadata?.department_id;
                if (metaDept != null && Number.isInteger(Number(metaDept)) && Number(metaDept) >= 1) {
                    resolvedDepartmentId = Number(metaDept);
                }
            } catch {
                // Ignore optional metadata fallback failure.
            }
        }

        const baseUpdates = { status: nextStatus };
        if (nextStatus === "active" && resolvedDepartmentId !== null) {
            baseUpdates.department_id = resolvedDepartmentId;
        }

        const extendedUpdates = nextStatus === "active"
            ? { ...baseUpdates, approved_by: req.auth.profile.user_id, approved_at: reviewedAt }
            : { ...baseUpdates, rejected_by: req.auth.profile.user_id, rejected_at: reviewedAt, ...(reason ? { rejection_reason: reason } : {}) };

        let { data, error } = await serviceClient
            .from("users")
            .update(extendedUpdates)
            .eq("user_id", id)
            .neq("role", "patient")
            .select(STAFF_COLUMNS)
            .maybeSingle();

        if (error && (error.code === "42703" || error.code === "PGRST204")) {
            ({ data, error } = await serviceClient
                .from("users")
                .update(baseUpdates)
                .eq("user_id", id)
                .neq("role", "patient")
                .select(STAFF_COLUMNS)
                .maybeSingle());
        }

        if (error) {
            console.error("Registration decision update failed:", error.code || "database_error");
            return res.status(500).json({ success: false, message: "Unable to update registration status." });
        }
        if (!data) {
            return res.status(404).json({ success: false, message: "Registration request not found." });
        }

        if (nextStatus === "active" && normalizeRole(existing.role) === "doctor") {
            await ensureDoctorProfileForUser(serviceClient, id, resolvedDepartmentId);
        }

        await recordAuditLog({
            req,
            action: auditAction,
            resource: "users",
            resourceId: id,
            metadata: {
                previous_status: currentStatus,
                new_status: nextStatus,
                target_role: normalizeRole(existing.role),
                reviewed_by: req.auth.profile.user_id,
                reviewed_at: reviewedAt,
                ...(reason ? { reason } : {})
            }
        });

        try {
            require("./appointmentController").invalidatePublicBookingCache?.();
        } catch {
            // Optional cache invalidation must not block staff review responses.
        }

        const roleText = normalizeRole(data.role).replaceAll("_", " ");
        await emitNotification({
            userId: data.user_id,
            title: nextStatus === "active" ? "Registration Approved" : "Registration Rejected",
            message: nextStatus === "active"
                ? `Your CurePulse ${roleText} registration (#STF-${data.user_id}) has been approved. You can now log in.`
                : (reason
                    ? `Your CurePulse ${roleText} registration (#STF-${data.user_id}) was rejected: ${reason}`
                    : `Your CurePulse ${roleText} registration (#STF-${data.user_id}) was rejected. Contact the administrator for details.`),
            type: "general"
        });

        return res.status(200).json({
            success: true,
            message: nextStatus === "active"
                ? "Registration request approved. The user can now log in."
                : "Registration request rejected.",
            approvalStatus: nextStatus === "active" ? "approved" : "rejected",
            data: {
                ...data,
                role: normalizeRole(data.role)
            }
        });
    } catch (error) {
        console.error("Registration decision error:", error.code || "configuration_or_service_error");
        return res.status(500).json({ success: false, message: "Registration review is temporarily unavailable." });
    }
};

const approveRegistration = (req, res) => processRegistrationDecision(req, res, "approve");
const rejectRegistration = (req, res) => processRegistrationDecision(req, res, "reject");
const reviewRegistration = (req, res) => processRegistrationDecision(req, res, null);

module.exports = {
    STAFF_ROLES,
    STAFF_STATUSES,
    inviteStaff,
    listStaff,
    listPendingRegistrations,
    getStaff,
    updateStaff,
    setStaffStatus,
    approveRegistration,
    rejectRegistration,
    reviewRegistration
};
