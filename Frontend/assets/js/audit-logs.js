(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const $ = (id) => document.getElementById(id);
    const rows = $("auditRows");
    const message = $("auditMessage");
    let page = 1;
    const pageSize = 25;

    const showMessage = (text, isError = false) => {
        if (!message) return;
        message.textContent = text || "";
        message.className = isError ? "auth-feedback error" : "auth-feedback info";
    };

    const loadAuditLogs = async () => {
        if (!rows) return;
        rows.replaceChildren();
        const loading = rows.insertRow();
        const cell = loading.insertCell();
        cell.colSpan = 6;
        cell.textContent = "Loading audit logs…";
        showMessage("");

        const startDate = $("auditStartDate")?.value || "";
        const endDate = $("auditEndDate")?.value || "";
        if (startDate && endDate && startDate > endDate) {
            rows.replaceChildren();
            showMessage("Start date must be on or before end date.", true);
            return;
        }

        try {
            const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
            const search = $("auditSearch")?.value.trim();
            const action = $("auditActionFilter")?.value.trim();
            const resource = $("auditResourceFilter")?.value.trim();
            if (search) params.set("search", search);
            if (action) params.set("action", action);
            if (resource) params.set("resource", resource);
            if (startDate) params.set("start_date", startDate);
            if (endDate) params.set("end_date", endDate);

            const result = await CP.get(`${CP.API.AUDIT_LOGS}?${params.toString()}`);
            const list = CP.getArray(result);
            renderLogs(list);

            const total = result?.pagination?.total ?? list.length;
            if ($("auditPageInfo")) {
                $("auditPageInfo").textContent = `Page ${page} of ${Math.max(1, Math.ceil(total / pageSize))}`;
            }
            if ($("auditPrev")) $("auditPrev").disabled = page <= 1;
            if ($("auditNext")) $("auditNext").disabled = page * pageSize >= total;
            if (!list.length) showMessage("No audit events match your filters.");
        } catch (error) {
            rows.replaceChildren();
            const r = rows.insertRow();
            const c = r.insertCell();
            c.colSpan = 6;
            c.textContent = "Unable to load audit logs.";
            showMessage(error?.message || "Unable to load audit logs.", true);
        }
    };

    const renderLogs = (list) => {
        rows.replaceChildren();
        if (!list.length) {
            const tr = rows.insertRow();
            const td = tr.insertCell();
            td.colSpan = 6;
            td.className = "empty-state";
            td.textContent = "No audit logs found.";
            return;
        }
        list.forEach((log) => {
            const tr = rows.insertRow();
            tr.insertCell().textContent = CP.formatDateTime?.(log.created_at) || log.created_at || "—";
            tr.insertCell().textContent = log.user_id ?? "System/Anon";
            tr.insertCell().textContent = log.action || "—";
            tr.insertCell().textContent = log.resource || "—";
            tr.insertCell().textContent = log.resource_id ?? "—";
            tr.insertCell().textContent = log.metadata ? JSON.stringify(log.metadata) : "{}";
        });
    };

    if ($("refreshAuditLogs")) $("refreshAuditLogs").addEventListener("click", () => { page = 1; void loadAuditLogs(); });
    for (const id of ["auditSearch", "auditActionFilter", "auditResourceFilter", "auditStartDate", "auditEndDate"]) {
        const el = $(id);
        if (el) {
            el.addEventListener(id.endsWith("Date") ? "change" : "input", () => {
                page = 1;
                void loadAuditLogs();
            });
        }
    }
    if ($("auditPrev")) $("auditPrev").addEventListener("click", () => { if (page > 1) { page -= 1; void loadAuditLogs(); } });
    if ($("auditNext")) $("auditNext").addEventListener("click", () => { page += 1; void loadAuditLogs(); });

    CP.loadManagementPage = async (user) => {
        const normalized = CP.normalizeRole?.(user?.role) || String(user?.role || "").toLowerCase();
        if (normalized === "administrator" || normalized === "admin") {
            await loadAuditLogs();
        }
    };
})();
