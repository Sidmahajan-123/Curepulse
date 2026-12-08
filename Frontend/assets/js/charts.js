
/* ==========================================================
   CUREPULSE - CHARTS AND ANALYTICS
   FILE: frontend/assets/js/charts.js

   Requires Chart.js:
   https://cdn.jsdelivr.net/npm/chart.js

   Features:
   - Revenue trend chart
   - Department revenue chart
   - Patient statistics chart
   - Appointment statistics chart
========================================================== */

(() => {
    "use strict";

    const CP = window.CurePulse;

    if (!CP) {
        console.error("app.js must be loaded first.");
        return;
    }

    const chartInstances = {};

    /* ------------------------------------------------------
       1. CHART DEFAULT SETTINGS
    ------------------------------------------------------ */

    function chartDefaults() {
        if (typeof Chart === "undefined") {
            return false;
        }

        Chart.defaults.font.family = "'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
        Chart.defaults.font.size = 12;
        Chart.defaults.color = "#CBD5E1";
        Chart.defaults.borderColor = "rgba(255, 255, 255, 0.12)";
        Chart.defaults.responsive = true;
        Chart.defaults.maintainAspectRatio = false;

        return true;
    }

    const PALETTE = ["#1769AA", "#16A085", "#4E95CE", "#5CB8A6", "#555D66", "#8FA8BF"];

    function escapeHtml(text) {
        return String(text ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;");
    }

    function renderSvgBarChart(containerId, items, { valuePrefix = "", emptyText = "No chart data available." } = {}) {
        const host = document.getElementById(containerId);
        if (!host) return;
        const rows = (Array.isArray(items) ? items : []).filter((item) => item && item.label != null);
        if (!rows.length) {
            host.innerHTML = `<p class="empty-state">${escapeHtml(emptyText)}</p>`;
            return;
        }
        const maxVal = Math.max(1, ...rows.map((r) => Number(r.value) || 0));
        const width = 460;
        const barH = 26;
        const gap = 12;
        const height = rows.length * (barH + gap) + 12;
        const bars = rows.map((row, idx) => {
            const val = Number(row.value) || 0;
            const pct = Math.max(2, Math.round((val / maxVal) * 230));
            const y = 8 + idx * (barH + gap);
            const color = row.color || PALETTE[idx % PALETTE.length];
            const displayVal = `${valuePrefix}${Number.isInteger(val) ? val : val.toFixed(2)}`;
            return `<text x="4" y="${y + 17}" font-size="12" fill="#B8C7D4" font-family="Poppins, sans-serif">${escapeHtml(String(row.label).slice(0, 20))}</text>
                <rect x="148" y="${y + 3}" width="230" height="20" rx="6" fill="#1C2B3A"/>
                <rect x="148" y="${y + 3}" width="${pct}" height="20" rx="6" fill="${color}"/>
                <text x="386" y="${y + 17}" font-size="12" font-weight="600" fill="#FFFFFF" font-family="Poppins, sans-serif">${escapeHtml(displayVal)}</text>`;
        }).join("");
        host.innerHTML = `<svg class="cp-svg-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Analytics bar chart">${bars}</svg>`;
    }

    function renderSvgDonutChart(containerId, items, { emptyText = "No distribution data available." } = {}) {
        const host = document.getElementById(containerId);
        if (!host) return;
        const rows = (Array.isArray(items) ? items : []).filter((item) => (Number(item?.value) || 0) > 0);
        if (!rows.length) {
            host.innerHTML = `<p class="empty-state">${escapeHtml(emptyText)}</p>`;
            return;
        }
        const total = rows.reduce((sum, r) => sum + (Number(r.value) || 0), 0);
        const radius = 44;
        const circ = 2 * Math.PI * radius;
        let offset = 0;
        const segments = rows.map((row, idx) => {
            const val = Number(row.value) || 0;
            const len = (val / total) * circ;
            const color = row.color || PALETTE[idx % PALETTE.length];
            const seg = `<circle cx="64" cy="64" r="${radius}" fill="transparent" stroke="${color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 64 64)"/>`;
            offset += len;
            return seg;
        }).join("");
        const legend = rows.map((row, idx) => {
            const color = row.color || PALETTE[idx % PALETTE.length];
            return `<span class="cp-chart-legend-item"><span class="cp-chart-dot" style="background:${color}"></span>${escapeHtml(row.label)}: <strong>${Number(row.value) || 0}</strong></span>`;
        }).join("");
        host.innerHTML = `<div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;">
            <svg width="128" height="128" viewBox="0 0 128 128" role="img" aria-label="Distribution chart">
                <circle cx="64" cy="64" r="${radius}" fill="transparent" stroke="#1C2B3A" stroke-width="18"/>
                ${segments}
                <text x="64" y="69" text-anchor="middle" font-size="16" font-weight="700" fill="#FFFFFF" font-family="Poppins, sans-serif">${total}</text>
            </svg>
            <div class="cp-chart-legend" style="flex-direction:column;gap:8px;">${legend}</div>
        </div>`;
    }

    /* ------------------------------------------------------
       2. DESTROY OLD CHART
    ------------------------------------------------------ */

    function destroyChart(id) {
        if (chartInstances[id]) {
            chartInstances[id].destroy();
            delete chartInstances[id];
        }
    }

    /* ------------------------------------------------------
       3. CREATE LINE CHART
    ------------------------------------------------------ */

    function createLineChart(canvasId, labels, datasets) {
        if (!chartDefaults()) return;

        const canvas = document.getElementById(canvasId);

        if (!canvas) return;

        destroyChart(canvasId);

        chartInstances[canvasId] = new Chart(canvas, {
            type: "line",

            data: {
                labels,
                datasets: datasets.map(dataset => ({
                    label: dataset.label,
                    data: dataset.data,
                    borderWidth: 2,
                    tension: 0.35,
                    fill: false,
                    borderColor: dataset.borderColor || "#1769AA",
                    backgroundColor: dataset.backgroundColor || "#E8F7F4"
                }))
            },

            options: {
                responsive: true,
                maintainAspectRatio: false,

                plugins: {
                    legend: {
                        display: true,
                        position: "bottom"
                    }
                },

                scales: {
                    x: {
                        grid: { color: "rgba(255, 255, 255, 0.08)" },
                        ticks: { color: "#CBD5E1" }
                    },
                    y: {
                        beginAtZero: true,
                        grid: { color: "rgba(255, 255, 255, 0.10)" },
                        ticks: { color: "#CBD5E1" }
                    }
                }
            }
        });
    }

    /* ------------------------------------------------------
       4. CREATE BAR CHART
    ------------------------------------------------------ */

    function createBarChart(canvasId, labels, values, label) {
        if (!chartDefaults()) return;

        const canvas = document.getElementById(canvasId);

        if (!canvas) return;

        destroyChart(canvasId);

        chartInstances[canvasId] = new Chart(canvas, {
            type: "bar",

            data: {
                labels,

                datasets: [{
                    label,
                    data: values,
                    backgroundColor: [
                        "#1769AA",
                        "#16A085",
                        "#4E95CE",
                        "#5CB8A6",
                        "#8FA8BF",
                        "#B6E3DA"
                    ],
                    borderRadius: 6
                }]
            },

            options: {
                responsive: true,
                maintainAspectRatio: false,

                plugins: {
                    legend: {
                        display: false
                    }
                },

                scales: {
                    x: {
                        grid: { color: "rgba(255, 255, 255, 0.08)" },
                        ticks: { color: "#CBD5E1" }
                    },
                    y: {
                        beginAtZero: true,
                        grid: { color: "rgba(255, 255, 255, 0.10)" },
                        ticks: { color: "#CBD5E1" }
                    }
                }
            }
        });
    }

    /* ------------------------------------------------------
       5. CREATE DOUGHNUT CHART
    ------------------------------------------------------ */

    function createDoughnutChart(canvasId, labels, values) {
        if (!chartDefaults()) return;

        const canvas = document.getElementById(canvasId);

        if (!canvas) return;

        destroyChart(canvasId);

        chartInstances[canvasId] = new Chart(canvas, {
            type: "doughnut",

            data: {
                labels,

                datasets: [{
                    data: values,
                    backgroundColor: [
                        "#1769AA",
                        "#16A085",
                        "#4E95CE",
                        "#C93B3B",
                        "#8FA8BF"
                    ],
                    borderWidth: 2
                }]
            },

            options: {
                responsive: true,
                maintainAspectRatio: false,

                plugins: {
                    legend: {
                        position: "bottom"
                    }
                }
            }
        });
    }

    /* ------------------------------------------------------
       6. REVENUE TREND CHART
    ------------------------------------------------------ */

    async function loadRevenueChart(period = "monthly") {
        const canvas = document.getElementById("revenueTrendChart");

        if (!canvas) return;

        try {
            const query = new URLSearchParams({ period });

            const response = await CP.get(
                `${CP.API.REPORTS}/revenue-trend?${query}`
            );

            const data = CP.getArray(response);

            if (!data.length) {
                CP.log("No revenue trend data available.");
                return;
            }

            const labels = data.map(item =>
                item.label || item.month || item.date || "Unknown"
            );

            const values = data.map(item =>
                Number(item.revenue || item.total || 0)
            );

            createLineChart(
                "revenueTrendChart",
                labels,
                [{
                    label: "Revenue (₹)",
                    data: values,
                    borderColor: "#1769AA",
                    backgroundColor: "#E8F7F4"
                }]
            );

        } catch (error) {
            CP.handleError(error);
        }
    }

    /* ------------------------------------------------------
       7. DEPARTMENT REVENUE CHART
    ------------------------------------------------------ */

    async function loadDepartmentRevenueChart() {
        const canvas = document.getElementById("departmentRevenueChart");

        if (!canvas) return;

        try {
            const response = await CP.get(
                `${CP.API.REPORTS}/department-revenue`
            );

            const data = CP.getArray(response);

            if (!data.length) return;

            const labels = data.map(item =>
                item.department_name || item.department || "Unknown"
            );

            const values = data.map(item =>
                Number(item.revenue || item.total_revenue || 0)
            );

            createDoughnutChart(
                "departmentRevenueChart",
                labels,
                values
            );

        } catch (error) {
            CP.handleError(error);
        }
    }

    /* ------------------------------------------------------
       8. PATIENT STATISTICS CHART
    ------------------------------------------------------ */

    async function loadPatientReportChart() {
        const canvas = document.getElementById("patientReportChart");

        if (!canvas) return;

        try {
            const response = await CP.get(
                `${CP.API.REPORTS}/patient-statistics`
            );

            const data = CP.getArray(response);

            if (!data.length) return;

            const labels = data.map(item =>
                item.month || item.label || "Unknown"
            );

            const values = data.map(item =>
                Number(item.total_patients || item.count || 0)
            );

            createBarChart(
                "patientReportChart",
                labels,
                values,
                "Registered Patients"
            );

        } catch (error) {
            CP.handleError(error);
        }
    }

    /* ------------------------------------------------------
       9. APPOINTMENT STATISTICS CHART
    ------------------------------------------------------ */

    async function loadAppointmentReportChart() {
        const canvas = document.getElementById("appointmentReportChart");

        if (!canvas) return;

        try {
            const response = await CP.get(
                `${CP.API.REPORTS}/appointment-statistics`
            );

            const raw = CP.getObject(response);

            const labels = [
                "Pending",
                "Confirmed",
                "Completed",
                "Cancelled"
            ];

            const values = [
                Number(raw.pending || 0),
                Number(raw.confirmed || 0),
                Number(raw.completed || 0),
                Number(raw.cancelled || 0)
            ];

            createDoughnutChart(
                "appointmentReportChart",
                labels,
                values
            );

        } catch (error) {
            CP.handleError(error);
        }
    }

    /* ------------------------------------------------------
       10. CHART PERIOD SELECTOR
    ------------------------------------------------------ */

    function setupChartPeriodSelector() {
        const selector =
            document.getElementById("revenueChartPeriod");

        if (!selector) return;

        selector.addEventListener("change", () => {
            loadRevenueChart(selector.value);
        });
    }

    /* ------------------------------------------------------
       11. REPORT CHART INITIALIZATION
    ------------------------------------------------------ */

    async function initializeReportCharts() {
        await Promise.allSettled([
            loadPatientReportChart(),
            loadAppointmentReportChart()
        ]);
    }

    /* ------------------------------------------------------
       12. REVENUE CHART INITIALIZATION
    ------------------------------------------------------ */

    async function initializeRevenueCharts() {
        await Promise.allSettled([
            loadRevenueChart(
                document.getElementById("revenueChartPeriod")?.value ||
                "monthly"
            ),
            loadDepartmentRevenueChart()
        ]);
    }

    /* ------------------------------------------------------
       13. INITIALIZATION
    ------------------------------------------------------ */

    document.addEventListener("DOMContentLoaded", () => {

        setupChartPeriodSelector();

        if (document.getElementById("revenueTrendChart")) {
            initializeRevenueCharts();
        }

        if (
            document.getElementById("patientReportChart") ||
            document.getElementById("appointmentReportChart")
        ) {
            initializeReportCharts();
        }

    });

    /* ------------------------------------------------------
       14. PUBLIC CHART FUNCTIONS
    ------------------------------------------------------ */

    CP.createLineChart = createLineChart;
    CP.createBarChart = createBarChart;
    CP.createDoughnutChart = createDoughnutChart;
    CP.renderSvgBarChart = renderSvgBarChart;
    CP.renderSvgDonutChart = renderSvgDonutChart;

    CP.loadRevenueChart = loadRevenueChart;
    CP.loadDepartmentRevenueChart = loadDepartmentRevenueChart;
    CP.loadPatientReportChart = loadPatientReportChart;
    CP.loadAppointmentReportChart = loadAppointmentReportChart;

})();
