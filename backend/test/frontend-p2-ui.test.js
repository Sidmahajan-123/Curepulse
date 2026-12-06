const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const jsRoot = path.resolve(__dirname, "../../Frontend/assets/js");
const htmlRoot = path.resolve(__dirname, "../../Frontend/pages");

const makeNode = (id = "") => {
    const handlers = {};
    const node = {
        id,
        value: "",
        checked: false,
        disabled: false,
        hidden: false,
        textContent: "",
        innerHTML: "",
        className: "",
        dataset: {},
        style: {},
        rows: [],
        cells: [],
        children: [],
        options: [{ outerHTML: '<option value="">All</option>' }],
        elements: {},
        setAttribute() {},
        removeAttribute() {},
        appendChild(child) { this.children.push(child); return child; },
        append(...items) { this.children.push(...items); },
        replaceChildren(...items) { this.rows = []; this.children = [...items]; },
        addEventListener(name, fn) { handlers[name] = fn; },
        handlers,
        reset() {},
        scrollIntoView() {},
        querySelector() { return makeNode(); },
        querySelectorAll() { return []; },
        closest() { return null; },
        createTHead() { return { insertRow: () => makeNode() }; },
        createTBody() { return makeNode(); },
        insertRow() {
            const r = makeNode();
            r.insertCell = () => {
                const c = makeNode();
                r.cells.push(c);
                return c;
            };
            this.rows.push(r);
            return r;
        }
    };
    return node;
};

const runFrontendModule = (file, { role = "admin", ids = [], responses = {} } = {}) => {
    const map = new Map();
    for (const id of ids) map.set(id, makeNode(id));
    const calls = [];
    const CP = {
        API: {
            STAFF: "/staff",
            DEPARTMENTS: "/departments",
            PRESCRIPTIONS: "/prescriptions",
            NOTIFICATIONS: "/notifications",
            MEDICINES: "/medicines",
            MEDICINE_BATCHES: "/medicine-batches",
            STOCK_MOVEMENTS: "/stock-movements",
            AUDIT_LOGS: "/audit-logs"
        },
        normalizeRole: (r) => String(r || "").trim().toLowerCase().replace(/[\s-]+/g, "_"),
        getRole: () => role,
        isAuthenticated: () => false,
        formatDate: (v) => v || "—",
        formatDateTime: (v) => v || "—",
        setLoading() {},
        getArray: (res) => res?.data || res?.departments || [],
        async get(url) { calls.push(["GET", url]); return responses[url] ?? { data: [] }; },
        async post(url, body) { calls.push(["POST", url, body]); return { success: true }; },
        async put(url, body) { calls.push(["PUT", url, body]); return { success: true }; },
        async patch(url, body) { calls.push(["PATCH", url, body]); return { success: true }; },
        async delete(url) { calls.push(["DELETE", url]); return { success: true }; },
        loadNotificationCount: async () => {}
    };
    const document = {
        getElementById: (id) => map.get(id) || null,
        createElement: (tag) => makeNode(tag)
    };
    const window = { CurePulse: CP, confirm: () => true };
    vm.runInNewContext(fs.readFileSync(path.join(jsRoot, file), "utf8"), { window, document, console, URLSearchParams });
    return { CP, map, calls };
};

test("prescriptions.js loads prescription list and blocks invalid JSON submission", async () => {
    const { CP, map, calls } = runFrontendModule("prescriptions.js", {
        role: "doctor",
        ids: [
            "prescriptionRows", "prescriptionMessage", "prescriptionDetailPanel", "prescriptionDetail",
            "prescriptionForm", "prescriptionFormMessage", "rxPatient", "rxDoctor", "rxNotes", "rxItems",
            "rxSave", "rxCancelEdit", "refreshPrescriptions", "prescriptionSearch"
        ],
        responses: {
            "/prescriptions": { data: [{ prescription_id: 1, patient_id: 2, doctor_id: 3, notes: "Take daily" }] }
        }
    });

    await CP.loadManagementPage({ role: "doctor" });
    assert.equal(calls.length, 1);
    assert.equal(map.get("prescriptionRows").rows.length, 1);
    assert.equal(map.get("prescriptionRows").rows[0].cells[0].textContent, "#1");

    map.get("rxItems").value = "not-json";
    await map.get("prescriptionForm").handlers.submit({ preventDefault() {} });
    assert.equal(calls.length, 1);
    assert.match(map.get("prescriptionFormMessage").textContent, /valid JSON/i);
});

test("notifications.js loads notifications and triggers mark-all-read", async () => {
    const { CP, map, calls } = runFrontendModule("notifications.js", {
        role: "patient",
        ids: [
            "notificationRows", "notificationMessage", "markAllRead", "refreshNotifications",
            "notificationTypeFilter", "notificationUnreadOnly"
        ],
        responses: {
            "/notifications": {
                data: [{ notification_id: 5, type: "prescription", title: "Rx Ready", message: "Issued", is_read: false }]
            }
        }
    });

    await CP.loadManagementPage({ role: "patient" });
    assert.equal(map.get("notificationRows").rows.length, 1);
    await map.get("markAllRead").handlers.click();
    assert.ok(calls.some(([m, u]) => m === "PATCH" && u === "/notifications/read-all"));
});

test("medicines.js loads catalog, batches, and stock movements", async () => {
    const { CP, map, calls } = runFrontendModule("medicines.js", {
        role: "pharmacist",
        ids: [
            "medicineForm", "medicineRows", "medicineMessage", "medicineFormTitle", "medicineFormPanel",
            "addMedicine", "cancelMedicine", "medicineSearch", "batchRows", "batchMessage",
            "movementRows", "batchMedicineFilter", "batchMedicineId", "addBatchBtn", "cancelBatchBtn",
            "refreshBatches", "refreshMovements", "batchForm", "stockOperationForm"
        ],
        responses: {
            "/medicines": { data: [{ medicine_id: 1, medicine_name: "Amoxicillin", unit_price: 25, status: "active" }] },
            "/medicine-batches": { data: [{ batch_id: 10, medicine_id: 1, batch_number: "B1", quantity: 5, is_low_stock: true }] },
            "/stock-movements": { data: [{ movement_id: 99, batch_id: 10, movement_type: "stock_in", quantity: 5, user_id: 4 }] }
        }
    });

    await CP.loadManagementPage({ role: "pharmacist" });
    assert.ok(calls.some(([, u]) => u === "/medicines"));
    assert.ok(calls.some(([, u]) => u === "/medicine-batches"));
    assert.ok(calls.some(([, u]) => u === "/stock-movements"));
    assert.equal(map.get("batchRows").rows.length, 1);
    assert.equal(map.get("movementRows").rows.length, 1);
});

test("audit-logs.js loads paginated audit events for admin and rejects invalid date range", async () => {
    const { CP, map, calls } = runFrontendModule("audit-logs.js", {
        role: "admin",
        ids: [
            "auditRows", "auditMessage", "auditSearch", "auditActionFilter", "auditResourceFilter",
            "auditStartDate", "auditEndDate", "auditPageInfo", "auditPrev", "auditNext", "refreshAuditLogs"
        ],
        responses: {
            "/audit-logs?page=1&pageSize=25": {
                data: [{ log_id: 1, user_id: 1, action: "AUTH_LOGIN_SUCCESS", resource: "auth", resource_id: "1", metadata: {} }],
                pagination: { page: 1, pageSize: 25, total: 1 }
            }
        }
    });

    await CP.loadManagementPage({ role: "admin" });
    assert.equal(map.get("auditRows").rows.length, 1);

    map.get("auditStartDate").value = "2026-12-10";
    map.get("auditEndDate").value = "2026-12-01";
    await map.get("auditStartDate").handlers.change();
    assert.equal(calls.length, 1);
    assert.match(map.get("auditMessage").textContent, /Start date/i);
});

test("new and updated HTML pages include config.js before app.js and audit-logs.html restricts to administrator", () => {
    for (const page of ["staff.html", "prescriptions.html", "notifications.html", "medicines.html", "audit-logs.html"]) {
        const html = fs.readFileSync(path.join(htmlRoot, page), "utf8");
        const cfgIdx = html.indexOf("assets/js/config.js");
        const appIdx = html.indexOf("assets/js/app.js");
        assert.ok(cfgIdx !== -1 && appIdx !== -1 && cfgIdx < appIdx, `${page} must load config.js before app.js`);
    }
    const auditHtml = fs.readFileSync(path.join(htmlRoot, "audit-logs.html"), "utf8");
    assert.match(auditHtml, /data-allowed-roles="administrator"/);
});
