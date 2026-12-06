const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const createAuthRateLimit = require("../src/middleware/authRateLimit");

const requestStatus = (url) => new Promise((resolve, reject) => {
    http.get(url, (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
    }).on("error", reject);
});

test("authentication rate limit rejects requests after the configured limit", async () => {
    const app = express();
    app.get(
        "/auth/login",
        createAuthRateLimit({ limit: 1, windowMs: 60_000 }),
        (_req, res) => res.status(200).end()
    );

    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const address = server.address();
    const url = `http://127.0.0.1:${address.port}/auth/login`;

    try {
        assert.equal(await requestStatus(url), 200);
        assert.equal(await requestStatus(url), 429);
    } finally {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        });
    }
});
