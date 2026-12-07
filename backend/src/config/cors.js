const developmentOrigins = [
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:5501",
    "http://localhost:5501",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.0.0.1:5000",
    "http://localhost:5000",
    "http://127.0.0.1:8080",
    "http://localhost:8080"
];

const localLoopbackOriginPattern = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

const createCorsOptions = (environment = process.env) => {
    const isProduction = environment.NODE_ENV === "production";
    const allowedOrigins = isProduction
        ? []
        : [...developmentOrigins];

    
const configuredFrontendOrigins = String(environment.FRONTEND_URL || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => {
        try {
            const parsed = new URL(origin);

            if (!["http:", "https:"].includes(parsed.protocol)) {
                throw new Error("Invalid frontend origin protocol");
            }

            if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
                throw new Error("FRONTEND_URL must contain only an origin");
            }

            return parsed.origin;
        } catch (error) {
            throw new Error(
                `Invalid FRONTEND_URL entry: ${origin}. ${error.message}`
            );
        }
    });

allowedOrigins.push(...configuredFrontendOrigins);

console.log("CORS environment:", isProduction ? "production" : "development");
console.log("CORS allowed origins:", allowedOrigins);


    return {
        origin: (origin, callback) => {
            if (!origin || allowedOrigins.includes(origin)) {
                return callback(null, true);
            }
            if (!isProduction && localLoopbackOriginPattern.test(origin)) {
                return callback(null, true);
            }

            console.error("Blocked CORS origin:", origin);
            return callback(new Error("CORS policy: Origin not allowed."));
        },

        methods: [
            "GET",
            "POST",
            "PUT",
            "PATCH",
            "DELETE",
            "OPTIONS"
        ],

        allowedHeaders: [
            "Content-Type",
            "Authorization",
            "apikey",
            "Accept",
            "X-Requested-With",
            "x-admin-provisioning-key"
        ],

        credentials: true,
        optionsSuccessStatus: 204
    };
};

module.exports = createCorsOptions;
