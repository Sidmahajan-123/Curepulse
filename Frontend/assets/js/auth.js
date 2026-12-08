(() => {
    "use strict";

    const core = window.CurePulse;
    if (!core) {
        console.error("app.js must load before auth.js");
        return;
    }

    const authPage = window.location.pathname.match(/(?:\/|^)(login|register|forgot-password|reset-password)(?:\.html)?$/)?.[1];
    if (authPage) {
        if (document.body?.dataset) {
            document.body.dataset.authPage = authPage === "forgot-password"
                ? "forgot"
                : authPage === "reset-password" ? "reset" : authPage;
        }
        const canAddStyles = typeof document.querySelector === "function" &&
            typeof document.createElement === "function" &&
            typeof document.head?.appendChild === "function";
        if (authPage !== "login" && canAddStyles && !document.querySelector('link[data-curepulse-auth-style]')) {
            const style = document.createElement("link");
            style.rel = "stylesheet";
            style.href = `${window.location.pathname.includes("/pages/") ? "../" : ""}assets/css/auth-pages.css`;
            if (style.dataset) style.dataset.curepulseAuthStyle = "true";
            else style.setAttribute?.("data-curepulse-auth-style", "true");
            document.head?.appendChild?.(style);
        }
        if (canAddStyles && !document.querySelector('link[data-curepulse-auth-navigation]')) {
            const style = document.createElement("link");
            style.rel = "stylesheet";
            style.href = `${window.location.pathname.includes("/pages/") ? "../" : ""}assets/css/auth-navigation.css`;
            if (style.dataset) style.dataset.curepulseAuthNavigation = "true";
            else style.setAttribute?.("data-curepulse-auth-navigation", "true");
            document.head?.appendChild?.(style);
        }
        const authRoot = document.querySelector?.(".auth-page");
        if (authRoot && !authRoot.querySelector?.(".cp-auth-navbar")) {
            const prefix = window.location.pathname.includes("/pages/") ? "../" : "";
            const currentPage = authPage === "forgot-password" ? "forgot" : authPage;
            const nav = document.createElement("header");
            nav.className = "cp-auth-navbar";
            nav.setAttribute("aria-label", "CurePulse navigation");
            nav.innerHTML = `<a class="cp-auth-brand" href="${prefix}index.html" aria-label="CurePulse home"><img src="${prefix}assets/images/branding/curepulse-logo.png" alt="CurePulse logo" width="32" height="32"><span class="cp-auth-brand-text">Cure<span>Pulse</span><small class="cp-auth-hms">Hospital Management System</small></span></a>
                <nav class="cp-auth-links" aria-label="Primary navigation">
                    <a href="${prefix}index.html">Home</a>
                    <a href="${prefix}doctors.html">Doctors</a>
                    <a href="${prefix}departments.html">Departments</a>
                    <a href="${prefix}public-appointment.html">Book Appointment</a>
                </nav>
                <div class="cp-auth-actions">
                    <a href="${prefix}login.html" class="cp-auth-action-btn${currentPage === "login" ? " is-active" : ""}"${currentPage === "login" ? ' aria-current="page"' : ""}>Login</a>
                    <a href="${prefix}pages/register.html" class="cp-auth-action-btn cp-auth-action-primary${currentPage === "register" ? " is-active" : ""}"${currentPage === "register" ? ' aria-current="page"' : ""}>Register</a>
                </div>`;
            authRoot.insertBefore(nav, authRoot.firstChild);
        }
    }

    const endpoints = core.API.AUTH;
    const CP = {
        config: { API_BASE_URL: core.CONFIG.API_BASE_URL, ENDPOINTS: endpoints },
        normalizeRole(role) {
            const normalized = String(role || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
            const aliases = {
                admin: "administrator",
                billing: "billing_staff", billing_person: "billing_staff",
                lab_staff: "laboratory_staff", laboratory: "laboratory_staff",
                departmenthead: "department_head"
            };
            return aliases[normalized] || normalized;
        },
        dashboardPaths: {
            patient: "dashboards/patient.html", doctor: "dashboards/doctor.html",
            administrator: "dashboards/admin.html", receptionist: "dashboards/receptionist.html",
            department_head: "dashboards/department-head.html", billing_staff: "dashboards/billing.html",
            pharmacist: "dashboards/pharmacist.html", laboratory_staff: "dashboards/laboratory.html"
        },
        getRootPrefix() {
            const path = window.location.pathname.replace(/\\/g, "/");
            return path.includes("/pages/") || path.includes("/dashboards/") ? "../" : "";
        },
        showAuthMessage(form, message, type = "info") {
            if (!form) return;
            let box = form.parentElement.querySelector(".auth-feedback");
            if (!box) {
                box = document.createElement("div");
                box.className = "auth-feedback";
                box.setAttribute("role", "status");
                box.setAttribute("aria-live", "polite");
                form.parentElement.insertBefore(box, form);
            }
            box.className = `auth-feedback ${type}`;
            box.textContent = message;
        },
        clearFieldError(input) {
            if (!input) return;
            input.classList?.remove("input-error");
            input.removeAttribute?.("aria-invalid");
            if (typeof input.closest !== "function") return;
            const group = input.closest(".form-group") || input.parentElement;
            group?.querySelector?.(".field-error")?.remove();
        },
        clearFieldErrors(form) {
            if (!form || typeof form.querySelectorAll !== "function") return;
            form.querySelectorAll(".field-error").forEach((el) => el.remove());
            form.querySelectorAll(".input-error").forEach((el) => {
                el.classList?.remove("input-error");
                el.removeAttribute?.("aria-invalid");
            });
        },
        setFieldError(input, message) {
            if (!input || typeof input.closest !== "function" || typeof document.createElement !== "function") {
                return;
            }
            const group = input.closest(".form-group") || input.parentElement;
            if (!group) return;
            input.classList?.add("input-error");
            input.setAttribute?.("aria-invalid", "true");
            let errorEl = group.querySelector?.(".field-error");
            if (!errorEl) {
                errorEl = document.createElement("small");
                errorEl.className = "field-error";
                errorEl.setAttribute?.("role", "alert");
                group.appendChild?.(errorEl);
            }
            errorEl.textContent = message;
        },
        setLoading(button, loading, loadingText = "Please wait...") {
            if (!button) return;
            if (loading) {
                if (!button.dataset.originalText) button.dataset.originalText = button.textContent;
                button.disabled = true;
                button.textContent = loadingText;
            } else {
                button.disabled = false;
                button.textContent = button.dataset.originalText || "Submit";
                delete button.dataset.originalText;
            }
        },
        request: (...args) => core.request(...args),
        getToken: () => core.getToken(),
        getRefreshToken: () => core.getRefreshToken(),
        getCurrentUser: () => core.getUser(),
        saveSession: (...args) => core.saveSession(...args),
        clearSession: () => core.clearSession(),
        refreshSession: () => core.refreshSession(),
        redirectByRole(role) {
            const path = CP.dashboardPaths[CP.normalizeRole(role)];
            if (!path) throw new Error("Invalid account role. Contact the administrator.");
            window.location.href = CP.getRootPrefix() + path;
        },
        loadCurrentUser() {
            const token = core.getToken();
            if (!token) return Promise.resolve(null);
            if (CP._loadCurrentUserPromise && CP._loadCurrentUserToken === token) {
                return CP._loadCurrentUserPromise;
            }
            CP._loadCurrentUserToken = token;
            CP._loadCurrentUserPromise = (async () => {
                const result = await core.get(endpoints.PROFILE);
                const user = result?.user || result?.data?.user;
                if (!user?.role) throw new Error("Invalid profile response from server.");
                core.saveUser(user);
                return user;
            })().finally(() => {
                CP._loadCurrentUserPromise = null;
                CP._loadCurrentUserToken = null;
            });
            return CP._loadCurrentUserPromise;
        },
        async requireLogin(allowedRoles = []) {
            return core.requireLogin(allowedRoles);
        },
        async logout() {
            if (CP._loggingOut) return;
            CP._loggingOut = true;
            const logoutButtons = typeof document.querySelectorAll === "function"
                ? [...document.querySelectorAll("[data-logout]")]
                : [];
            logoutButtons.forEach((btn) => { btn.disabled = true; });
            const token = core.getToken();
            const refreshToken = core.getRefreshToken();
            try {
                if (token && refreshToken) {
                    await core.post(endpoints.LOGOUT, { refresh_token: refreshToken });
                }
            } catch (error) {
                core.logError("Logout request could not be confirmed:", error.message);
            } finally {
                CP._loggingOut = false;
                core.clearSession();
                if (document.body?.dataset?.protected === "true" && document.body?.style) {
                    document.body.style.visibility = "hidden";
                }
                const homeUrl = CP.getRootPrefix() + "index.html";
                if (typeof window.location?.replace === "function") {
                    window.location.replace(homeUrl);
                } else {
                    window.location.href = homeUrl;
                }
            }
        }
    };
    CP.showMessage = CP.showAuthMessage;

    CP.createCaptchaController = ({
        form,
        imageId = "captchaImage",
        refreshButtonId = "refreshCaptchaBtn",
        inputId = "captchaCode",
        hiddenId = "captchaId",
        statusId = "captchaStatus",
        endpoint = endpoints.CAPTCHA
    } = {}) => {
        if (!form) return null;

        const findEl = (id) => document.getElementById(id);
        const imageEl = findEl(imageId);
        const refreshBtn = findEl(refreshButtonId);
        const inputEl = findEl(inputId);
        const hiddenEl = findEl(hiddenId);
        const statusEl = findEl(statusId);

        if (!imageEl || !inputEl) return null;

        let activeCaptchaId = hiddenEl?.value?.trim() || "";
        let expiryTimer = null;
        let isLoadingCaptcha = false;

        const setStatus = (message, state = "") => {
            if (!statusEl) return;
            statusEl.textContent = message;
            statusEl.className = state ? `captcha-status is-${state}` : "captcha-status";
        };

        const clearExpiryTimer = () => {
            if (expiryTimer !== null) {
                clearTimeout(expiryTimer);
                expiryTimer = null;
            }
        };

        const defaultRefreshLabel = refreshBtn?.textContent?.trim() || "Refresh";

        const loadChallenge = async (customStatus = "", customState = "") => {
            if (isLoadingCaptcha) return null;
            isLoadingCaptcha = true;
            clearExpiryTimer();
            if (refreshBtn) refreshBtn.disabled = true;
            setStatus(customStatus || "Loading security verification image...", customState || "");

            try {
                const payload = await core.get(endpoint, {
                    skipDedupe: true,
                    cache: "no-store"
                });
                activeCaptchaId = typeof payload?.captchaId === "string" ? payload.captchaId.trim() : "";
                if (hiddenEl) hiddenEl.value = activeCaptchaId;
                if (typeof payload?.imageDataUrl === "string" && payload.imageDataUrl) {
                    imageEl.src = payload.imageDataUrl;
                    imageEl.alt = "Security CAPTCHA characters";
                }
                if (refreshBtn) refreshBtn.textContent = defaultRefreshLabel;
                inputEl.value = "";
                CP.clearFieldError(inputEl);
                setStatus(
                    customStatus || "Enter the characters shown in the verification image.",
                    customState || ""
                );

                const ttlSeconds = Number(payload?.expiresInSeconds);
                if (Number.isFinite(ttlSeconds) && ttlSeconds > 0) {
                    expiryTimer = setTimeout(() => {
                        setStatus("Security code expired. Refreshing verification image...", "expired");
                        void loadChallenge("Security code expired. Please enter the new characters.", "expired");
                    }, ttlSeconds * 1000);
                    if (typeof expiryTimer?.unref === "function") {
                        expiryTimer.unref();
                    }
                }
                return activeCaptchaId;
            } catch (error) {
                activeCaptchaId = "";
                if (hiddenEl) hiddenEl.value = "";
                if (typeof imageEl.removeAttribute === "function") {
                    imageEl.removeAttribute("src");
                } else {
                    imageEl.src = "";
                }
                imageEl.alt = "Security verification image unavailable";
                if (refreshBtn) refreshBtn.textContent = "Retry";
                setStatus(error?.message || "Unable to load security CAPTCHA image. Click Retry to load a new image.", "error");
                return null;
            } finally {
                isLoadingCaptcha = false;
                if (refreshBtn) refreshBtn.disabled = false;
            }
        };

        if (typeof refreshBtn?.addEventListener === "function") {
            refreshBtn.addEventListener("click", (event) => {
                event.preventDefault();
                void loadChallenge("Security code refreshed. Enter the new characters.", "");
            });
        }

        if (typeof inputEl?.addEventListener === "function") {
            inputEl.addEventListener("input", () => {
                inputEl.value = inputEl.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
                CP.clearFieldError(inputEl);
                if (inputEl.value.length >= 4 && activeCaptchaId) {
                    setStatus("Security code entered.", "verified");
                }
            });
        }

        void loadChallenge();

        return {
            refresh(message = "Please enter the new security characters.", state = "expired") {
                inputEl.value = "";
                return loadChallenge(message, state);
            },
            getCredentials() {
                const captchaId = String(activeCaptchaId || hiddenEl?.value || "").trim();
                const captchaAnswer = String(inputEl?.value || "").trim().toUpperCase();
                if (!captchaId) {
                    const msg = "Security CAPTCHA could not be loaded. Click Refresh to get a code.";
                    CP.setFieldError(inputEl, msg);
                    setStatus(msg, "error");
                    return { ok: false, message: msg };
                }
                if (!captchaAnswer) {
                    const msg = "Please enter the characters shown in the security CAPTCHA image.";
                    CP.setFieldError(inputEl, msg);
                    setStatus(msg, "error");
                    return { ok: false, message: msg };
                }
                return { ok: true, captchaId, captchaAnswer };
            },
            destroy: clearExpiryTimer
        };
    };

    const loginForm = document.getElementById("loginForm");
    if (loginForm) {
        let isSubmitting = false;
        const submitButton = loginForm.querySelector('button[type="submit"]');
        const captchaCtrl = CP.createCaptchaController({ form: loginForm });

        CP.captcha = captchaCtrl;

        const clearOnEdit = (event) => CP.clearFieldError(event?.target);
        loginForm.addEventListener("input", clearOnEdit);
        loginForm.addEventListener("change", clearOnEdit);

        loginForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (isSubmitting) return;
            CP.clearFieldErrors(loginForm);

            const button = submitButton || loginForm.querySelector('button[type="submit"]');
            const emailInput = document.getElementById("email");
            const passwordInput = document.getElementById("password");
            const identifier = emailInput?.value.trim() || "";
            const password = passwordInput?.value || "";
            const remember = document.getElementById("rememberMe")?.checked || false;

            const isValidIdentifier = (val) => {
                if (!val) return false;
                if (val.includes("@")) {
                    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
                }
                const compact = val.replace(/[\s()-]+/g, "");
                return /^(?:\+?91|0)?[6-9]\d{9}$/.test(compact);
            };

            const errors = [];
            if (!isValidIdentifier(identifier)) {
                const msg = "Please enter a valid email address or 10-digit Indian mobile number.";
                CP.setFieldError(emailInput, msg);
                errors.push(msg);
            }
            if (!password || password.length < 6) {
                const msg = "Password must be at least 6 characters.";
                CP.setFieldError(passwordInput, msg);
                errors.push(msg);
            }

            if (errors.length) {
                CP.showAuthMessage(loginForm, errors[0], "error");
                return;
            }

            const captchaCheck = captchaCtrl ? captchaCtrl.getCredentials() : { ok: true, captchaId: "", captchaAnswer: "" };
            if (!captchaCheck.ok) {
                CP.showAuthMessage(loginForm, captchaCheck.message, "error");
                return;
            }

            try {
                isSubmitting = true;
                CP.setLoading(button, true, "Signing in...");
                const result = await core.post(endpoints.LOGIN, {
                    email: identifier,
                    password,
                    captchaId: captchaCheck.captchaId,
                    captchaAnswer: captchaCheck.captchaAnswer
                });
                const data = result?.data || result;
                const session = data.session || result.session;
                const loginUser = data.user || result.user;
                if (!session?.access_token || !session?.refresh_token || !loginUser?.role) {
                    throw new Error("The server returned an incomplete login response.");
                }
                const actualRole = CP.normalizeRole(loginUser.role);

                // The profile endpoint is authoritative; never route from submitted or cached role data.
                core.saveSession(session, loginUser, remember);
                let profile;
                try {
                    profile = await CP.loadCurrentUser();
                } catch (error) {
                    core.clearSession();
                    throw error;
                }
                if (CP.normalizeRole(profile.role) !== actualRole) {
                    core.clearSession();
                    throw new Error("The verified account role changed. Please sign in again.");
                }
                captchaCtrl?.destroy();
                if (profile.mustChangePassword === true || loginUser.mustChangePassword === true) {
                    CP.showAuthMessage(loginForm, "Temporary password accepted. Please set a new personal password...", "success");
                    window.location.href = `${CP.getRootPrefix()}pages/profile.html?forcePasswordChange=1`;
                    return;
                }
                CP.showAuthMessage(loginForm, "Login successful. Redirecting...", "success");
                CP.redirectByRole(profile.role);
            } catch (error) {
                CP.showAuthMessage(loginForm, error.message || "Login failed. Please check your details and try again.", "error");
                if (captchaCtrl) {
                    void captchaCtrl.refresh("Please enter the new security characters to try again.", "expired");
                }
            } finally {
                isSubmitting = false;
                CP.setLoading(button, false);
            }
        });
    }

    document.addEventListener("click", (event) => {
        const toggleBtn = event.target.closest?.("[data-toggle-password]");
        if (toggleBtn) {
            const targetId = toggleBtn.getAttribute("data-toggle-password");
            const input = targetId ? document.getElementById(targetId) : null;
            if (input) {
                const reveal = input.type === "password";
                input.type = reveal ? "text" : "password";
                toggleBtn.textContent = reveal ? "Hide" : "Show";
                toggleBtn.setAttribute("aria-pressed", String(reveal));
                toggleBtn.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
            }
            return;
        }
        const button = event.target.closest?.("[data-logout]");
        if (button) {
            event.preventDefault();
            CP.logout();
        }
    });

    window.CurePulseAuth = CP;
    // Shared APIs and auth helpers now use one base URL, request handler, and session store.
    Object.assign(core, {
        normalizeRole: CP.normalizeRole,
        dashboardPaths: CP.dashboardPaths,
        getRootPrefix: CP.getRootPrefix,
        logout: CP.logout,
        loadCurrentUser: CP.loadCurrentUser,
        redirectByRole: CP.redirectByRole
    });
})();
