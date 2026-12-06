const path = require("path");
require("dotenv").config();
if (!process.env.SUPABASE_URL) {
    require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
}

// ==========================================
// ENVIRONMENT VALIDATION
// ==========================================

const requiredEnv = [
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SERVICE_ROLE_KEY"
];

const missingEnv = requiredEnv.filter(
    (name) => !process.env[name] || !String(process.env[name]).trim()
);

if (missingEnv.length) {
    console.error(
        `Missing required environment variables: ${missingEnv.join(", ")}. ` +
        "Copy backend/.env.example to backend/.env and fill in the values."
    );

    if (process.env.NODE_ENV !== "test") {
        process.exit(1);
    }
}

if (process.env.NODE_ENV === "production") {
    const frontendUrl = String(process.env.FRONTEND_URL || "").trim();
    const problems = [];
    if (!frontendUrl) {
        problems.push("FRONTEND_URL must list the exact HTTPS frontend origin(s)");
    } else if (frontendUrl.split(",").some((o) => !/^https:\/\//i.test(o.trim()))) {
        problems.push("FRONTEND_URL origins must use https:// in production");
    }
    const resetUrl = String(process.env.PASSWORD_RESET_REDIRECT_URL || "").trim();
    if (!/^https:\/\//i.test(resetUrl)) {
        problems.push("PASSWORD_RESET_REDIRECT_URL must be an https:// URL in production");
    }
    if (problems.length) {
        console.error(`Invalid production configuration: ${problems.join("; ")}.`);
        process.exit(1);
    }
}

const express = require("express");
const cors = require("cors");
const { rateLimit } = require("express-rate-limit");
const helmet = require("helmet");
const createCorsOptions = require("./config/cors");
const { getCaptchaTtlMs } = require("./services/captchaService");

const HEALTH_PROBE_CACHE_MS = 30000;
const HEALTH_PROBE_TIMEOUT_MS = 2000;
let cachedSupabaseHealth = null;

async function getSupabaseHealthStatus({ forceProbe = false } = {}) {
    const supabaseUrl = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
    const publishableKey = String(process.env.SUPABASE_PUBLISHABLE_KEY || "").trim();
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

    const configured = Boolean(supabaseUrl && publishableKey && serviceKey);
    if (!configured) {
        return { configured: false, status: "not_configured", reachable: false };
    }

    if (
        process.env.NODE_ENV === "test" ||
        process.env.NODE_TEST_CONTEXT ||
        supabaseUrl.includes(".invalid") ||
        !/^https?:\/\//i.test(supabaseUrl)
    ) {
        return { configured: true, status: "configured", reachable: null };
    }

    const now = Date.now();
    if (!forceProbe && cachedSupabaseHealth && now - cachedSupabaseHealth.checkedAt < HEALTH_PROBE_CACHE_MS) {
        return cachedSupabaseHealth.value;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_PROBE_TIMEOUT_MS);
    let value;
    try {
        const res = await fetch(`${supabaseUrl}/auth/v1/health`, {
            method: "GET",
            headers: { apikey: publishableKey },
            signal: controller.signal
        });
        const reachable = Boolean(res && res.ok);
        value = {
            configured: true,
            status: reachable ? "connected" : "degraded",
            reachable
        };
    } catch {
        value = { configured: true, status: "degraded", reachable: false };
    } finally {
        clearTimeout(timer);
    }

    cachedSupabaseHealth = { checkedAt: now, value };
    return value;
}

const app = express();
app.set("trust proxy", 1);

// ==========================================
// IMPORT ROUTES
// ==========================================

const authRoutes = require("./routes/authRoutes");
const patientRoutes = require("./routes/patientRoutes");
const doctorRoutes = require("./routes/doctorRoutes");
const departmentRoutes = require("./routes/departmentRoutes");
const appointmentRoutes = require("./routes/appointmentRoutes");
const admissionRoutes = require("./routes/admissionRoutes");
const dischargeRoutes = require("./routes/dischargeRoutes");
const wardRoutes = require("./routes/wardRoutes");
const bedRoutes = require("./routes/bedRoutes");
const medicalRecordRoutes = require("./routes/medicalRecordRoutes");
const medicineRoutes = require("./routes/medicineRoutes");
const laboratoryRoutes = require("./routes/laboratoryRoutes");
const billingRoutes = require("./routes/billingRoutes");
const settingsRoutes = require("./routes/settingsRoutes");
const staffRoutes = require("./routes/staffRoutes");
const reportRoutes = require("./routes/reportRoutes");
const prescriptionRoutes = require("./routes/prescriptionRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const medicineBatchRoutes = require("./routes/medicineBatchRoutes");
const stockMovementRoutes = require("./routes/stockMovementRoutes");
const auditLogRoutes = require("./routes/auditLogRoutes");
const publicRoutes = require("./routes/publicRoutes");

// ==========================================
// SECURITY MIDDLEWARE
// ==========================================

app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// ==========================================
// CORS CONFIGURATION
// ==========================================

app.use(cors(createCorsOptions()));

// Baseline abuse protection for every API route (auth/booking routes keep their
// stricter dedicated limiters). Skipped for the health probe and under test.
app.use("/api", rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: Number(process.env.API_RATE_LIMIT_MAX) > 0 ? Number(process.env.API_RATE_LIMIT_MAX) : 1000,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: (req) => process.env.NODE_ENV === "test" || Boolean(process.env.NODE_TEST_CONTEXT) || req.path === "/health",
    message: { success: false, message: "Too many requests. Please try again later." }
}));

// ==========================================
// BODY PARSING
// ==========================================

app.use(express.json({ limit: "1mb" }));

app.use(express.urlencoded({
    extended: true
}));

// ==========================================
// ROOT API
// ==========================================

app.get("/", (req, res) => {
    res.status(200).json({
        success: true,
        message: "CurePulse Hospital Management System API is running.",
        version: "1.0.0"
    });
});

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/api/health", async (req, res) => {
    const forceProbe = req.query?.probe === "1" || req.query?.probe === "true";
    const supabaseHealth = await getSupabaseHealthStatus({ forceProbe });
    res.set("Cache-Control", "no-store");
    res.status(200).json({
        success: true,
        status: supabaseHealth.configured ? "ok" : "degraded",
        message: "CurePulse backend is healthy.",
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        environment: process.env.NODE_ENV || "development",
        port: Number(process.env.PORT || 5000),
        dependencies: {
            supabase: supabaseHealth,
            captcha: {
                ready: true,
                ttlSeconds: Math.floor(getCaptchaTtlMs() / 1000)
            }
        }
    });
});

// ==========================================
// API ROUTES
// ==========================================

app.use("/api/auth", authRoutes);

app.use("/api/patients", patientRoutes);
app.use("/api/doctors", doctorRoutes);
app.use("/api/departments", departmentRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/admissions", admissionRoutes);
app.use("/api/discharges", dischargeRoutes);
app.use("/api/wards", wardRoutes);
app.use("/api/beds", bedRoutes);
app.use("/api/medical-records", medicalRecordRoutes);
app.use("/api/medicines", medicineRoutes);
app.use("/api/laboratory", laboratoryRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/prescriptions", prescriptionRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/medicine-batches", medicineBatchRoutes);
app.use("/api/stock-movements", stockMovementRoutes);
app.use("/api/audit-logs", auditLogRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/public", publicRoutes);

// ==========================================
// 404 HANDLER
// ==========================================

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "API endpoint not found.",
        path: req.originalUrl
    });
});

// ==========================================
// GLOBAL ERROR HANDLER
// ==========================================

app.use((err, req, res, next) => {
    console.error("Server error:", err.message);

    if (err.message?.startsWith("CORS policy")) {
        return res.status(403).json({
            success: false,
            message: "Request blocked by CORS policy."
        });
    }

    if (
        err instanceof SyntaxError &&
        err.status === 400 &&
        "body" in err
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid JSON request body."
        });
    }

    const statusCode = err.isTimeout ? 504 : (err.status || err.statusCode || 500);

    res.status(statusCode).json({
        success: false,
        message: statusCode >= 500 && !err.isTimeout
            ? "Internal server error."
            : err.message
    });
});

// ==========================================
// START SERVER
// ==========================================

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST ? String(process.env.HOST).trim() : "";

if (require.main === module) {
    const onListening = () => {
        console.log("------------------------------------");
        console.log("       CUREPULSE SERVER STARTED");
        console.log("------------------------------------");
        console.log("Environment:", process.env.NODE_ENV || "development");
        console.log("Host:", HOST || "0.0.0.0 / :: (localhost & 127.0.0.1)");
        console.log("Port:", PORT);
        console.log("API Base:", `http://localhost:${PORT}/api`);
        console.log("Health:", `http://localhost:${PORT}/api/health`);
        console.log("Listening:", server.listening);
        console.log("------------------------------------");
    };
    const server = HOST
        ? app.listen(PORT, HOST, onListening)
        : app.listen(PORT, onListening);

    server.requestTimeout = 25000;
    server.headersTimeout = 30000;
    server.keepAliveTimeout = 65000;

    server.on("error", (error) => {
        if (error && error.code === "EADDRINUSE") {
            console.error(
                `Startup failed: Port ${PORT} is already in use. ` +
                "Stop the conflicting process or change PORT in backend/.env."
            );
            process.exit(1);
        }
        if (error && error.code === "EACCES") {
            console.error(`Startup failed: Permission denied binding to port ${PORT}.`);
            process.exit(1);
        }
        console.error("SERVER ERROR:", error);
    });

    const shutdown = (signal) => {
        console.log(`${signal} received: closing HTTP server gracefully.`);
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(1), 10000).unref();
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));

    process.on("uncaughtException", (error) => {
        console.error("Uncaught exception:", error?.message || error);
        shutdown("uncaughtException");
    });

    process.on("unhandledRejection", (reason) => {
        const msg = reason instanceof Error ? reason.message : String(reason || "Unknown unhandled rejection");
        console.error("Unhandled promise rejection:", msg);
    });
}

module.exports = app;
