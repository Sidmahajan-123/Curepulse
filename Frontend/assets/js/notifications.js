(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const $ = (id) => document.getElementById(id);
    const rows = $("notificationRows");
    const message = $("notificationMessage");
    const form = $("notificationForm");
    const formMessage = $("notificationFormMessage");
    let role = "";
    let busy = false;

    const showMessage = (text, isError = false) => {
        if (!message) return;
        message.textContent = text || "";
        message.className = isError ? "auth-feedback error" : "auth-feedback info";
    };

    const showFormMessage = (text, isError = false) => {
        if (!formMessage) return;
        formMessage.textContent = text || "";
        formMessage.className = isError ? "auth-feedback error" : "auth-feedback success";
    };

    const loadNotifications = async ({ refreshCount = true } = {}) => {
        if (!rows) return;
        rows.replaceChildren();
        const loadingRow = rows.insertRow();
        const loadingCell = loadingRow.insertCell();
        loadingCell.colSpan = 6;
        loadingCell.textContent = "Loading notifications…";
        showMessage("");

        try {
            const params = new URLSearchParams();
            const typeFilter = $("notificationTypeFilter")?.value;
            const unreadOnly = $("notificationUnreadOnly")?.checked;
            if (typeFilter) params.set("type", typeFilter);
            if (unreadOnly) params.set("unread", "true");
            const qs = params.toString();
            const result = await CP.get(`${CP.API.NOTIFICATIONS}${qs ? `?${qs}` : ""}`);
            const list = CP.getArray(result);
            renderNotifications(list);
            if (refreshCount) {
                await CP.loadNotificationCount?.();
            }
        } catch (error) {
            rows.replaceChildren();
            const errRow = rows.insertRow();
            const errCell = errRow.insertCell();
            errCell.colSpan = 6;
            errCell.textContent = "Unable to load notifications.";
            showMessage(error?.message || "Unable to load notifications.", true);
        }
    };

    const renderNotifications = (list) => {
        rows.replaceChildren();
        if (!list.length) {
            const tr = rows.insertRow();
            const td = tr.insertCell();
            td.colSpan = 6;
            td.className = "empty-state";
            td.textContent = "No notifications found.";
            return;
        }
        list.forEach((item) => {
            const tr = rows.insertRow();
            tr.insertCell().textContent = item.type || "general";
            tr.insertCell().textContent = item.title || "—";
            tr.insertCell().textContent = item.message || "—";
            tr.insertCell().textContent = item.is_read ? "Read" : "Unread";
            tr.insertCell().textContent = CP.formatDateTime?.(item.created_at) || item.created_at || "—";
            const actions = tr.insertCell();
            if (!item.is_read) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "btn btn-outline";
                btn.textContent = "Mark read";
                btn.dataset.action = "read";
                btn.dataset.id = String(item.notification_id);
                actions.appendChild(btn);
            } else {
                actions.textContent = "—";
            }
        });
    };

    if (rows) {
        rows.addEventListener("click", async (event) => {
            const btn = event.target.closest?.("button[data-action='read']");
            if (!btn || btn.disabled) return;
            btn.disabled = true;
            try {
                await CP.patch(`${CP.API.NOTIFICATIONS}/${encodeURIComponent(btn.dataset.id)}/read`, {});
                await loadNotifications();
            } catch (error) {
                btn.disabled = false;
                showMessage(error?.message || "Unable to mark notification as read.", true);
            }
        });
    }

    if ($("markAllRead")) {
        $("markAllRead").addEventListener("click", async () => {
            const button = $("markAllRead");
            if (button.disabled) return;
            button.disabled = true;
            try {
                await CP.patch(`${CP.API.NOTIFICATIONS}/read-all`, {});
                await loadNotifications();
                showMessage("All notifications marked as read.");
            } catch (error) {
                showMessage(error?.message || "Unable to mark all as read.", true);
            } finally {
                button.disabled = false;
            }
        });
    }

    if ($("refreshNotifications")) {
        $("refreshNotifications").addEventListener("click", () => void loadNotifications());
    }
    if ($("notificationTypeFilter")) {
        $("notificationTypeFilter").addEventListener("change", () => void loadNotifications());
    }
    if ($("notificationUnreadOnly")) {
        $("notificationUnreadOnly").addEventListener("change", () => void loadNotifications());
    }

    if (form) {
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (busy || (role !== "administrator" && role !== "admin")) return;
            showFormMessage("");
            const title = ($("notifTitle")?.value || "").trim();
            const body = ($("notifMessage")?.value || "").trim();
            const type = $("notifType")?.value || "announcement";
            const userIdRaw = ($("notifTargetUserId")?.value || "").trim();
            const targetRole = $("notifTargetRole")?.value || "all";

            if (!title || !body) {
                showFormMessage("Title and message are required.", true);
                return;
            }
            const payload = { title, message: body, type };
            if (userIdRaw) payload.user_id = Number(userIdRaw);
            else payload.role = targetRole;

            const btn = $("sendNotificationBtn");
            busy = true;
            CP.setLoading(btn, true, "Sending…");
            try {
                const res = await CP.post(CP.API.NOTIFICATIONS, payload);
                showFormMessage(res?.message || "Notification sent.");
                form.reset();
                await loadNotifications();
            } catch (error) {
                showFormMessage(error?.message || "Unable to send notification.", true);
            } finally {
                busy = false;
                CP.setLoading(btn, false);
            }
        });
    }

    CP.loadManagementPage = async (user) => {
        role = CP.normalizeRole?.(user?.role) || "";
        await loadNotifications({ refreshCount: false });
    };
})();
