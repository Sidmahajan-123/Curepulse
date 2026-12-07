
/* ==========================================================
   CUREPULSE - BILLING AND REVENUE MODULE
   FILE: frontend/assets/js/billing.js

   Features:
   - Load bills
   - Generate bills
   - Calculate charges
   - Search bills
   - Filter bills
   - Record payments
   - Display revenue statistics
========================================================== */

(() => {
    "use strict";

    const CP = window.CurePulse;

    if (!CP) {
        console.error("app.js must be loaded first.");
        return;
    }

    let bills = [];
    let payments = [];

    const BILL_API = CP.API.BILLS;
    const PAYMENT_API = CP.API.PAYMENTS;

    function getBillingColumnCount() {
        return document
            .getElementById("billingTableBody")
            ?.closest("table")
            ?.querySelectorAll("thead th").length || 8;
    }

    /* ------------------------------------------------------
       1. BILL CALCULATION
    ------------------------------------------------------ */

    function calculateBill() {
        const consultation =
            Number(CP.getValue("consultationCharge")) || 0;

        const laboratory =
            Number(CP.getValue("laboratoryCharge")) || 0;

        const medicine =
            Number(CP.getValue("medicineCharge")) || 0;

        const admission =
            Number(CP.getValue("admissionCharge")) || 0;

        const other =
            Number(CP.getValue("otherCharge")) || 0;

        const discount =
            Number(CP.getValue("discountAmount")) || 0;

        const tax =
            Number(CP.getValue("taxAmount")) || 0;

        const paid =
            Number(CP.getValue("paidAmount")) || 0;

        const subtotal =
            consultation + laboratory + medicine + admission + other;

        const total = Math.max(0, subtotal - discount + tax);

        const balance = Math.max(0, total - paid);

        CP.setText("billSubtotal", CP.formatCurrency(subtotal));
        CP.setText("billDiscount", CP.formatCurrency(discount));
        CP.setText("billTotal", CP.formatCurrency(total));
        CP.setText("billBalance", CP.formatCurrency(balance));

        return {
            consultation,
            laboratory,
            medicine,
            admission,
            other,
            discount,
            tax,
            subtotal,
            total,
            paid,
            balance
        };
    }

    /* ------------------------------------------------------
       2. VALIDATE BILL AMOUNTS
    ------------------------------------------------------ */

    function validateBillAmounts(values) {
        const charges = [
            values.consultation,
            values.laboratory,
            values.medicine,
            values.admission,
            values.other,
            values.discount,
            values.tax,
            values.paid
        ];

        if (charges.some(value => !Number.isFinite(value) || value < 0)) {
            throw new Error("Bill amounts cannot be negative.");
        }

        if (values.discount > values.subtotal) {
            throw new Error("Discount cannot exceed subtotal.");
        }

        if (values.paid > values.total) {
            throw new Error("Paid amount cannot exceed total bill amount.");
        }
    }

    /* ------------------------------------------------------
       3. LOAD BILLS
    ------------------------------------------------------ */

    async function loadBills() {
        const tbody = document.getElementById("billingTableBody");

        if (!tbody) return;

        try {
            tbody.replaceChildren();

            const loadingRow = tbody.insertRow();
            const loadingCell = loadingRow.insertCell();

            loadingCell.colSpan = getBillingColumnCount();
            loadingCell.textContent = "Loading bills...";

            const [invoiceResponse, paymentResponse] = await Promise.all([
                CP.get(BILL_API),
                CP.get(PAYMENT_API)
            ]);

            bills = CP.getArray(invoiceResponse);
            payments = CP.getArray(paymentResponse);

            renderBills(bills);
            updateBillingStatistics(bills);
            renderRecentTransactions(payments);

        } catch (error) {
            tbody.replaceChildren();
            const errRow = tbody.insertRow();
            const errCell = errRow.insertCell();
            errCell.colSpan = getBillingColumnCount();
            errCell.textContent = error?.message || "Unable to load billing records.";
            renderRecentTransactions([], error?.message || "Unable to load payment transactions.");
            CP.handleError(error);
        }
    }

    /* ------------------------------------------------------
       4. BILL STATUS
    ------------------------------------------------------ */

    function getBillStatus(bill) {
        const explicitStatus =
            String(bill.payment_status || bill.status || "").toLowerCase();

        if (explicitStatus) return explicitStatus;

        const total = Number(bill.grand_total ?? bill.total_amount) || 0;
        const paid = Number(bill.paid_amount) || 0;

        if (total > 0 && paid >= total) return "paid";
        if (paid > 0) return "partial";

        return "pending";
    }

    function statusBadge(status) {
        const badge = document.createElement("span");

        const classes = {
            paid: "badge-success",
            pending: "badge-warning",
            unpaid: "badge-warning",
            partial: "badge-info",
            cancelled: "badge-danger"
        };

        badge.className =
            `badge ${classes[status] || "badge-secondary"}`;

        badge.textContent = status;

        return badge;
    }

    /* ------------------------------------------------------
       5. RENDER BILL TABLE
    ------------------------------------------------------ */

    function renderBills(data) {
        const tbody = document.getElementById("billingTableBody");

        if (!tbody) return;

        tbody.replaceChildren();

        if (!data.length) {
            const row = tbody.insertRow();
            const cell = row.insertCell();

            cell.colSpan = getBillingColumnCount();
            cell.textContent = "No billing records found.";

            return;
        }

        data.forEach(bill => {
            const row = tbody.insertRow();

            const invoiceId = bill.invoice_id || bill.bill_id || bill.id;
            const total = Number(bill.grand_total ?? bill.total_amount) || 0;
            const paid = payments
                .filter(payment =>
                    String(payment.invoice_id) === String(invoiceId) &&
                    String(payment.payment_status || "").toLowerCase() === "completed"
                )
                .reduce(
                    (sum, payment) => sum + (Number(payment.amount) || 0),
                    0
                );
            const balance = Math.max(0, total - paid);

            const patient = bill.patient_name ||
                bill.patient?.full_name ||
                bill.patient_id ||
                "—";
            const compactTable = getBillingColumnCount() <= 4;
            const values = compactTable
                ? [
                    invoiceId || "—",
                    patient,
                    CP.formatCurrency(total),
                    getBillStatus(bill)
                ]
                : [
                    invoiceId || "—",
                    patient,
                    CP.formatDate(bill.invoice_date || bill.created_at),
                    CP.formatCurrency(total),
                    CP.formatCurrency(paid),
                    CP.formatCurrency(balance)
                ];

            values.forEach(value => {
                row.insertCell().textContent = value;
            });

            if (!compactTable) {
                row.insertCell().appendChild(
                    statusBadge(getBillStatus(bill))
                );

                const actionCell = row.insertCell();

                const viewBtn = document.createElement("button");
                viewBtn.type = "button";
                viewBtn.className = "btn btn-outline";
                viewBtn.textContent = "Invoice / PDF";
                viewBtn.addEventListener("click", () => {
                    void openInvoicePrintView(invoiceId);
                });
                actionCell.appendChild(viewBtn);

                const normalizedRole = CP.normalizeRole?.(CP.getUser()?.role) || String(CP.getUser()?.role || "").toLowerCase();
                if (["administrator", "admin", "billing_staff"].includes(normalizedRole)) {
                    if (balance > 0) {
                        const paymentButton = document.createElement("button");
                        paymentButton.type = "button";
                        paymentButton.className = "btn btn-primary";
                        paymentButton.textContent = "Payment";
                        paymentButton.addEventListener("click", () => {
                            recordPayment(invoiceId);
                        });
                        actionCell.appendChild(paymentButton);

                        const remindBtn = document.createElement("button");
                        remindBtn.type = "button";
                        remindBtn.className = "btn btn-outline";
                        remindBtn.textContent = "Remind";
                        remindBtn.addEventListener("click", () => {
                            void sendPaymentReminder(invoiceId);
                        });
                        actionCell.appendChild(remindBtn);
                    }

                    const adjustBtn = document.createElement("button");
                    adjustBtn.type = "button";
                    adjustBtn.className = "btn btn-outline";
                    adjustBtn.textContent = "Adjust";
                    adjustBtn.addEventListener("click", () => {
                        openAdjustPanel(bill);
                    });
                    actionCell.appendChild(adjustBtn);
                }
            }
        });
    }

    /* ------------------------------------------------------
       6. UPDATE BILLING STATISTICS
    ------------------------------------------------------ */

    function updateBillingStatistics(data) {
        const totalBills = data.length;

        let paidBills = 0;
        let pendingBills = 0;
        let collection = 0;
        let outstanding = 0;

        data.forEach(bill => {
            const invoiceId = bill.invoice_id || bill.bill_id || bill.id;
            const total = Number(bill.grand_total ?? bill.total_amount) || 0;
            const paid = payments
                .filter(payment =>
                    String(payment.invoice_id) === String(invoiceId) &&
                    String(payment.payment_status || "").toLowerCase() === "completed"
                )
                .reduce(
                    (sum, payment) => sum + (Number(payment.amount) || 0),
                    0
                );

            const status = getBillStatus(bill);

            if (status === "paid") paidBills++;
            if (["pending", "partial", "unpaid"].includes(status)) {
                pendingBills++;
            }

            collection += paid;
            outstanding += Math.max(0, total - paid);
        });

        CP.setText("totalBills", totalBills);
        CP.setText("paidBills", paidBills);
        CP.setText("pendingBills", pendingBills);
        CP.setText("totalCollection", CP.formatCurrency(collection));

        CP.setText("totalRevenue", CP.formatCurrency(
            data.reduce(
                (sum, bill) =>
                    sum + (Number(bill.grand_total ?? bill.total_amount) || 0),
                0
            )
        ));

        CP.setText("collectedRevenue", CP.formatCurrency(collection));
        CP.setText("pendingRevenue", CP.formatCurrency(outstanding));
    }

    /* ------------------------------------------------------
       7. CREATE BILL
    ------------------------------------------------------ */

    async function createBill(event) {
        event.preventDefault();

        const form = event.currentTarget;
        const button = form.querySelector('[type="submit"]');

        try {
            const values = calculateBill();

            validateBillAmounts(values);

            const formData = CP.getFormData(form);

            const items = [
                ["Consultation", values.consultation],
                ["Laboratory", values.laboratory],
                ["Medicine", values.medicine],
                ["Admission", values.admission],
                ["Other charges", values.other]
            ]
                .filter(([, amount]) => amount > 0)
                .map(([item_description, unit_price]) => ({
                    item_description,
                    quantity: 1,
                    unit_price
                }));

            const payload = {
                patient_id: formData.patient_id?.trim(),
                discount: values.discount,
                tax: values.tax,
                items
            };

            if (!payload.patient_id || payload.items.length === 0) {
                throw new Error(
                    "Enter a patient ID and at least one charge greater than zero."
                );
            }

            CP.setLoading(button, true, "Generating...");

            await CP.post(BILL_API, payload);

            CP.showMessage("Bill generated successfully.");

            form.reset();

            calculateBill();

            await loadBills();

        } catch (error) {
            CP.handleError(error);

        } finally {
            CP.setLoading(button, false);
        }
    }

    /* ------------------------------------------------------
       8. RECORD PAYMENT
    ------------------------------------------------------ */

    function getInvoiceBalance(billId) {
        const bill = bills.find(item =>
            String(item.invoice_id || item.bill_id || item.id) === String(billId)
        );
        if (!bill) return { bill: null, total: 0, paid: 0, balance: 0 };
        const total = Number(bill.grand_total ?? bill.total_amount) || 0;
        const paid = payments
            .filter(payment =>
                String(payment.invoice_id) === String(billId) &&
                String(payment.payment_status || "").toLowerCase() === "completed"
            )
            .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
        return { bill, total, paid, balance: Math.max(0, total - paid) };
    }

    async function recordPayment(billId) {
        if (!billId) {
            CP.showMessage("Bill ID is missing.", "error");
            return;
        }
        const { bill, balance } = getInvoiceBalance(billId);
        if (!bill) return;

        const panel = document.getElementById("paymentModalPanel");
        if (panel) {
            CP.setValue("payInvoiceId", String(billId));
            CP.setValue("payAmount", balance > 0 ? balance.toFixed(2) : "");
            CP.setValue("payReference", "");
            CP.setText("paymentPanelTitle", `Record Payment for INV-${billId}`);
            CP.setText("paymentBalanceHint", `Outstanding Balance: ${CP.formatCurrency(balance)}`);
            panel.hidden = false;
            panel.scrollIntoView?.({ behavior: "smooth" });
            return;
        }
    }

    async function submitPaymentForm(event) {
        event.preventDefault();
        const billId = CP.getValue("payInvoiceId");
        const amount = Number(CP.getValue("payAmount"));
        const method = CP.getValue("payMethod") || "cash";
        const reference = CP.getValue("payReference") || null;
        if (!billId || !Number.isFinite(amount) || amount <= 0) {
            CP.showMessage("Enter a valid payment amount.", "warning");
            return;
        }
        const { balance } = getInvoiceBalance(billId);
        if (amount > balance) {
            CP.showMessage("Payment cannot exceed the outstanding balance.", "warning");
            return;
        }
        const btn = document.getElementById("submitPaymentBtn");
        if (recordPayment._busy) return;
        recordPayment._busy = true;
        CP.setLoading(btn, true, "Recording…");
        try {
            await CP.post(PAYMENT_API, {
                invoice_id: billId,
                amount,
                payment_method: method,
                ...(reference ? { transaction_reference: reference } : {})
            });
            CP.showMessage("Payment recorded successfully.");
            const panel = document.getElementById("paymentModalPanel");
            if (panel) panel.hidden = true;
            await loadBills();
        } catch (error) {
            CP.handleError(error);
        } finally {
            recordPayment._busy = false;
            CP.setLoading(btn, false);
        }
    }

    function openAdjustPanel(bill) {
        const panel = document.getElementById("adjustInvoicePanel");
        if (!panel || !bill) return;
        const id = bill.invoice_id || bill.bill_id || bill.id;
        CP.setValue("adjustInvoiceId", String(id));
        CP.setValue("adjustDiscountInput", String(Number(bill.discount) || 0));
        CP.setValue("adjustTaxInput", String(Number(bill.tax) || 0));
        CP.setValue("adjustReasonInput", "");
        CP.setText("adjustPanelTitle", `Adjust Invoice INV-${id}`);
        panel.hidden = false;
        panel.scrollIntoView?.({ behavior: "smooth" });
    }

    async function submitAdjustForm(event) {
        event.preventDefault();
        const id = CP.getValue("adjustInvoiceId");
        const discount = Number(CP.getValue("adjustDiscountInput"));
        const tax = Number(CP.getValue("adjustTaxInput"));
        const reason = CP.getValue("adjustReasonInput");
        if (!id || !Number.isFinite(discount) || discount < 0 || !Number.isFinite(tax) || tax < 0) {
            CP.showMessage("Enter valid non-negative discount and tax amounts.", "warning");
            return;
        }
        const btn = document.getElementById("submitAdjustBtn");
        CP.setLoading(btn, true, "Saving…");
        try {
            const res = await CP.post(`${BILL_API}/${encodeURIComponent(id)}/adjust`, { discount, tax, reason });
            CP.showMessage(res?.message || "Invoice adjusted successfully.");
            document.getElementById("adjustInvoicePanel").hidden = true;
            await loadBills();
        } catch (error) {
            CP.handleError(error);
        } finally {
            CP.setLoading(btn, false);
        }
    }

    async function sendPaymentReminder(billId) {
        try {
            const res = await CP.post(`${BILL_API}/${encodeURIComponent(billId)}/remind`, {});
            CP.showMessage(res?.message || "Payment reminder sent to patient.");
        } catch (error) {
            CP.handleError(error);
        }
    }

    async function refundPayment(paymentId) {
        const confirmed = typeof CP.confirm === "function"
            ? await CP.confirm({
                title: "Refund Payment",
                message: `Mark payment PAY-${paymentId} as refunded and recalculate the invoice balance?`,
                confirmLabel: "Confirm Refund",
                danger: true
            })
            : (typeof window?.confirm === "function" ? window.confirm(`Refund payment PAY-${paymentId}?`) : true);
        if (!confirmed) return;
        try {
            const res = await CP.post(`${PAYMENT_API}/${encodeURIComponent(paymentId)}/refund`, {});
            CP.showMessage(res?.message || "Payment refunded.");
            await loadBills();
        } catch (error) {
            CP.handleError(error);
        }
    }

    async function openInvoicePrintView(billId) {
        const panel = document.getElementById("invoicePrintPanel");
        const body = document.getElementById("invoicePrintBody");
        if (!panel || !body) return;
        panel.hidden = false;
        body.textContent = "Loading invoice details…";
        try {
            const res = await CP.get(`${BILL_API}/${encodeURIComponent(billId)}`);
            const inv = res?.data || res;
            const invItems = Array.isArray(inv?.items) ? inv.items : [];
            const invPayments = Array.isArray(inv?.payments) ? inv.payments : [];
            const paidTotal = invPayments
                .filter((p) => String(p.payment_status || "").toLowerCase() === "completed")
                .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
            const grandTotal = Number(inv.grand_total ?? inv.total_amount) || 0;
            const balanceDue = Math.max(0, grandTotal - paidTotal);

            CP.setText("invoicePrintHeading", `CurePulse Invoice · INV-${inv.invoice_id}`);
            const itemRowsHtml = invItems.length
                ? invItems.map((it) => `<tr><td>${CP.escapeHTML(it.item_description)}</td><td>${it.quantity ?? 1}</td><td>${CP.formatCurrency(it.unit_price)}</td><td>${CP.formatCurrency(it.subtotal)}</td></tr>`).join("")
                : '<tr><td colspan="4">No itemized charges recorded.</td></tr>';
            const paymentRowsHtml = invPayments.length
                ? invPayments.map((p) => `<tr><td>PAY-${p.payment_id}</td><td>${CP.formatDate(p.payment_date || p.created_at)}</td><td>${CP.escapeHTML(p.payment_method || "—")}</td><td>${CP.escapeHTML(p.payment_status || "completed")}</td><td>${CP.formatCurrency(p.amount)}</td></tr>`).join("")
                : '<tr><td colspan="5">No payments recorded yet.</td></tr>';

            body.innerHTML = `
                <div class="cp-printable-invoice">
                    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid #d9e2ec;">
                        <div>
                            <h4 style="margin:0;">CurePulse Hospital</h4>
                            <p class="text-muted" style="margin:4px 0 0;">Official Patient Billing Statement</p>
                        </div>
                        <div style="text-align:right;">
                            <div><strong>Invoice:</strong> INV-${inv.invoice_id}</div>
                            <div><strong>Patient ID:</strong> PAT-${inv.patient_id}</div>
                            <div><strong>Date:</strong> ${CP.formatDate(inv.invoice_date || inv.created_at)}</div>
                            <div><strong>Status:</strong> ${CP.escapeHTML(inv.payment_status || "unpaid")}</div>
                        </div>
                    </div>
                    <h5>Itemized Charges</h5>
                    <div class="table-container">
                        <table>
                            <thead><tr><th>Description</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead>
                            <tbody>${itemRowsHtml}</tbody>
                        </table>
                    </div>
                    <div style="margin:14px 0;padding:12px;background:#f4f9fc;border-radius:8px;">
                        <p>Subtotal: <strong>${CP.formatCurrency(inv.total_amount)}</strong> · Discount: <strong>${CP.formatCurrency(inv.discount)}</strong> · Tax: <strong>${CP.formatCurrency(inv.tax)}</strong></p>
                        <p>Grand Total: <strong>${CP.formatCurrency(grandTotal)}</strong> · Paid: <strong>${CP.formatCurrency(paidTotal)}</strong> · Balance Due: <strong>${CP.formatCurrency(balanceDue)}</strong></p>
                    </div>
                    <h5>Payment Transactions</h5>
                    <div class="table-container">
                        <table>
                            <thead><tr><th>Payment</th><th>Date</th><th>Method</th><th>Status</th><th>Amount</th></tr></thead>
                            <tbody>${paymentRowsHtml}</tbody>
                        </table>
                    </div>
                </div>
            `;
            panel.scrollIntoView?.({ behavior: "smooth" });
        } catch (error) {
            body.textContent = error?.message || "Unable to load invoice details.";
        }
    }

    /* ------------------------------------------------------
       9. SEARCH AND FILTER BILLS
    ------------------------------------------------------ */

    function filterBills() {
        const search = (
            document.getElementById("billingSearch")?.value || ""
        ).toLowerCase();

        const status = (
            document.getElementById("paymentStatusFilter")?.value || ""
        ).toLowerCase();

        const filtered = bills.filter(bill => {
            const patient = (
                bill.patient_name ||
                bill.patient?.full_name ||
                ""
            ).toLowerCase();

            const id = String(
                bill.invoice_id || bill.bill_id || bill.id || ""
            ).toLowerCase();

            const matchesSearch =
                patient.includes(search) || id.includes(search);

            const matchesStatus =
                !status || getBillStatus(bill) === status;

            return matchesSearch && matchesStatus;
        });

        renderBills(filtered);
    }

    /* ------------------------------------------------------
       10. REVENUE TRANSACTIONS
    ------------------------------------------------------ */

    function renderRecentTransactions(transactions = [], errorMessage = "") {
        const tbody = document.getElementById("recentTransactionsTable");

        if (!tbody) return;

        tbody.replaceChildren();

        if (errorMessage) {
            const row = tbody.insertRow();
            const cell = row.insertCell();
            cell.colSpan = 5;
            cell.textContent = errorMessage;
            return;
        }

        if (!transactions.length) {
            const row = tbody.insertRow();
            const cell = row.insertCell();

            cell.colSpan = 5;
            cell.textContent = "No payment transactions found.";

            return;
        }

        transactions.forEach(payment => {
            const row = tbody.insertRow();
            const paymentStatus = String(payment.payment_status || "completed").toLowerCase();
            const values = [
                `PAY-${payment.payment_id || payment.id || "—"}`,
                `INV-${payment.invoice_id || "—"}`,
                CP.formatCurrency(payment.amount),
                CP.formatDate(payment.payment_date || payment.created_at),
                `${payment.payment_method || "—"} (${paymentStatus})`
            ];

            values.forEach(value => {
                row.insertCell().textContent = value;
            });

            const actionCell = row.insertCell();
            const normalizedRole = CP.normalizeRole?.(CP.getUser()?.role) || String(CP.getUser()?.role || "").toLowerCase();
            if (["administrator", "admin", "billing_staff"].includes(normalizedRole) && paymentStatus === "completed" && payment.payment_id != null) {
                const refundBtn = document.createElement("button");
                refundBtn.type = "button";
                refundBtn.className = "btn btn-outline btn-danger";
                refundBtn.textContent = "Refund";
                refundBtn.addEventListener("click", () => void refundPayment(payment.payment_id));
                actionCell.appendChild(refundBtn);
            } else {
                actionCell.textContent = "—";
            }
        });
    }

    async function loadRecentTransactions() {
        const tbody = document.getElementById("recentTransactionsTable");

        if (!tbody) return;

        try {
            const response = await CP.get(PAYMENT_API);
            const transactions = CP.getArray(response);
            renderRecentTransactions(transactions);
        } catch (error) {
            renderRecentTransactions([], error?.message || "Unable to load payment transactions.");
            CP.handleError(error);
        }
    }

    /* ------------------------------------------------------
       11. INITIALIZATION
    ------------------------------------------------------ */

    document.addEventListener("DOMContentLoaded", () => {

        const billForm =
            document.getElementById("createBillForm");

        billForm?.addEventListener("submit", createBill);

        const chargeFields = [
            "consultationCharge",
            "laboratoryCharge",
            "medicineCharge",
            "admissionCharge",
            "otherCharge",
            "discountAmount",
            "taxAmount",
            "paidAmount"
        ];

        document.getElementById("recordPaymentForm")?.addEventListener("submit", submitPaymentForm);
        document.getElementById("closePaymentPanel")?.addEventListener("click", () => {
            document.getElementById("paymentModalPanel").hidden = true;
        });
        document.getElementById("adjustInvoiceForm")?.addEventListener("submit", submitAdjustForm);
        document.getElementById("closeAdjustPanel")?.addEventListener("click", () => {
            document.getElementById("adjustInvoicePanel").hidden = true;
        });
        document.getElementById("printInvoiceBtn")?.addEventListener("click", () => {
            window.print();
        });
        document.getElementById("closeInvoicePrintBtn")?.addEventListener("click", () => {
            document.getElementById("invoicePrintPanel").hidden = true;
        });

        chargeFields.forEach(id => {
            document.getElementById(id)?.addEventListener(
                "input",
                calculateBill
            );
        });

        billForm?.addEventListener("reset", () => {
            setTimeout(calculateBill, 0);
        });

        document.getElementById("billingSearch")
            ?.addEventListener("input", filterBills);

        document.getElementById("paymentStatusFilter")
            ?.addEventListener("change", filterBills);

        document.getElementById("createBillBtn")
            ?.addEventListener("click", () => {
                document.getElementById("billFormSection")
                    ?.scrollIntoView({ behavior: "smooth" });
            });

        document.getElementById("refreshBills")
            ?.addEventListener("click", () => void loadBills());

        calculateBill();

        if (document.body?.dataset?.protected !== "true") {
            if (document.getElementById("billingTableBody")) {
                void loadBills();
            } else if (document.getElementById("recentTransactionsTable")) {
                void loadRecentTransactions();
            }
        }

    });

    CP.loadManagementPage = async () => {
        if (document.getElementById("billingTableBody")) {
            await loadBills();
        } else if (document.getElementById("recentTransactionsTable")) {
            await loadRecentTransactions();
        }
    };

    /* ------------------------------------------------------
       12. PUBLIC FUNCTIONS
    ------------------------------------------------------ */

    CP.loadBills = loadBills;
    CP.calculateBill = calculateBill;
    CP.recordPayment = recordPayment;
    CP.loadRecentTransactions = loadRecentTransactions;

})();
