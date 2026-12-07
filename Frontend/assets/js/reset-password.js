/* =====================================================
   CUREPULSE - RESET PASSWORD
   FILE: frontend/assets/js/reset-password.js
===================================================== */

(() => {
    "use strict";

    const CP = window.CurePulseAuth;
    const form = document.getElementById("resetPasswordForm");

    if (!form || !CP) return;

    const queryParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(
        window.location.hash.replace(/^#/, "")
    );
    const getParam = (name) => hashParams.get(name) || queryParams.get(name);

    const accessToken = getParam("access_token");
    const refreshToken = getParam("refresh_token");
    const tokenHash = getParam("token_hash");
    const recoveryType = getParam("type") || "recovery";
    const providerError = getParam("error") || getParam("error_code");
    const authCode = getParam("code");

    const hasTokenPair = Boolean(accessToken && refreshToken);
    const hasTokenHash = Boolean(tokenHash && (!recoveryType || recoveryType.toLowerCase() === "recovery"));
    const hasResetCredentials = hasTokenPair || hasTokenHash;
    let inviteVerified = recoveryType.toLowerCase() !== "invite";

    if (hasResetCredentials || providerError || authCode) {
        window.history?.replaceState?.(
            null,
            "",
            window.location.pathname
        );
    }

    const submitButton = form.querySelector('button[type="submit"]');
    const formFieldsWrap = document.getElementById("resetFormFields");
    const expiredPanel = document.getElementById("resetRecoveryExpiredPanel");

    const lockInvalidRecovery = (msg) => {
        CP.showMessage(form, msg, "error");
        if (submitButton) submitButton.disabled = true;
        if (formFieldsWrap) formFieldsWrap.hidden = true;
        if (expiredPanel) expiredPanel.hidden = false;
    };

    if (providerError) {
        if (recoveryType.toLowerCase() === "invite") {
            lockInvalidRecovery("This account invitation link is invalid or has expired. Please contact the hospital to request a new invitation.");
        } else {
            lockInvalidRecovery("This password reset link is invalid or has expired. Please request a new password reset email.");
        }
        return;
    }

    if (recoveryType.toLowerCase() === "invite") {
        if (!hasTokenPair) {
            lockInvalidRecovery("This account invitation link is invalid or has expired. Please contact the hospital to request a new invitation.");
            return;
        }

        if (formFieldsWrap) formFieldsWrap.hidden = true;
        if (expiredPanel) expiredPanel.hidden = true;
        if (submitButton) submitButton.disabled = true;

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), CP.config.REQUEST_TIMEOUT || 15000);
        fetch(`${CP.config.API_BASE_URL}${CP.config.ENDPOINTS.PROFILE}`, {
            method: "GET",
            headers: {
                Accept: "application/json",
                Authorization: `Bearer ${accessToken}`
            },
            signal: controller.signal
        }).then(async (response) => {
            const result = await response.json().catch(() => null);
            if (!response.ok || result?.success !== true) {
                throw new Error("Invitation verification failed.");
            }
            inviteVerified = true;
            if (formFieldsWrap) formFieldsWrap.hidden = false;
            if (expiredPanel) expiredPanel.hidden = true;
            if (submitButton) submitButton.disabled = false;
            CP.showMessage(
                form,
                "Your email is verified. Choose a password to finish setting up your patient account.",
                "success"
            );
        }).catch(() => {
            lockInvalidRecovery("We could not confirm this invitation. Check your connection and reopen the email link, or contact the hospital for help.");
        }).finally(() => {
            clearTimeout(timeout);
        });
    }

    if (!hasResetCredentials) {
        lockInvalidRecovery(
            authCode
                ? "This password reset link is invalid or requires a token-based recovery URL. Please request a new password reset email."
                : "This password reset link is invalid or has expired. Please request a new password reset email."
        );
        return;
    }

    let isSubmitting = false;
    let resetSucceeded = false;
    const newPasswordInput = document.getElementById("newPassword");
    const confirmPasswordInput = document.getElementById("confirmPassword");
    const captchaCtrl = CP.createCaptchaController?.({ form });

    const syncPasswordRequirements = () => {
        const val = newPasswordInput?.value || "";
        const conf = confirmPasswordInput?.value || "";
        const setReq = (id, met) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.classList?.toggle?.("is-met", Boolean(met));
        };
        setReq("reqLength", val.length >= 8);
        setReq("reqCaseMix", /[A-Z]/.test(val) && /[a-z]/.test(val) && /[0-9]/.test(val));
        setReq("reqMatch", Boolean(val) && val === conf);
    };

    form.addEventListener("input", (event) => {
        CP.clearFieldError?.(event?.target);
        syncPasswordRequirements();
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (isSubmitting || resetSucceeded || !inviteVerified) return;
        CP.clearFieldErrors?.(form);

        const button = form.querySelector('button[type="submit"]');
        const newPassword = newPasswordInput?.value || "";
        const confirmPassword = confirmPasswordInput?.value || "";

        if (!newPassword || !confirmPassword) {
            const msg = "Please enter and confirm your new password.";
            if (!newPassword) CP.setFieldError?.(newPasswordInput, msg);
            if (!confirmPassword) CP.setFieldError?.(confirmPasswordInput, msg);
            CP.showMessage(form, msg, "error");
            return;
        }

        if (newPassword.length < 8) {
            const msg = "Your password must contain at least 8 characters.";
            CP.setFieldError?.(newPasswordInput, msg);
            CP.showMessage(form, msg, "error");
            return;
        }

        if (newPassword !== confirmPassword) {
            const msg = "The passwords do not match.";
            CP.setFieldError?.(confirmPasswordInput, msg);
            CP.showMessage(form, msg, "error");
            return;
        }

        const captchaCheck = captchaCtrl ? captchaCtrl.getCredentials() : { ok: true, captchaId: "", captchaAnswer: "" };
        if (!captchaCheck.ok) {
            CP.showMessage(form, captchaCheck.message, "error");
            return;
        }

        const payload = hasTokenPair
            ? {
                accessToken,
                refreshToken,
                password: newPassword,
                captchaId: captchaCheck.captchaId,
                captchaAnswer: captchaCheck.captchaAnswer
            }
            : {
                token_hash: tokenHash,
                type: "recovery",
                password: newPassword,
                captchaId: captchaCheck.captchaId,
                captchaAnswer: captchaCheck.captchaAnswer
            };

        try {
            isSubmitting = true;
            CP.setLoading(button, true, "Updating password...");

            await CP.request(
                CP.config.ENDPOINTS.RESET_PASSWORD,
                {
                    method: "POST",
                    body: JSON.stringify(payload)
                }
            );

            resetSucceeded = true;
            captchaCtrl?.destroy?.();
            CP.clearSession?.();
            CP.showMessage(
                form,
                "Your CurePulse account password has been updated successfully. You can now log in using your new password.",
                "success"
            );

            form.reset();
            if (button) {
                button.disabled = true;
                button.textContent = "Password Updated";
            }

            setTimeout(() => {
                CP.clearSession?.();
                window.location.href = "../login.html";
            }, 2000);

        } catch (error) {
            CP.showMessage(
                form,
                error.message || "Password reset failed. Request a new reset link.",
                "error"
            );
            if (captchaCtrl) {
                void captchaCtrl.refresh("Please enter the new security characters to try again.", "expired");
            }

        } finally {
            isSubmitting = false;
            if (!resetSucceeded) {
                CP.setLoading(button, false);
            }
        }
    });

})();
