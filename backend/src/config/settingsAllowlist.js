// Explicit allowlist of hospital settings that may be created, updated or
// deleted through the admin settings API and UI. Only non-sensitive,
// operational values belong here. Secrets, service-role credentials and
// internal configuration must never be added to this list.
const EDITABLE_SETTING_KEYS = Object.freeze([
    "hospital_name",
    "hospital_email",
    "hospital_phone",
    "hospital_address",
    "currency",
    "timezone",
    "appointment_slot_minutes",
    "appointment_booking_horizon_days",
    "appointment_working_hours",
    "support_email"
]);

const isEditableSettingKey = (key) =>
    typeof key === "string" && EDITABLE_SETTING_KEYS.includes(key);

module.exports = {
    EDITABLE_SETTING_KEYS,
    isEditableSettingKey
};