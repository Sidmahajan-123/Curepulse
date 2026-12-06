-- ============================================================================
-- CUREPULSE MOBILE NUMBER NORMALIZATION & SEQUENCE ID INTEGRITY (REVIEW ONLY)
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- Execution dependency:
--   Run AFTER 202612020001_curepulse_complete_repair_review_only.sql.
--
-- Purpose:
--   1. Backfills un-normalized Indian mobile numbers in `public.users`
--      (e.g., 10-digit `9876543210` -> `+919876543210`, `09876543210` -> `+919876543210`)
--      so all booking, registration, profile, and login records stay aligned.
--   2. Backfills missing `public.doctors` rows for active `doctor` users so
--      every active doctor holds a unique `doctor_id`.
--   3. Verifies and synchronizes IDENTITY / SERIAL sequences on `users`,
--      `patients`, `doctors`, `appointments`, `invoices`, `prescriptions`,
--      and `lab_reports` above `MAX(pk)` so concurrent inserts never collide.
--
-- Execution guard:
--   Uncomment SET LOCAL inside BEGIN only after verifying target database:
--     SET LOCAL curepulse.allow_phone_and_id_migration = 'true';
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_phone_and_id_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_phone_and_id_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Migration halted: review first and uncomment SET LOCAL curepulse.allow_phone_and_id_migration = ''true'' inside BEGIN.';
    END IF;
END
$$;

-- 1. Normalize existing valid Indian mobile numbers cleanly to canonical +91XXXXXXXXXX
UPDATE public.users
SET phone = '+91' || substring(regexp_replace(phone, '[\s()-]+', '', 'g') FROM '^(?:\+?91|0)?([6-9][0-9]{9})$')
WHERE phone IS NOT NULL
  AND regexp_replace(phone, '[\s()-]+', '', 'g') ~ '^(?:\+?91|0)?([6-9][0-9]{9})$'
  AND phone <> '+91' || substring(regexp_replace(phone, '[\s()-]+', '', 'g') FROM '^(?:\+?91|0)?([6-9][0-9]{9})$');

-- 2. Ensure every active user with role='doctor' has a linked doctors row with a unique doctor_id
INSERT INTO public.doctors (user_id, department_id)
SELECT u.user_id, u.department_id
FROM public.users u
WHERE lower(trim(u.role)) = 'doctor'
  AND lower(trim(u.status)) = 'active'
  AND NOT EXISTS (
      SELECT 1 FROM public.doctors d WHERE d.user_id = u.user_id
  );

-- 3. Synchronize IDENTITY / SERIAL sequences across all core ID tables
DO $$
DECLARE
    tbl text;
    pk text;
    seq_name text;
    max_val bigint;
BEGIN
    FOR tbl, pk IN
        VALUES
            ('public.users', 'user_id'),
            ('public.patients', 'patient_id'),
            ('public.doctors', 'doctor_id'),
            ('public.appointments', 'appointment_id'),
            ('public.invoices', 'invoice_id'),
            ('public.prescriptions', 'prescription_id'),
            ('public.lab_reports', 'report_id')
    LOOP
        seq_name := pg_get_serial_sequence(tbl, pk);
        IF seq_name IS NULL THEN
            RAISE EXCEPTION 'Expected generated ID sequence missing for %(%)', tbl, pk;
        END IF;
        EXECUTE format('SELECT COALESCE(MAX(%I), 0) FROM %s', pk, tbl) INTO max_val;
        IF max_val > 0 THEN
            EXECUTE format('SELECT setval(%L, %s, true)', seq_name, max_val);
        END IF;
    END LOOP;
END
$$;

COMMIT;
