
const crypto = require("crypto");
const { supabase } = require("../config/supabase");
const { createClient } = require("@supabase/supabase-js");
const { createSupabaseFetch, isUpstreamTimeoutError } = require("../config/supabaseTimeoutFetch");
const {
    STAFF_REGISTRATION_ROLES,
    isKnownRole,
    isAdminRole,
    isAccountActive,
    normalizeRole
} = require("../middleware/roles");
const { recordAuditLog } = require("../services/auditLogService");
const { emitRoleNotifications } = require("./notificationController");
const {
    createCaptchaChallenge,
    extractCaptchaFields,
    getClientIp,
    verifyCaptchaChallenge
} = require("../services/captchaService");
const {
    isPlainObject,
    requireBodyObject,
    isValidId,
    normalizeIndianMobile,
    formatPhoneForStorage
} = require("../utils/validation");

const getCorrelationId = (req) => {
    const header = req?.headers?.["x-request-id"];
    if (typeof header === "string" && header.trim()) {
        return header.trim().slice(0, 64);
    }
    return typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `req-${Date.now()}`;
};

const logAuthDiagnostic = ({ correlationId, operation, error, status = null }) => {
    if (!error) return;
    console.error("[AuthDiagnostic]", JSON.stringify({
        correlationId: correlationId || null,
        operation,
        status: status ?? error.status ?? null,
        code: error.code || null,
        message: error.message || "Unknown authentication error",
        details: error.details || null,
        hint: error.hint || null
    }));
};

const classifySignUpError = (error) => {
    const code = String(error?.code || "").trim().toLowerCase();
    const message = String(error?.message || "");
    const status = Number(error?.status) || 0;

    if (
        code === "user_already_exists" ||
        code === "email_exists" ||
        /already (registered|exists)/i.test(message)
    ) {
        return {
            status: 409,
            code: "EMAIL_EXISTS",
            field: "email",
            message: "An account with this email already exists."
        };
    }

    if (
        code === "email_address_invalid" ||
        /invalid.*email|unable to validate email/i.test(message)
    ) {
        return {
            status: 400,
            code: "INVALID_EMAIL",
            field: "email",
            message: "Enter a valid email address."
        };
    }

    if (
        code === "weak_password" ||
        /password.*(weak|short|length|character)/i.test(message)
    ) {
        return {
            status: 400,
            code: "WEAK_PASSWORD",
            field: "password",
            message: "Password does not meet security requirements. Use at least 8 characters with letters and numbers."
        };
    }

    if (
        code === "over_email_send_rate_limit" ||
        code === "over_request_rate_limit" ||
        status === 429 ||
        /rate limit/i.test(message)
    ) {
        return {
            status: 429,
            code: "RATE_LIMITED",
            field: null,
            message: "Too many registration attempts right now. Please wait a minute and try again."
        };
    }

    if (/database error saving new user/i.test(message) || code === "unexpected_failure") {
        return {
            status: 500,
            code: "PROFILE_SYNC_FAILED",
            field: null,
            message: "Unable to initialize your user profile in the database. Please try again."
        };
    }

    if (
        code === "signup_disabled" ||
        code === "email_provider_disabled" ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        /signup.*disabled|smtp|configuration/i.test(message)
    ) {
        return {
            status: 503,
            code: "AUTH_UNAVAILABLE",
            field: null,
            message: "Account registration service is temporarily unavailable. Check Supabase Auth configuration."
        };
    }

    return {
        status: 400,
        code: "SIGNUP_REJECTED",
        field: null,
        message: "Unable to create an account with the provided details."
    };
};

const createServiceClient = () => {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
        throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured.");
    }

    return createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY,
        {
            global: {
                fetch: createSupabaseFetch()
            },
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false
            }
        }
    );
};

const createTokenClient = (accessToken) => {
    return createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_PUBLISHABLE_KEY,
        {
            global: {
                fetch: createSupabaseFetch(),
                headers: {
                    Authorization: `Bearer ${accessToken}`
                }
            },
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false
            }
        }
    );
};

const getProfileByAuthId = async (client, authUserId) => {
    return await client
        .from("users")
        .select(`
            user_id,
            full_name,
            email,
            phone,
            role,
            status,
            created_at,
            auth_user_id
        `)
        .eq("auth_user_id", authUserId)
        .maybeSingle();
};

const cleanupRegistration = async (
    serviceClient,
    authUserId,
    knownUserId = null
) => {
    let cleanupFailed = false;
    let profiles = knownUserId === null
        ? []
        : [{ user_id: knownUserId }];

    if (knownUserId === null) {
        try {
            const { data, error } = await serviceClient
                .from("users")
                .select("user_id")
                .eq("auth_user_id", authUserId);

            if (error) {
                console.error("Registration profile lookup cleanup error:", error.message);

                const { error: deleteError } = await serviceClient
                    .from("users")
                    .delete()
                    .eq("auth_user_id", authUserId);

                if (deleteError) {
                    cleanupFailed = true;
                    console.error("Application profile fallback cleanup error:", deleteError.message);
                }
            } else {
                profiles = data || [];
            }
        } catch (error) {
            console.error("Registration profile lookup cleanup error:", error.message);

            try {
                const { error: deleteError } = await serviceClient
                    .from("users")
                    .delete()
                    .eq("auth_user_id", authUserId);

                if (deleteError) {
                    cleanupFailed = true;
                    console.error("Application profile fallback cleanup error:", deleteError.message);
                }
            } catch (deleteError) {
                cleanupFailed = true;
                console.error("Application profile fallback cleanup error:", deleteError.message);
            }
        }
    }

    for (const profile of profiles) {
        try {
            const { error } = await serviceClient
                .from("patients")
                .delete()
                .eq("user_id", profile.user_id);

            if (error) {
                cleanupFailed = true;
                console.error("Patient profile cleanup error:", error.message);
            }
        } catch (error) {
            cleanupFailed = true;
            console.error("Patient profile cleanup error:", error.message);
        }

        try {
            const { error } = await serviceClient
                .from("users")
                .delete()
                .eq("user_id", profile.user_id);

            if (error) {
                cleanupFailed = true;
                console.error("Application profile cleanup error:", error.message);
            }
        } catch (error) {
            cleanupFailed = true;
            console.error("Application profile cleanup error:", error.message);
        }
    }

    try {
        const { error } =
            await serviceClient.auth.admin.deleteUser(authUserId);

        if (error) {
            cleanupFailed = true;
            console.error("Auth-user cleanup error:", error.message);
        }
    } catch (error) {
        cleanupFailed = true;
        console.error("Auth-user cleanup error:", error.message);
    }

    return !cleanupFailed;
};

const timingSafeEqualText = (left, right) => {
    const a = String(left || "");
    const b = String(right || "");
    if (!a || !b || Buffer.byteLength(a) !== Buffer.byteLength(b)) {
        return false;
    }
    const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
    const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
    return crypto.timingSafeEqual(digestA, digestB);
};

const verifyAdminProvisioningAuthorization = async (req, body) => {
    const authorization = req?.headers?.authorization;
    if (typeof authorization === "string" && authorization.startsWith("Bearer ")) {
        const token = authorization.substring(7).trim();
        if (token) {
            try {
                const { data, error } = await supabase.auth.getUser(token);
                if (!error && data?.user?.id) {
                    const tokenClient = createTokenClient(token);
                    const { data: profile, error: profileError } = await tokenClient
                        .from("users")
                        .select("user_id, auth_user_id, role, status")
                        .eq("auth_user_id", data.user.id)
                        .maybeSingle();

                    if (
                        !profileError &&
                        profile &&
                        !Array.isArray(profile) &&
                        profile.auth_user_id === data.user.id &&
                        isAccountActive(profile.status) &&
                        isAdminRole(profile.role)
                    ) {
                        return { authorized: true, method: "administrator_session", actorUserId: profile.user_id };
                    }
                }
            } catch {
                // Fall through to provisioning key check cleanly.
            }
        }
    }

    const configuredKey = typeof process.env.ADMIN_REGISTRATION_KEY === "string"
        ? process.env.ADMIN_REGISTRATION_KEY.trim()
        : "";
    const providedKey = typeof body?.admin_registration_key === "string"
        ? body.admin_registration_key.trim()
        : typeof req?.headers?.["x-admin-provisioning-key"] === "string"
            ? req.headers["x-admin-provisioning-key"].trim()
            : "";

    if (configuredKey.length >= 16 && timingSafeEqualText(configuredKey, providedKey)) {
        return { authorized: true, method: "provisioning_key", actorUserId: null };
    }

    return { authorized: false, method: null, actorUserId: null };
};

const enforceCaptcha = async (req, res, body, email = null) => {
    const { captchaId, captchaAnswer } = extractCaptchaFields(body);
    const captchaResult = verifyCaptchaChallenge({ captchaId, captchaAnswer });

    if (!captchaResult.ok) {
        await recordAuditLog({
            req,
            action: "AUTH_CAPTCHA_FAILED",
            resource: "auth",
            metadata: {
                code: captchaResult.code,
                email: typeof email === "string" ? email.trim().toLowerCase() : null
            }
        });
        res.status(captchaResult.statusCode).json({
            success: false,
            code: captchaResult.code,
            message: captchaResult.message
        });
        return false;
    }

    return true;
};

// 1. REGISTER
const register = async (req, res) => {
    const correlationId = getCorrelationId(req);
    let serviceClient;
    let authUserId;
    let appUserId = null;
    let registrationComplete = false;
    let cleanupAttempted = false;
    let linkedExistingGuest = false;
    let triggeredProfileSync = false;

    const cleanupOnce = async (knownUserId = appUserId) => {
        if (!serviceClient || !authUserId) return true;
        if (cleanupAttempted) return false;
        cleanupAttempted = true;
        if (linkedExistingGuest) {
            try {
                if (knownUserId) {
                    await serviceClient
                        .from("users")
                        .update({ auth_user_id: null })
                        .eq("user_id", knownUserId)
                        .eq("auth_user_id", authUserId);
                }
                await serviceClient.auth.admin.deleteUser(authUserId);
                return true;
            } catch (error) {
                console.error("Guest-link cleanup failed.");
                return false;
            }
        }
        try {
            return await cleanupRegistration(serviceClient, authUserId, knownUserId);
        } catch (error) {
            console.error("Registration cleanup failed.");
            return false;
        }
    };

    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const {
            name,
            email,
            password,
            phone,
            role: rawRole,
            department_id: rawDepartmentId,
            department_name: rawDepartmentName,
            new_department: rawNewDepartment
        } = body;

        if (
            (rawDepartmentName !== undefined && rawDepartmentName !== null && String(rawDepartmentName).trim() !== "") ||
            (rawNewDepartment !== undefined && rawNewDepartment !== null && String(rawNewDepartment).trim() !== "")
        ) {
            return res.status(400).json({
                success: false,
                message: "Select an existing department from the hospital directory."
            });
        }

        if (rawRole !== undefined && rawRole !== null && (typeof rawRole !== "string" || (rawRole.trim() && !isKnownRole(rawRole)))) {
            return res.status(400).json({
                success: false,
                message: "Select a supported account role."
            });
        }

        const requestedRole = typeof rawRole === "string" && rawRole.trim()
            ? normalizeRole(rawRole)
            : "patient";

        if (!isKnownRole(requestedRole)) {
            return res.status(400).json({
                success: false,
                message: "Select a supported account role."
            });
        }

        const hasDepartmentInput =
            rawDepartmentId !== undefined &&
            rawDepartmentId !== null &&
            String(rawDepartmentId).trim() !== "";

        if (requestedRole === "doctor" && !hasDepartmentInput) {
            return res.status(400).json({
                success: false,
                message: "Please select a department for doctor registration."
            });
        }

        let validatedDepartmentId = null;
        if (hasDepartmentInput) {
            if (!isValidId(rawDepartmentId)) {
                return res.status(400).json({
                    success: false,
                    message: "Select a valid hospital department."
                });
            }
            validatedDepartmentId = Number(rawDepartmentId);
        }

        let adminAuth = { authorized: false, method: null, actorUserId: null };
        if (requestedRole === "administrator") {
            adminAuth = await verifyAdminProvisioningAuthorization(req, body);
            if (!adminAuth.authorized) {
                await recordAuditLog({
                    req,
                    action: "ADMIN_REGISTRATION_DENIED",
                    resource: "auth",
                    metadata: {
                        email: typeof email === "string" ? email.trim().toLowerCase() : null
                    }
                });
                return res.status(403).json({
                    success: false,
                    message: "Administrator registration requires authorization from an active administrator or a valid provisioning key."
                });
            }
        }

        if (
            typeof name !== "string" ||
            typeof email !== "string" ||
            typeof password !== "string" ||
            !name.trim() ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: "Name, email and password are required."
            });
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email address."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Password must contain at least 8 characters."
            });
        }

        const normalizedPhone = typeof phone === "string" && phone.trim() === ""
            ? null
            : phone;

        const storedPhone = formatPhoneForStorage(normalizedPhone);
        if (
            normalizedPhone !== undefined &&
            normalizedPhone !== null &&
            (typeof normalizedPhone !== "string" || !storedPhone)
        ) {
            return res.status(400).json({
                success: false,
                field: "phone",
                message: "Enter a valid 10-digit mobile number."
            });
        }

        if (!(req.__skipAdminProvisioningCaptcha && adminAuth.authorized)) {
            const captchaOk = await enforceCaptcha(req, res, body, email);
            if (!captchaOk) return;
        }

        const isStaffPendingRole = STAFF_REGISTRATION_ROLES.includes(requestedRole);
        const assignedStatus = isStaffPendingRole ? "pending" : "active";
        const cleanEmail = email.trim().toLowerCase();

        serviceClient = createServiceClient();

        if (validatedDepartmentId !== null) {
            const { data: deptRow, error: deptLookupError } = await serviceClient
                .from("departments")
                .select("department_id, department_name, status")
                .eq("department_id", validatedDepartmentId)
                .maybeSingle();

            if (deptLookupError) {
                logAuthDiagnostic({
                    correlationId,
                    operation: "departments.verify",
                    error: deptLookupError,
                    status: 503
                });
                return res.status(503).json({
                    success: false,
                    code: "DEPARTMENT_VERIFICATION_FAILED",
                    correlationId,
                    message: "Unable to verify department right now. Please try again."
                });
            }

            const deptStatus = String(deptRow?.status || "").trim().toLowerCase();
            if (!deptRow || (deptStatus && deptStatus !== "active")) {
                return res.status(400).json({
                    success: false,
                    field: "department_id",
                    code: "INVALID_DEPARTMENT",
                    message: "Selected department was not found or is currently inactive."
                });
            }
        }

        const { data, error } = await supabase.auth.signUp({
            email: cleanEmail,
            password,
            options: {
                data: {
                    full_name: name.trim(),
                    phone: storedPhone,
                    role: requestedRole,
                    ...(validatedDepartmentId !== null ? { department_id: validatedDepartmentId } : {})
                }
            }
        });

        if (error) {
            const mapped = classifySignUpError(error);
            logAuthDiagnostic({
                correlationId,
                operation: "supabase.auth.signUp",
                error,
                status: mapped.status
            });

            return res.status(mapped.status).json({
                success: false,
                code: mapped.code,
                ...(mapped.field ? { field: mapped.field } : {}),
                correlationId,
                message: mapped.message
            });
        }

        if (!data?.user) {
            logAuthDiagnostic({
                correlationId,
                operation: "supabase.auth.signUp.emptyUser",
                error: new Error("signUp returned success without a user object"),
                status: 500
            });
            return res.status(500).json({
                success: false,
                code: "AUTH_USER_MISSING",
                correlationId,
                message: "Registration did not create an authentication account."
            });
        }

        // When email confirmation is enabled, Supabase Auth can return an
        // obfuscated user object with an empty `identities` array instead of an
        // error for already-registered emails. Never clean up or delete an
        // existing user's Auth record in that path.
        if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
            return res.status(409).json({
                success: false,
                field: "email",
                code: "EMAIL_EXISTS",
                message: "An account with this email already exists."
            });
        }

        authUserId = data.user.id;

        let profile = null;
        let profileError = null;
        const syncFields = {
            full_name: name.trim(),
            phone: storedPhone,
            role: requestedRole,
            status: assignedStatus,
            ...(validatedDepartmentId !== null ? { department_id: validatedDepartmentId } : {})
        };
        const userInsertPayload = {
            auth_user_id: data.user.id,
            email: cleanEmail,
            ...syncFields
        };

        ({ data: profile, error: profileError } = await serviceClient
            .from("users")
            .insert(userInsertPayload)
            .select("user_id, auth_user_id")
            .single());

        if (
            profileError &&
            validatedDepartmentId !== null &&
            (profileError.code === "42703" || profileError.code === "PGRST204")
        ) {
            const { department_id: _omittedDeptId, ...legacyInsertPayload } = userInsertPayload;
            ({ data: profile, error: profileError } = await serviceClient
                .from("users")
                .insert(legacyInsertPayload)
                .select("user_id, auth_user_id")
                .single());
        }

        if (profileError?.code === "23505") {
            const { data: existingProfile, error: existingLookupError } = await serviceClient
                .from("users")
                .select("user_id, auth_user_id, role, phone")
                .eq("email", cleanEmail)
                .maybeSingle();

            if (existingLookupError) {
                logAuthDiagnostic({
                    correlationId,
                    operation: "public.users.lookupOnConflict",
                    error: existingLookupError,
                    status: 500
                });
            } else if (existingProfile && existingProfile.auth_user_id === data.user.id) {
                // An auth.users database trigger already inserted this new Auth user's row
                // (defaulting role='patient', status='active'). Reconcile canonical role,
                // approval status, phone, and department_id directly onto that row.
                let { data: syncedProfile, error: syncError } = await serviceClient
                    .from("users")
                    .update(syncFields)
                    .eq("user_id", existingProfile.user_id)
                    .eq("auth_user_id", data.user.id)
                    .select("user_id, auth_user_id")
                    .maybeSingle();

                if (
                    syncError &&
                    validatedDepartmentId !== null &&
                    (syncError.code === "42703" || syncError.code === "PGRST204")
                ) {
                    const { department_id: _omittedDeptId, ...legacySyncFields } = syncFields;
                    ({ data: syncedProfile, error: syncError } = await serviceClient
                        .from("users")
                        .update(legacySyncFields)
                        .eq("user_id", existingProfile.user_id)
                        .eq("auth_user_id", data.user.id)
                        .select("user_id, auth_user_id")
                        .maybeSingle());
                }

                if (!syncError && syncedProfile && syncedProfile.auth_user_id === data.user.id) {
                    profile = syncedProfile;
                    profileError = null;
                    triggeredProfileSync = true;
                } else if (syncError) {
                    profileError = syncError;
                }
            } else if (
                existingProfile &&
                !existingProfile.auth_user_id &&
                normalizeRole(existingProfile.role) === "patient" &&
                requestedRole === "patient"
            ) {
                const existingStoredPhone = formatPhoneForStorage(existingProfile.phone);
                const submittedMob = storedPhone ? normalizeIndianMobile(storedPhone) : null;
                const existingMob = existingStoredPhone ? normalizeIndianMobile(existingStoredPhone) : null;
                if (
                    existingStoredPhone &&
                    storedPhone &&
                    (submittedMob && existingMob
                        ? submittedMob.local10 !== existingMob.local10
                        : existingStoredPhone !== storedPhone)
                ) {
                    await cleanupOnce(null);
                    return res.status(409).json({
                        success: false,
                        field: "phone",
                        code: "PHONE_MISMATCH",
                        correlationId,
                        message: "Mobile number does not match the existing booking record. Enter the mobile number used during booking."
                    });
                }

                const resolvedPhone = storedPhone || existingStoredPhone || null;
                const { data: linkedProfile, error: linkError } = await serviceClient
                    .from("users")
                    .update({
                        auth_user_id: data.user.id,
                        full_name: name.trim(),
                        phone: resolvedPhone,
                        status: "active"
                    })
                    .eq("user_id", existingProfile.user_id)
                    .is("auth_user_id", null)
                    .eq("role", "patient")
                    .select("user_id, auth_user_id")
                    .maybeSingle();

                if (!linkError && linkedProfile && linkedProfile.auth_user_id === data.user.id) {
                    profile = linkedProfile;
                    profileError = null;
                    linkedExistingGuest = true;
                } else if (linkError) {
                    profileError = linkError;
                }
            } else if (existingProfile && existingProfile.auth_user_id && existingProfile.auth_user_id !== data.user.id) {
                // Another Auth user already owns this profile; never modify or delete it.
                return res.status(409).json({
                    success: false,
                    field: "email",
                    code: "EMAIL_EXISTS",
                    correlationId,
                    message: "An account with this email already exists."
                });
            }
        }

        if (profileError || !profile || profile.auth_user_id !== data.user.id) {
            if (profileError) {
                logAuthDiagnostic({
                    correlationId,
                    operation: "public.users.insertOrSync",
                    error: profileError,
                    status: profileError.code === "23505" ? 409 : 500
                });
            }

            const cleanedUp = await cleanupOnce(
                profile?.auth_user_id === data.user.id
                    ? profile.user_id
                    : null
            );

            const duplicateProfile = profileError?.code === "23505";
            const constraintFailure = profileError?.code === "23514";

            return res.status(duplicateProfile ? 409 : 500).json({
                success: false,
                code: duplicateProfile
                    ? "EMAIL_EXISTS"
                    : constraintFailure
                        ? "PROFILE_CONSTRAINT_FAILED"
                        : "PROFILE_SYNC_FAILED",
                correlationId,
                message: duplicateProfile
                    ? "An account with this email already exists."
                    : constraintFailure
                        ? "Account role or status could not be stored by the current database constraint."
                        : cleanedUp
                            ? "Registration could not be completed. Try again."
                            : "Registration could not be completed. Contact support."
            });
        }

        appUserId = profile.user_id;
        let registeredPatientId = null;

        if (requestedRole === "patient") {
            const { data: existingPatient, error: lookupPatientError } = (linkedExistingGuest || triggeredProfileSync)
                ? await serviceClient
                    .from("patients")
                    .select("patient_id, user_id")
                    .eq("user_id", profile.user_id)
                    .maybeSingle()
                : { data: null, error: null };

            if (lookupPatientError) {
                logAuthDiagnostic({
                    correlationId,
                    operation: "public.patients.lookup",
                    error: lookupPatientError,
                    status: 500
                });
                const cleanedUp = await cleanupOnce(appUserId);
                return res.status(500).json({
                    success: false,
                    code: "PATIENT_PROFILE_LOOKUP_FAILED",
                    correlationId,
                    message: cleanedUp
                        ? "Registration could not be completed. Try again."
                        : "Registration could not be completed. Contact support."
                });
            }

            if (existingPatient?.patient_id != null) {
                registeredPatientId = existingPatient.patient_id;
            } else {
                const { data: patient, error: patientError } = await serviceClient
                    .from("patients")
                    .insert({
                        user_id: profile.user_id
                    })
                    .select("patient_id, user_id")
                    .single();

                if (
                    patientError ||
                    !patient ||
                    String(patient.user_id) !== String(profile.user_id)
                ) {
                    if (patientError) {
                        logAuthDiagnostic({
                            correlationId,
                            operation: "public.patients.insert",
                            error: patientError,
                            status: patientError.code === "23505" ? 409 : 500
                        });
                    }
                    const cleanedUp = await cleanupOnce(appUserId);

                    const duplicatePatient = patientError?.code === "23505";

                    return res.status(duplicatePatient ? 409 : 500).json({
                        success: false,
                        code: duplicatePatient ? "PATIENT_PROFILE_EXISTS" : "PATIENT_PROFILE_INSERT_FAILED",
                        correlationId,
                        message: cleanedUp
                            ? "Registration could not be completed. Try again."
                            : "Registration could not be completed. Contact support."
                    });
                }
                registeredPatientId = patient.patient_id ?? null;
            }
        }

        registrationComplete = true;

        if (isStaffPendingRole) {
            await recordAuditLog({
                req,
                userId: profile.user_id,
                actorRole: requestedRole,
                action: "STAFF_REGISTRATION_REQUESTED",
                resource: "users",
                resourceId: profile.user_id,
                metadata: {
                    requested_role: requestedRole,
                    status: "pending",
                    ...(validatedDepartmentId !== null ? { department_id: validatedDepartmentId } : {})
                }
            });

            await emitRoleNotifications({
                roles: ["administrator"],
                title: "New Staff Registration Request",
                message: `${name.trim()} (${requestedRole.replaceAll("_", " ")}, STF-${profile.user_id}) registered and is awaiting administrator approval.`,
                type: "announcement"
            });

            return res.status(201).json({
                success: true,
                message: "Your registration request has been submitted successfully. Your account is awaiting administrator approval. You will be able to log in once your registration is approved.",
                pendingApproval: true,
                approvalStatus: "pending",
                emailConfirmationRequired: !data.session,
                entityId: `STF-${profile.user_id}`,
                user: data.user
                    ? {
                        id: data.user.id,
                        user_id: profile.user_id,
                        entity_id: `STF-${profile.user_id}`,
                        email: data.user.email,
                        role: requestedRole,
                        status: "pending",
                        ...(validatedDepartmentId !== null ? { department_id: validatedDepartmentId } : {})
                    }
                    : null
            });
        }

        if (requestedRole === "administrator") {
            await recordAuditLog({
                req,
                userId: adminAuth.actorUserId ?? profile.user_id,
                actorRole: "administrator",
                action: "ADMIN_PROVISIONED",
                resource: "users",
                resourceId: profile.user_id,
                metadata: { method: adminAuth.method }
            });

            return res.status(201).json({
                success: true,
                message: data.session
                    ? "Administrator account created successfully."
                    : "Administrator account created. Verify your email.",
                pendingApproval: false,
                emailConfirmationRequired: !data.session,
                entityId: `STF-${profile.user_id}`,
                user: data.user
                    ? {
                        id: data.user.id,
                        user_id: profile.user_id,
                        entity_id: `STF-${profile.user_id}`,
                        email: data.user.email,
                        role: "administrator",
                        status: "active"
                    }
                    : null
            });
        }

        await recordAuditLog({
            req,
            userId: profile.user_id,
            actorRole: "patient",
            action: "AUTH_REGISTERED",
            resource: "users",
            resourceId: profile.user_id,
            metadata: {
                email_confirmation_required: !data.session,
                linked_existing_guest: linkedExistingGuest
            }
        });

        const patientEntityId = registeredPatientId != null
            ? `PAT-${registeredPatientId}`
            : `STF-${profile.user_id}`;

        return res.status(201).json({
            success: true,
            message: linkedExistingGuest
                ? (data.session
                    ? "Account created and linked to your existing appointment."
                    : "Account created and linked to your existing appointment. Verify your email.")
                : (data.session
                    ? "Registration successful."
                    : "Registration successful. Verify your email."),
            pendingApproval: false,
            emailConfirmationRequired: !data.session,
            linkedExistingAppointments: linkedExistingGuest,
            entityId: patientEntityId,
            user: data.user
                ? {
                    id: data.user.id,
                    user_id: profile.user_id,
                    ...(registeredPatientId != null ? { patient_id: registeredPatientId } : {}),
                    entity_id: patientEntityId,
                    email: data.user.email,
                    role: "patient",
                    status: "active"
                }
                : null
        });

    } catch (error) {
        console.error("Register error:", error.message);

        if (serviceClient && authUserId && !registrationComplete) {
            const cleanedUp = await cleanupOnce(appUserId);
            if (!cleanedUp) console.error("Registration cleanup was incomplete.");
        }

        return res.status(500).json({
            success: false,
            message: "Registration failed."
        });
    }
};

const registerAdministrator = async (req, res) => {
    const body = requireBodyObject(req, res);
    if (!body) return;
    if (!isPlainObject(body)) return;

    return register(
        {
            ...req,
            __skipAdminProvisioningCaptcha: true,
            body: { ...body, role: "administrator" }
        },
        res
    );
};


// 2. LOGIN
const getCaptcha = (req, res) => {
    const challenge = createCaptchaChallenge({ ip: getClientIp(req) });
    if (typeof res.set === "function") {
        res.set({
            "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
            Pragma: "no-cache",
            Expires: "0",
            "Surrogate-Control": "no-store"
        });
    }
    return res.status(200).json({
        success: true,
        captchaId: challenge.captchaId,
        imageDataUrl: challenge.imageDataUrl,
        expiresInSeconds: challenge.expiresInSeconds
    });
};

const attachRoleEntityIds = async (client, profilePayload, role) => {
    if (!client || typeof client.from !== "function" || !profilePayload?.user_id) {
        return profilePayload;
    }
    try {
        if (role === "patient") {
            const q = client.from("patients")?.select?.("patient_id")?.eq?.("user_id", profilePayload.user_id);
            if (q && typeof q.maybeSingle === "function") {
                const { data, error } = await q.maybeSingle();
                if (!error && data?.patient_id != null) {
                    profilePayload.patient_id = data.patient_id;
                }
            }
        } else if (role === "doctor") {
            const q = client.from("doctors")?.select?.("doctor_id, department_id, specialization")?.eq?.("user_id", profilePayload.user_id);
            if (q && typeof q.maybeSingle === "function") {
                const { data, error } = await q.maybeSingle();
                if (!error && data?.doctor_id != null) {
                    profilePayload.doctor_id = data.doctor_id;
                    if (profilePayload.department_id === undefined && data.department_id !== undefined) {
                        profilePayload.department_id = data.department_id;
                    }
                    if (data.specialization !== undefined) {
                        profilePayload.specialization = data.specialization;
                    }
                }
            }
        }
    } catch {
        // Optional role entity enrichment must never block login or profile fetches.
    }
    return profilePayload;
};

const login = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const { identifier, email, phone, password } = body;
        const rawIdentifier =
            typeof identifier === "string" && identifier.trim()
                ? identifier.trim()
                : typeof email === "string" && email.trim()
                    ? email.trim()
                    : typeof phone === "string"
                        ? phone.trim()
                        : "";

        if (!rawIdentifier || typeof password !== "string" || !password) {
            return res.status(400).json({
                success: false,
                message: "Email or mobile number and password are required."
            });
        }

        const isEmailInput = rawIdentifier.includes("@");
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        const mobileInfo = isEmailInput ? null : normalizeIndianMobile(rawIdentifier);

        if (isEmailInput && !emailRegex.test(rawIdentifier)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email address or 10-digit Indian mobile number."
            });
        }

        if (!isEmailInput && !mobileInfo) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email address or 10-digit Indian mobile number."
            });
        }

        const captchaOk = await enforceCaptcha(req, res, body, rawIdentifier);
        if (!captchaOk) return;

        let loginEmail = isEmailInput ? rawIdentifier.toLowerCase() : null;

        if (!isEmailInput && mobileInfo) {
            let serviceClient;
            try {
                serviceClient = createServiceClient();
            } catch {
                return res.status(503).json({
                    success: false,
                    message: "Mobile login is temporarily unavailable. Use your email address."
                });
            }

            let matchedUsers = [];
            let phoneLookupError = null;
            const queryDirect = serviceClient
                .from("users")
                .select("user_id, auth_user_id, email, phone, role, status");

            if (typeof queryDirect.in === "function") {
                const directRes = await queryDirect.in("phone", mobileInfo.candidates);
                phoneLookupError = directRes.error;
                matchedUsers = Array.isArray(directRes.data) ? directRes.data : [];
            }

            if (!phoneLookupError && matchedUsers.length === 0 && typeof serviceClient.from("users").select("user_id").ilike === "function") {
                const fuzzyRes = await serviceClient
                    .from("users")
                    .select("user_id, auth_user_id, email, phone, role, status")
                    .ilike("phone", `%${mobileInfo.local10.slice(-4)}%`)
                    .limit(20);
                phoneLookupError = fuzzyRes.error;
                matchedUsers = (Array.isArray(fuzzyRes.data) ? fuzzyRes.data : []).filter((row) => {
                    const parsed = normalizeIndianMobile(row.phone || "");
                    return parsed && parsed.local10 === mobileInfo.local10;
                });
            }

            if (phoneLookupError) {
                console.error("Mobile login lookup error:", phoneLookupError.message || phoneLookupError.code);
                return res.status(503).json({
                    success: false,
                    message: "Unable to verify mobile login right now."
                });
            }

            const registeredMatches = matchedUsers.filter((row) => row.email && row.auth_user_id);
            const uniqueEmails = [...new Set(registeredMatches.map((row) => String(row.email).trim().toLowerCase()))];

            if (uniqueEmails.length > 1) {
                return res.status(409).json({
                    success: false,
                    message: "Multiple accounts share this mobile number. Log in with your registered email address."
                });
            }

            if (uniqueEmails.length === 0) {
                await recordAuditLog({
                    req,
                    action: "AUTH_LOGIN_FAILED",
                    resource: "auth",
                    metadata: { phone_last4: mobileInfo.local10.slice(-4) }
                });
                return res.status(401).json({
                    success: false,
                    message: "Invalid credentials or account not verified."
                });
            }

            loginEmail = uniqueEmails[0];
        }

        const { data, error } =
            await supabase.auth.signInWithPassword({
                email: loginEmail,
                password
            });

        if (error || !data.session || !data.user) {
            await recordAuditLog({
                req,
                action: "AUTH_LOGIN_FAILED",
                resource: "auth",
                metadata: isEmailInput
                    ? { email: rawIdentifier.toLowerCase() }
                    : { email: loginEmail, login_method: "mobile" }
            });
            return res.status(401).json({
                success: false,
                message: "Invalid credentials or email not verified."
            });
        }

        const userClient = createTokenClient(
            data.session.access_token
        );

        const { data: profile, error: profileError } =
            await getProfileByAuthId(
                userClient,
                data.user.id
            );

        if (profileError) {
            logAuthDiagnostic({
                correlationId: getCorrelationId(req),
                operation: "login.getProfileByAuthId",
                error: profileError,
                status: 500
            });

            return res.status(500).json({
                success: false,
                message: "Unable to load user profile."
            });
        }

        if (!profile || (profile.auth_user_id && profile.auth_user_id !== data.user.id)) {
            await userClient.auth?.signOut?.().catch(() => {});
            return res.status(403).json({
                success: false,
                message: "Application profile not found."
            });
        }

        const accountStatus = String(profile.status || "").trim().toLowerCase();
        if (accountStatus === "pending") {
            await userClient.auth?.signOut?.().catch(() => {});
            return res.status(403).json({
                success: false,
                message: "Your account is awaiting administrator approval. You will be able to log in once your registration is approved."
            });
        }
        if (accountStatus === "rejected") {
            await userClient.auth?.signOut?.().catch(() => {});
            return res.status(403).json({
                success: false,
                message: "Your registration request was rejected. Contact the administrator for assistance."
            });
        }
        if (!isAccountActive(accountStatus)) {
            await userClient.auth?.signOut?.().catch(() => {});
            return res.status(403).json({
                success: false,
                message: "Your account is inactive."
            });
        }

        const role = normalizeRole(profile.role);

        if (!isKnownRole(role)) {
            await userClient.auth?.signOut?.().catch(() => {});
            return res.status(403).json({
                success: false,
                message: "The account role is not authorized."
            });
        }

        if (role === "department_head" && profile.department_id === undefined) {
            try {
                const { data: deptRow, error: deptError } = await userClient
                    .from("users")
                    .select("department_id")
                    .eq("user_id", profile.user_id)
                    .maybeSingle();
                if (!deptError && deptRow && deptRow.department_id !== undefined) {
                    profile.department_id = deptRow.department_id;
                }
            } catch {
                // Pre-migration schema: users.department_id may not exist yet.
            }
        }

        await recordAuditLog({
            req,
            userId: profile.user_id,
            actorRole: role,
            action: "AUTH_LOGIN_SUCCESS",
            resource: "auth",
            resourceId: profile.user_id
        });

        const mustChangePassword = data.user?.app_metadata?.must_change_password === true;
        const loginUserPayload = await attachRoleEntityIds(userClient, {
            ...profile,
            role,
            ...(mustChangePassword ? { mustChangePassword: true } : {})
        }, role);

        return res.status(200).json({
            success: true,
            message: "Login successful.",
            user: loginUserPayload,
            session: data.session
        });

    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Login failed."
        });
    }
};


// 3. GET PROFILE
const getProfile = async (req, res) => {
    const correlationId = getCorrelationId(req);
    try {
        const { data: profile, error } =
            await getProfileByAuthId(
                req.supabase,
                req.auth.userId
            );

        if (error) {
            logAuthDiagnostic({
                correlationId,
                operation: "getProfile.profileLookup",
                error,
                status: 500
            });
            return res.status(500).json({
                success: false,
                message: "Unable to fetch profile.",
                correlationId
            });
        }

        if (!profile) {
            logAuthDiagnostic({
                correlationId,
                operation: "getProfile.profileMissing",
                error: { message: "No application user row matched req.auth.userId" },
                status: 404
            });
            return res.status(404).json({
                success: false,
                message: "User profile not found.",
                correlationId
            });
        }

        const userPayload = {
            ...profile,
            role: req.auth.role,
            ...(req.user?.app_metadata?.must_change_password === true ? { mustChangePassword: true } : {})
        };

        if (req.auth?.profile?.department_id !== undefined) {
            userPayload.department_id = req.auth.profile.department_id;
        }

        await attachRoleEntityIds(req.supabase, userPayload, req.auth.role);

        return res.status(200).json({
            success: true,
            message: "Profile fetched successfully.",
            user: userPayload
        });

    } catch (error) {
        logAuthDiagnostic({
            correlationId,
            operation: "getProfile.exception",
            error,
            status: 500
        });

        return res.status(500).json({
            success: false,
            message: "Unable to fetch profile.",
            correlationId
        });
    }
};

const updateProfile = async (req, res) => {
    const body = requireBodyObject(req, res);
    if (!body) return;

    const allowed = new Set(["full_name", "phone"]);

    if (Object.keys(body).some((key) => !allowed.has(key))) {
        return res.status(400).json({
            success: false,
            message: "Only name and phone number can be updated here."
        });
    }

    const updates = {};
    if (Object.prototype.hasOwnProperty.call(body, "full_name")) {
        if (typeof body.full_name !== "string" || body.full_name.trim().length < 2) {
            return res.status(400).json({ success: false, message: "Enter a valid name." });
        }
        updates.full_name = body.full_name.trim();
    }
    if (Object.prototype.hasOwnProperty.call(body, "phone")) {
        const normalizedPhone = typeof body.phone === "string" && body.phone.trim() === ""
            ? null
            : body.phone;
        const formattedPhone = normalizedPhone === null ? null : formatPhoneForStorage(normalizedPhone);
        if (normalizedPhone !== null && (typeof normalizedPhone !== "string" || !formattedPhone)) {
            return res.status(400).json({ success: false, message: "Enter a valid phone number." });
        }
        updates.phone = formattedPhone;
    }
    if (Object.keys(updates).length === 0) {
        return res.status(400).json({ success: false, message: "Provide a name or phone number to update." });
    }

    try {
        const { data, error } = await req.supabase
            .from("users")
            .update(updates)
            .eq("auth_user_id", req.auth.userId)
            .select("user_id, full_name, email, phone, role, status, created_at")
            .maybeSingle();

        if (error) {
            console.error("Profile update failed:", error.code || "database_error");
            if (error.code === "42501") {
                return res.status(403).json({ success: false, message: "Profile updates are not enabled by the database policy." });
            }
            return res.status(500).json({ success: false, message: "Unable to update the profile." });
        }
        if (!data) {
            return res.status(404).json({ success: false, message: "User profile not found." });
        }

        return res.status(200).json({ success: true, message: "Profile updated successfully.", user: { ...data, role: req.auth.role } });
    } catch (error) {
        console.error("Profile update error:", error.code || "database_error");
        return res.status(500).json({ success: false, message: "Unable to update the profile." });
    }
};

// Re-authenticate before changing a password; update it through a short-lived
// user session and the publishable client, never the service-role client.
const changePassword = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const { current_password: currentPassword, new_password: newPassword } = body;
        const email = req.user?.email;

        if (typeof currentPassword !== "string" || !currentPassword ||
            typeof newPassword !== "string" || !newPassword) {
            return res.status(400).json({
                success: false,
                message: "Current and new passwords are required."
            });
        }

        if (newPassword.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Password must contain at least 8 characters."
            });
        }

        if (newPassword === currentPassword) {
            return res.status(400).json({
                success: false,
                message: "Choose a password different from your current password."
            });
        }

        if (typeof email !== "string" || !email) {
            return res.status(401).json({
                success: false,
                message: "The authenticated account could not be verified."
            });
        }

        const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
            email,
            password: currentPassword
        });

        if (signInError || !signInData?.session?.access_token || !signInData?.session?.refresh_token) {
            return res.status(401).json({
                success: false,
                message: "Current password is incorrect."
            });
        }

        const passwordClient = createClient(
            process.env.SUPABASE_URL,
            process.env.SUPABASE_PUBLISHABLE_KEY,
            {
                global: {
                    fetch: createSupabaseFetch()
                },
                auth: {
                    persistSession: false,
                    autoRefreshToken: false,
                    detectSessionInUrl: false
                }
            }
        );

        const { data: sessionData, error: sessionError } = await passwordClient.auth.setSession({
            access_token: signInData.session.access_token,
            refresh_token: signInData.session.refresh_token
        });

        if (sessionError || !sessionData?.session) {
            return res.status(502).json({
                success: false,
                message: "Password update could not be initialized. Please retry."
            });
        }

        const { error: updateError } = await passwordClient.auth.updateUser({ password: newPassword });
        if (updateError) {
            console.error("Password change failed:", updateError.code || "auth_error");
            return res.status(400).json({
                success: false,
                message: "The new password was rejected. Check the password requirements and try again."
            });
        }

        if (req.user?.app_metadata?.must_change_password === true) {
            try {
                const serviceClient = createServiceClient();
                await serviceClient.auth?.admin?.updateUserById?.(req.auth?.userId || req.user.id, {
                    app_metadata: {
                        ...(req.user.app_metadata || {}),
                        must_change_password: false
                    }
                });
            } catch (flagErr) {
                console.error("Failed to clear temporary password flag:", flagErr?.message || "auth_admin_error");
            }
        }

        await recordAuditLog({
            req,
            action: "AUTH_PASSWORD_CHANGED",
            resource: "auth",
            resourceId: req.auth?.profile?.user_id ?? null
        });

        return res.status(200).json({
            success: true,
            message: "Password updated successfully."
        });
    } catch (error) {
        console.error("Password change error:", error.code || "auth_error");
        return res.status(500).json({
            success: false,
            message: "Unable to update the password right now."
        });
    }
};


// 4. FORGOT PASSWORD
const forgotPassword = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const { email } = body;

        if (
            typeof email !== "string" ||
            !email.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Valid email address is required."
            });
        }

        // Reject malformed addresses without revealing whether an account
        // exists. A well-formed but unknown email still returns the generic
        // non-enumerating success response below.
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email address."
            });
        }

        const captchaOk = await enforceCaptcha(req, res, body, email);
        if (!captchaOk) return;

        let options = {};
        const configuredRedirect = typeof process.env.PASSWORD_RESET_REDIRECT_URL === "string"
            ? process.env.PASSWORD_RESET_REDIRECT_URL.trim()
            : "";
        if (configuredRedirect) {
            try {
                const parsedRedirect = new URL(configuredRedirect);
                if (parsedRedirect.protocol === "http:" || parsedRedirect.protocol === "https:") {
                    options = { redirectTo: parsedRedirect.toString() };
                } else {
                    console.error("Ignoring PASSWORD_RESET_REDIRECT_URL with unsupported protocol.");
                }
            } catch {
                console.error("Ignoring malformed PASSWORD_RESET_REDIRECT_URL.");
            }
        }

        const { error } =
            await supabase.auth.resetPasswordForEmail(
                email.trim().toLowerCase(),
                options
            );

        if (error) {
            console.error("Password reset error:", error.message);
        }

        return res.status(200).json({
            success: true,
            message: "If an account exists, a password reset email will be sent."
        });

    } catch (error) {
        console.error("Forgot password error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to process your request."
        });
    }
};


// 5. RESET PASSWORD
const resetPassword = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const accessToken = body.accessToken ?? body.access_token;
        const refreshToken = body.refreshToken ?? body.refresh_token;
        const tokenHash = body.tokenHash ?? body.token_hash;
        const recoveryType = typeof body.type === "string" && body.type.trim()
            ? body.type.trim().toLowerCase()
            : "recovery";
        const password = body.password;

        const hasTokenPair =
            typeof accessToken === "string" && Boolean(accessToken.trim()) &&
            typeof refreshToken === "string" && Boolean(refreshToken.trim());
        const hasTokenHash =
            typeof tokenHash === "string" && Boolean(tokenHash.trim());

        if ((!hasTokenPair && !hasTokenHash) || typeof password !== "string") {
            return res.status(400).json({
                success: false,
                message: "Reset session and new password are required."
            });
        }

        if (hasTokenHash && recoveryType !== "recovery") {
            return res.status(400).json({
                success: false,
                message: "Reset session type is invalid."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Password must contain at least 8 characters."
            });
        }

        const captchaOk = await enforceCaptcha(req, res, body);
        if (!captchaOk) return;

        const recoveryClient = createClient(
            process.env.SUPABASE_URL,
            process.env.SUPABASE_PUBLISHABLE_KEY,
            {
                global: {
                    fetch: createSupabaseFetch()
                },
                auth: {
                    persistSession: false,
                    autoRefreshToken: false,
                    detectSessionInUrl: false
                }
            }
        );

        const sessionResult = hasTokenHash
            ? await recoveryClient.auth.verifyOtp({
                token_hash: tokenHash.trim(),
                type: "recovery"
            })
            : await recoveryClient.auth.setSession({
                access_token: accessToken.trim(),
                refresh_token: refreshToken.trim()
            });

        const { data: sessionData, error: sessionError } = sessionResult || {};

        if (sessionError || !sessionData?.session) {
            return res.status(401).json({
                success: false,
                message: "Reset link is invalid or expired."
            });
        }

        const { data, error } =
            await recoveryClient.auth.updateUser({
                password
            });

        if (error) {
            console.error("Reset password update failed:", error.code || "auth_error");
            return res.status(400).json({
                success: false,
                message: "Unable to update password. Ensure it meets security requirements."
            });
        }

        await recordAuditLog({
            req,
            action: "AUTH_PASSWORD_RESET",
            resource: "auth",
            metadata: { auth_user_id: data.user?.id || null }
        });

        return res.status(200).json({
            success: true,
            message: "Password updated successfully.",
            user: {
                id: data.user.id,
                email: data.user.email
            }
        });

    } catch (error) {
        console.error("Reset password error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update password."
        });
    }
};


// 6. LOGOUT
const logout = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const authorization = req.headers.authorization;
        const refreshToken = body.refresh_token ?? body.refreshToken;

        if (
            !authorization ||
            !authorization.startsWith("Bearer ") ||
            typeof refreshToken !== "string" ||
            !refreshToken
        ) {
            return res.status(400).json({
                success: false,
                message: "Access token and refresh token are required."
            });
        }

        const accessToken = authorization.substring(7).trim();
        const client = createTokenClient(accessToken);

        const { data, error: sessionError } =
            await client.auth.setSession({
                access_token: accessToken,
                refresh_token: refreshToken
            });

        if (sessionError || !data.session) {
            return res.status(401).json({
                success: false,
                message: "Invalid session."
            });
        }

        const { error } = await client.auth.signOut();

        if (error) {
            console.error("Logout provider error:", error.code || "auth_error");
            return res.status(400).json({
                success: false,
                message: "Unable to complete logout."
            });
        }

        await recordAuditLog({
            req,
            action: "AUTH_LOGOUT",
            resource: "auth",
            resourceId: req.auth?.profile?.user_id ?? null
        });

        return res.status(200).json({
            success: true,
            message: "Logout successful."
        });

    } catch (error) {
        console.error("Logout error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Logout failed."
        });
    }
};


// 7. REFRESH TOKEN
const refreshToken = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const refresh_token = body.refresh_token ?? body.refreshToken;

        if (
            typeof refresh_token !== "string" ||
            !refresh_token
        ) {
            return res.status(400).json({
                success: false,
                message: "Refresh token is required."
            });
        }

        const { data, error } =
            await supabase.auth.refreshSession({
                refresh_token
            });

        if (error || !data.session || !data.user) {
            if (isUpstreamTimeoutError(error)) {
                return res.status(504).json({
                    success: false,
                    message: "Token refresh timed out while contacting the database. Please try again."
                });
            }
            return res.status(401).json({
                success: false,
                message: "Invalid or expired refresh token."
            });
        }

        const profileClient = createTokenClient(
            data.session.access_token
        );
        const { data: profile, error: profileError } =
            await getProfileByAuthId(profileClient, data.user.id);

        if (profileError) {
            if (isUpstreamTimeoutError(profileError)) {
                return res.status(504).json({
                    success: false,
                    message: "Profile verification timed out while refreshing your session."
                });
            }
            console.error("Refresh profile query error:", profileError.message);

            return res.status(503).json({
                success: false,
                message: "Unable to verify application access."
            });
        }

        const role = normalizeRole(profile?.role);

        if (
            !profile ||
            profile.auth_user_id !== data.user.id ||
            !isAccountActive(profile.status) ||
            !isKnownRole(role)
        ) {
            await profileClient.auth?.signOut?.().catch(() => {});
            return res.status(403).json({
                success: false,
                message: "Application account is inactive or invalid."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Token refreshed successfully.",
            session: data.session
        });

    } catch (error) {
        if (isUpstreamTimeoutError(error)) {
            return res.status(504).json({
                success: false,
                message: "Token refresh timed out. Please try again."
            });
        }
        console.error("Refresh error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Token refresh failed."
        });
    }
};


module.exports = {
    createServiceClient,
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
};
