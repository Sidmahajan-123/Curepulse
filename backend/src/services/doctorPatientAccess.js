const DIRECTORY_APPOINTMENT_STATUSES = Object.freeze([
    "scheduled",
    "confirmed"
]);

const CLINICAL_APPOINTMENT_STATUSES = Object.freeze([
    "scheduled",
    "confirmed",
    "completed"
]);

const getAuthenticatedDoctorId = async (req) => {
    const userId = req.auth?.profile?.user_id;
    if (userId === undefined || userId === null) return null;

    const { data, error } = await req.supabase
        .from("doctors")
        .select("doctor_id")
        .eq("user_id", userId)
        .maybeSingle();

    if (error) throw error;
    return data?.doctor_id ?? null;
};

const hasDoctorPatientAppointment = async (
    req,
    patientId,
    doctorId,
    statuses = CLINICAL_APPOINTMENT_STATUSES,
    appointmentId = undefined
) => {
    let query = req.supabase
        .from("appointments")
        .select("appointment_id")
        .eq("patient_id", patientId)
        .eq("doctor_id", doctorId)
        .in("status", statuses)
        .limit(1);

    if (appointmentId !== undefined && appointmentId !== null) {
        query = query.eq("appointment_id", appointmentId);
    }

    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    return Boolean(data);
};

const getDoctorPatientIds = async (
    req,
    doctorId,
    statuses = DIRECTORY_APPOINTMENT_STATUSES
) => {
    const { data, error } = await req.supabase
        .from("appointments")
        .select("patient_id")
        .eq("doctor_id", doctorId)
        .in("status", statuses);

    if (error) throw error;
    return [...new Set((data || []).map((appointment) => appointment.patient_id))];
};

module.exports = {
    DIRECTORY_APPOINTMENT_STATUSES,
    CLINICAL_APPOINTMENT_STATUSES,
    getAuthenticatedDoctorId,
    hasDoctorPatientAppointment,
    getDoctorPatientIds
};
