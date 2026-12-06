-- ============================================================================
-- ROLLBACK: 202612070001_normalize_phones_and_verify_id_sequences_review_only.sql
-- STATUS: REVIEW ONLY -- DO NOT RUN UNATTENDED AGAINST PRODUCTION.
--
-- Note: Canonical +91 phone formatting and synchronized PK sequences are
-- non-destructive data repairs and do not alter table structures or RLS.
-- Execution guard requires uncommenting SET LOCAL inside BEGIN.
-- ============================================================================

BEGIN;

-- Manual authorization required before execution:
-- SET LOCAL curepulse.allow_phone_and_id_migration = 'true';

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_phone_and_id_migration', true), '') <> 'true' THEN
        RAISE EXCEPTION
            'Rollback halted: review first and uncomment SET LOCAL curepulse.allow_phone_and_id_migration = ''true'' inside BEGIN.';
    END IF;
END
$$;

-- Sequences and normalized E.164 phones are idempotent; no destructive revert needed.

COMMIT;
