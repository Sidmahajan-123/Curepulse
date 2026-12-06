(() => {
    "use strict";
    const CP = window.CurePulse;
    if (!CP) return;
    const $ = (id) => document.getElementById(id);
    const table = $("settingsRows");
    if (!table) return;

    // Must mirror backend/src/config/settingsAllowlist.js EDITABLE_SETTING_KEYS.
    // Only these non-sensitive operational keys may be viewed/edited here.
    const ALLOWED_KEYS = [
        "hospital_name",
        "hospital_email",
        "hospital_phone",
        "hospital_address",
        "currency",
        "timezone",
        "appointment_slot_minutes",
        "appointment_booking_horizon_days",
        "appointment_working_hours",
        "support_email"
    ];

    const keySelect = $("settingKey");
    const valueInput = $("settingValue");
    const descriptionInput = $("settingDescription");
    const form = $("settingsForm");
    const formFeedback = $("settingsFormFeedback");

    const message = (text, error = false) => {
        const node = $("settingsMessage");
        if (!node) return;
        node.hidden = !text;
        node.textContent = text || "";
        node.className = error ? "auth-feedback error" : "auth-feedback info";
    };
    const formMessage = (text, error = false) => {
        if (!formFeedback) return;
        formFeedback.textContent = text || "";
        formFeedback.className = error ? "auth-feedback error" : "auth-feedback info";
    };

    const parseValue = (raw) => {
        let parsed;
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { error: "Value must be valid JSON." };
        }
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { error: "Value must be a JSON object." };
        }
        return { value: parsed };
    };

    const populateSelect = () => {
        if (!keySelect) return;
        keySelect.replaceChildren();
        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "Select setting";
        keySelect.appendChild(placeholder);
        ALLOWED_KEYS.forEach((key) => {
            const option = document.createElement("option");
            option.value = key;
            option.textContent = key;
            keySelect.appendChild(option);
        });
    };

    const rows = () => Array.from(table.rows || []);

    const render = (settings) => {
        table.replaceChildren();
        const allowed = settings.filter((setting) =>
            ALLOWED_KEYS.includes(setting.setting_key)
        );
        if (!allowed.length) {
            const row = table.insertRow();
            const cell = row.insertCell();
            cell.colSpan = 4;
            cell.className = "empty-state";
            cell.textContent = "No editable settings configured.";
            return;
        }
        allowed.forEach((setting) => {
            const row = table.insertRow();
            row.insertCell().textContent = setting.setting_key;
            row.insertCell().textContent = setting.description || "—";
            let display = "—";
            try {
                display = JSON.stringify(setting.setting_value);
            } catch {
                display = "—";
            }
            row.insertCell().textContent = display;
            const actions = row.insertCell();
            const button = document.createElement("button");
            button.type = "button";
            button.className = "btn btn-outline";
            button.textContent = "Edit";
            button.dataset.action = "edit";
            button.dataset.key = setting.setting_key;
            actions.appendChild(button);
        });
    };

    const loadSettings = async () => {
        message("Loading settings…");
        try {
            const result = await CP.get(CP.API.SETTINGS);
            const settings = CP.getArray(result);
            render(settings);
            message(settings.length ? "" : "No settings found.");
        } catch (error) {
            table.replaceChildren();
            const row = table.insertRow();
            const cell = row.insertCell();
            cell.colSpan = 4;
            cell.className = "empty-state";
            cell.textContent = "Unable to load settings.";
            message(error.message || "Unable to load settings.", true);
            if (error.status === 401) {
                CP.clearSession();
                window.location.href = `${CP.getRootPrefix()}login.html`;
            }
        }
    };

    const beginEdit = (key) => {
        const row = rows().find((item) => item.cells[0]?.textContent === key);
        if (keySelect) keySelect.value = key;
        if (valueInput) {
            const raw = row?.cells[2]?.textContent;
            valueInput.value = !raw || raw === "—" ? "" : raw;
        }
        if (descriptionInput) {
            const raw = row?.cells[1]?.textContent;
            descriptionInput.value = !raw || raw === "—" ? "" : raw;
        }
        formMessage("");
        form?.scrollIntoView?.({ behavior: "smooth" });
    };

    table.addEventListener("click", (event) => {
        const button = event.target.closest?.("button[data-action]");
        if (button) beginEdit(button.dataset.key);
    });

    if (form) {
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const key = keySelect?.value || "";
            if (!ALLOWED_KEYS.includes(key)) {
                formMessage("Select an editable setting.", true);
                return;
            }
            const parsed = parseValue(valueInput?.value || "");
            if (parsed.error) {
                formMessage(parsed.error, true);
                return;
            }
            const description = (descriptionInput?.value || "").trim() || null;
            const exists = rows().some((row) => row.cells[0]?.textContent === key);
            const button = form.querySelector('button[type="submit"]');
            try {
                CP.setLoading(button, true, "Saving…");
                if (exists) {
                    await CP.put(`${CP.API.SETTINGS}/${encodeURIComponent(key)}`, {
                        setting_value: parsed.value,
                        description
                    });
                } else {
                    await CP.post(CP.API.SETTINGS, {
                        setting_key: key,
                        setting_value: parsed.value,
                        description
                    });
                }
                formMessage("Setting saved.");
                await loadSettings();
            } catch (error) {
                formMessage(error.message || "Unable to save setting.", true);
            } finally {
                CP.setLoading(button, false);
            }
        });
    }

    populateSelect();
    CP.loadManagementPage = loadSettings;
    if (typeof CP.requireLogin !== "function") {
        loadSettings();
    }
})();