const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const CAPTCHA_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CAPTCHA_LENGTH = 6;
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_ACTIVE_CHALLENGES = 10000;
const DEFAULT_STORE_PATH = path.join(os.tmpdir(), "curepulse-captcha-store.json");

const shouldPersistStore = () => {
    if (typeof process.env.CAPTCHA_STORE_PATH === "string" && process.env.CAPTCHA_STORE_PATH.trim()) {
        return true;
    }
    return process.env.NODE_ENV !== "test" && !process.env.NODE_TEST_CONTEXT;
};

const getStoreFilePath = () => {
    const custom = typeof process.env.CAPTCHA_STORE_PATH === "string" ? process.env.CAPTCHA_STORE_PATH.trim() : "";
    return custom || DEFAULT_STORE_PATH;
};

const resolveInitialPepper = () => {
    const configuredSecret = typeof process.env.CAPTCHA_SECRET === "string" && process.env.CAPTCHA_SECRET.trim()
        ? process.env.CAPTCHA_SECRET.trim()
        : (typeof process.env.SUPABASE_SERVICE_ROLE_KEY === "string" ? process.env.SUPABASE_SERVICE_ROLE_KEY.trim() : "");
    if (configuredSecret) {
        return crypto.createHmac("sha256", "curepulse-captcha-pepper-v1").update(configuredSecret).digest("hex");
    }
    return crypto.randomBytes(32).toString("hex");
};

let processPepper = resolveInitialPepper();
const challengeStore = new Map();

function loadPersistedStore() {
    if (!shouldPersistStore()) return;
    const storePath = getStoreFilePath();
    try {
        if (!fs.existsSync(storePath)) return;
        const raw = fs.readFileSync(storePath, "utf8");
        const parsed = JSON.parse(raw);
        if (typeof parsed?.pepper === "string" && /^[a-f0-9]{64}$/i.test(parsed.pepper)) {
            processPepper = parsed.pepper;
        }
        const now = Date.now();
        if (Array.isArray(parsed?.entries)) {
            for (const item of parsed.entries) {
                if (!Array.isArray(item) || item.length !== 2) continue;
                const [id, entry] = item;
                if (
                    typeof id === "string" &&
                    entry &&
                    typeof entry.salt === "string" &&
                    typeof entry.digestHex === "string" &&
                    Number.isFinite(entry.expiresAt) &&
                    entry.expiresAt > now
                ) {
                    challengeStore.set(id, {
                        salt: entry.salt,
                        answerDigest: Buffer.from(entry.digestHex, "hex"),
                        ip: typeof entry.ip === "string" ? entry.ip : null,
                        expiresAt: entry.expiresAt
                    });
                }
            }
        }
    } catch {
        // Ignore corrupted transient store file; new challenges remain valid in memory.
    }
}

function persistStore() {
    if (!shouldPersistStore()) return;
    const storePath = getStoreFilePath();
    try {
        const entries = [];
        for (const [id, entry] of challengeStore.entries()) {
            if (!entry || !Buffer.isBuffer(entry.answerDigest)) continue;
            entries.push([
                id,
                {
                    salt: entry.salt,
                    digestHex: entry.answerDigest.toString("hex"),
                    ip: entry.ip || null,
                    expiresAt: entry.expiresAt
                }
            ]);
        }
        const payload = JSON.stringify({ pepper: processPepper, entries });
        const tmpPath = `${storePath}.${process.pid}.tmp`;
        fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
        fs.renameSync(tmpPath, storePath);
    } catch {
        // Non-fatal: in-memory challenge verification remains active if temp disk is restricted.
    }
}

loadPersistedStore();

function getCaptchaTtlMs() {
    const parsed = Number.parseInt(process.env.CAPTCHA_TTL_SECONDS || "", 10);
    if (Number.isInteger(parsed) && parsed >= 60 && parsed <= 900) {
        return parsed * 1000;
    }
    return DEFAULT_TTL_MS;
}

function getClientIp(req) {
    if (!req) return null;
    if (typeof req.ip === "string" && req.ip.trim()) {
        return req.ip.trim();
    }
    return null;
}

function pruneExpiredChallenges(now = Date.now()) {
    for (const [id, entry] of challengeStore.entries()) {
        if (!entry || entry.expiresAt <= now) {
            challengeStore.delete(id);
        }
    }

    while (challengeStore.size >= MAX_ACTIVE_CHALLENGES) {
        const oldestKey = challengeStore.keys().next().value;
        if (!oldestKey) break;
        challengeStore.delete(oldestKey);
    }
}

function generateCaptchaCode(length = CAPTCHA_LENGTH) {
    let code = "";
    for (let index = 0; index < length; index += 1) {
        code += CAPTCHA_ALPHABET[crypto.randomInt(0, CAPTCHA_ALPHABET.length)];
    }
    return code;
}

function hashAnswer(captchaId, normalizedAnswer, salt) {
    return crypto
        .createHmac("sha256", `${processPepper}:${salt}`)
        .update(`${captchaId}:${normalizedAnswer}`)
        .digest();
}

function buildCaptchaSvg(code) {
    const width = 220;
    const height = 68;
    const colors = ["#0f4c81", "#0b6e4f", "#1d4ed8", "#0369a1", "#1e3a8a", "#047857"];

    const bgLines = Array.from({ length: 6 }, () => {
        const x1 = crypto.randomInt(0, width);
        const y1 = crypto.randomInt(0, height);
        const x2 = crypto.randomInt(0, width);
        const y2 = crypto.randomInt(0, height);
        const stroke = colors[crypto.randomInt(0, colors.length)];
        const opacity = (0.18 + crypto.randomInt(0, 18) / 100).toFixed(2);
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1.4" opacity="${opacity}" />`;
    }).join("");

    const noiseArcs = Array.from({ length: 3 }, () => {
        const x1 = crypto.randomInt(8, 55);
        const y1 = crypto.randomInt(12, height - 12);
        const cx = crypto.randomInt(70, 150);
        const cy = crypto.randomInt(6, height - 6);
        const x2 = crypto.randomInt(165, width - 8);
        const y2 = crypto.randomInt(12, height - 12);
        const stroke = colors[crypto.randomInt(0, colors.length)];
        return `<path d="M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="1.3" opacity="0.32" />`;
    }).join("");

    const noiseDots = Array.from({ length: 28 }, () => {
        const cx = crypto.randomInt(6, width - 6);
        const cy = crypto.randomInt(6, height - 6);
        const r = (1 + crypto.randomInt(0, 14) / 10).toFixed(1);
        const fill = colors[crypto.randomInt(0, colors.length)];
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" opacity="0.28" />`;
    }).join("");

    const chars = code.split("").map((char, index) => {
        const baseX = 24 + index * 31 + crypto.randomInt(-2, 3);
        const baseY = 44 + crypto.randomInt(-5, 6);
        const rotate = crypto.randomInt(-18, 19);
        const fill = colors[crypto.randomInt(0, colors.length)];
        const fontSize = crypto.randomInt(26, 32);
        return `<text x="${baseX}" y="${baseY}" fill="${fill}" font-family="'Poppins', 'Segoe UI', Arial, sans-serif" font-size="${fontSize}" font-weight="700" letter-spacing="1" transform="rotate(${rotate} ${baseX} ${baseY})">${char}</text>`;
    }).join("");

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Security verification image">`
        + `<defs><linearGradient id="cpBg" x1="0%" y1="0%" x2="100%" y2="100%">`
        + `<stop offset="0%" stop-color="#f0f7ff" />`
        + `<stop offset="100%" stop-color="#ecfdf5" />`
        + `</linearGradient></defs>`
        + `<rect width="${width}" height="${height}" rx="10" fill="url(#cpBg)" stroke="#cbd5e1" stroke-width="1.2" />`
        + bgLines
        + noiseArcs
        + noiseDots
        + chars
        + `</svg>`;

    return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

function createCaptchaChallenge({ ip = null } = {}) {
    const now = Date.now();
    pruneExpiredChallenges(now);

    const ttlMs = getCaptchaTtlMs();
    const captchaId = crypto.randomUUID();
    const code = generateCaptchaCode();
    const salt = crypto.randomBytes(16).toString("hex");
    const answerDigest = hashAnswer(captchaId, code, salt);

    challengeStore.set(captchaId, {
        salt,
        answerDigest,
        ip: typeof ip === "string" ? ip : null,
        expiresAt: now + ttlMs
    });
    persistStore();

    return {
        captchaId,
        imageDataUrl: buildCaptchaSvg(code),
        expiresInSeconds: Math.floor(ttlMs / 1000)
    };
}

function extractCaptchaFields(body = {}) {
    if (!body || typeof body !== "object") {
        return { captchaId: "", captchaAnswer: "" };
    }

    const rawId = body.captchaId ?? body.captcha_id ?? "";
    const rawAnswer = body.captchaAnswer ?? body.captchaCode ?? body.captcha_code ?? body.captcha_answer ?? "";

    return {
        captchaId: typeof rawId === "string" ? rawId.trim() : "",
        captchaAnswer: typeof rawAnswer === "string" ? rawAnswer.trim() : ""
    };
}

function verifyCaptchaChallenge({ captchaId, captchaAnswer }) {
    const cleanId = typeof captchaId === "string" ? captchaId.trim() : "";
    const cleanAnswer = typeof captchaAnswer === "string" ? captchaAnswer.trim().toUpperCase().replace(/\s+/g, "") : "";

    if (!cleanId || !cleanAnswer) {
        return {
            ok: false,
            statusCode: 400,
            code: "CAPTCHA_REQUIRED",
            message: "Please enter the characters shown in the security CAPTCHA image."
        };
    }

    const now = Date.now();
    const entry = challengeStore.get(cleanId);
    // Single-use enforcement: always consume the challenge once checked so neither expired nor failed attempts can be replayed.
    if (challengeStore.delete(cleanId)) {
        persistStore();
    }

    if (!entry) {
        return {
            ok: false,
            statusCode: 400,
            code: "CAPTCHA_INVALID",
            message: "Security CAPTCHA has already been used or could not be verified. Please refresh and try again."
        };
    }

    if (entry.expiresAt <= now) {
        return {
            ok: false,
            statusCode: 400,
            code: "CAPTCHA_EXPIRED",
            message: "Security CAPTCHA expired. Please refresh and enter the new code."
        };
    }

    const candidateDigest = hashAnswer(cleanId, cleanAnswer, entry.salt);
    const matches = candidateDigest.length === entry.answerDigest.length
        && crypto.timingSafeEqual(candidateDigest, entry.answerDigest);

    if (!matches) {
        return {
            ok: false,
            statusCode: 400,
            code: "CAPTCHA_MISMATCH",
            message: "Incorrect CAPTCHA characters entered. Please enter the new code and try again."
        };
    }

    return {
        ok: true,
        statusCode: 200,
        code: "CAPTCHA_VERIFIED",
        message: "CAPTCHA verified."
    };
}

function clearCaptchaStore() {
    challengeStore.clear();
    if (shouldPersistStore()) {
        try {
            const storePath = getStoreFilePath();
            if (fs.existsSync(storePath)) fs.unlinkSync(storePath);
        } catch {
            // Non-fatal in case temp file already cleaned up.
        }
    }
}

function reloadCaptchaStore() {
    challengeStore.clear();
    processPepper = resolveInitialPepper();
    loadPersistedStore();
}

module.exports = {
    CAPTCHA_LENGTH,
    buildCaptchaSvg,
    clearCaptchaStore,
    createCaptchaChallenge,
    extractCaptchaFields,
    getCaptchaTtlMs,
    getClientIp,
    reloadCaptchaStore,
    verifyCaptchaChallenge
};
