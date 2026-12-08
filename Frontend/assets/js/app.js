
/* ==========================================================
   CUREPULSE HOSPITAL MANAGEMENT SYSTEM
   FILE: frontend/assets/js/app.js

   COMMON APPLICATION CORE
   - API configuration
   - Fetch API wrapper
   - Authentication storage
   - Common notifications
   - Date and currency formatting
   - Shared utility functions
========================================================== */

(() => {
    "use strict";

    const CP = window.CurePulse = window.CurePulse || {};

    /* ------------------------------------------------------
       1. APPLICATION CONFIGURATION
    ------------------------------------------------------ */

    const resolveApiBaseUrl = () => {
        const metaApiBase =
            typeof document.querySelector === "function"
                ? document.querySelector('meta[name="curepulse-api-base"]')?.content
                : "";
        const globalApiBase =
            window.CUREPULSE_API_BASE_URL ||
            (typeof API_BASE_URL === "string" && API_BASE_URL.trim()
                ? API_BASE_URL.trim()
                : typeof window.API_BASE_URL === "string" && window.API_BASE_URL.trim()
                    ? window.API_BASE_URL.trim()
                    : "");
        const configured = metaApiBase || globalApiBase;

        if (typeof configured === "string" && configured.trim()) {
            const cleaned = configured.trim().replace(/\/+$/, "");
            return cleaned.endsWith("/api") ? cleaned : `${cleaned}/api`;
        }

        const isFileProtocol = window.location?.protocol === "file:";
        const localHost = ["localhost", "127.0.0.1", "::1", "[::1]", ""].includes(
            window.location?.hostname || ""
        );

        return isFileProtocol || localHost
            ? "http://localhost:5000/api"
            : `${window.location.origin}/api`;
    };

    CP.CONFIG = {
        APP_NAME: "CurePulse",
        VERSION: "1.0.0",
        API_BASE_URL: resolveApiBaseUrl(),
        REQUEST_TIMEOUT: 35000,
        DEBUG: false
    };

    CP.API = {
        AUTH: {
            CAPTCHA: "/auth/captcha",
            REGISTER: "/auth/register",
            LOGIN: "/auth/login",
            LOGOUT: "/auth/logout",
            PROFILE: "/auth/profile",
            UPDATE_PROFILE: "/auth/profile",
            CHANGE_PASSWORD: "/auth/change-password",
            REFRESH: "/auth/refresh",
            FORGOT_PASSWORD: "/auth/forgot-password",
            RESET_PASSWORD: "/auth/reset-password"
        },

        PUBLIC_APPOINTMENT_OPTIONS: "/appointments/public/options",
        PUBLIC_APPOINTMENT_SLOTS: "/appointments/public/slots",
        PUBLIC_APPOINTMENT_CREATE_ACCOUNT: "/appointments/public/create-account",
        PUBLIC_APPOINTMENTS: "/appointments/public",
        PUBLIC_DEPARTMENTS: "/public/departments",
        APPOINTMENT_SCHEDULE_CONFIG: "/appointments/schedule-config",
        PUBLIC_CONTACT: "/public/contact",
        PATIENTS: "/patients",
        DOCTORS: "/doctors",
        STAFF: "/staff",
        DEPARTMENTS: "/departments",
        MEDICINES: "/medicines",
        WARDS: "/wards",
        BEDS: "/beds",
        SETTINGS: "/settings",
        APPOINTMENTS: "/appointments",
        ADMISSIONS: "/admissions",
        DISCHARGES: "/discharges",
        MEDICAL_RECORDS: "/medical-records",
        LABORATORY: {
            TESTS: "/laboratory/tests",
            REPORTS: "/laboratory/reports"
        },
        BILLS: "/billing/invoices",
        PAYMENTS: "/billing/payments",
        NOTIFICATIONS: "/notifications",
        PRESCRIPTIONS: "/prescriptions",
        MEDICINE_BATCHES: "/medicine-batches",
        STOCK_MOVEMENTS: "/stock-movements",
        AUDIT_LOGS: "/audit-logs",
        REPORTS: "/reports"
    };

    /* ------------------------------------------------------
       2. LOGGING
    ------------------------------------------------------ */

    // Endpoints that must never trigger a token-refresh retry. The profile
    // endpoint is intentionally NOT listed so an expired access token is
    // refreshed during session verification instead of forcing a logout.
    const noRefreshEndpoints = new Set([
        CP.API.AUTH.CAPTCHA,
        CP.API.AUTH.REGISTER,
        CP.API.AUTH.LOGIN,
        CP.API.AUTH.LOGOUT,
        CP.API.AUTH.CHANGE_PASSWORD,
        CP.API.AUTH.REFRESH,
        CP.API.AUTH.FORGOT_PASSWORD,
        CP.API.AUTH.RESET_PASSWORD,
        CP.API.PUBLIC_APPOINTMENT_OPTIONS,
        CP.API.PUBLIC_APPOINTMENT_SLOTS,
        CP.API.PUBLIC_APPOINTMENT_CREATE_ACCOUNT,
        CP.API.PUBLIC_APPOINTMENTS,
        CP.API.PUBLIC_DEPARTMENTS,
        CP.API.PUBLIC_CONTACT
    ]);

    // Public endpoints that must not attach stale stored Bearer tokens.
    const noAuthHeaderEndpoints = new Set([
        CP.API.AUTH.CAPTCHA,
        CP.API.AUTH.LOGIN,
        CP.API.AUTH.REFRESH,
        CP.API.AUTH.FORGOT_PASSWORD,
        CP.API.AUTH.RESET_PASSWORD,
        CP.API.PUBLIC_APPOINTMENT_OPTIONS,
        CP.API.PUBLIC_APPOINTMENT_SLOTS,
        CP.API.PUBLIC_APPOINTMENT_CREATE_ACCOUNT,
        CP.API.PUBLIC_APPOINTMENTS,
        CP.API.PUBLIC_DEPARTMENTS,
        CP.API.PUBLIC_CONTACT
    ]);

    CP.log = function (...args) {
        if (CP.CONFIG.DEBUG) {
            console.log("[CurePulse]", ...args);
        }
    };

    CP.logError = function (...args) {
        console.error("[CurePulse Error]", ...args);
    };

    /* ------------------------------------------------------
       3. AUTHENTICATION STORAGE
    ------------------------------------------------------ */

    CP.getToken = function () {
        return (
            sessionStorage.getItem("curepulse_token") ||
            localStorage.getItem("curepulse_token")
        );
    };

    CP.getRefreshToken = function () {
        return (
            sessionStorage.getItem("curepulse_refresh_token") ||
            localStorage.getItem("curepulse_refresh_token")
        );
    };

    CP.getUser = function () {
        const rawUser =
            sessionStorage.getItem("curepulse_user") ||
            localStorage.getItem("curepulse_user");

        if (!rawUser) return null;

        try {
            return JSON.parse(rawUser);
        } catch (error) {
            CP.logError("Invalid stored user information", error);
            return null;
        }
    };

    CP.saveSession = function (session, user, remember = false) {
        if (!session?.access_token || !session?.refresh_token || !user) {
            throw new Error("Invalid authentication session.");
        }

        CP.clearSession();

        const storage = remember ? localStorage : sessionStorage;

        storage.setItem("curepulse_token", session.access_token);
        storage.setItem("curepulse_refresh_token", session.refresh_token);
        storage.setItem("curepulse_user", JSON.stringify(user));

        CP.log("User session saved.");
    };

    CP.clearSession = function () {
        sessionStorage.removeItem("curepulse_token");
        sessionStorage.removeItem("curepulse_refresh_token");
        sessionStorage.removeItem("curepulse_user");

        localStorage.removeItem("curepulse_token");
        localStorage.removeItem("curepulse_refresh_token");
        localStorage.removeItem("curepulse_user");
    };

    CP.isAuthenticated = function () {
        return Boolean(CP.getToken() && CP.getUser());
    };

    CP.saveUser = function (user) {
        const storage = sessionStorage.getItem("curepulse_token")
            ? sessionStorage
            : localStorage;
        if (CP.getToken()) storage.setItem("curepulse_user", JSON.stringify(user));
    };

    CP.getRole = function () {
        const user = CP.getUser();
        return String(user?.role || "").toLowerCase().trim();
    };

    /* ------------------------------------------------------
       4. API URL BUILDER
    ------------------------------------------------------ */

    CP.buildURL = function (path, baseOverride = "") {
        const base = String(baseOverride || CP.CONFIG.API_BASE_URL || "").replace(/\/+$/, "");
        let endpoint = String(path || "").replace(/^\/+/, "");
        if (base.endsWith("/api") && endpoint.startsWith("api/")) {
            endpoint = endpoint.slice(4);
        }

        return `${base}/${endpoint}`;
    };

    const getPeerLoopbackApiBase = (baseUrl) => {
        const cleaned = String(baseUrl || "").trim().replace(/\/+$/, "");
        const match = cleaned.match(/^(https?:\/\/)(localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?(\/api)?$/i);
        if (!match) return "";
        const [, protocol, host, port, apiSuffix] = match;
        const nextHost = host.toLowerCase() === "localhost" ? "127.0.0.1" : "localhost";
        return `${protocol}${nextHost}${port ? `:${port}` : ""}${apiSuffix || ""}`;
    };

    /* ------------------------------------------------------
       5. COMMON API REQUEST FUNCTION
    ------------------------------------------------------ */

    let refreshPromise = null;
    let lastRefreshTimedOut = false;
    const inFlightGets = new Map();
    const shortTtlCache = new Map();
    const DEFAULT_CACHE_TTL_MS = 30000;

    CP.invalidateCache = function (prefix = "") {
        if (!prefix) {
            shortTtlCache.clear();
            return;
        }
        const target = String(prefix);
        for (const key of shortTtlCache.keys()) {
            if (key.includes(target)) {
                shortTtlCache.delete(key);
            }
        }
    };

    CP.getCached = async function (path, ttlMs = DEFAULT_CACHE_TTL_MS) {
        const cleanPath = String(path || "").split("?")[0] || "/";
        const token = noAuthHeaderEndpoints.has(cleanPath) ? "" : (CP.getToken() || "");
        const cacheKey = `${CP.buildURL(path)}:${token}`;
        const cached = shortTtlCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
            return cached.value;
        }
        const fresh = await CP.get(path);
        shortTtlCache.set(cacheKey, {
            value: fresh,
            expiresAt: Date.now() + Math.max(1000, Number(ttlMs) || DEFAULT_CACHE_TTL_MS)
        });
        return fresh;
    };

    const parseResponse = async (response) => {
        const contentType = response.headers?.get("content-type") || "";
        if (contentType.includes("application/json")) {
            try { return await response.json(); } catch { return {}; }
        }
        try { return await response.text(); } catch { return ""; }
    };

    CP.refreshSession = async function () {
        const refreshToken = CP.getRefreshToken();
        if (!refreshToken) return false;
        if (refreshPromise) return refreshPromise;

        lastRefreshTimedOut = false;
        refreshPromise = (async () => {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), CP.CONFIG.REQUEST_TIMEOUT);
            try {
                const response = await fetch(CP.buildURL(CP.API.AUTH.REFRESH), {
                    method: "POST",
                    headers: { Accept: "application/json", "Content-Type": "application/json" },
                    body: JSON.stringify({ refresh_token: refreshToken }),
                    signal: controller.signal
                });
                const result = await parseResponse(response);
                if (!response.ok) {
                    if (response.status === 400 || response.status === 401 || response.status === 403) {
                        CP.clearSession();
                        return false;
                    }
                    if (response.status === 504) {
                        lastRefreshTimedOut = true;
                    }
                    return null;
                }
                const session = result?.session || result?.data?.session;
                if (!session?.access_token || !session?.refresh_token) {
                    CP.clearSession();
                    return false;
                }
                const storage = sessionStorage.getItem("curepulse_refresh_token") ? sessionStorage : localStorage;
                storage.setItem("curepulse_token", session.access_token);
                storage.setItem("curepulse_refresh_token", session.refresh_token);
                return true;
            } catch (error) {
                if (error?.name === "AbortError") {
                    lastRefreshTimedOut = true;
                    return null;
                }
                if (error?.name === "TypeError") {
                    console.error(
                        `Unable to reach the API at ${CP.CONFIG.API_BASE_URL} during session refresh (network or CORS failure).`
                    );
                }
                // A network or timeout failure is temporary; keep the stored session for retry.
                return null;
            } finally {
                clearTimeout(timeout);
            }
        })();

        try { return await refreshPromise; }
        finally { refreshPromise = null; }
    };

    CP.request = async function (path, options = {}) {
        const method = String(options.method || "GET").toUpperCase();
        const cleanPath = String(path || "").split("?")[0] || "/";
        const endpointLabel = `${method} ${cleanPath}`;
        const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
        const canDedupe = method === "GET" && !options.body && !options.skipDedupe;
        const isNoAuth = noAuthHeaderEndpoints.has(path) || noAuthHeaderEndpoints.has(cleanPath);
        const isNoRefresh = noRefreshEndpoints.has(path) || noRefreshEndpoints.has(cleanPath);
        const authTokenAtStart = isNoAuth ? "" : (CP.getToken() || "");
        const dedupeKey = canDedupe ? `${endpointLabel}:${CP.buildURL(path)}:${authTokenAtStart}` : null;

        if (method !== "GET") {
            CP.invalidateCache(cleanPath.split("/").slice(0, 2).join("/") || "");
            CP.invalidateCache(CP.API.PUBLIC_APPOINTMENT_OPTIONS);
        }

        if (dedupeKey && inFlightGets.has(dedupeKey)) {
            return inFlightGets.get(dedupeKey);
        }

        let activeController = null;

        const send = (baseOverride = "") => {
            const controller = new AbortController();
            activeController = controller;
            const timeout = setTimeout(() => controller.abort(), CP.CONFIG.REQUEST_TIMEOUT);
            const headers = { Accept: "application/json", ...(options.headers || {}) };
            if (options.body && !isFormData) headers["Content-Type"] = "application/json";
            else if (isFormData) delete headers["Content-Type"];
            const token = isNoAuth ? null : CP.getToken();
            if (token) headers.Authorization = `Bearer ${token}`;
            else delete headers.Authorization;
            const { skipDedupe: _skipDedupe, ...fetchOptions } = options;
            return fetch(CP.buildURL(path, baseOverride), { ...fetchOptions, headers, signal: controller.signal })
                .finally(() => clearTimeout(timeout));
        };

        const executeFetch = async () => {
            try {
                return await send();
            } catch (error) {
                if (error?.name === "AbortError" || activeController?.signal?.aborted) {
                    const timeoutError = new Error(
                        `API request timed out (${endpointLabel}). Please try again.`
                    );
                    timeoutError.isTimeout = true;
                    timeoutError.status = 504;
                    timeoutError.endpoint = endpointLabel;
                    throw timeoutError;
                }
                if (error?.name === "TypeError") {
                    const isFileOrigin = window.location?.protocol === "file:";
                    const peerBase = isFileOrigin ? "" : getPeerLoopbackApiBase(CP.CONFIG.API_BASE_URL);
                    if (peerBase) {
                        try {
                            const peerResponse = await send(peerBase);
                            CP.CONFIG.API_BASE_URL = peerBase;
                            if (typeof window !== "undefined") {
                                window.CUREPULSE_API_BASE_URL = peerBase;
                            }
                            return peerResponse;
                        } catch (peerError) {
                            if (peerError?.name === "AbortError" || activeController?.signal?.aborted) {
                                const timeoutError = new Error(
                                    `API request timed out (${endpointLabel}). Please try again.`
                                );
                                timeoutError.isTimeout = true;
                                timeoutError.status = 504;
                                timeoutError.endpoint = endpointLabel;
                                throw timeoutError;
                            }
                        }
                    }

                    const message = isFileOrigin
                        ? `Unable to reach the API from a file:// page because browser CORS blocks file origins. Serve the frontend over HTTP (for example http://127.0.0.1:5500 or http://localhost:5500) to reach ${CP.CONFIG.API_BASE_URL}.`
                        : `Unable to reach the API at ${CP.CONFIG.API_BASE_URL} (${endpointLabel}). Check that the backend server is running, and verify browser console, network connection, and CORS configuration.`;
                    console.error(message);
                    const networkError = new Error(message);
                    networkError.isNetworkError = true;
                    networkError.endpoint = endpointLabel;
                    throw networkError;
                }
                throw error;
            }
        };

        const runRequest = async () => {
            let response = await executeFetch();
            if (response.status === 401 && !isNoRefresh) {
                const refreshed = await CP.refreshSession();
                if (refreshed) response = await executeFetch();
                else if (refreshed === null) {
                    const err = new Error(
                        lastRefreshTimedOut
                            ? `API request timed out (POST ${CP.API.AUTH.REFRESH}). Please retry.`
                            : "Cannot verify your session while the server is unavailable. Please retry."
                    );
                    if (lastRefreshTimedOut) {
                        err.isTimeout = true;
                        err.status = 504;
                        err.endpoint = `POST ${CP.API.AUTH.REFRESH}`;
                    }
                    throw err;
                }
            }
            const result = await parseResponse(response);
            if (!response.ok) {
                const messages = {
                    400: "The request could not be accepted. Check the information and try again.",
                    401: "Authentication required or session expired. Please sign in again.",
                    403: "You do not have permission to access this resource. Check the backend deployment and allowed frontend origin.",
                    404: `Requested API endpoint was not found (${endpointLabel}).`,
                    409: "An account with this email may already exist.",
                    429: "Too many requests. Please wait before trying again.",
                    500: `Backend encountered an internal error (${endpointLabel}). Please try again later.`,
                    502: `Backend service returned a bad gateway response (${endpointLabel}).`,
                    503: `Backend service is temporarily unavailable (${endpointLabel}).`,
                    504: `Backend request timed out (${endpointLabel}). Please try again.`
                };
                // Only expose server-provided public messages. A raw `error` field
                // can contain database details and is not safe to show to users.
                const message = result && typeof result === "object" &&
                    typeof result.message === "string"
                    ? result.message
                    : null;
                const error = new Error(message || messages[response.status] || `Request failed (${response.status}: ${endpointLabel}).`);
                error.status = response.status;
                error.endpoint = endpointLabel;
                if (result && typeof result === "object") {
                    if (typeof result.code === "string" && result.code) error.code = result.code;
                    if (typeof result.field === "string" && result.field) error.field = result.field;
                    if (typeof result.correlationId === "string" && result.correlationId) error.correlationId = result.correlationId;
                }
                if (response.status === 504) error.isTimeout = true;
                throw error;
            }
            return result;
        };

        const promise = runRequest();
        if (dedupeKey) {
            inFlightGets.set(dedupeKey, promise);
            const clearDedupe = () => {
                if (inFlightGets.get(dedupeKey) === promise) {
                    inFlightGets.delete(dedupeKey);
                }
            };
            promise.then(clearDedupe, clearDedupe);
        }
        return promise;
    };

    /* ------------------------------------------------------
       6. HTTP METHOD HELPERS
    ------------------------------------------------------ */

    CP.get = function (path, options = {}) {
        return CP.request(path, {
            ...options,
            method: "GET"
        });
    };

    CP.post = function (path, data) {
        return CP.request(path, {
            method: "POST",
            body: JSON.stringify(data)
        });
    };

    CP.put = function (path, data) {
        return CP.request(path, {
            method: "PUT",
            body: JSON.stringify(data)
        });
    };

    CP.patch = function (path, data) {
        return CP.request(path, {
            method: "PATCH",
            body: JSON.stringify(data)
        });
    };

    CP.delete = function (path) {
        return CP.request(path, {
            method: "DELETE"
        });
    };

    CP.upload = function (path, formData) {
        return CP.request(path, {
            method: "POST",
            body: formData
        });
    };

    /* ------------------------------------------------------
       7. RESPONSE NORMALIZATION
    ------------------------------------------------------ */

    CP.getArray = function (response) {
        if (Array.isArray(response)) return response;

        const collectionKeys = [
            "data",
            "items",
            "results",
            "appointments",
            "doctors",
            "patients",
            "departments",
            "admissions",
            "discharges",
            "wards",
            "beds",
            "prescriptions",
            "notifications",
            "audit_logs",
            "staff",
            "batches",
            "invoices",
            "payments",
            "reports",
            "medicines"
        ];

        for (const key of collectionKeys) {
            if (Array.isArray(response?.[key])) {
                return response[key];
            }

            if (Array.isArray(response?.data?.[key])) {
                return response.data[key];
            }
        }

        return [];
    };

    CP.getObject = function (response) {
        return response?.data || response?.result || response || {};
    };

    /* ------------------------------------------------------
       8. TOAST NOTIFICATIONS
    ------------------------------------------------------ */

    CP.showMessage = function (message, type = "success") {
        let container = document.getElementById("toastContainer");

        if (!container) {
            container = document.createElement("div");
            container.id = "toastContainer";

            Object.assign(container.style, {
                position: "fixed",
                top: "20px",
                right: "20px",
                zIndex: "99999",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
                visibility: "visible"
            });

            document.body.appendChild(container);
        }

        const toast = document.createElement("div");

        toast.textContent = message;

        const background = {
            success: "#16A085",
            error: "#C93B3B",
            warning: "#555D66",
            info: "#1769AA"
        };

        Object.assign(toast.style, {
            padding: "14px 20px",
            borderRadius: "9px",
            color: "#ffffff",
            background: background[type] || background.info,
            boxShadow: "0 5px 15px rgba(0,0,0,0.15)",
            fontSize: "14px",
            maxWidth: "350px"
        });

        container.appendChild(toast);

        setTimeout(() => {
            toast.remove();
        }, 3500);
    };

    CP.confirm = function (options) {
        const opts = typeof options === "string" ? { message: options } : (options || {});
        const title = opts.title || "Confirm Action";
        const message = opts.message || "Are you sure you want to continue?";
        const confirmLabel = opts.confirmLabel || "Confirm";
        const cancelLabel = opts.cancelLabel || "Cancel";
        const danger = Boolean(opts.danger);

        const canRenderModal =
            typeof document !== "undefined" &&
            typeof document.createElement === "function" &&
            document.body &&
            typeof document.body.appendChild === "function" &&
            typeof Promise !== "undefined" &&
            typeof document.getElementById === "function";

        if (!canRenderModal || (typeof window !== "undefined" && typeof window.confirm === "function" && window.__CUREPULSE_TEST_MODE__)) {
            return Promise.resolve(
                typeof window?.confirm === "function" ? Boolean(window.confirm(message)) : true
            );
        }

        // If running inside a lightweight test DOM where overlay elements have no addEventListener/style, fall back cleanly.
        const probe = document.createElement("div");
        if (!probe || typeof probe.addEventListener !== "function" || !probe.style) {
            return Promise.resolve(
                typeof window?.confirm === "function" ? Boolean(window.confirm(message)) : true
            );
        }

        return new Promise((resolve) => {
            document.getElementById("cp-confirm-backdrop")?.remove?.();

            const backdrop = document.createElement("div");
            backdrop.id = "cp-confirm-backdrop";
            backdrop.setAttribute("role", "dialog");
            backdrop.setAttribute("aria-modal", "true");
            backdrop.setAttribute("aria-labelledby", "cpConfirmTitle");
            Object.assign(backdrop.style, {
                position: "fixed",
                inset: "0",
                zIndex: "100000",
                background: "rgba(15, 23, 42, 0.56)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "20px"
            });

            const dialog = document.createElement("div");
            Object.assign(dialog.style, {
                width: "100%",
                maxWidth: "420px",
                background: "#FFFFFF",
                color: "#000000",
                border: "1px solid #C5D4E2",
                borderRadius: "14px",
                padding: "22px",
                boxShadow: "0 12px 32px rgba(15, 45, 75, 0.2)",
                fontFamily: "inherit"
            });

            const h3 = document.createElement("h3");
            h3.id = "cpConfirmTitle";
            h3.textContent = title;
            Object.assign(h3.style, { margin: "0 0 8px", fontSize: "1.1rem" });

            const p = document.createElement("p");
            p.textContent = message;
            Object.assign(p.style, { margin: "0 0 18px", color: "#475569", lineHeight: "1.55", fontSize: "0.95rem" });

            const actions = document.createElement("div");
            Object.assign(actions.style, { display: "flex", justifyContent: "flex-end", gap: "10px", flexWrap: "wrap" });

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "btn btn-outline";
            cancelBtn.textContent = cancelLabel;

            const confirmBtn = document.createElement("button");
            confirmBtn.type = "button";
            confirmBtn.className = danger ? "btn btn-outline btn-danger" : "btn btn-primary";
            confirmBtn.textContent = confirmLabel;

            const finish = (answer) => {
                document.removeEventListener("keydown", onKeyDown);
                backdrop.remove();
                resolve(answer);
            };
            const onKeyDown = (event) => {
                if (event.key === "Escape") finish(false);
            };

            cancelBtn.addEventListener("click", () => finish(false));
            confirmBtn.addEventListener("click", () => finish(true));
            backdrop.addEventListener("click", (event) => {
                if (event.target === backdrop) finish(false);
            });
            document.addEventListener("keydown", onKeyDown);

            actions.append(cancelBtn, confirmBtn);
            dialog.append(h3, p, actions);
            backdrop.appendChild(dialog);
            document.body.appendChild(backdrop);
            confirmBtn.focus?.();
        });
    };

    /* ------------------------------------------------------
       9. FORMATTING HELPERS
    ------------------------------------------------------ */

    CP.formatCurrency = function (amount) {
        return new Intl.NumberFormat("en-IN", {
            style: "currency",
            currency: "INR",
            maximumFractionDigits: 2
        }).format(Number(amount) || 0);
    };

    const CALENDAR_ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
    const LEADING_ISO_MIDNIGHT_RE = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.0+)?(?:Z|[+-]00:00)?$/i;

    CP.formatDate = function (date) {
        if (!date) return "—";

        if (typeof date === "string") {
            const trimmed = date.trim();
            const pureMatch = CALENDAR_ISO_DATE_RE.exec(trimmed);
            if (pureMatch) {
                return `${pureMatch[3]}-${pureMatch[2]}-${pureMatch[1]}`;
            }
            const midnightMatch = LEADING_ISO_MIDNIGHT_RE.exec(trimmed);
            if (midnightMatch) {
                return `${midnightMatch[3]}-${midnightMatch[2]}-${midnightMatch[1]}`;
            }
        }

        const parsed = date instanceof Date ? date : new Date(date);
        if (Number.isNaN(parsed.getTime())) return "—";

        const dd = String(parsed.getDate()).padStart(2, "0");
        const mm = String(parsed.getMonth() + 1).padStart(2, "0");
        const yyyy = String(parsed.getFullYear());
        return `${dd}-${mm}-${yyyy}`;
    };

    CP.formatDateTime = function (date) {
        if (!date) return "—";

        if (typeof date === "string" && CALENDAR_ISO_DATE_RE.test(date.trim())) {
            return CP.formatDate(date);
        }

        const parsed = date instanceof Date ? date : new Date(date);
        if (Number.isNaN(parsed.getTime())) return "—";

        const dd = String(parsed.getDate()).padStart(2, "0");
        const mm = String(parsed.getMonth() + 1).padStart(2, "0");
        const yyyy = String(parsed.getFullYear());
        const rawHours = parsed.getHours();
        const mins = String(parsed.getMinutes()).padStart(2, "0");
        const suffix = rawHours >= 12 ? "PM" : "AM";
        const h12 = String(rawHours % 12 === 0 ? 12 : rawHours % 12).padStart(2, "0");
        return `${dd}-${mm}-${yyyy}, ${h12}:${mins} ${suffix}`;
    };

    CP.toIsoDate = function (date) {
        if (!date) return "";
        if (typeof date === "string" && CALENDAR_ISO_DATE_RE.test(date.trim())) {
            return date.trim();
        }
        const parsed = date instanceof Date ? date : new Date(date);
        if (Number.isNaN(parsed.getTime())) return "";
        const dd = String(parsed.getDate()).padStart(2, "0");
        const mm = String(parsed.getMonth() + 1).padStart(2, "0");
        const yyyy = String(parsed.getFullYear());
        return `${yyyy}-${mm}-${dd}`;
    };

    CP.today = function () {
        const date = new Date();
        const offset = date.getTimezoneOffset();

        return new Date(date.getTime() - offset * 60000)
            .toISOString()
            .slice(0, 10);
    };

    /* ------------------------------------------------------
       10. DOM HELPERS
    ------------------------------------------------------ */

    CP.setText = function (id, value) {
        const element = document.getElementById(id);

        if (element) {
            element.textContent = value ?? "—";
        }
    };

    CP.setValue = function (id, value) {
        const element = document.getElementById(id);

        if (element) {
            element.value = value ?? "";
        }
    };

    CP.getValue = function (id) {
        return document.getElementById(id)?.value?.trim() || "";
    };

    CP.getFormData = function (form) {
        return Object.fromEntries(new FormData(form).entries());
    };

    CP.setLoading = function (button, loading, loadingText = "Please wait...") {
        if (!button) return;

        if (loading) {
            button.dataset.originalText = button.textContent;
            button.dataset.loadingText = loadingText;
            button.textContent = loadingText;
            button.disabled = true;
        } else {
            if (
                button.dataset.loadingText !== undefined &&
                button.textContent === button.dataset.loadingText
            ) {
                button.textContent =
                    button.dataset.originalText || button.textContent;
            }
            delete button.dataset.originalText;
            delete button.dataset.loadingText;
            button.disabled = false;
        }
    };

    CP.escapeHTML = function (value) {
        return String(value ?? "").replace(/[&<>"']/g, character => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        })[character]);
    };

    /* ------------------------------------------------------
       11. AUTHENTICATION CHECK
    ------------------------------------------------------ */

    CP.requireLogin = async function (allowedRoles = []) {
        const rootPrefix = /\/(pages|dashboards)\//.test(window.location.pathname) ? "../" : "";
        const clearRecoveryOverlay = () => {
            if (typeof document?.getElementById === "function") {
                document.getElementById("cp-session-recovery")?.remove?.();
            }
        };
        const showRecoveryOverlay = (message, correlationId) => {
            if (
                typeof document?.createElement !== "function" ||
                !document?.body ||
                typeof document.body.appendChild !== "function"
            ) {
                return;
            }
            clearRecoveryOverlay();
            const overlay = document.createElement("div");
            if (
                !overlay ||
                typeof overlay.setAttribute !== "function" ||
                typeof overlay.appendChild !== "function"
            ) {
                return;
            }
            overlay.id = "cp-session-recovery";
            overlay.setAttribute("role", "alert");
            overlay.style.cssText = [
                "position:fixed",
                "inset:0",
                "z-index:9999",
                "display:flex",
                "align-items:center",
                "justify-content:center",
                "padding:24px",
                "background:rgba(15,23,42,0.72)",
                "visibility:visible"
            ].join(";");

            const card = document.createElement("div");
            card.style.cssText = [
                "max-width:440px",
                "width:100%",
                "background:#FFFFFF",
                "color:#000000",
                "border:1px solid #C5D4E2",
                "border-radius:14px",
                "padding:24px",
                "box-shadow:0 12px 32px rgba(15,45,75,0.2)",
                "font-family:inherit"
            ].join(";");

            const heading = document.createElement("h2");
            heading.textContent = "Unable to verify session";
            heading.style.cssText = "margin:0 0 8px;font-size:1.15rem;";

            const detail = document.createElement("p");
            detail.textContent = message;
            detail.style.cssText = "margin:0 0 12px;color:#475569;line-height:1.5;";

            card.appendChild(heading);
            card.appendChild(detail);

            if (correlationId) {
                const ref = document.createElement("p");
                ref.textContent = `Reference ID: ${correlationId}`;
                ref.style.cssText = "margin:0 0 16px;font-size:0.82rem;color:#475569;";
                card.appendChild(ref);
            }

            const actions = document.createElement("div");
            actions.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;";

            const retryBtn = document.createElement("button");
            retryBtn.type = "button";
            retryBtn.className = "btn btn-primary";
            retryBtn.textContent = "Retry Session Check";
            retryBtn.addEventListener("click", () => {
                window.location.reload();
            });

            const loginBtn = document.createElement("button");
            loginBtn.type = "button";
            loginBtn.className = "btn btn-outline";
            loginBtn.textContent = "Sign In Again";
            loginBtn.addEventListener("click", () => {
                CP.clearSession();
                window.location.href = `${rootPrefix}login.html`;
            });

            actions.appendChild(retryBtn);
            actions.appendChild(loginBtn);
            card.appendChild(actions);
            overlay.appendChild(card);
            document.body.appendChild(overlay);
        };

        if (!CP.getToken()) {
            window.location.href = `${rootPrefix}login.html`;
            return null;
        }
        try {
            const result = await CP.get(CP.API.AUTH.PROFILE);
            const user = result?.user || result?.data?.user;
            if (!user?.role) throw new Error("The server did not return a valid profile.");
            clearRecoveryOverlay();
            CP.saveUser(user);
            if (
                user.mustChangePassword === true &&
                !/\/pages\/profile(?:\.html)?\/?$/i.test(String(window.location?.pathname || ""))
            ) {
                window.location.href = `${rootPrefix}pages/profile.html?forcePasswordChange=1`;
                return null;
            }
            const roleAliases = {
                admin: "administrator",
                billing: "billing_staff",
                billing_person: "billing_staff",
                lab_staff: "laboratory_staff",
                laboratory: "laboratory_staff",
                departmenthead: "department_head"
            };
            const normalize = (role) => {
                const raw = String(role || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
                return roleAliases[raw] || raw;
            };
            const role = normalize(user.role);
            if (allowedRoles.length && !allowedRoles.map(normalize).includes(role)) {
                const paths = {
                    patient: "dashboards/patient.html", doctor: "dashboards/doctor.html",
                    administrator: "dashboards/admin.html", receptionist: "dashboards/receptionist.html",
                    department_head: "dashboards/department-head.html", billing_staff: "dashboards/billing.html",
                    pharmacist: "dashboards/pharmacist.html", laboratory_staff: "dashboards/laboratory.html"
                };
                if (!paths[role]) throw new Error("Your account role has no dashboard.");
                const prefix = /\/(pages|dashboards)\//.test(window.location.pathname) ? "../" : "";
                window.location.href = prefix + paths[role];
                return null;
            }
            return user;
        } catch (error) {
            CP.logError("Profile verification failed:", error.message);
            if (error.status === 401 || error.status === 403) {
                CP.clearSession();
                window.location.href = `${rootPrefix}login.html`;
            } else if (
                error.isTimeout ||
                error.isNetworkError ||
                error.status >= 500 ||
                /server is unavailable|cannot connect|unable to reach the api|timed out/i.test(error.message)
            ) {
                const recoveryMessage = error.isTimeout
                    ? `Session verification timed out (${error.endpoint || "GET /auth/profile"}). Please retry.`
                    : "CurePulse could not verify your session because the server is unavailable. Please retry.";
                CP.showMessage(recoveryMessage, "error");
                showRecoveryOverlay(recoveryMessage, error.correlationId || "");
            } else {
                CP.clearSession();
                window.location.href = `${rootPrefix}login.html`;
            }
            return null;
        }
    };

    /* ------------------------------------------------------
       12. COMMON ERROR HANDLER
    ------------------------------------------------------ */

    CP.normalizeMobile = function (value) {
        if (typeof value !== "string") return null;
        const compact = value.trim().replace(/[\s()-]+/g, "");
        if (!compact) return null;
        const indianMatch = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(compact);
        if (indianMatch) return `+91${indianMatch[1]}`;
        if (/^\+[1-9]\d{9,13}$/.test(compact) && compact.length <= 15) return compact;
        return null;
    };

    CP.formatEntityId = function (prefix, id) {
        if (id === undefined || id === null || id === "") return "—";
        const cleanId = String(id).trim();
        if (!cleanId) return "—";
        return `${prefix}-${cleanId}`;
    };

    CP.handleError = function (error) {
        CP.logError(error);

        CP.showMessage(
            error?.message || "Something went wrong.",
            "error"
        );
    };

    /* ------------------------------------------------------
       13. PAGE INITIALIZATION
    ------------------------------------------------------ */

    if (typeof window.addEventListener === "function") {
        window.addEventListener("pageshow", (event) => {
            if (document.body?.dataset?.protected !== "true") return;
            const rootPrefix = /\/(pages|dashboards)\//.test(window.location?.pathname || "") ? "../" : "";
            if (!CP.getToken()) {
                if (document.body?.style) document.body.style.visibility = "hidden";
                const loginUrl = `${rootPrefix}login.html`;
                if (typeof window.location?.replace === "function") window.location.replace(loginUrl);
                else if (window.location) window.location.href = loginUrl;
                return;
            }
            if (event?.persisted) {
                if (document.body?.style) document.body.style.visibility = "hidden";
                const allowedRoles = String(document.body.dataset.allowedRoles || "")
                    .split(",").map((role) => role.trim()).filter(Boolean);
                void CP.requireLogin(allowedRoles).then((user) => {
                    if (user && document.body?.style) document.body.style.visibility = "";
                });
            }
        });
    }

    document.addEventListener("DOMContentLoaded", () => {
        if (typeof document.createElement === "function" && document.head?.appendChild && !document.querySelector?.('link[href*="fonts.googleapis.com"]')) {
            const fontLink = document.createElement("link");
            fontLink.rel = "stylesheet";
            fontLink.href = "https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap";
            fontLink.media = "print";
            fontLink.onload = () => { fontLink.media = "all"; };
            document.head.appendChild(fontLink);
        }

        document.querySelectorAll("[data-current-year]").forEach(element => {
            element.textContent = new Date().getFullYear();
        });

        CP.log("CurePulse application initialized.");
    });

})();
