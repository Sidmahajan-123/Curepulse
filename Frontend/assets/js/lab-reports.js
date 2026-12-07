(() => {
    "use strict";

    const CP = window.CurePulse;
    if (!CP) return;

    const $ = (id) => document.getElementById(id);
    let role = "";
    let allReports = [];
    let allTests = [];
    let busy = false;

    const showFeedback = (id, text, isError = false) => {
        const el = $(id);
        if (!el) return;
        el.textContent = text || "";
        el.className = isError ? "auth-feedback error" : "auth-feedback success";
    };

    const populateTestCatalog = (tests = []) => {
        const testSelect = $("labRequestTestId");
        const catFilter = $("labTestCategoryFilter");
        if (testSelect) {
            const current = testSelect.value;
            testSelect.replaceChildren();
            const opt0 = document.createElement("option");
            opt0.value = "";
            opt0.textContent = "Select laboratory test";
            testSelect.appendChild(opt0);
            tests.forEach((t) => {
                const opt = document.createElement("option");
                opt.value = String(t.test_id);
                opt.textContent = `${t.test_name || `Test #${t.test_id}`}${t.category ? ` (${t.category})` : ""}${t.normal_range ? ` · Range: ${t.normal_range}` : ""}`;
                testSelect.appendChild(opt);
            });
            if (current) testSelect.value = current;
        }
        if (catFilter) {
            const cats = [...new Set(tests.map((t) => t.category).filter(Boolean))].sort();
            const current = catFilter.value;
            catFilter.replaceChildren();
            const optAll = document.createElement("option");
            optAll.value = "";
            optAll.textContent = "All Categories";
            catFilter.appendChild(optAll);
            cats.forEach((c) => {
                const opt = document.createElement("option");
                opt.value = c;
                opt.textContent = c;
                catFilter.appendChild(opt);
            });
            if (current) catFilter.value = current;
        }
    };

    const populateReportSelector = (reports = []) => {
        const select = $("labUpdateReportId");
        if (!select) return;
        const current = select.value;
        select.replaceChildren();
        const opt0 = document.createElement("option");
        opt0.value = "";
        opt0.textContent = "Select laboratory report";
        select.appendChild(opt0);
        reports.forEach((r) => {
            const opt = document.createElement("option");
            opt.value = String(r.report_id);
            const statusText = r.report_status || r.status || "pending";
            opt.textContent = `LAB-${r.report_id} · PAT-${r.patient_id} · ${r.test_name || `Test #${r.test_id}`} (${statusText})`;
            select.appendChild(opt);
        });
        if (current) select.value = current;
    };

    const loadSelectedReportIntoEditor = () => {
        const id = $("labUpdateReportId")?.value;
        const report = allReports.find((r) => String(r.report_id) === String(id));
        if (!report) return;
        if ($("labUpdateStatus")) {
            $("labUpdateStatus").value = String(report.report_status || report.status || "pending").toLowerCase();
        }
        if ($("labUpdateResult")) $("labUpdateResult").value = report.result || "";
        if ($("labUpdateRemarks")) $("labUpdateRemarks").value = report.remarks || "";
    };

    const applyCombinedFilters = () => {
        const term = ($("labReportSearch")?.value || "").trim().toLowerCase();
        const statusFilter = ($("labStatusFilter")?.value || "").trim().toLowerCase();
        const categoryFilter = ($("labTestCategoryFilter")?.value || "").trim().toLowerCase();
        const testCatById = new Map(allTests.map((t) => [String(t.test_id), String(t.category || "").toLowerCase()]));

        const tbody = $("labReportsTableBody");
        if (!tbody) return;
        [...tbody.rows].forEach((row, index) => {
            const report = allReports[index];
            const rowText = (row.textContent || "").toLowerCase();
            const matchesTerm = !term || rowText.includes(term);
            if (!report) {
                row.hidden = !matchesTerm;
                return;
            }
            const rStatus = String(report.report_status || report.status || "").toLowerCase();
            const rCat = testCatById.get(String(report.test_id)) || "";
            const matchesStatus = !statusFilter || rStatus === statusFilter;
            const matchesCat = !categoryFilter || rCat === categoryFilter;
            row.hidden = !(matchesTerm && matchesStatus && matchesCat);
        });
    };

    const syncData = async () => {
        try {
            const jobs = [CP.get(CP.API.LABORATORY.REPORTS)];
            if (["laboratory_staff", "doctor", "administrator", "admin"].includes(role)) {
                jobs.push(CP.get(CP.API.LABORATORY.TESTS));
            }
            const [reportsRes, testsRes] = await Promise.all(jobs);
            allReports = CP.getArray(reportsRes);
            if (testsRes) {
                allTests = CP.getArray(testsRes);
                populateTestCatalog(allTests);
            }
            populateReportSelector(allReports);
            applyCombinedFilters();
        } catch {
            // Dashboard table handles main error announcement.
        }
    };

    const bindForms = () => {
        const reqForm = $("labRequestForm");
        if (reqForm && !reqForm.dataset.bound) {
            reqForm.dataset.bound = "true";
            reqForm.addEventListener("submit", async (event) => {
                event.preventDefault();
                if (busy || !["doctor", "laboratory_staff", "administrator", "admin"].includes(role)) return;
                const patientId = Number($("labRequestPatientId")?.value);
                const testId = Number($("labRequestTestId")?.value);
                const testDate = ($("labRequestDate")?.value || "").trim() || null;
                const remarks = ($("labRequestRemarks")?.value || "").trim() || null;
                if (!Number.isInteger(patientId) || patientId < 1 || !Number.isInteger(testId) || testId < 1) {
                    return showFeedback("labRequestMessage", "Enter a valid Patient ID and select a laboratory test.", true);
                }
                const btn = $("labRequestSubmitBtn");
                busy = true;
                CP.setLoading(btn, true, "Submitting…");
                try {
                    const payload = {
                        patient_id: patientId,
                        test_id: testId,
                        report_status: "requested",
                        ...(testDate ? { test_date: testDate } : {}),
                        ...(remarks ? { remarks } : {})
                    };
                    const res = await CP.post(CP.API.LABORATORY.REPORTS, payload);
                    showFeedback("labRequestMessage", res?.message || "Laboratory test requested.");
                    CP.showMessage?.(res?.message || "Laboratory test requested.", "success");
                    reqForm.reset();
                    $("refreshLabReports")?.click();
                    await syncData();
                } catch (err) {
                    showFeedback("labRequestMessage", err?.message || "Could not submit laboratory request.", true);
                } finally {
                    busy = false;
                    CP.setLoading(btn, false);
                }
            });
        }

        const updateForm = $("labUpdateForm");
        if (updateForm && !updateForm.dataset.bound) {
            updateForm.dataset.bound = "true";
            $("labUpdateReportId")?.addEventListener("change", loadSelectedReportIntoEditor);
            updateForm.addEventListener("submit", async (event) => {
                event.preventDefault();
                if (busy || !["laboratory_staff", "administrator", "admin"].includes(role)) return;
                const reportId = $("labUpdateReportId")?.value;
                const nextStatus = $("labUpdateStatus")?.value;
                const resultText = ($("labUpdateResult")?.value || "").trim();
                const remarksText = ($("labUpdateRemarks")?.value || "").trim();
                if (!reportId) {
                    return showFeedback("labUpdateMessage", "Select a laboratory report to update.", true);
                }
                if (["completed", "verified", "released"].includes(nextStatus) && !resultText) {
                    return showFeedback("labUpdateMessage", "Enter diagnostic result findings before completing or verifying a report.", true);
                }
                const btn = $("labUpdateSubmitBtn");
                busy = true;
                CP.setLoading(btn, true, "Saving…");
                try {
                    const res = await CP.put(`${CP.API.LABORATORY.REPORTS}/${encodeURIComponent(reportId)}`, {
                        report_status: nextStatus,
                        result: resultText || null,
                        remarks: remarksText || null
                    });
                    showFeedback("labUpdateMessage", res?.message || "Laboratory report updated.");
                    CP.showMessage?.(res?.message || "Laboratory report updated.", "success");
                    $("refreshLabReports")?.click();
                    await syncData();
                } catch (err) {
                    showFeedback("labUpdateMessage", err?.message || "Could not update laboratory report.", true);
                } finally {
                    busy = false;
                    CP.setLoading(btn, false);
                }
            });
        }

        for (const id of ["labReportSearch", "labStatusFilter", "labTestCategoryFilter"]) {
            const el = $(id);
            if (el && !el.dataset.labBound) {
                el.dataset.labBound = "true";
                el.addEventListener(id === "labReportSearch" ? "input" : "change", applyCombinedFilters);
            }
        }
    };

    CP.loadManagementPage = async (verifiedUser) => {
        role = CP.normalizeRole?.(verifiedUser?.role) || "";
        if (!role) return;
        if ($("labRequestDate") && !$("labRequestDate").value && CP.today) {
            $("labRequestDate").value = CP.today();
        }
        bindForms();
        await syncData();
    };
})();
