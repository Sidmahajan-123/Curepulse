(() => {
    "use strict";
    const CP = window.CurePulse;
    if (!CP) return;

    const prefix = CP.getRootPrefix?.() || "";
    const fallback = `${prefix}assets/images/about/indian-healthcare-team-overview.jpg`;
    const imageByPage = {
        "profile.html": ["doctor/clinician-office-profile.jpg", "Healthcare clinician in modern office"],
        "settings.html": ["admin/hospital-system-workstation.jpg", "Digital hospital technology and system settings"],
        "reports.html": ["admin/hospital-operations-analytics.jpg", "Hospital analytics and operational reporting"],
        "revenue.html": ["billing/hospital-reception-billing-lobby.jpg", "Hospital financial reception and billing center"],
        "staff.html": ["admin/hospital-clinical-team-member.jpg", "Hospital clinical team staff"],
        "notifications.html": ["doctor/clinician-pediatric-rounds.jpg", "Clinician coordinating patient care updates"],
        "medical-history.html": ["medical-records/doctor-reviewing-medical-records.jpg", "Doctor reviewing patient diagnostic and medical records"],
        "prescriptions.html": ["pharmacy/indian-doctor-writing-prescription.jpg", "Indian doctor explaining prescription schedule to patient"],
        "admissions.html": ["patient/indian-hospital-patient-admission.jpg", "Indian hospital nurse assisting admitted patient into ward"],
        "discharges.html": ["patient/patient-discharge-followup.jpg", "Clinician reviewing patient discharge instructions"],
        "audit-logs.html": ["admin/hospital-it-monitoring-console.jpg", "Hospital information security and audit monitoring"]
    };

    document.addEventListener("error", (event) => {
        const image = event.target;
        if (!(image instanceof HTMLImageElement) || image.dataset.fallbackUsed === "true") return;
        image.dataset.fallbackUsed = "true";
        image.src = fallback;
    }, true);

    const addVisual = () => {
        const host = document.querySelector(".dashboard-content");
        if (!host || host.querySelector(".welcome-banner img, .workspace-visual img")) return;
        const page = window.location.pathname.split("/").pop();
        const [asset, alt] = imageByPage[page] || ["home/indian-hospital-exterior.jpg", "CurePulse modern Indian hospital facility"];
        const figure = document.createElement("figure");
        figure.className = "workspace-visual";
        figure.innerHTML = `<img src="${prefix}assets/images/${asset}" alt="${alt}" loading="lazy" width="480" height="270" data-fallback-used="false"><figcaption><strong>Care, connected.</strong>Secure hospital operations and patient services in one workspace.</figcaption>`;
        host.insertBefore(figure, host.firstChild);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addVisual, { once: true });
    else addVisual();
})();
