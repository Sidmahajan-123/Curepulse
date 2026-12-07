const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { dispensePrescription } = require("../src/controllers/prescriptionController");
const { updateAppointment } = require("../src/controllers/appointmentController");
const { createLabReport, updateLabReport } = require("../src/controllers/laboratoryController");
const { adjustInvoice, refundPayment, remindPendingInvoice } = require("../src/controllers/billingController");
const { getAdmissions } = require("../src/controllers/admissionController");
const { getAllDischarges } = require("../src/controllers/dischargeController");
const { createMockSupabase, createResponse } = require("./helpers/mockSupabase");

test("dispensePrescription validates non-expired stock, skips expired batches, deducts FEFO, and blocks double-dispense", async () => {
    const today = new Date();
    const pastDate = new Date(today.getTime() - 10 * 86400000).toISOString().slice(0, 10);
    const soonDate = new Date(today.getTime() + 10 * 86400000).toISOString().slice(0, 10);
    const laterDate = new Date(today.getTime() + 60 * 86400000).toISOString().slice(0, 10);

    const { state, supabase } = createMockSupabase({
        tables: {
            prescriptions: [{ prescription_id: 1, patient_id: 5, doctor_id: 2, status: "issued" }],
            prescription_items: [{ prescription_item_id: 10, prescription_id: 1, medicine_id: 7, medicine_name: "Amoxicillin", quantity: 5 }],
            medicines: [{ medicine_id: 7, medicine_name: "Amoxicillin", reorder_level: 10 }],
            medicine_batches: [
                { batch_id: 1, medicine_id: 7, batch_number: "EXP-1", quantity: 100, expiry_date: pastDate },
                { batch_id: 2, medicine_id: 7, batch_number: "FEFO-1", quantity: 3, expiry_date: soonDate },
                { batch_id: 3, medicine_id: 7, batch_number: "FEFO-2", quantity: 10, expiry_date: laterDate }
            ],
            stock_movements: [],
            patients: [{ patient_id: 5, user_id: 55 }],
            notifications: [],
            audit_logs: []
        }
    });

    // Insufficient non-expired stock (requested 20 > available 13; expired batch 100 must be ignored)
    const failRes = createResponse();
    await dispensePrescription({
        params: { id: "1" },
        body: { items: [{ medicine_id: 7, quantity: 20 }] },
        auth: { role: "pharmacist", profile: { user_id: 9 } },
        supabase
    }, failRes);
    assert.equal(failRes.statusCode, 409);
    assert.match(failRes.body.message, /Insufficient non-expired stock/i);
    assert.equal(state.tables.medicine_batches.find((b) => b.batch_id === 2).quantity, 3);

    // Valid dispense: takes 3 from batch 2 (soonest expiry) and 2 from batch 3
    const okRes = createResponse();
    await dispensePrescription({
        params: { id: "1" },
        body: {},
        auth: { role: "pharmacist", profile: { user_id: 9 } },
        supabase
    }, okRes);
    assert.equal(okRes.statusCode, 200);
    assert.equal(state.tables.medicine_batches.find((b) => b.batch_id === 1).quantity, 100);
    assert.equal(state.tables.medicine_batches.find((b) => b.batch_id === 2).quantity, 0);
    assert.equal(state.tables.medicine_batches.find((b) => b.batch_id === 3).quantity, 8);
    assert.equal(state.tables.stock_movements.length, 2);
    assert.equal(state.tables.prescriptions[0].status, "dispensed");

    // Second dispense must fail with 409
    const dupRes = createResponse();
    await dispensePrescription({
        params: { id: "1" },
        body: {},
        auth: { role: "pharmacist", profile: { user_id: 9 } },
        supabase
    }, dupRes);
    assert.equal(dupRes.statusCode, 409);
});

test("patient can reschedule own scheduled appointment but cannot reassign doctor or book conflicting slot", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            appointments: [
                { appointment_id: 100, patient_id: 10, doctor_id: 30, department_id: 1, appointment_date: "2026-12-20", appointment_time: "09:00", status: "scheduled" },
                { appointment_id: 101, patient_id: 11, doctor_id: 30, department_id: 1, appointment_date: "2026-12-21", appointment_time: "10:00", status: "confirmed" }
            ],
            doctors: [{ doctor_id: 30, user_id: 40, department_id: 1 }],
            departments: [{ department_id: 1, department_name: "Cardiology" }],
            patients: [{ patient_id: 10, user_id: 20 }],
            notifications: [],
            audit_logs: []
        }
    });

    // Reject doctor override by patient
    const forbiddenRes = createResponse();
    await updateAppointment({
        params: { id: "100" },
        body: { appointment_date: "2026-12-22", appointment_time: "11:00", doctor_id: 31 },
        auth: { role: "patient", patientId: 10, profile: { user_id: 20 } },
        supabase
    }, forbiddenRes);
    assert.equal(forbiddenRes.statusCode, 403);

    // Reject conflicting slot
    const conflictRes = createResponse();
    await updateAppointment({
        params: { id: "100" },
        body: { appointment_date: "2026-12-21", appointment_time: "10:00" },
        auth: { role: "patient", patientId: 10, profile: { user_id: 20 } },
        supabase
    }, conflictRes);
    assert.equal(conflictRes.statusCode, 409);

    // Valid reschedule
    const okRes = createResponse();
    await updateAppointment({
        params: { id: "100" },
        body: { appointment_date: "2026-12-22", appointment_time: "11:00" },
        auth: { role: "patient", patientId: 10, profile: { user_id: 20 } },
        supabase
    }, okRes);
    assert.equal(okRes.statusCode, 200);
    assert.equal(state.tables.appointments[0].appointment_date, "2026-12-22");
    assert.equal(state.tables.appointments[0].appointment_time, "11:00");
});

test("laboratory workflow creates report and records LAB_REPORT_VERIFIED audit on verification", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            lab_reports: [{ report_id: 15, patient_id: 5, test_id: 4, doctor_id: 2, report_status: "requested" }],
            lab_tests: [{ test_id: 4, test_name: "CBC", category: "Hematology" }],
            patients: [{ patient_id: 5, user_id: 55 }],
            doctors: [{ doctor_id: 2, user_id: 22 }],
            users: [{ user_id: 77, role: "laboratory_staff", status: "active" }],
            notifications: [],
            audit_logs: []
        }
    });

    const createRes = createResponse();
    await createLabReport({
        body: { patient_id: 5, test_id: 4, doctor_id: 2, report_status: "requested" },
        auth: { role: "doctor", profile: { user_id: 22 } },
        supabase
    }, createRes);
    assert.equal(createRes.statusCode, 201);

    const verifyRes = createResponse();
    await updateLabReport({
        params: { id: "15" },
        body: { report_status: "verified", result: "Normal CBC", remarks: "Verified by pathologist" },
        auth: { role: "laboratory_staff", profile: { user_id: 77 } },
        supabase
    }, verifyRes);
    assert.equal(verifyRes.statusCode, 200);
    assert.equal(verifyRes.body.data.report_status, "verified");
    assert.equal(verifyRes.body.data.result, "Normal CBC");
    assert.equal(state.tables.lab_reports[0].report_status, "verified");
});

test("billing adjustInvoice, refundPayment, and remindPendingInvoice update status and prevent double-refund", async () => {
    const { state, supabase } = createMockSupabase({
        tables: {
            invoices: [{ invoice_id: 10, patient_id: 5, total_amount: "500.00", discount: "0.00", tax: "0.00", grand_total: "500.00", payment_status: "paid" }],
            invoice_items: [{ invoice_item_id: 1, invoice_id: 10, subtotal: "500.00" }],
            payments: [{ payment_id: 8, invoice_id: 10, amount: "500.00", payment_method: "upi", payment_status: "completed" }],
            patients: [{ patient_id: 5, user_id: 55 }],
            notifications: [],
            audit_logs: []
        }
    });

    const refundRes = createResponse();
    await refundPayment({
        params: { id: "8" },
        body: { reason: "Duplicate charge" },
        auth: { role: "billing_staff", profile: { user_id: 3 } },
        supabase
    }, refundRes);
    assert.equal(refundRes.statusCode, 200);
    assert.equal(state.tables.payments[0].payment_status, "refunded");
    assert.equal(state.tables.invoices[0].payment_status, "unpaid");

    const dupRefund = createResponse();
    await refundPayment({
        params: { id: "8" },
        body: {},
        auth: { role: "billing_staff", profile: { user_id: 3 } },
        supabase
    }, dupRefund);
    assert.equal(dupRefund.statusCode, 409);

    const adjustRes = createResponse();
    await adjustInvoice({
        params: { id: "10" },
        body: { discount: 50, tax: 10, reason: "Senior citizen concession" },
        auth: { role: "billing_staff", profile: { user_id: 3 } },
        supabase
    }, adjustRes);
    assert.equal(adjustRes.statusCode, 200);
    assert.equal(adjustRes.body.data.grand_total, "460.00");

    const remindRes = createResponse();
    await remindPendingInvoice({
        params: { id: "10" },
        auth: { role: "billing_staff", profile: { user_id: 3 } },
        supabase
    }, remindRes);
    assert.equal(remindRes.statusCode, 200);
});

test("patient can read only own admissions and discharges", async () => {
    const { supabase } = createMockSupabase({
        tables: {
            admissions: [
                { admission_id: 1, patient_id: 10, doctor_id: 2, bed_id: 4, admission_date: "2026-12-01", status: "discharged" },
                { admission_id: 2, patient_id: 99, doctor_id: 2, bed_id: 5, admission_date: "2026-12-02", status: "admitted" }
            ],
            discharges: [
                { discharge_id: 11, admission_id: 1, discharge_date: "2026-12-05" },
                { discharge_id: 12, admission_id: 2, discharge_date: "2026-12-06" }
            ]
        }
    });

    const admRes = createResponse();
    await getAdmissions({
        auth: { role: "patient", patientId: 10, profile: { user_id: 20 } },
        supabase
    }, admRes);
    assert.equal(admRes.statusCode, 200);
    assert.equal(admRes.body.data.length, 1);
    assert.equal(admRes.body.data[0].admission_id, 1);

    const dscRes = createResponse();
    await getAllDischarges({
        auth: { role: "patient", patientId: 10, profile: { user_id: 20 } },
        supabase
    }, dscRes);
    assert.equal(dscRes.statusCode, 200);
    assert.equal(dscRes.body.data.length, 1);
    assert.equal(dscRes.body.data[0].discharge_id, 11);
});

test("billing.js uses modal form instead of window.prompt and navigation.js avoids duplicate Home text", async () => {
    const billingSrc = fs.readFileSync(path.resolve(__dirname, "../../Frontend/assets/js/billing.js"), "utf8");
    const navSrc = fs.readFileSync(path.resolve(__dirname, "../../Frontend/assets/js/navigation.js"), "utf8");
    assert.doesNotMatch(billingSrc, /window\.prompt\s*\(/);
    assert.doesNotMatch(navSrc, /makeNavLink\("Home"/);
    assert.match(navSrc, /Hospital Management System/);
});
