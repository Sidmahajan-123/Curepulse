const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../Frontend/assets/js/medical-history.js"),
    "utf8"
);

const element = () => ({
    value: "", textContent: "", hidden: false, disabled: false, required: false,
    readOnly: false, dataset: {}, attributes: {}, children: [], handlers: {},
    addEventListener(name, handler) { this.handlers[name] = handler; },
    setAttribute(name, value) { this.attributes[name] = value; },
    appendChild(child) { this.children.push(child); return child; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    reset() { this.value = ""; },
    scrollIntoView() {}
});

const setup = ({ role = "doctor", records = [], failGet = null } = {}) => {
    const elements = new Map();
    const calls = [];
    let ready;
    const getElementById = (id) => {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
    };
    const document = {
        getElementById,
        createElement: element,
        createTextNode: (text) => ({ textContent: text }),
        addEventListener(name, handler) { if (name === "DOMContentLoaded") ready = handler; }
    };
    const CP = {
        API: { MEDICAL_RECORDS: "/medical-records" },
        normalizeRole: (value) => String(value || "").toLowerCase(),
        async requireLogin() { return { role }; },
        getArray: (response) => response?.data || [],
        formatDate: (date) => date || "—",
        async get(url) { calls.push({ method: "GET", url }); if (failGet) throw failGet; return { data: records }; },
        async post(url, body) { calls.push({ method: "POST", url, body }); return { success: true }; },
        async put(url, body) { calls.push({ method: "PUT", url, body }); return { success: true }; }
    };
    vm.runInNewContext(source, { window: { CurePulse: CP }, document, console, encodeURIComponent });
    return { calls, getElementById, ready: () => ready() };
};

test("patient history page uses the scoped read endpoint and has no create action", async () => {
    const h = setup({ role: "patient", records: [{ record_id: 9, patient_id: 4, diagnosis: "Synthetic" }] });
    await h.ready();
    assert.deepEqual(h.calls.map(({ method, url }) => ({ method, url })), [{ method: "GET", url: "/medical-records" }]);
    assert.equal(h.getElementById("addMedicalRecord").hidden, true);
    assert.equal(h.getElementById("medicalHistoryTableBody").children.length, 1);
});

test("doctor create uses existing API and does not submit a browser-supplied doctor ID", async () => {
    const h = setup({ role: "doctor" });
    await h.ready();
    h.getElementById("addMedicalRecord").handlers.click();
    h.getElementById("medicalPatientId").value = "4";
    h.getElementById("medicalAppointmentId").value = "7";
    h.getElementById("medicalDiagnosis").value = "Synthetic diagnosis";
    await h.getElementById("medicalRecordForm").handlers.submit({ preventDefault() {} });
    const create = h.calls.find((call) => call.method === "POST");
    assert.equal(create.url, "/medical-records");
    assert.equal(create.body.patient_id, "4");
    assert.equal(create.body.appointment_id, "7");
    assert.equal(Object.hasOwn(create.body, "doctor_id"), false);
});

test("history page shows API failures without reporting successful access", async () => {
    const h = setup({ role: "patient", failGet: new Error("Records unavailable") });
    await h.ready();
    assert.match(h.getElementById("medicalHistoryMessage").textContent, /Records unavailable/);
});
