(() => {
    "use strict";

    const CP = window.CurePulse;
    const form = document.getElementById("revenueFilterForm");
    if (!CP || !form) return;

    const $ = (id) => document.getElementById(id);
    const period = $("revenuePeriod");
    const start = $("revenueStartDate");
    const end = $("revenueEndDate");
    const message = $("revenueMessage");
    const button = $("loadRevenue");

    const setMessage = (text, error = false) => {
        if (!message) return;
        message.textContent = text;
        message.setAttribute("aria-invalid", String(error));
    };

    const renderRows = (bodyId, rows, labelField, valueField) => {
        const body = $(bodyId);
        if (!body) return;
        body.replaceChildren();
        if (!rows.length) {
            const tr = document.createElement("tr");
            const td = document.createElement("td");
            td.colSpan = 2;
            td.textContent = "No collected revenue records match these filters.";
            tr.appendChild(td);
            body.appendChild(tr);
            return;
        }
        rows.forEach((row) => {
            const tr = document.createElement("tr");
            const label = document.createElement("td");
            const value = document.createElement("td");
            label.textContent = String(row[labelField] ?? "Unknown");
            value.textContent = CP.formatCurrency(Number(row[valueField]) || 0);
            tr.append(label, value);
            body.appendChild(tr);
        });
    };

    const loadRevenue = async () => {
        const startDate = start?.value || "";
        const endDate = end?.value || "";
        if (startDate && endDate && startDate > endDate) {
            setMessage("The start date must be on or before the end date.", true);
            return;
        }

        button.disabled = true;
        setMessage("Loading collected revenue…");
        const params = new URLSearchParams({ period: period?.value || "monthly" });
        if (startDate) params.set("start_date", startDate);
        if (endDate) params.set("end_date", endDate);

        try {
            const [trendResult, departmentResult] = await Promise.all([
                CP.get(`${CP.API.REPORTS}/revenue-trend?${params}`),
                CP.get(`${CP.API.REPORTS}/department-revenue?${new URLSearchParams({
                    ...(startDate ? { start_date: startDate } : {}),
                    ...(endDate ? { end_date: endDate } : {})
                })}`)
            ]);

            const trend = CP.getArray(trendResult);
            const departments = CP.getArray(departmentResult);
            renderRows("revenueTrendRows", trend, "label", "revenue");
            renderRows("departmentRevenueRows", departments, "department_name", "revenue");

            const collected = trend.reduce((sum, row) => sum + (Number(row.revenue) || 0), 0);
            $("collectedRevenue").textContent = CP.formatCurrency(collected);
            $("revenuePeriodCount").textContent = String(trend.length);
            $("departmentRevenueCount").textContent = String(departments.length);
            setMessage(`${trend.length} period(s), ${departments.length} department(s).`);
        } catch (error) {
            setMessage(error?.message || "Revenue could not be loaded.", true);
            renderRows("revenueTrendRows", [], "label", "revenue");
            renderRows("departmentRevenueRows", [], "department_name", "revenue");
            $("collectedRevenue").textContent = CP.formatCurrency(0);
            $("revenuePeriodCount").textContent = "0";
            $("departmentRevenueCount").textContent = "0";
        } finally {
            button.disabled = false;
        }
    };

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        void loadRevenue();
    });

    CP.loadManagementPage = () => loadRevenue();

    document.addEventListener("DOMContentLoaded", () => {
        if (document.body?.dataset?.protected !== "true") {
            void loadRevenue();
        }
    });
})();
