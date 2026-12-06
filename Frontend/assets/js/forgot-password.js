
/* =====================================================
   CUREPULSE - FORGOT PASSWORD
   FILE: frontend/assets/js/forgot-password.js
===================================================== */

(() => {
    "use strict";

    const CP = window.CurePulseAuth;
    const form = document.getElementById("forgotPasswordForm");

    if (!form || !CP) return;

    const emailInput = document.getElementById("email");
    const resendWrap = document.getElementById("resendResetWrap");
    const resendBtn = document.getElementById("resendResetBtn");
    const captchaCtrl = CP.createCaptchaController?.({ form });
    let isSubmitting = false;
    let cooldownRemaining = 0;
    let cooldownTimer = null;
    let lastRequestedEmail = "";

    const updateResendState = () => {
        if (!resendBtn) return;
        if (cooldownRemaining > 0) {
            resendBtn.disabled = true;
            resendBtn.textContent = `Resend Reset Link (${cooldownRemaining}s)`;
        } else {
            resendBtn.disabled = false;
            resendBtn.textContent = "Resend Reset Link";
        }
    };

    const startResendCooldown = (seconds = 60) => {
        if (cooldownTimer !== null && typeof clearTimeout === "function") clearTimeout(cooldownTimer);
        cooldownRemaining = seconds;
        if (resendWrap) resendWrap.hidden = false;
        updateResendState();
        if (typeof setTimeout !== "function") return;
        const tick = () => {
            if (cooldownRemaining <= 0) {
                cooldownTimer = null;
                return;
            }
            cooldownTimer = setTimeout(() => {
                cooldownRemaining = Math.max(0, cooldownRemaining - 1);
                updateResendState();
                tick();
            }, 1000);
            if (typeof cooldownTimer?.unref === "function") cooldownTimer.unref();
        };
        tick();
    };

    form.addEventListener("input", (event) => CP.clearFieldError?.(event?.target));

    const submitResetRequest = async (emailOverride = "") => {
        if (isSubmitting) return;
        CP.clearFieldErrors?.(form);

        const button = form.querySelector('button[type="submit"]');
        const email = (emailOverride || emailInput?.value || "").trim();

        if (!email) {
            const msg = "Please enter your registered email address.";
            CP.setFieldError?.(emailInput, msg);
            CP.showMessage(form, msg, "error");
            return;
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            const msg = "Please enter a valid email address.";
            CP.setFieldError?.(emailInput, msg);
            CP.showMessage(form, msg, "error");
            return;
        }

        const captchaCheck = captchaCtrl ? captchaCtrl.getCredentials() : { ok: true, captchaId: "", captchaAnswer: "" };
        if (!captchaCheck.ok) {
            CP.showMessage(form, captchaCheck.message, "error");
            return;
        }

        try {
            isSubmitting = true;
            CP.setLoading(button, true, "Sending request...");

            await CP.request(
                CP.config.ENDPOINTS.FORGOT_PASSWORD,
                {
                    method: "POST",
                    body: JSON.stringify({
                        email,
                        captchaId: captchaCheck.captchaId,
                        captchaAnswer: captchaCheck.captchaAnswer
                    })
                }
            );

            lastRequestedEmail = email;
            CP.showMessage(
                form,
                "If an account exists with this email address, password reset instructions will be sent.",
                "success"
            );

            form.reset();
            if (emailInput && lastRequestedEmail) emailInput.value = lastRequestedEmail;
            startResendCooldown(60);
            if (captchaCtrl) {
                void captchaCtrl.refresh("Enter a new security code if you need to resend the reset link.", "");
            }

        } catch (error) {
            CP.showMessage(
                form,
                error.message || "Unable to process your request. Please try again.",
                "error"
            );
            if (captchaCtrl) {
                void captchaCtrl.refresh("Please enter the new security characters to try again.", "expired");
            }

        } finally {
            isSubmitting = false;
            CP.setLoading(button, false);
        }
    };

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        await submitResetRequest();
    });

    resendBtn?.addEventListener("click", async () => {
        if (cooldownRemaining > 0 || isSubmitting) return;
        if (emailInput && !emailInput.value.trim() && lastRequestedEmail) {
            emailInput.value = lastRequestedEmail;
        }
        await submitResetRequest(lastRequestedEmail);
    });

})();
