const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../Frontend/assets/js/settings.js"),
    "utf8"
);

const makeCell = () => ({
    textContent: "",
    children: [],
    appendChild(child) {
        this.children.push(child);
        return child;
    }
});

const makeRow = () => {
    const row = { cells: [] };
    row.insertCell = () => {
        const cell = makeCell();
        row.cells.push(cell);
        return cell;
    };
    return row;
};

const makeTable = () => ({
    rows: [],
    handlers: {},
    replaceChildren() {
        this.rows = [];
    },
    insertRow() {
        const row = makeRow();
        this.rows.push(row);
        return row;
    },
    addEventListener(name, handler) {
        this.handlers[name] = handler;
    }
});

const harness = ({ responses = {} } = {}) => {
    const calls = [];
    const elements = new Map();
    const getEl = (id) => {
        if (!elements.has(id)) {
            if (id === "settingsRows") elements.set(id, makeTable());
            else if (id === "settingKey") {
                elements.set(id, {
                    value: "",
                    children: [],
                    replaceChildren() {
                        this.children = [];
                    },
                    appendChild(child) {
                        this.children.push(child);
                    }
                });
            } else if (id === "settingsForm") {
                const form = {
                    handlers: {},
                    addEventListener(name, handler) {
                        this.handlers[name] = handler;
                    },
                    querySelector() {
                        return elements.get("settingsSaveButton");
                    }
                };
                elements.set(id, form);
            } else {
                elements.set(id, {
                    textContent: "",
                    value: "",
                    hidden: false,
                    className: "",
                    children: [],
                    appendChild(child) {
                        this.children.push(child);
                        return child;
                    },
                    scrollIntoView() {}
                });
            }
        }
        return elements.get(id);
    };

    const CP = {
        API: { SETTINGS: "/settings" },
        getArray(response) {
            if (Array.isArray(response)) return response;
            for (const key of ["data", "settings"]) {
                if (Array.isArray(response?.[key])) return response[key];
            }
            return [];
        },
        setLoading(button, loading) {
            if (button) button.disabled = loading;
        },
        clearSession() {
            this.cleared = true;
        },
        getRootPrefix() {
            return "../";
        },
        async get(url) {
            calls.push({ url, method: "GET" });
            if (!(url in responses)) throw new Error(`Unexpected ${url}`);
            return responses[url];
        },
        async post(url, body) {
            calls.push({ url, method: "POST", body });
            return responses[url] || {};
        },
        async put(url, body) {
            calls.push({ url, method: "PUT", body });
            return responses[url] || {};
        }
    };

    const document = {
        getElementById: getEl,
        createElement: () => ({ value: "", textContent: "", dataset: {}, appendChild() {} })
    };
    const window = { CurePulse: CP, location: { href: "" } };

    vm.runInNewContext(source, { window, document, console, JSON, encodeURIComponent, setTimeout });
    return { calls, getEl, CP };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

test("settings view renders only allowlisted keys", async () => {
    const h = harness({
        responses: {
            "/settings": {
                data: [
                    { setting_key: "hospital_name", setting_value: { value: "X" }, description: "Name" },
                    { setting_key: "service_role_key", setting_value: { value: "secret" }, description: "Secret" }
                ]
            }
        }
    });
    await flush();

    const table = h.getEl("settingsRows");
    assert.equal(table.rows.length, 1);
    assert.equal(table.rows[0].cells[0].textContent, "hospital_name");
    assert.equal(
        table.rows.some((row) => row.cells[0].textContent === "service_role_key"),
        false
    );
});

test("editing an existing setting sends a scoped PUT", async () => {
    const h = harness({
        responses: {
            "/settings": {
                data: [
                    { setting_key: "hospital_name", setting_value: { value: "X" }, description: "Name" }
                ]
            }
        }
    });
    await flush();

    const table = h.getEl("settingsRows");
    const editButton = table.rows[0].cells[3].children.find(
        (child) => child.dataset?.action === "edit"
    );
    table.handlers.click({ target: { closest: () => editButton } });

    h.getEl("settingValue").value = '{"value":"Y"}';
    h.getEl("settingDescription").value = "Updated";
    await h.getEl("settingsForm").handlers.submit({ preventDefault() {} });
    await flush();

    const put = h.calls.find((call) => call.method === "PUT");
    assert.equal(put.url, "/settings/hospital_name");
    assert.deepEqual(put.body.setting_value, { value: "Y" });
    assert.equal(put.body.description, "Updated");
});

test("invalid JSON values are blocked before any write", async () => {
    const h = harness({
        responses: {
            "/settings": { data: [] }
        }
    });
    await flush();

    h.getEl("settingKey").value = "hospital_name";
    h.getEl("settingValue").value = "not json";
    await h.getEl("settingsForm").handlers.submit({ preventDefault() {} });

    assert.match(h.getEl("settingsFormFeedback").textContent, /valid JSON/);
    assert.equal(h.calls.some((call) => call.method === "POST" || call.method === "PUT"), false);
});

test("unsupported setting keys are blocked client-side", async () => {
    const h = harness({
        responses: {
            "/settings": { data: [] }
        }
    });
    await flush();

    h.getEl("settingKey").value = "service_role_key";
    h.getEl("settingValue").value = '{"value":"x"}';
    await h.getEl("settingsForm").handlers.submit({ preventDefault() {} });

    assert.match(h.getEl("settingsFormFeedback").textContent, /Select an editable setting/);
    assert.equal(h.calls.some((call) => call.method === "POST" || call.method === "PUT"), false);
});