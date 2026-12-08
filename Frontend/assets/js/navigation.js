
/* ==========================================================
   CUREPULSE - NAVIGATION MODULE
   FILE: frontend/assets/js/navigation.js

   Features:
   - Active sidebar links
   - User name and role
   - User avatar initials
   - Logout
   - Mobile sidebar
   - Role-specific navigation visibility
========================================================== */

(() => {
    "use strict";

    const CP = window.CurePulse;

    if (!CP) {
        console.error("app.js must be loaded first.");
        return;
    }

    if (document.body?.dataset.protected === "true") {
        document.body.style.visibility = "hidden";
    }

    /* ------------------------------------------------------
       1. ROLE NORMALIZATION
    ------------------------------------------------------ */

    function normalizeRole(role) {
        if (CP.normalizeRole) return CP.normalizeRole(role);
        const normalized = String(role || "").toLowerCase().trim().replace(/[\s-]+/g, "_");
        return normalized === "admin" ? "administrator" : normalized;
    }

    const navigationByRole = {
        administrator: [
            ["Dashboard", "dashboards/admin.html"],
            ["Patients", "pages/patients.html"],
            ["Doctors", "pages/doctors.html"],
            ["Staff Management", "pages/staff.html"],
            ["Departments", "pages/departments.html"],
            ["Appointments", "pages/appointments.html"],
            ["Admissions", "pages/admissions.html"],
            ["Discharges", "pages/discharges.html"],
            ["Wards & Beds", "pages/wards.html"],
            ["Bed Availability", "pages/beds.html"],
            ["Billing", "pages/billing.html"],
            ["Pharmacy", "pages/medicines.html"],
            ["Prescriptions", "pages/prescriptions.html"],
            ["Laboratory", "pages/lab-reports.html"],
            ["Medical History", "pages/medical-history.html"],
            ["Reports & Analytics", "pages/reports.html"],
            ["Revenue", "pages/revenue.html"],
            ["Audit Logs", "pages/audit-logs.html"],
            ["Notifications", "pages/notifications.html"],
            ["Settings", "pages/settings.html"]
        ],
        doctor: [
            ["Dashboard", "dashboards/doctor.html"],
            ["My Appointments", "pages/appointments.html"],
            ["My Patients", "pages/patients.html"],
            ["Medical Records", "pages/medical-history.html"],
            ["Prescriptions", "pages/prescriptions.html"],
            ["Laboratory Requests", "pages/lab-reports.html"],
            ["Admissions", "pages/admissions.html"],
            ["Discharges", "pages/discharges.html"],
            ["Doctors", "pages/doctors.html"],
            ["Departments", "pages/departments.html"],
            ["Notifications", "pages/notifications.html"]
        ],
        patient: [
            ["Dashboard", "dashboards/patient.html"],
            ["Appointments", "pages/appointments.html"],
            ["Find Doctors", "pages/doctors.html"],
            ["Medical Records", "pages/medical-history.html"],
            ["Prescriptions", "pages/prescriptions.html"],
            ["Laboratory Reports", "pages/lab-reports.html"],
            ["Admissions", "pages/admissions.html"],
            ["Discharges", "pages/discharges.html"],
            ["My Bills", "pages/billing.html"],
            ["Notifications", "pages/notifications.html"]
        ],
        receptionist: [
            ["Dashboard", "dashboards/receptionist.html"],
            ["Patient Registration", "pages/patients.html"],
            ["Appointments", "pages/appointments.html"],
            ["Admissions", "pages/admissions.html"],
            ["Discharges", "pages/discharges.html"],
            ["Bed Availability", "pages/beds.html"],
            ["Wards", "pages/wards.html"],
            ["Doctors", "pages/doctors.html"],
            ["Departments", "pages/departments.html"],
            ["Notifications", "pages/notifications.html"]
        ],
        pharmacist: [
            ["Dashboard", "dashboards/pharmacist.html"],
            ["Medicines & Inventory", "pages/medicines.html"],
            ["Prescriptions", "pages/prescriptions.html"],
            ["Notifications", "pages/notifications.html"]
        ],
        laboratory_staff: [
            ["Dashboard", "dashboards/laboratory.html"],
            ["Lab Reports & Tests", "pages/lab-reports.html"],
            ["Notifications", "pages/notifications.html"]
        ],
        billing_staff: [
            ["Dashboard", "dashboards/billing.html"],
            ["Invoices & Payments", "pages/billing.html"],
            ["Revenue", "pages/revenue.html"],
            ["Billing Reports", "pages/reports.html"],
            ["Notifications", "pages/notifications.html"]
        ],
        department_head: [
            ["Dashboard", "dashboards/department-head.html"],
            ["Doctors", "pages/doctors.html"],
            ["Staff", "pages/staff.html"],
            ["Departments", "pages/departments.html"],
            ["Appointments", "pages/appointments.html"],
            ["Department Reports", "pages/reports.html"],
            ["Notifications", "pages/notifications.html"]
        ]
    };

    function getNavIconSvg(label) {
        const key = String(label || "").toLowerCase();
        const wrap = (inner) => `<svg class="nav-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
        if (key.includes("home")) return wrap('<path d="M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>');
        if (key.includes("dashboard") || key.includes("overview")) return wrap('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>');
        if (key.includes("patient")) return wrap('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>');
        if (key.includes("doctor") || key.includes("staff")) return wrap('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>');
        if (key.includes("appointment")) return wrap('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>');
        if (key.includes("bill") || key.includes("invoice") || key.includes("revenue") || key.includes("payment")) return wrap('<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/>');
        if (key.includes("medicine") || key.includes("pharmacy") || key.includes("prescription")) return wrap('<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><line x1="8.5" y1="8.5" x2="15.5" y2="15.5"/>');
        if (key.includes("lab")) return wrap('<path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/>');
        if (key.includes("admission") || key.includes("ward") || key.includes("bed") || key.includes("discharge")) return wrap('<path d="M2 17h20"/><path d="M4 17V7h16v10"/><path d="M4 11h16"/><path d="M8 11V7"/>');
        if (key.includes("report") || key.includes("analytics") || key.includes("audit") || key.includes("record") || key.includes("history")) return wrap('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>');
        if (key.includes("notif")) return wrap('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>');
        if (key.includes("setting")) return wrap('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.72 0-1.25.4-1.51 1Z"/>');
        if (key.includes("profile")) return wrap('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>');
        return wrap('<circle cx="12" cy="12" r="9"/><path d="M12 8v8"/><path d="M8 12h8"/>');
    }

    function formatRoleLabel(roleValue) {
        return String(roleValue || "Hospital User")
            .replaceAll("_", " ")
            .replace(/\b\w/g, (character) => character.toUpperCase());
    }

    function escapeHtml(text) {
        return String(text ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;");
    }

    /**
     * Loads the authenticated user's notifications inside the common header dropdown.
     * Justification: Allows clinicians, staff, and patients to act on role-relevant updates
     * immediately from any dashboard without leaving their active workspace.
     */
    async function loadHeaderNotifications(listHost) {
        if (!listHost || !CP.isAuthenticated?.()) return;
        if (listHost.dataset.loaded === "true" || listHost.dataset.loading === "true") return;
        listHost.dataset.loading = "true";
        listHost.innerHTML = '<div class="cp-notif-empty">Loading notifications…</div>';
        try {
            const response = await CP.get(CP.API.NOTIFICATIONS);
            const items = CP.getArray ? CP.getArray(response) : (response?.data || []);
            if (!items.length) {
                listHost.innerHTML = '<div class="cp-notif-empty">No notifications for your account yet.</div>';
                listHost.dataset.loaded = "true";
                return;
            }
            listHost.replaceChildren();
            items.slice(0, 8).forEach((item) => {
                const row = document.createElement("div");
                row.className = `cp-notif-item${item.is_read ? " is-read" : " is-unread"}`;
                const meta = item.created_at ? (CP.formatDateTime?.(item.created_at) || item.created_at) : "";
                const typeTag = String(item.type || "general").replaceAll("_", " ");
                row.innerHTML = `<div class="cp-notif-item-head"><span class="cp-notif-type">${escapeHtml(typeTag)}</span><span class="cp-notif-state">${item.is_read ? "Read" : "Unread"}</span></div>
                    <strong class="cp-notif-title">${escapeHtml(item.title || "Hospital Update")}</strong>
                    <p class="cp-notif-msg">${escapeHtml(item.message || "")}</p>
                    <div class="cp-notif-item-foot"><small>${escapeHtml(meta)}</small></div>`;
                if (!item.is_read && item.notification_id != null) {
                    const markBtn = document.createElement("button");
                    markBtn.type = "button";
                    markBtn.className = "cp-notif-mark-btn";
                    markBtn.textContent = "Mark as Read";
                    markBtn.addEventListener("click", async (ev) => {
                        ev.stopPropagation();
                        markBtn.disabled = true;
                        try {
                            await CP.patch(`${CP.API.NOTIFICATIONS}/${encodeURIComponent(item.notification_id)}/read`, {});
                            const cur = Number(document.getElementById("notificationCount")?.textContent || 0);
                            if (cur > 0) updateNotificationCounter(cur - 1);
                            delete listHost.dataset.loaded;
                            await Promise.all([loadHeaderNotifications(listHost), loadNotificationCount()]);
                        } catch (err) {
                            markBtn.disabled = false;
                            CP.handleError?.(err);
                        }
                    });
                    row.querySelector(".cp-notif-item-foot")?.appendChild(markBtn);
                }
                listHost.appendChild(row);
            });
            listHost.dataset.loaded = "true";
        } catch (error) {
            listHost.innerHTML = `<div class="cp-notif-empty is-error">${escapeHtml(error?.message || "Unable to load notifications right now.")}</div>`;
            const retry = document.createElement("button");
            retry.type = "button";
            retry.className = "cp-notif-mark-btn";
            retry.textContent = "Retry";
            retry.addEventListener("click", () => {
                delete listHost.dataset.loaded;
                void loadHeaderNotifications(listHost);
            });
            listHost.appendChild(retry);
        } finally {
            delete listHost.dataset.loading;
        }
    }

    function getRootPrefix() { return CP.getRootPrefix?.() || ""; }

    function installWorkspaceStyles() {
        if (!document.querySelector('link[data-curepulse-workspace]')) {
            const responsiveLink = document.querySelector('link[href*="responsive.css"]');
            const insertStyle = (el) => {
                if (responsiveLink?.parentNode) responsiveLink.parentNode.insertBefore(el, responsiveLink);
                else document.head.appendChild(el);
            };
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = `${getRootPrefix()}assets/css/workspace.css`;
            link.dataset.curepulseWorkspace = "true";
            insertStyle(link);
            const dashboardStates = document.createElement("link");
            dashboardStates.rel = "stylesheet";
            dashboardStates.href = `${getRootPrefix()}assets/css/dashboard-states.css`;
            dashboardStates.dataset.curepulseDashboardStates = "true";
            insertStyle(dashboardStates);
            const visuals = document.createElement("script");
            visuals.src = `${getRootPrefix()}assets/js/visuals.js`;
            visuals.defer = true;
            document.head.appendChild(visuals);
        }
        const brandTitle = document.querySelector(".sidebar-brand h2");
        if (brandTitle && !brandTitle.querySelector(".sidebar-brand-logo")) {
            const logo = document.createElement("img");
            logo.src = `${getRootPrefix()}assets/images/branding/curepulse-logo-white.png`;
            logo.alt = "CurePulse logo";
            logo.className = "sidebar-brand-logo";
            logo.width = 28;
            logo.height = 28;
            brandTitle.prepend(logo);
        }
    }

    function renderRoleNavigation(user) {
        const links = navigationByRole[normalizeRole(user?.role)];
        const nav = document.querySelector(".sidebar-nav");
        if (!links || !nav) return;
        const prefix = getRootPrefix();
        nav.replaceChildren();
        const makeNavLink = (label, href) => {
            const link = document.createElement("a");
            link.href = href;
            link.className = "nav-link";
            link.innerHTML = `${getNavIconSvg(label)}<span></span>`;
            link.querySelector("span").textContent = label;
            return link;
        };
        links.forEach(([label, path]) => {
            nav.appendChild(makeNavLink(label, `${prefix}${path}`));
        });
        nav.appendChild(makeNavLink("My Profile", `${prefix}pages/profile.html`));
    }

    function createHeaderLogoutButton() {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-outline header-logout-btn";
        button.dataset.logout = "true";
        button.dataset.headerLogout = "true";
        button.setAttribute("aria-label", "Logout");
        button.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg><span>Logout</span>`;
        return button;
    }

    function installHeaderBrand() {
        const header = document.querySelector(".dashboard-header");
        const left = header?.querySelector("div:first-child");
        if (!left || left.querySelector(".cp-header-brand")) return;
        const prefix = getRootPrefix();
        const brand = document.createElement("a");
        brand.href = `${prefix}index.html`;
        brand.className = "cp-header-brand";
        brand.setAttribute("aria-label", "CurePulse Home");
        brand.innerHTML = `<img src="${prefix}assets/images/branding/curepulse-logo.png" alt="CurePulse" width="24" height="24"><span class="cp-header-wordmark">Cure<span>Pulse</span></span><small class="cp-header-hms">Hospital Management System</small>`;
        const titleEl = left.querySelector("h1, h2");
        if (titleEl) left.insertBefore(brand, titleEl);
        else left.appendChild(brand);
    }

    function installProfileMenu(user) {
        installHeaderBrand();
        const host = document.querySelector(".header-actions, .topbar-actions");
        if (!host) return;
        let logoutButton = host.querySelector("[data-header-logout], .header-logout-btn");
        const staticHeaderName = document.getElementById("headerUserName");
        if (staticHeaderName) staticHeaderName.hidden = true;
        if (!host.querySelector("[data-profile-menu]")) {
            const prefix = getRootPrefix();

            // Home Icon beside the Notification Bell: gives a uniform 1-click return to CurePulse public homepage.
            const homeLink = document.createElement("a");
            homeLink.href = `${prefix}index.html`;
            homeLink.className = "cp-header-icon-btn cp-home-btn";
            homeLink.setAttribute("aria-label", "CurePulse Home");
            homeLink.title = "Go to CurePulse Home";
            homeLink.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>`;
            host.appendChild(homeLink);

            // Notification Bell + Live Dropdown Panel: keeps alerts consistent & actionable on all 8 dashboards.
            const notifWrap = document.createElement("div");
            notifWrap.className = "cp-notif-wrap";

            const notifBtn = document.createElement("button");
            notifBtn.type = "button";
            notifBtn.className = "cp-header-icon-btn cp-notif-trigger";
            notifBtn.dataset.notifTrigger = "true";
            notifBtn.setAttribute("aria-label", "Notifications");
            notifBtn.setAttribute("aria-expanded", "false");
            notifBtn.setAttribute("aria-haspopup", "true");
            notifBtn.title = "Notifications";
            notifBtn.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`;
            let badge = document.getElementById("notificationCount");
            if (!badge) {
                badge = document.createElement("span");
                badge.id = "notificationCount";
                badge.className = "cp-notif-badge";
                badge.hidden = true;
            }
            notifBtn.appendChild(badge);

            const notifDropdown = document.createElement("div");
            notifDropdown.className = "cp-notif-dropdown";
            notifDropdown.hidden = true;
            notifDropdown.innerHTML = `<div class="cp-notif-dropdown-head"><strong>Notifications</strong><button type="button" class="cp-notif-markall-btn" data-notif-mark-all>Mark All as Read</button></div><div class="cp-notif-dropdown-list" data-notif-list><div class="cp-notif-empty">Open to load notifications.</div></div><div class="cp-notif-dropdown-foot"><a href="${prefix}pages/notifications.html">View All Notifications</a></div>`;

            notifWrap.append(notifBtn, notifDropdown);
            host.appendChild(notifWrap);

            const listHost = notifDropdown.querySelector("[data-notif-list]");
            const markAllBtn = notifDropdown.querySelector("[data-notif-mark-all]");
            notifBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                const willOpen = notifDropdown.hidden;
                notifDropdown.hidden = !willOpen;
                notifBtn.setAttribute("aria-expanded", String(willOpen));
                if (willOpen) void loadHeaderNotifications(listHost);
            });
            markAllBtn?.addEventListener("click", async (e) => {
                e.stopPropagation();
                markAllBtn.disabled = true;
                try {
                    await CP.patch(`${CP.API.NOTIFICATIONS}/read-all`, {});
                    updateNotificationCounter(0);
                    delete listHost.dataset.loaded;
                    await Promise.all([loadHeaderNotifications(listHost), loadNotificationCount()]);
                } catch (err) {
                    CP.handleError?.(err);
                } finally {
                    markAllBtn.disabled = false;
                }
            });
            document.addEventListener("click", (e) => {
                if (!notifDropdown.hidden && !notifWrap.contains(e.target)) {
                    notifDropdown.hidden = true;
                    notifBtn.setAttribute("aria-expanded", "false");
                }
            });
            document.addEventListener("keydown", (e) => {
                if (e.key === "Escape" && !notifDropdown.hidden) {
                    notifDropdown.hidden = true;
                    notifBtn.setAttribute("aria-expanded", "false");
                }
            });

            const roleLabel = formatRoleLabel(user?.role);
            const roleChip = document.createElement("span");
            roleChip.className = "cp-role-chip";
            roleChip.textContent = roleLabel;

            const button = document.createElement("button");
            button.type = "button";
            button.className = "profile-menu-trigger";
            button.dataset.profileMenu = "true";
            button.setAttribute("aria-expanded", "false");
            const initials = getInitials(getDisplayName(user)) || "CP";
            button.innerHTML = `<span class="cp-profile-initials" aria-hidden="true"></span><span class="cp-profile-name"></span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;
            button.querySelector(".cp-profile-initials").textContent = initials;
            button.querySelector(".cp-profile-name").textContent = getDisplayName(user);

            const menu = document.createElement("div");
            menu.className = "profile-menu";
            menu.hidden = true;
            const roleSummary = document.createElement("div");
            roleSummary.className = "cp-profile-meta";
            roleSummary.textContent = `${getDisplayName(user)} · ${roleLabel}`;
            const profile = document.createElement("a");
            profile.href = `${prefix}pages/profile.html`;
            profile.textContent = "My Profile";
            const notif = document.createElement("a");
            notif.href = `${prefix}pages/notifications.html`;
            notif.textContent = "Notifications";
            const logout = document.createElement("button");
            logout.type = "button";
            logout.dataset.logout = "true";
            logout.textContent = "Logout";
            menu.append(roleSummary, profile, notif, logout);
            host.append(roleChip, button, menu);
            button.addEventListener("click", (e) => {
                e.stopPropagation();
                menu.hidden = !menu.hidden;
                button.setAttribute("aria-expanded", String(!menu.hidden));
            });
            document.addEventListener("click", (e) => {
                if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) {
                    menu.hidden = true;
                    button.setAttribute("aria-expanded", "false");
                }
            });
        }
        if (!logoutButton) {
            logoutButton = createHeaderLogoutButton();
        }
        // Keep the top-right Logout button consistently at the far right corner.
        host.appendChild(logoutButton);
    }

    /* ------------------------------------------------------
       2. USER DETAILS
    ------------------------------------------------------ */

    function getDisplayName(user) {
        return (
            user?.full_name ||
            user?.name ||
            user?.email ||
            "CurePulse User"
        );
    }

    function getInitials(name) {
        return String(name)
            .split(" ")
            .filter(Boolean)
            .slice(0, 2)
            .map(part => part.charAt(0))
            .join("")
            .toUpperCase();
    }

    function updateUserInformation() {
        const user = CP.getUser();

        if (!user) return;

        const name = getDisplayName(user);

        const role = String(user.role || "Hospital User")
            .replaceAll("_", " ")
            .replace(/\b\w/g, character => character.toUpperCase());

        document.querySelectorAll(".sidebar-user h4").forEach(element => {
            element.textContent = name;
        });

        document.querySelectorAll(".sidebar-user small, .sidebar-user p").forEach(element => {
            element.textContent = role;
        });

        document.querySelectorAll(".topbar-actions .avatar, .header-actions .avatar").forEach(element => {
            element.textContent = getInitials(name);
        });

        document.querySelectorAll(".sidebar-user .avatar").forEach(element => {
            element.textContent = getInitials(name);
        });

        const headerUserName = document.getElementById("headerUserName");
        if (headerUserName) headerUserName.textContent = name;
    }

    /* ------------------------------------------------------
       3. ACTIVE NAVIGATION LINK
    ------------------------------------------------------ */

    function highlightActiveLink() {
        const normalizeSlug = (value) => String(value || "").replace(/\.html$/i, "");
        const currentPage = normalizeSlug(
            window.location.pathname
                .split("/")
                .filter(Boolean)
                .pop()
        );

        document.querySelectorAll(".sidebar-nav .nav-link").forEach(link => {
            link.classList.remove("active");

            const href = link.getAttribute("href");

            if (!href) return;

            const targetPage = normalizeSlug(
                href
                    .split("?")[0]
                    .split("#")[0]
                    .split("/")
                    .pop()
            );

            if (targetPage && targetPage === currentPage) {
                link.classList.add("active");
            }
        });
    }

    /* ------------------------------------------------------
       4. ROLE-BASED NAVIGATION VISIBILITY
    ------------------------------------------------------ */

    function applyRoleNavigation() {
        const user = CP.getUser();

        if (!user) return;

        const currentRole = normalizeRole(user.role);

        document.querySelectorAll("[data-roles]").forEach(element => {
            const permittedRoles = element.dataset.roles
                .split(",")
                .map(normalizeRole);

            const visible = permittedRoles.includes(currentRole);

            element.hidden = !visible;
        });
        renderRoleNavigation(user);
        installProfileMenu(user);
        highlightActiveLink();
    }

    /* ------------------------------------------------------
       5. LOGOUT HANDLING
    ------------------------------------------------------ */

    function setupLogout() {
        if (!window.CurePulseAuth?.logout) {
            document.querySelectorAll("[data-logout]").forEach(button => {
                button.addEventListener("click", event => {
                    event.preventDefault();
                    CP.logout();
                });
            });
        }

        /*
          Support existing sidebar logout links.
          A link is treated as logout only if it points to login.html.
        */

        document.querySelectorAll(".sidebar-nav .nav-link").forEach(link => {
            const href = link.getAttribute("href") || "";

            if (!href.toLowerCase().endsWith("login.html")) return;

            link.addEventListener("click", event => {
                event.preventDefault();
                CP.logout();
            });
        });
    }

    /* ------------------------------------------------------
       6. MOBILE SIDEBAR
    ------------------------------------------------------ */

    function setupMobileSidebar() {
        const sidebar = document.querySelector(".sidebar");

        if (!sidebar) return;

        const toggle = document.getElementById("sidebarToggle");
        if (toggle && !toggle.children.length && !toggle.textContent.trim()) {
            toggle.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`;
        }
        let backdrop = document.querySelector(".sidebar-backdrop");

        if (!backdrop) {
            backdrop = document.createElement("button");
            backdrop.type = "button";
            backdrop.className = "sidebar-backdrop";
            backdrop.setAttribute("aria-label", "Close navigation");
            document.body.appendChild(backdrop);
        }

        const isCollapsibleViewport = () => window.innerWidth < 1024;

        const setSidebarOpen = (open) => {
            const collapsible = isCollapsibleViewport();
            const isOpen = collapsible && Boolean(open);
            sidebar.classList.toggle("sidebar-open", isOpen);
            backdrop.classList.toggle("visible", isOpen);
            document.body.classList.toggle("sidebar-open", isOpen);
            toggle?.setAttribute("aria-expanded", String(isOpen));
            sidebar.setAttribute("aria-hidden", String(collapsible && !isOpen));
        };

        if (toggle && !toggle.dataset.sidebarBound) {
            toggle.dataset.sidebarBound = "true";
            toggle.addEventListener("click", () => {
                setSidebarOpen(!sidebar.classList.contains("sidebar-open"));
            });
        }

        if (!backdrop.dataset.sidebarBound) {
            backdrop.dataset.sidebarBound = "true";
            backdrop.addEventListener("click", () => setSidebarOpen(false));
        }

        document.querySelectorAll(".sidebar-nav .nav-link, .sidebar-footer [data-logout]").forEach(link => {
            if (link.dataset.sidebarCloseBound) return;
            link.dataset.sidebarCloseBound = "true";
            link.addEventListener("click", () => {
                setSidebarOpen(false);
            });
        });

        if (!document.body.dataset.sidebarEscBound) {
            document.body.dataset.sidebarEscBound = "true";
            document.addEventListener("keydown", event => {
                if (event.key === "Escape" && sidebar.classList.contains("sidebar-open")) {
                    setSidebarOpen(false);
                    toggle?.focus?.();
                }
            });

            window.addEventListener("resize", () => {
                if (!isCollapsibleViewport()) setSidebarOpen(false);
                else sidebar.setAttribute("aria-hidden", String(!sidebar.classList.contains("sidebar-open")));
            });
        }

        toggle?.setAttribute("aria-controls", "curepulse-sidebar");
        toggle?.setAttribute("aria-expanded", "false");
        sidebar.id = sidebar.id || "curepulse-sidebar";
        setSidebarOpen(false);
    }

    /* ------------------------------------------------------
       7. NOTIFICATION COUNTER
    ------------------------------------------------------ */

    function updateNotificationCounter(count) {
        const counter = document.getElementById("notificationCount");

        if (!counter) return;

        const total = Number(count) || 0;

        counter.textContent = total;

        counter.hidden = total === 0;
    }

    /* ------------------------------------------------------
       8. FETCH NOTIFICATION COUNT
    ------------------------------------------------------ */

    async function loadNotificationCount() {
        const counter = document.getElementById("notificationCount");

        if (!counter || !CP.isAuthenticated()) return;

        try {
            const response = await CP.get(
                `${CP.API.NOTIFICATIONS}/unread-count`
            );

            const data = CP.getObject(response);

            updateNotificationCounter(
                data.count ?? data.unread_count ?? 0
            );

        } catch (error) {
            CP.logError("Could not load notification count:", error);
        }
    }

    /* ------------------------------------------------------
       9. GLOBAL PAGE SETUP
    ------------------------------------------------------ */

    document.addEventListener("DOMContentLoaded", async () => {
        if (document.body?.dataset.protected === "true") installWorkspaceStyles();
        let verifiedUser = null;
        if (document.body?.dataset.protected === "true") {
            if (typeof CP.requireLogin !== "function") {
                console.error("Authentication module is required for protected pages.");
                return;
            }

            const allowedRoles = (
                document.body.dataset.allowedRoles || ""
            )
                .split(",")
                .map(role => role.trim())
                .filter(Boolean);

            const user = await CP.requireLogin(allowedRoles);

            if (!user) return;
            verifiedUser = user;

            document.body.style.visibility = "";
        }

        updateUserInformation();

        highlightActiveLink();

        applyRoleNavigation();

        setupLogout();

        setupMobileSidebar();

        const pageName = window.location.pathname.split("/").filter(Boolean).pop() || "";
        const pageSlug = pageName.replace(/\.html$/i, "");
        const isDashboardPage = window.location.pathname.includes("/dashboards/");
        const needsLandingData = ["lab-reports"].includes(pageSlug);
        if (verifiedUser && typeof CP.loadDashboard === "function" && (isDashboardPage || needsLandingData)) {
            void CP.loadDashboard(verifiedUser);
        }

        if (verifiedUser && typeof CP.loadManagementPage === "function") {
            void CP.loadManagementPage(verifiedUser);
        }

        if (verifiedUser && typeof CP.loadNotificationCount === "function") {
            void CP.loadNotificationCount();
        }

        CP.log("Navigation initialized.");

    });

    /* ------------------------------------------------------
       10. PUBLIC FUNCTIONS
    ------------------------------------------------------ */

    CP.updateUserInformation = updateUserInformation;
    CP.updateNotificationCounter = updateNotificationCounter;
    CP.loadNotificationCount = loadNotificationCount;

})();
