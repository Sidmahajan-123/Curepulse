-- ============================================================================
-- REVIEW-ONLY ROLLBACK SCRIPT FOR 202612010001
-- Reverts grants and newly added P1/P2 policies without dropping application data.
-- ============================================================================

DO $$
BEGIN
    IF COALESCE(current_setting('curepulse.allow_remediation_rollback', true), '') <> 'true' THEN
        RAISE EXCEPTION 'Review-only rollback halted: set SET LOCAL curepulse.allow_remediation_rollback = ''true'' after verification.';
    END IF;
END
$$;

BEGIN;

DROP POLICY IF EXISTS stock_movements_pharmacy_rw ON public.stock_movements;
DROP POLICY IF EXISTS medicine_batches_pharmacy_all ON public.medicine_batches;
DROP POLICY IF EXISTS notifications_admin_insert ON public.notifications;
DROP POLICY IF EXISTS notifications_own_update ON public.notifications;
DROP POLICY IF EXISTS notifications_own_select ON public.notifications;
DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;

REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE public.users, public.patients, public.notifications FROM service_role;
REVOKE SELECT, INSERT ON TABLE public.audit_logs FROM service_role;

COMMIT;
