(() => {
    "use strict";

   const DEFAULT_LOCAL_ORIGIN = "http://localhost:5000";
    // PRODUCTION: if the API is hosted on a different origin than this frontend,
    // set it here once (no trailing slash, with or without "/api"), e.g.
    // "https://api.your-hospital-domain.com". Leave empty when the API is served
    // from the same origin under /api (reverse proxy).
    const PRODUCTION_API_BASE_URL = "https://curepulsehms.onrender.com";

    if (typeof window !== "undefined") {
        const isFile = window.location?.protocol === "file:";
        const isLocalHost = ["localhost", "127.0.0.1", "::1", "[::1]", ""].includes(
            window.location?.hostname || ""
        );

        if (!isFile && !isLocalHost && PRODUCTION_API_BASE_URL && !window.CUREPULSE_API_BASE_URL) {
            const cleaned = PRODUCTION_API_BASE_URL.replace(/\/+$/, "");
            window.CUREPULSE_API_BASE_URL = cleaned.endsWith("/api") ? cleaned : `${cleaned}/api`;
        }

        if ((isFile || isLocalHost) && !window.CUREPULSE_API_BASE_URL) {
            window.API_BASE_URL = window.API_BASE_URL || DEFAULT_LOCAL_ORIGIN;
            window.CUREPULSE_API_BASE_URL = `${DEFAULT_LOCAL_ORIGIN}/api`;
        }
    }
})();
