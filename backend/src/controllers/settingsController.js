const { isEditableSettingKey } = require("../config/settingsAllowlist");
const { recordAuditLog } = require("../services/auditLogService");
const { requireBodyObject } = require("../utils/validation");

const isValidKey = (key) =>
    typeof key === "string" &&
    /^[a-z][a-z0-9_]{1,99}$/.test(key);

const isValidValue = (value) =>
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);

const handleError = (res, error) => {
    console.error("Settings API error:", error);

    if (error.code === "23505") {
        return res.status(409).json({
            success: false,
            message: "A setting with this key already exists."
        });
    }

    return res.status(error.status || 500).json({
        success: false,
        message: error.status
            ? error.message
            : "Settings operation failed."
    });
};

const validateKey = (key) => {
    if (!isValidKey(key)) {
        throw Object.assign(
            new Error("Invalid setting key. Use lowercase letters, numbers and underscores."),
            { status: 400 }
        );
    }
};

// Only allowlisted, non-sensitive keys may be modified. This prevents the API
// from creating, changing or deleting arbitrary (potentially sensitive)
// configuration entries.
const assertEditableKey = (key) => {
    if (!isEditableSettingKey(key)) {
        throw Object.assign(
            new Error("Unsupported setting key. This setting cannot be modified."),
            { status: 400 }
        );
    }
};

// API 63: GET all settings
exports.getAllSettings = async (req, res) => {
    try {
        const { data, error } = await req.supabase
            .from("hospital_settings")
            .select("*")
            .order("setting_key", { ascending: true });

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

// API 64: GET setting by key
exports.getSettingByKey = async (req, res) => {
    try {
        const { key } = req.params;
        validateKey(key);

        const { data, error } = await req.supabase
            .from("hospital_settings")
            .select("*")
            .eq("setting_key", key)
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Setting not found."
            });
        }

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 65: CREATE setting
exports.createSetting = async (req, res) => {
    try {
        const body = requireBodyObject(req, res);
        if (!body) return;

        const { setting_key, setting_value, description = null } = body;

        validateKey(setting_key);
        assertEditableKey(setting_key);

        if (!isValidValue(setting_value)) {
            return res.status(400).json({
                success: false,
                message: "setting_value must be a JSON object."
            });
        }

        if (
            description !== null &&
            typeof description !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Description must be a string or null."
            });
        }

        const { data, error } = await req.supabase
            .from("hospital_settings")
            .insert({
                setting_key,
                setting_value,
                description
            })
            .select()
            .single();

        if (error) throw error;

        await recordAuditLog({
            req,
            action: "SETTING_CREATED",
            resource: "hospital_settings",
            metadata: { setting_key }
        });

        return res.status(201).json({
            success: true,
            message: "Setting created successfully.",
            data
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 66: UPDATE setting
exports.updateSetting = async (req, res) => {
    try {
        const { key } = req.params;
        validateKey(key);
        assertEditableKey(key);

        const body = requireBodyObject(req, res);
        if (!body) return;

        const updates = {};

        if (Object.prototype.hasOwnProperty.call(body, "setting_value")) {
            if (!isValidValue(body.setting_value)) {
                return res.status(400).json({
                    success: false,
                    message: "setting_value must be a JSON object."
                });
            }

            updates.setting_value = body.setting_value;
        }

        if (Object.prototype.hasOwnProperty.call(body, "description")) {
            if (
                body.description !== null &&
                typeof body.description !== "string"
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Description must be a string or null."
                });
            }

            updates.description = body.description;
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                success: false,
                message: "Provide setting_value or description to update."
            });
        }

        const { data, error } = await req.supabase
            .from("hospital_settings")
            .update(updates)
            .eq("setting_key", key)
            .select()
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Setting not found."
            });
        }

        await recordAuditLog({
            req,
            action: "SETTING_UPDATED",
            resource: "hospital_settings",
            metadata: { setting_key: key }
        });

        return res.status(200).json({
            success: true,
            message: "Setting updated successfully.",
            data
        });
    } catch (error) {
        return handleError(res, error);
    }
};

// API 67: DELETE setting
exports.deleteSetting = async (req, res) => {
    try {
        const { key } = req.params;
        validateKey(key);
        assertEditableKey(key);

        const { data, error } = await req.supabase
            .from("hospital_settings")
            .delete()
            .eq("setting_key", key)
            .select()
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            return res.status(404).json({
                success: false,
                message: "Setting not found."
            });
        }

        await recordAuditLog({
            req,
            action: "SETTING_DELETED",
            resource: "hospital_settings",
            metadata: { setting_key: key }
        });

        return res.status(200).json({
            success: true,
            message: "Setting deleted successfully.",
            data
        });
    } catch (error) {
        return handleError(res, error);
    }
};