const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const cors = require("cors");
const http = require("node:http");
const createCorsOptions = require("../src/config/cors");

const request = (url, method, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString()
        }));
    });
    req.on("error", reject);
    req.end();
});

const startCorsServer = async (environment) => {
    const app = express();
    let routeCalls = 0;

    app.use(cors(createCorsOptions(environment)));
    app.get("/api/health", (_req, res) => {
        routeCalls += 1;
        res.status(200).json({ success: true });
    });
    app.post("/api/auth/login", (_req, res) => {
        routeCalls += 1;
        res.status(200).json({ success: true });
    });
    app.use((error, _req, res, next) => {
        if (error.message.startsWith("CORS policy")) {
            return res.status(403).json({
                success: false,
                message: "Request blocked by CORS policy."
            });
        }
        return next(error);
    });

    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));

    return {
        server,
        routeCalls: () => routeCalls,
        url: `http://127.0.0.1:${server.address().port}`
    };
};

const closeServer = (server) => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
});

test("allows the exact development frontend origin", async () => {
    const app = await startCorsServer({ NODE_ENV: "development" });

    try {
        const response = await request(`${app.url}/api/health`, "GET", {
            Origin: "http://127.0.0.1:8080"
        });

        assert.equal(response.statusCode, 200);
        assert.equal(
            response.headers["access-control-allow-origin"],
            "http://127.0.0.1:8080"
        );
        assert.equal(response.headers["access-control-allow-credentials"], "true");
    } finally {
        await closeServer(app.server);
    }
});

test("handles authenticated OPTIONS preflight before the API route", async () => {
    const app = await startCorsServer({ NODE_ENV: "development" });

    try {
        const response = await request(`${app.url}/api/auth/login`, "OPTIONS", {
            Origin: "http://127.0.0.1:8080",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type"
        });
        const allowedMethods = response.headers["access-control-allow-methods"];
        const allowedHeaders = response.headers["access-control-allow-headers"]
            .toLowerCase();

        assert.equal(response.statusCode, 204);
        assert.equal(
            response.headers["access-control-allow-origin"],
            "http://127.0.0.1:8080"
        );
        assert.equal(response.headers["access-control-allow-credentials"], "true");
        assert.match(allowedMethods, /\bPOST\b/);
        assert.match(allowedHeaders, /\bauthorization\b/);
        assert.match(allowedHeaders, /\bcontent-type\b/);
        assert.equal(app.routeCalls(), 0);
    } finally {
        await closeServer(app.server);
    }
});

test("allows a login POST to reach the mocked backend route with CORS headers", async () => {
    const app = await startCorsServer({ NODE_ENV: "development" });

    try {
        const response = await request(`${app.url}/api/auth/login`, "POST", {
            Origin: "http://127.0.0.1:8080",
            "Content-Type": "application/json"
        });

        assert.equal(response.statusCode, 200);
        assert.equal(
            response.headers["access-control-allow-origin"],
            "http://127.0.0.1:8080"
        );
        assert.equal(response.headers["access-control-allow-credentials"], "true");
        assert.equal(app.routeCalls(), 1);
    } finally {
        await closeServer(app.server);
    }
});

test("allows local loopback development ports and IPv6 localhost while still blocking null and external origins", async () => {
    const app = await startCorsServer({ NODE_ENV: "development" });

    try {
        for (const origin of ["http://[::1]:5500", "http://127.0.0.1:5502", "http://localhost:5173"]) {
            const preflight = await request(`${app.url}/api/auth/login`, "OPTIONS", {
                Origin: origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type"
            });
            assert.equal(preflight.statusCode, 204, origin);
            assert.equal(preflight.headers["access-control-allow-origin"], origin, origin);
        }

        const nullOrigin = await request(`${app.url}/api/health`, "GET", { Origin: "null" });
        assert.equal(nullOrigin.statusCode, 403);
        assert.equal(nullOrigin.headers["access-control-allow-origin"], undefined);
    } finally {
        await closeServer(app.server);
    }
});

test("rejects a disallowed origin without allowing it through CORS", async () => {
    const app = await startCorsServer({ NODE_ENV: "development" });

    try {
        const response = await request(`${app.url}/api/auth/login`, "OPTIONS", {
            Origin: "https://untrusted.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type"
        });

        assert.equal(response.statusCode, 403);
        assert.equal(response.headers["access-control-allow-origin"], undefined);
        assert.equal(app.routeCalls(), 0);
    } finally {
        await closeServer(app.server);
    }
});

test("production allows only explicitly configured frontend origins", async () => {
    const app = await startCorsServer({
        NODE_ENV: "production",
        FRONTEND_URL: "https://curepulse.example"
    });

    try {
        const allowed = await request(`${app.url}/api/health`, "GET", {
            Origin: "https://curepulse.example"
        });
        const development = await request(`${app.url}/api/health`, "GET", {
            Origin: "http://127.0.0.1:8080"
        });

        assert.equal(allowed.statusCode, 200);
        assert.equal(
            allowed.headers["access-control-allow-origin"],
            "https://curepulse.example"
        );
        assert.equal(development.statusCode, 403);
        assert.equal(
            development.headers["access-control-allow-origin"],
            undefined
        );
    } finally {
        await closeServer(app.server);
    }
});

test("server.js Express 5 app serves health, preflight, auth, and protected routes for 127.0.0.1:5500 and localhost:5500", async () => {
    const prevEnv = {
        nodeEnv: process.env.NODE_ENV,
        url: process.env.SUPABASE_URL,
        pub: process.env.SUPABASE_PUBLISHABLE_KEY,
        svc: process.env.SUPABASE_SERVICE_ROLE_KEY
    };
    process.env.NODE_ENV = "test";
    process.env.SUPABASE_URL = process.env.SUPABASE_URL || "https://unit-test.invalid";
    process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "unit-test-pub";
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "unit-test-svc";

    const serverPath = require.resolve("../src/server");
    delete require.cache[serverPath];
    const expressApp = require("../src/server");
    const server = expressApp.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://localhost:${server.address().port}`;

    const jsonPost = (path, origin, bodyObj) => new Promise((resolve, reject) => {
        const body = Buffer.from(JSON.stringify(bodyObj));
        const req = http.request(`${baseUrl}${path}`, {
            method: "POST",
            headers: {
                Origin: origin,
                "Content-Type": "application/json",
                Accept: "application/json",
                "Content-Length": body.length
            }
        }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => resolve({
                statusCode: res.statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks).toString()
            }));
        });
        req.on("error", reject);
        req.end(body);
    });

    try {
        for (const origin of ["http://127.0.0.1:5500", "http://localhost:5500"]) {
            const health = await request(`${baseUrl}/api/health`, "GET", { Origin: origin });
            assert.equal(health.statusCode, 200);
            assert.equal(health.headers["access-control-allow-origin"], origin);
            assert.equal(health.headers["cross-origin-resource-policy"], "cross-origin");
            assert.equal(JSON.parse(health.body).success, true);

            const preflight = await request(`${baseUrl}/api/auth/login`, "OPTIONS", {
                Origin: origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type,accept,x-admin-provisioning-key"
            });
            assert.equal(preflight.statusCode, 204);
            assert.equal(preflight.headers["access-control-allow-origin"], origin);
            assert.match(preflight.headers["access-control-allow-headers"].toLowerCase(), /\bx-admin-provisioning-key\b/);
        }

        const loginProbe = await jsonPost("/api/auth/login", "http://127.0.0.1:5500", {});
        assert.equal(loginProbe.statusCode, 400);
        assert.equal(loginProbe.headers["access-control-allow-origin"], "http://127.0.0.1:5500");

        const regProbe = await jsonPost("/api/auth/register", "http://127.0.0.1:5500", {});
        assert.equal(regProbe.statusCode, 400);

        const forgotProbe = await jsonPost("/api/auth/forgot-password", "http://127.0.0.1:5500", {});
        assert.equal(forgotProbe.statusCode, 400);

        const resetProbe = await jsonPost("/api/auth/reset-password", "http://127.0.0.1:5500", {});
        assert.equal(resetProbe.statusCode, 400);

        const protectedProbe = await request(`${baseUrl}/api/patients/me`, "GET", { Origin: "http://127.0.0.1:5500" });
        assert.equal(protectedProbe.statusCode, 401);
        assert.equal(protectedProbe.headers["access-control-allow-origin"], "http://127.0.0.1:5500");
    } finally {
        await closeServer(server);
        delete require.cache[serverPath];
        if (prevEnv.nodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevEnv.nodeEnv;
        if (prevEnv.url === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = prevEnv.url;
        if (prevEnv.pub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
        else process.env.SUPABASE_PUBLISHABLE_KEY = prevEnv.pub;
        if (prevEnv.svc === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        else process.env.SUPABASE_SERVICE_ROLE_KEY = prevEnv.svc;
    }
});
