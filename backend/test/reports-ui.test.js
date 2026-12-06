const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(__dirname, "../../Frontend/assets/js/reports.js"), "utf8");

const element = (className = "") => ({
    className, textContent: "", value: "", disabled: false, children: [], handlers: {},
    classList: { contains: (name) => className.split(/\s+/).includes(name) },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) { this.children = children; },
    click() {}
});

const setup = (role, response = { data: [] }) => {
    const ids = new Map();
    let ready;
    const getId = (id) => { if (!ids.has(id)) ids.set(id, element()); return ids.get(id); };
    const welcome = element("welcome-banner");
    const oldPanel = element("dashboard-panel");
    const host = element();
    host.children = [welcome, oldPanel];
    host.querySelector = (selector) => selector === ".dashboard-panel" ? oldPanel : null;
    host.replaceChildren = (...children) => { host.children = children; };
    const idsInMarkup = ["reportForm", "reportCategory", "reportTableBody", "reportTableHead", "reportMessage", "exportReportCsv", "reportStartDate", "reportEndDate", "reportSearch", "reportRowCount", "reportTotalLabel", "reportTotal", "generateReport", "printReport"];
    const createElement = (tag) => {
        const node = element(tag === "section" ? "dashboard-panel" : "");
        node.querySelector = (selector) => {
            const match = selector.match(/^#([\w-]+)$/);
            return match ? getId(match[1]) : null;
        };
        Object.defineProperty(node, "innerHTML", { set() { idsInMarkup.forEach(getId); } });
        return node;
    };
    const document = {
        querySelector: (selector) => selector === ".dashboard-content" ? host : null,
        createElement,
        addEventListener(name, handler) { if (name === "DOMContentLoaded") ready = handler; }
    };
    const calls = [];
    const CP = {
        API: { PATIENTS: "/patients", DOCTORS: "/doctors", APPOINTMENTS: "/appointments", ADMISSIONS: "/admissions", DISCHARGES: "/discharges", BILLS: "/billing/invoices", PAYMENTS: "/billing/payments", LABORATORY: { REPORTS: "/laboratory/reports" }, MEDICINES: "/medicines", DEPARTMENTS: "/departments" },
        normalizeRole: (value) => String(value || "").toLowerCase().replace(/[\s-]+/g, "_"),
        async requireLogin() { return { role }; },
        async get(path) { calls.push(path); return response; },
        getArray: (result) => result?.data || [],
        formatCurrency: (amount) => `$${Number(amount).toFixed(2)}`
    };
    const window = { CurePulse: CP, print() {} };
    vm.runInNewContext(source, { window, document, console, Blob, URL });
    return { ready: async () => { ready(); await new Promise(resolve => setTimeout(resolve, 0)); }, ids, calls, host };
};

test("admin reports load real appointments and render the count", async () => {
    const h = setup("admin", { data: [{ appointment_id: 12, appointment_date: "2026-06-01", patient: { full_name: "Synthetic patient" }, doctor: { full_name: "Synthetic doctor" }, status: "confirmed" }] });
    await h.ready();
    h.ids.get("reportCategory").value = "appointments";
    await h.ids.get("reportForm").handlers.submit({ preventDefault() {} });
    assert.deepEqual(h.calls, ["/appointments"]);
    assert.equal(h.ids.get("reportRowCount").textContent, "1");
    assert.equal(h.ids.get("reportTableBody").children[0].children[1].textContent, "2026-06-01");
});

test("billing staff report options exclude patient and clinical categories", async () => {
    const h = setup("billing_staff");
    await h.ready();
    const options = h.ids.get("reportCategory").children.map(option => option.value);
    assert.deepEqual(options, ["invoices", "payments"]);
});
