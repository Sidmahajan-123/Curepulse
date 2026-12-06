const DEFAULT_SUPABASE_TIMEOUT_MS = 10000;

const parseTimeoutMs = (raw = process.env.SUPABASE_REQUEST_TIMEOUT_MS) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 1000 && parsed <= 60000
        ? Math.floor(parsed)
        : DEFAULT_SUPABASE_TIMEOUT_MS;
};

const isUpstreamTimeoutError = (error) => {
    if (!error) return false;
    if (error.isTimeout === true || error.name === "AbortError" || error.name === "TimeoutError") {
        return true;
    }
    const text = `${error.message || ""} ${error.details || ""} ${error.hint || ""}`;
    return /\b(timed out|timeout|aborted|UND_ERR_HEADERS_TIMEOUT|UND_ERR_CONNECT_TIMEOUT)\b/i.test(text);
};

// Wraps Node global fetch with an AbortController deadline so Supabase Auth and
// PostgREST calls fail fast cleanly instead of hanging Express handlers forever.
const createSupabaseFetch = (timeoutMs = parseTimeoutMs(), baseFetch = globalThis.fetch) => {
    const effectiveTimeoutMs = parseTimeoutMs(timeoutMs);

    return async (url, init = {}) => {
        if (typeof baseFetch !== "function") {
            throw new Error("Fetch implementation is unavailable.");
        }

        const controller = new AbortController();
        const externalSignal = init?.signal || null;
        let timedOut = false;

        const onExternalAbort = () => controller.abort();
        if (externalSignal) {
            if (externalSignal.aborted) {
                controller.abort();
            } else if (typeof externalSignal.addEventListener === "function") {
                externalSignal.addEventListener("abort", onExternalAbort, { once: true });
            }
        }

        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, effectiveTimeoutMs);

        try {
            return await baseFetch(url, {
                ...init,
                signal: controller.signal
            });
        } catch (error) {
            if (timedOut || error?.name === "AbortError") {
                const timeoutError = new Error(
                    `Supabase upstream request timed out after ${effectiveTimeoutMs}ms.`
                );
                timeoutError.name = "TimeoutError";
                timeoutError.isTimeout = true;
                timeoutError.status = 504;
                throw timeoutError;
            }
            throw error;
        } finally {
            clearTimeout(timer);
            if (externalSignal && typeof externalSignal.removeEventListener === "function") {
                externalSignal.removeEventListener("abort", onExternalAbort);
            }
        }
    };
};

module.exports = {
    DEFAULT_SUPABASE_TIMEOUT_MS,
    parseTimeoutMs,
    isUpstreamTimeoutError,
    createSupabaseFetch
};
