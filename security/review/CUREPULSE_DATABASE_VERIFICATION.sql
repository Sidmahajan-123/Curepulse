-- ============================================================================
-- CUREPULSE — READ-ONLY DATABASE PREFLIGHT & POST-MIGRATION VERIFICATION SQL
-- STATUS: READ-ONLY SELECT QUERIES ONLY (SAFE FOR INSPECTION IN SQL EDITOR)
-- Note: Performs ZERO DDL, DML, GRANT, or REVOKE mutations.
-- ============================================================================

-- ============================================================================
-- SECTION A: PRE-FLIGHT READ-ONLY CHECKS (RUN BEFORE ANY MIGRATION)
-- ============================================================================

-- A1. Public tables & RLS state (expected: 22 before migration, 25 after migration)
SELECT
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls,
    pg_get_userbyid(c.relowner) AS owner_name
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

-- A2. Check which of the 25 expected CurePulse tables exist vs missing
WITH expected(table_name) AS (
    VALUES
        ('users'), ('patients'), ('doctors'), ('departments'),
        ('appointments'), ('admissions'), ('discharges'), ('wards'), ('beds'),
        ('medical_records'), ('prescriptions'), ('prescription_items'),
        ('lab_tests'), ('lab_reports'), ('medicines'), ('medicine_batches'),
        ('stock_movements'), ('invoices'), ('invoice_items'), ('payments'),
        ('audit_logs'), ('hospital_settings'),
        ('notifications'), ('doctor_schedules'), ('contact_messages')
)
SELECT
    e.table_name,
    (to_regclass('public.' || e.table_name) IS NOT NULL) AS exists_in_public
FROM expected e
ORDER BY exists_in_public ASC, e.table_name;

-- A3. Aggregate user role & status distribution (no PII / no row dumps)
SELECT
    role,
    status,
    count(*) AS row_count
FROM public.users
GROUP BY role, status
ORDER BY role, status;

-- A4. Current CHECK constraints on public.users & prescription_items nullability
SELECT
    con.conname AS constraint_name,
    pg_catalog.pg_get_constraintdef(con.oid, true) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'users'
  AND con.contype = 'c'
ORDER BY con.conname;

SELECT
    column_name,
    data_type,
    is_nullable,
    column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('users', 'prescription_items', 'audit_logs')
ORDER BY table_name, ordinal_position;

-- A5. Preflight duplicate active appointment slot check (must return 0 rows before uq_appointments_active_doctor_slot)
SELECT
    doctor_id,
    appointment_date,
    appointment_time,
    count(*) AS active_booking_count
FROM public.appointments
WHERE lower(trim(status)) IN ('scheduled', 'confirmed')
GROUP BY doctor_id, appointment_date, appointment_time
HAVING count(*) > 1;

-- A6. Capture baseline manual service_role & authenticated privileges BEFORE running migration
SELECT
    grantee,
    table_name,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS pre_existing_privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('service_role', 'authenticated', 'anon', 'PUBLIC')
GROUP BY grantee, table_name
ORDER BY grantee, table_name;

-- ============================================================================
-- SECTION B: POST-MIGRATION SCHEMA, CONSTRAINT & INDEX VERIFICATION
-- ============================================================================

-- B1. Verify expected indexes exist
SELECT
    tablename,
    indexname,
    indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
      'idx_users_department_id',
      'idx_users_role_status',
      'idx_notifications_user_read_created',
      'idx_audit_logs_created_at',
      'idx_audit_logs_action_resource',
      'uq_appointments_active_doctor_slot',
      'uq_doctor_schedules_doctor_default',
      'uq_doctor_schedules_doctor_weekday'
  )
ORDER BY tablename, indexname;

-- B2. Verify curepulse_private SECURITY DEFINER helpers & row_security=off
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    p.prosecdef AS security_definer,
    p.proconfig AS function_config,
    pg_get_userbyid(p.proowner) AS owner_name
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'curepulse_private'
ORDER BY p.proname;

-- ============================================================================
-- SECTION C: EFFECTIVE PRIVILEGE & SECURITY AUDIT (ANON / AUTHENTICATED / SERVICE_ROLE)
-- ============================================================================

-- C1. Confirm ZERO anon / PUBLIC table privileges across public schema
SELECT
    grantee,
    table_name,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon')
GROUP BY grantee, table_name
ORDER BY table_name, grantee;

-- C2. Confirm NO dangerous non-CRUD privileges remain on authenticated or service_role
SELECT
    grantee,
    table_name,
    privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('authenticated', 'service_role')
  AND privilege_type IN ('TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN')
ORDER BY table_name, grantee, privilege_type;

-- C3. Summary of table & column grants for authenticated and service_role
SELECT
    grantee,
    table_name,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS table_privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('authenticated', 'service_role')
GROUP BY grantee, table_name
ORDER BY table_name, grantee;

SELECT
    grantee,
    column_name,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS column_privileges
FROM information_schema.column_privileges
WHERE table_schema = 'public'
  AND table_name = 'users'
  AND grantee IN ('anon', 'authenticated', 'service_role')
GROUP BY grantee, column_name
ORDER BY grantee, column_name;

-- C4. Effective sequence privileges for generated IDs
SELECT
    c.relname AS sequence_name,
    has_sequence_privilege('anon', c.oid, 'USAGE') AS anon_usage,
    has_sequence_privilege('authenticated', c.oid, 'USAGE') AS auth_usage,
    has_sequence_privilege('service_role', c.oid, 'USAGE') AS service_usage
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'S'
ORDER BY c.relname;

-- ============================================================================
-- SECTION D: RLS POLICY INVENTORY
-- ============================================================================

-- D1. List all RLS policies on public schema (verify pre-existing policies are preserved)
SELECT
    tablename,
    policyname,
    cmd,
    roles,
    qual,
    with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- D2. Check for any active table missing RLS policies when RLS is enabled
SELECT
    t.tablename
FROM pg_catalog.pg_tables t
WHERE t.schemaname = 'public'
  AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_policies p
      WHERE p.schemaname = 'public'
        AND p.tablename = t.tablename
  )
ORDER BY t.tablename;
