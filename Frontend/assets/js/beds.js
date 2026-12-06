(() => {
    "use strict";
    const CP = window.CurePulse;
    const body = document.getElementById("bedRows");
    if (!CP || !body) return;
    const wardId = new URLSearchParams(window.location.search).get("ward_id");
    const allowed = ["available", "occupied", "maintenance"];
    const message = (text, error = false) => { const el = document.getElementById("bedMessage"); el.textContent = text; el.className = error ? "auth-feedback error" : "auth-feedback info"; };
    const load = async () => {
        if (!/^[1-9]\d*$/.test(String(wardId || ""))) { body.replaceChildren(); const cell = body.insertRow().insertCell(); cell.colSpan = 3; cell.textContent = "Choose a ward from the ward directory."; return; }
        document.getElementById("bedHeading").textContent = `Beds in ward #${wardId}`;
        body.replaceChildren(); const cell = body.insertRow().insertCell(); cell.colSpan = 3; cell.textContent = "Loading beds…";
        try {
            const result = await CP.get(`${CP.API.WARDS}/${encodeURIComponent(wardId)}/beds`); const beds = Array.isArray(result?.beds) ? result.beds : CP.getArray(result); body.replaceChildren();
            if (!beds.length) { const empty = body.insertRow().insertCell(); empty.colSpan = 3; empty.textContent = "No beds are listed for this ward."; return; }
            beds.forEach((bed) => { const row = body.insertRow(); row.insertCell().textContent = String(bed.bed_id); row.insertCell().textContent = String(bed.status ?? "—"); const actions = row.insertCell(); const select = document.createElement("select"); select.setAttribute("aria-label", `New status for bed ${bed.bed_id}`); allowed.forEach((value) => { const option = document.createElement("option"); option.value = value; option.textContent = value; option.selected = value === bed.status; select.appendChild(option); }); const save = document.createElement("button"); save.type = "button"; save.className = "btn btn-outline"; save.textContent = "Save"; save.addEventListener("click", async () => { save.disabled = true; try { await CP.put(`${CP.API.BEDS}/${encodeURIComponent(bed.bed_id)}/status`, { status: select.value }); message(`Bed #${bed.bed_id} status updated.`); await load(); } catch (error) { message(error.message || "Bed status could not be updated.", true); save.disabled = false; } }); actions.append(select, save); });
        } catch (error) { body.replaceChildren(); const cell = body.insertRow().insertCell(); cell.colSpan = 3; cell.textContent = "Bed information could not be loaded."; message(error.message || "Bed information could not be loaded.", true); }
    };
    CP.loadManagementPage = load;
})();
