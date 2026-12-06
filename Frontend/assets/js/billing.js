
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

        const other =
            Number(CP.getValue("otherCharge")) || 0;

        const discount =
            Number(CP.getValue("discountAmount")) || 0;

        const paid =
            Number(CP.getValue("paidAmount")) || 0;

        const subtotal =
            consultation + laboratory + medicine + other;

        const total = Math.max(0, subtotal - discount);

        const balance = Math.max(0, total - paid);

        CP.setText("billSubtotal", CP.formatCurrency(subtotal));
        CP.setText("billDiscount", CP.formatCurrency(discount));
        CP.setText("billTotal", CP.formatCurrency(total));
        CP.setText("billBalance", CP.formatCurrency(balance));

        return {
            consultation,
            laboratory,
            medicine,
            other,
            discount,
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
            values.other,
            values.discount,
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

                const paymentButton = document.createElement("button");

                paymentButton.type = "button";
                paymentButton.className = "btn btn-primary";
                paymentButton.textContent = "Payment";

                paymentButton.addEventListener("click", () => {
                    recordPayment(invoiceId);
                });

                const normalizedRole = CP.normalizeRole?.(CP.getUser()?.role) || String(CP.getUser()?.role || "").toLowerCase();
                if (["administrator", "admin", "billing_staff"].includes(normalizedRole)) {
                    actionCell.appendChild(paymentButton);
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
                tax: 0,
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

    async function recordPayment(billId) {
        if (!billId) {
            CP.showMessage("Bill ID is missing.", "error");
            return;
        }

        const bill = bills.find(item =>
            String(item.invoice_id || item.bill_id || item.id) === String(billId)
        );

        if (!bill) return;

        const amountText = window.prompt(
            "Enter payment amount (₹):"
        );

        if (amountText === null) return;

        const amount = Number(amountText);

        if (!Number.isFinite(amount) || amount <= 0) {
            CP.showMessage("Enter a valid payment amount.", "warning");
            return;
        }

        const total = Number(bill.grand_total ?? bill.total_amount) || 0;
        const paid = payments
            .filter(payment =>
                String(payment.invoice_id) === String(billId) &&
                String(payment.payment_status || "").toLowerCase() === "completed"
            )
            .reduce(
                (sum, payment) => sum + (Number(payment.amount) || 0),
                0
            );
        const balance = total - paid;

        if (amount > balance) {
            CP.showMessage(
                "Payment cannot exceed the outstanding balance.",
                "warning"
            );
            return;
        }

        const method = window.prompt(
            "Enter payment method (cash, card, UPI, other):",
            "cash"
        );

        if (!method) return;

        if (recordPayment._busy) return;
        recordPayment._busy = true;
        try {
            await CP.post(PAYMENT_API, {
                invoice_id: billId,
                amount,
                payment_method: method
            });

            CP.showMessage("Payment recorded successfully.");

            await loadBills();

        } catch (error) {
            CP.handleError(error);
        } finally {
            recordPayment._busy = false;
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

            const values = [
                payment.payment_id || payment.id || "—",
                payment.invoice_id || "—",
                CP.formatCurrency(payment.amount),
                CP.formatDate(payment.payment_date || payment.created_at),
                payment.payment_method || "—"
            ];

            values.forEach(value => {
                row.insertCell().textContent = value;
            });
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
            "otherCharge",
            "discountAmount",
            "paidAmount"
        ];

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
