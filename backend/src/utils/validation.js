const crypto = require("crypto");

const ID_PATTERN = /^[1-9]\d*$/;
const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const INDIAN_MOBILE_PATTERN = /^(?:\+?91|0)?([6-9]\d{9})$/;

const normalizeIndianMobile = (value) => {
    if (typeof value !== "string") return null;
    const compact = value.trim().replace(/[\s()-]+/g, "");
    if (!compact) return null;
    const match = INDIAN_MOBILE_PATTERN.exec(compact);
    if (!match) return null;
    const local10 = match[1];
    const canonical = `+91${local10}`;
    return {
        canonical,
        local10,
        candidates: [canonical, local10, `91${local10}`, `0${local10}`]
    };
};

const E164_MOBILE_PATTERN = /^\+[1-9]\d{9,13}$/;

const formatPhoneForStorage = (value) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const mobile = normalizeIndianMobile(trimmed);
    if (mobile?.canonical && mobile.canonical.length <= 15) {
        return mobile.canonical;
    }
    const compact = trimmed.replace(/[\s()-]+/g, "");
    if (E164_MOBILE_PATTERN.test(compact) && compact.length <= 15) {
        return compact;
    }
    return null;
};

const generateSecureTempPassword = (length = 12) => {
    const safeLength = Math.max(10, Math.min(32, Number(length) || 12));
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lower = "abcdefghjkmnpqrstuvwxyz";
    const digits = "23456789";
    const symbols = "!@#$%&*";
    const all = `${upper}${lower}${digits}${symbols}`;

    const chars = [
        upper[crypto.randomInt(upper.length)],
        lower[crypto.randomInt(lower.length)],
        digits[crypto.randomInt(digits.length)],
        symbols[crypto.randomInt(symbols.length)]
    ];

    while (chars.length < safeLength) {
        chars.push(all[crypto.randomInt(all.length)]);
    }

    for (let i = chars.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }

    return chars.join("");
};

const isPlainObject = (value) => (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
);

const requireBodyObject = (req, res) => {
    if (!isPlainObject(req?.body)) {
        res.status(400).json({
            success: false,
            message: "Request body must be a JSON object."
        });
        return null;
    }

    return req.body;
};

const isValidId = (value) => {
    const normalized = String(value ?? "").trim();
    if (!ID_PATTERN.test(normalized)) {
        return false;
    }
    const numeric = Number(normalized);
    return Number.isSafeInteger(numeric) && numeric > 0;
};

const parseOptionalStrictNumber = (value) => {
    if (value === null || value === undefined || typeof value === "boolean") {
        return null;
    }
    if (typeof value === "string" && value.trim() === "") {
        return null;
    }
    if (Array.isArray(value) || typeof value === "object") {
        return null;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
};

const isValidCalendarDate = (value) => {
    if (typeof value !== "string") {
        return false;
    }
    const trimmed = value.trim();
    if (!CALENDAR_DATE_PATTERN.test(trimmed)) {
        return false;
    }

    const [year, month, day] = trimmed.split("-").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return (
        parsed.getUTCFullYear() === year &&
        parsed.getUTCMonth() + 1 === month &&
        parsed.getUTCDate() === day
    );
};

const escapeLikePattern = (value) =>
    String(value ?? "").replace(/([%_\\])/g, "\\$1");

const mapPostgresErrorStatus = (error, { foreignKeyStatus = 400 } = {}) => {
    const code = String(error?.code || "").trim();
    if (code === "23505") return 409;
    if (code === "23503") return foreignKeyStatus;
    if (["23514", "23502", "22P02", "22007", "22008", "22003"].includes(code)) {
        return 400;
    }
    if (code === "PGRST116") return 404;
    return 500;
};

module.exports = {
    isPlainObject,
    requireBodyObject,
    isValidId,
    parseOptionalStrictNumber,
    isValidCalendarDate,
    escapeLikePattern,
    mapPostgresErrorStatus,
    normalizeIndianMobile,
    formatPhoneForStorage,
    generateSecureTempPassword
};
