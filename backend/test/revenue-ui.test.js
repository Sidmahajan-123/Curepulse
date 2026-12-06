const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("revenue page uses the existing report API and date filters", () => {
    const html = fs.readFileSync(
        path.resolve(__dirname, "../../Frontend/pages/revenue.html"),
        "utf8"
    );
    const source = fs.readFileSync(
        path.resolve(__dirname, "../../Frontend/assets/js/revenue.js"),
        "utf8"
    );

    assert.match(html, /id="revenueFilterForm"/);
    assert.match(html, /id="revenueStartDate"/);
    assert.match(html, /id="revenueEndDate"/);
    assert.match(html, /assets\/js\/revenue\.js/);
    assert.match(source, /CP\.API\.REPORTS/);
    assert.match(source, /revenue-trend/);
    assert.match(source, /department-revenue/);
    assert.match(source, /start_date/);
    assert.match(source, /end_date/);
});

test("revenue page contains no hardcoded financial values", () => {
    const html = fs.readFileSync(
        path.resolve(__dirname, "../../Frontend/pages/revenue.html"),
        "utf8"
    );

    assert.doesNotMatch(html, /\b₹[1-9][0-9,]*(?:\.[0-9]{2})?\b/);
    assert.doesNotMatch(html, /\b(?:rs\.?|usd)\s*[1-9][0-9]/i);
});
