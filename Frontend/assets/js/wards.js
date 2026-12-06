(() => {
    "use strict";
    const CP = window.CurePulse;
    const body = document.getElementById("wardRows");
    if (!CP || !body) return;
    const load = async () => {
        body.replaceChildren(); const loading = body.insertRow().insertCell(); loading.colSpan = 2; loading.textContent = "Loading wards…";
        try {
            const result = await CP.get(CP.API.WARDS); const wards = CP.getArray(result); body.replaceChildren();
            if (!wards.length) { const cell = body.insertRow().insertCell(); cell.colSpan = 2; cell.textContent = "No wards are available."; return; }
            wards.forEach((ward) => { const row = body.insertRow(); row.insertCell().textContent = String(ward.ward_id); const cell = row.insertCell(); const link = document.createElement("a"); link.className = "btn btn-outline"; link.href = `beds.html?ward_id=${encodeURIComponent(ward.ward_id)}`; link.textContent = "View beds"; cell.appendChild(link); });
        } catch (error) { body.replaceChildren(); const cell = body.insertRow().insertCell(); cell.colSpan = 2; cell.textContent = "Ward information could not be loaded."; document.getElementById("wardMessage").textContent = error.message || "Ward information could not be loaded."; }
    };
    CP.loadManagementPage = load;
})();
