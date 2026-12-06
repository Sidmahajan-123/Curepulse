-- ============================================================================
-- CUREPULSE PUBLIC APPOINTMENT SCHEDULING, CONCURRENCY & CONTACT ROLLBACK (REVIEW ONLY)
-- Reverses ONLY objects and privileges introduced by
-- 202612040001_public_appointment_booking_review_only.sql.
-- Does NOT drop existing appointments, guest patients, or pre-existing RLS policies.
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_public_appointment_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_public_appointment_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Rollback halted: review first and uncomment SET LOCAL curepulse.allow_public_appointment_migration = ''true'' inside BEGIN.';
    END IF;
END
$$;

DROP INDEX IF EXISTS public.uq_appointments_active_doctor_slot;

-- Preserves pre-existing manually-applied service_role grants on
-- departments, doctors, hospital_settings, and appointments.
-- Only revokes authenticated table/policy additions introduced by 202612040001
-- while keeping public.doctor_schedules and public.contact_messages tables
-- intact (never drops user data).

DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_update ON public.hospital_settings;
DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_insert ON public.hospital_settings;
DROP POLICY IF EXISTS curepulse_settings_schedule_receptionist_write ON public.hospital_settings;
DROP POLICY IF EXISTS curepulse_settings_schedule_staff_select ON public.hospital_settings;
DROP POLICY IF EXISTS contact_messages_admin_read ON public.contact_messages;
DROP POLICY IF EXISTS doctor_schedules_manage_staff ON public.doctor_schedules;
DROP POLICY IF EXISTS doctor_schedules_read_authenticated ON public.doctor_schedules;

DO $$
BEGIN
    IF to_regclass('public.doctor_schedules') IS NOT NULL THEN
        REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.doctor_schedules FROM authenticated;
    END IF;
    IF to_regclass('public.contact_messages') IS NOT NULL THEN
        REVOKE SELECT ON TABLE public.contact_messages FROM authenticated;
    END IF;
END
$$;

COMMIT;
