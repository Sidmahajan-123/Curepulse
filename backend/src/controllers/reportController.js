const {
    getDepartmentScope,
    isDepartmentScoped,
    assertDepartmentQueryAndBody
} = require("../middleware/departmentScope");
const { isUpstreamTimeoutError } = require("../config/supabaseTimeoutFetch");
const { isValidCalendarDate } = require("../utils/validation");

const appointmentStatusKeys = ["scheduled", "confirmed", "completed", "cancelled"];
const MAX_REPORT_ROWS = 5000;

const queryRows = async (query) => {
    const bounded = typeof query?.limit === "function" ? query.limit(MAX_REPORT_ROWS) : query;
    const { data, error } = await bounded;
    if (error) throw error;
    return data || [];
};

const periodLabel = (dateValue, period) => {
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return null;
    const day = date.toISOString().slice(0, 10);
    if (period === "daily") return day;
    if (period === "yearly") return day.slice(0, 4);
    if (period === "weekly") {
        const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
        const offset = (monday.getUTCDay() + 6) % 7;
        monday.setUTCDate(monday.getUTCDate() - offset);
        return monday.toISOString().slice(0, 10);
    }
    return day.slice(0, 7);
};

const reportError = (res, label, error) => {
    if (isUpstreamTimeoutError(error)) {
        return res.status(504).json({ success: false, message: `${label} report timed out while querying database.` });
    }
    console.error(`${label} report failed:`, error?.code || "database_error");
    return res.status(500).json({ success: false, message: `${label} report is unavailable.` });
};

const isValidDate = (value) => isValidCalendarDate(String(value || ""));

const applyPaymentDateFilter = (query, startDate, endDate) => {
    let filtered = query;
    if (startDate) filtered = filtered.gte("payment_date", startDate);
    if (endDate) filtered = filtered.lte("payment_date", endDate);
    return filtered;
};

const validateDateRange = (res, startDate, endDate) => {
    if ((startDate && !isValidDate(startDate)) || (endDate && !isValidDate(endDate))) {
        res.status(400).json({ success: false, message: "Dates must use YYYY-MM-DD." });
        return false;
    }
    if (startDate && endDate && startDate > endDate) {
        res.status(400).json({ success: false, message: "The start date must be on or before the end date." });
        return false;
    }
    return true;
};

exports.getRevenueTrend = async (req, res) => {
    const period = req.query.period || "monthly";
    const startDate = req.query.start_date || null;
    const endDate = req.query.end_date || null;
    if (!["daily", "weekly", "monthly", "yearly"].includes(period)) {
        return res.status(400).json({ success: false, message: "Period must be daily, weekly, monthly or yearly." });
    }
    if (!validateDateRange(res, startDate, endDate)) return;
    try {
        let paymentQuery = req.supabase.from("payments")
            .select("amount, payment_date, payment_status")
            .eq("payment_status", "completed");
        paymentQuery = applyPaymentDateFilter(paymentQuery, startDate, endDate);
        const payments = await queryRows(paymentQuery);
        const totals = new Map();
        for (const payment of payments) {
            const label = periodLabel(payment.payment_date, period);
            if (!label) continue;
            const amount = Number(payment.amount);
            if (!Number.isFinite(amount) || amount < 0) continue;
            totals.set(label, (totals.get(label) || 0) + Math.round(amount * 100));
        }
        const data = [...totals.entries()].sort(([a], [b]) => a.localeCompare(b))
            .map(([label, cents]) => ({ label, revenue: (cents / 100).toFixed(2) }));
        return res.status(200).json({ success: true, data });
    } catch (error) { return reportError(res, "Revenue trend", error); }
};

exports.getDepartmentRevenue = async (req, res) => {
    const queryViolation = assertDepartmentQueryAndBody(req);
    if (queryViolation) {
        return res.status(queryViolation.status).json({ success: false, message: queryViolation.message });
    }
    const startDate = req.query.start_date || null;
    const endDate = req.query.end_date || null;
    if (!validateDateRange(res, startDate, endDate)) return;
    try {
        let paymentQuery = req.supabase.from("payments")
            .select("invoice_id, amount, payment_status, payment_date")
            .eq("payment_status", "completed");
        paymentQuery = applyPaymentDateFilter(paymentQuery, startDate, endDate);
        const [payments, invoices] = await Promise.all([
            queryRows(paymentQuery),
            queryRows(req.supabase.from("invoices").select("invoice_id, appointment_id, admission_id"))
        ]);
        const paidByInvoice = new Map();
        for (const payment of payments) {
            const amount = Number(payment.amount);
            if (!Number.isFinite(amount) || amount < 0) continue;
            paidByInvoice.set(String(payment.invoice_id), (paidByInvoice.get(String(payment.invoice_id)) || 0) + Math.round(amount * 100));
        }
        const linkedInvoices = invoices.filter(invoice => paidByInvoice.has(String(invoice.invoice_id)));
        const appointmentIds = [...new Set(linkedInvoices.map(invoice => invoice.appointment_id).filter(id => id != null))];
        const admissionIds = [...new Set(linkedInvoices.map(invoice => invoice.admission_id).filter(id => id != null))];
        const appointments = appointmentIds.length
            ? await queryRows(req.supabase.from("appointments").select("appointment_id, department_id").in("appointment_id", appointmentIds))
            : [];
        const admissions = admissionIds.length
            ? await queryRows(req.supabase.from("admissions").select("admission_id, doctor_id").in("admission_id", admissionIds))
            : [];
        const doctorIds = [...new Set(admissions.map(item => item.doctor_id).filter(id => id != null))];
        const doctors = doctorIds.length
            ? await queryRows(req.supabase.from("doctors").select("doctor_id, department_id").in("doctor_id", doctorIds))
            : [];
        const admissionDoctor = new Map(admissions.map(item => [String(item.admission_id), item.doctor_id]));
        const doctorDepartment = new Map(doctors.map(item => [String(item.doctor_id), item.department_id]));
        const departmentIds = [...new Set([
            ...appointments.map(item => item.department_id),
            ...doctors.map(item => item.department_id)
        ].filter(id => id != null))];
        if (!departmentIds.length) return res.status(200).json({ success: true, data: [] });
        const departments = await queryRows(req.supabase.from("departments").select("department_id, department_name").in("department_id", departmentIds));
        const appointmentDepartment = new Map(appointments.map(item => [String(item.appointment_id), item.department_id]));
        const departmentNames = new Map(departments.map(item => [String(item.department_id), item.department_name]));
        const totals = new Map();
        for (const invoice of linkedInvoices) {
            const departmentId = invoice.appointment_id != null
                ? appointmentDepartment.get(String(invoice.appointment_id))
                : doctorDepartment.get(String(admissionDoctor.get(String(invoice.admission_id))));
            if (departmentId == null || !departmentNames.has(String(departmentId))) continue;
            const key = String(departmentId);
            totals.set(key, (totals.get(key) || 0) + (paidByInvoice.get(String(invoice.invoice_id)) || 0));
        }
        const scopedDeptId = isDepartmentScoped(req) ? getDepartmentScope(req).departmentId : null;
        const data = [...totals.entries()]
            .filter(([id]) => scopedDeptId === null || Number(id) === scopedDeptId)
            .map(([id, cents]) => ({
                department_id: Number(id),
                department_name: departmentNames.get(id),
                revenue: (cents / 100).toFixed(2)
            }));
        return res.status(200).json({ success: true, data });
    } catch (error) { return reportError(res, "Department revenue", error); }
};

exports.getPatientStatistics = async (req, res) => {
    try {
        const patients = await queryRows(req.supabase.from("patients").select("user_id"));
        const userIds = [...new Set(patients.map(patient => patient.user_id).filter(id => id != null))];
        if (!userIds.length) return res.status(200).json({ success: true, data: [] });
        const users = await queryRows(req.supabase.from("users").select("user_id, created_at, role").in("user_id", userIds).eq("role", "patient"));
        const totals = new Map();
        for (const user of users) {
            const label = periodLabel(user.created_at, "monthly");
            if (label) totals.set(label, (totals.get(label) || 0) + 1);
        }
        const data = [...totals.entries()].sort(([a], [b]) => a.localeCompare(b))
            .map(([month, total_patients]) => ({ month, total_patients }));
        return res.status(200).json({ success: true, data });
    } catch (error) { return reportError(res, "Patient statistics", error); }
};

exports.getAppointmentStatistics = async (req, res) => {
    const queryViolation = assertDepartmentQueryAndBody(req);
    if (queryViolation) {
        return res.status(queryViolation.status).json({ success: false, message: queryViolation.message });
    }
    try {
        let query = req.supabase.from("appointments").select("status");
        if (isDepartmentScoped(req)) {
            query = query.eq("department_id", getDepartmentScope(req).departmentId);
        }
        const appointments = await queryRows(query);
        const counts = Object.fromEntries(appointmentStatusKeys.map(status => [status, 0]));
        for (const appointment of appointments) {
            if (Object.prototype.hasOwnProperty.call(counts, appointment.status)) counts[appointment.status] += 1;
        }
        return res.status(200).json({ success: true, data: {
            ...counts,
            pending: counts.scheduled
        } });
    } catch (error) { return reportError(res, "Appointment statistics", error); }
};
