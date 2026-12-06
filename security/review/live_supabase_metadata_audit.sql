-- ============================================================================
-- READ-ONLY AUDIT – SAFE TO REVIEW, DO NOT MODIFY DATABASE
-- CurePulse live Supabase metadata export (catalog inspection only).
--
-- Every executable statement below is a SELECT. The script does not read
-- patient, appointment, billing, or other hospital row data. It inspects only
-- PostgreSQL/Supabase metadata catalogs and privilege-check functions.
-- Some catalogs may be restricted by the SQL Editor's current role; an empty
-- result does not always prove that an object is absent. Run and export each
-- SELECT independently, keeping the result set associated with its section.
-- ============================================================================

-- 1. Public tables and views.
-- Shows every relation in public, its relation kind, owner and RLS flags.
-- Table kinds include ordinary/partitioned tables, views, materialized views,
-- foreign tables, and sequences. Use this output to establish the real table
-- inventory; do not assume the proposal's candidate list is live.
SELECT
    n.nspname AS schema_name,
    c.relname AS relation_name,
    CASE c.relkind
        WHEN 'r' THEN 'table'
        WHEN 'p' THEN 'partitioned table'
        WHEN 'v' THEN 'view'
        WHEN 'm' THEN 'materialized view'
        WHEN 'f' THEN 'foreign table'
        WHEN 'S' THEN 'sequence'
        ELSE c.relkind::text
    END AS relation_kind,
    pg_get_userbyid(c.relowner) AS owner_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
ORDER BY relation_kind, relation_name;

-- 2. Public table columns.
-- Reads directly from pg_catalog so all public table columns are included
-- regardless of information_schema visibility filtering. It returns column
-- definitions only, not column values.
SELECT
    ns.nspname AS table_schema,
    tbl.relname AS table_name,
    attr.attnum AS ordinal_position,
    attr.attname AS column_name,
    pg_catalog.format_type(attr.atttypid, attr.atttypmod) AS formatted_data_type,
    type_ns.nspname AS type_schema,
    typ.typname AS type_name,
    NOT attr.attnotnull AS is_nullable,
    CASE WHEN attr.attgenerated = ''
         THEN pg_catalog.pg_get_expr(def.adbin, def.adrelid)
         ELSE NULL
    END AS column_default,
    NULLIF(attr.attidentity, '') AS identity_code,
    CASE attr.attidentity
        WHEN 'a' THEN 'ALWAYS'
        WHEN 'd' THEN 'BY DEFAULT'
        ELSE NULL
    END AS identity_generation,
    NULLIF(attr.attgenerated, '') AS generated_code,
    CASE WHEN attr.attgenerated <> ''
         THEN pg_catalog.pg_get_expr(def.adbin, def.adrelid)
         ELSE NULL
    END AS generation_expression,
    coll_ns.nspname AS collation_schema,
    coll.collname AS collation_name
FROM pg_catalog.pg_class AS tbl
JOIN pg_catalog.pg_namespace AS ns ON ns.oid = tbl.relnamespace
JOIN pg_catalog.pg_attribute AS attr ON attr.attrelid = tbl.oid
JOIN pg_catalog.pg_type AS typ ON typ.oid = attr.atttypid
JOIN pg_catalog.pg_namespace AS type_ns ON type_ns.oid = typ.typnamespace
LEFT JOIN pg_catalog.pg_attrdef AS def
    ON def.adrelid = attr.attrelid AND def.adnum = attr.attnum
LEFT JOIN pg_catalog.pg_collation AS coll ON coll.oid = attr.attcollation
LEFT JOIN pg_catalog.pg_namespace AS coll_ns ON coll_ns.oid = coll.collnamespace
WHERE ns.nspname = 'public'
  AND tbl.relkind IN ('r', 'p')
  AND attr.attnum > 0
  AND NOT attr.attisdropped
ORDER BY tbl.relname, attr.attnum;

-- 3. Primary keys, foreign keys, unique constraints and check constraints.
-- Shows each table constraint, its exact catalog-rendered definition, and the
-- referenced schema/table when applicable. This is the authoritative place to
-- verify whether users.auth_user_id references auth.users.id.
SELECT
    src_ns.nspname AS table_schema,
    src.relname AS table_name,
    con.conname AS constraint_name,
    CASE con.contype
        WHEN 'p' THEN 'PRIMARY KEY'
        WHEN 'f' THEN 'FOREIGN KEY'
        WHEN 'u' THEN 'UNIQUE'
        WHEN 'c' THEN 'CHECK'
        WHEN 'x' THEN 'EXCLUSION'
        ELSE con.contype::text
    END AS constraint_type,
    pg_catalog.pg_get_constraintdef(con.oid, true) AS definition,
    ref_ns.nspname AS referenced_schema,
    ref.relname AS referenced_table,
    con.convalidated AS is_validated,
    con.condeferrable AS is_deferrable,
    con.condeferred AS initially_deferred
FROM pg_catalog.pg_constraint AS con
JOIN pg_catalog.pg_class AS src ON src.oid = con.conrelid
JOIN pg_catalog.pg_namespace AS src_ns ON src_ns.oid = src.relnamespace
LEFT JOIN pg_catalog.pg_class AS ref ON ref.oid = con.confrelid
LEFT JOIN pg_catalog.pg_namespace AS ref_ns ON ref_ns.oid = ref.relnamespace
WHERE src_ns.nspname = 'public'
ORDER BY src.relname, constraint_type, con.conname;

-- 4. Explicit users.auth_user_id -> auth.users.id foreign-key check.
-- `auth_users_relation` will be NULL if auth.users is absent or not visible to
-- the current SQL role. `matching_foreign_key_count` is zero when no matching
-- FK is visible. The definitions are metadata only; no account IDs are read.
SELECT
    to_regclass('auth.users') AS auth_users_relation,
    count(con.oid) FILTER (
        WHERE con.contype = 'f'
          AND src_col.attname = 'auth_user_id'
          AND ref_col.attname = 'id'
    ) AS matching_foreign_key_count,
    string_agg(
        pg_catalog.pg_get_constraintdef(con.oid, true), E'\n'
    ) FILTER (
        WHERE con.contype = 'f'
          AND src_col.attname = 'auth_user_id'
          AND ref_col.attname = 'id'
    ) AS matching_foreign_key_definition
FROM pg_catalog.pg_constraint AS con
JOIN pg_catalog.pg_class AS src ON src.oid = con.conrelid
JOIN pg_catalog.pg_namespace AS src_ns ON src_ns.oid = src.relnamespace
JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS src_key(attnum, ord)
    ON true
JOIN LATERAL unnest(con.confkey) WITH ORDINALITY AS ref_key(attnum, ord)
    ON ref_key.ord = src_key.ord
JOIN pg_catalog.pg_attribute AS src_col
    ON src_col.attrelid = con.conrelid AND src_col.attnum = src_key.attnum
JOIN pg_catalog.pg_attribute AS ref_col
    ON ref_col.attrelid = con.confrelid AND ref_col.attnum = ref_key.attnum
WHERE src_ns.nspname = 'public'
  AND src.relname = 'users'
  AND con.contype = 'f'
  AND con.confrelid = to_regclass('auth.users')
  AND cardinality(con.conkey) = 1
  AND cardinality(con.confkey) = 1;

-- 5. Indexes and uniqueness beyond declared constraints.
-- Shows index definitions, validity, readiness, and uniqueness for every
-- public table. This can reveal standalone unique indexes not represented as
-- UNIQUE constraints.
SELECT
    table_ns.nspname AS table_schema,
    tbl.relname AS table_name,
    idx.relname AS index_name,
    i.indisprimary AS is_primary,
    i.indisunique AS is_unique,
    i.indisvalid AS is_valid,
    i.indisready AS is_ready,
    pg_catalog.pg_get_indexdef(i.indexrelid) AS index_definition
FROM pg_catalog.pg_index AS i
JOIN pg_catalog.pg_class AS tbl ON tbl.oid = i.indrelid
JOIN pg_catalog.pg_namespace AS table_ns ON table_ns.oid = tbl.relnamespace
JOIN pg_catalog.pg_class AS idx ON idx.oid = i.indexrelid
WHERE table_ns.nspname = 'public'
ORDER BY tbl.relname, idx.relname;

-- 6. RLS enabled and forced status for every public table/partition.
-- A true flag means the relation has that RLS setting. This reports current
-- catalog state only; it does not change either flag.
SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls,
    pg_get_userbyid(c.relowner) AS owner_name
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

-- 7. Every visible policy on public tables.
-- Shows policy command, roles, USING and WITH CHECK expressions. An empty
-- result means no policies were visible to this SQL role, not necessarily that
-- no policy exists if catalog visibility is restricted.
SELECT
    schemaname,
    tablename,
    policyname,
    permissive,
    roles,
    cmd,
    qual AS using_expression,
    with_check AS with_check_expression
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 8. Effective table privileges for anon, authenticated and service_role,
-- plus direct PUBLIC ACL grants.
-- `has_table_privilege` reports effective privilege checks for each role,
-- including inherited role membership. `public_acl_has_*` reports privileges
-- explicitly granted to PUBLIC in the table ACL (or the catalog default ACL
-- when relacl is NULL). Ownership and superuser effects are visible in the
-- role inventory query below; interpret those together with this result.
WITH target_roles AS (
    SELECT oid, rolname FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role')
), public_acl AS (
    SELECT
        c.oid AS relid,
        bool_or(x.privilege_type = 'SELECT') AS public_select,
        bool_or(x.privilege_type = 'INSERT') AS public_insert,
        bool_or(x.privilege_type = 'UPDATE') AS public_update,
        bool_or(x.privilege_type = 'DELETE') AS public_delete,
        bool_or(x.privilege_type = 'TRUNCATE') AS public_truncate,
        bool_or(x.privilege_type = 'REFERENCES') AS public_references,
        bool_or(x.privilege_type = 'TRIGGER') AS public_trigger
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(
        COALESCE(c.relacl, acldefault('r', c.relowner))
    ) AS x
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND x.grantee = 0
    GROUP BY c.oid
)
SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    r.rolname AS role_name,
    has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
    has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
    has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
    has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete,
    has_table_privilege(r.oid, c.oid, 'TRUNCATE') AS can_truncate,
    has_table_privilege(r.oid, c.oid, 'REFERENCES') AS can_references,
    has_table_privilege(r.oid, c.oid, 'TRIGGER') AS can_trigger,
    COALESCE(pa.public_select, false) AS public_acl_has_select,
    COALESCE(pa.public_insert, false) AS public_acl_has_insert,
    COALESCE(pa.public_update, false) AS public_acl_has_update,
    COALESCE(pa.public_delete, false) AS public_acl_has_delete,
    COALESCE(pa.public_truncate, false) AS public_acl_has_truncate,
    COALESCE(pa.public_references, false) AS public_acl_has_references,
    COALESCE(pa.public_trigger, false) AS public_acl_has_trigger
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
CROSS JOIN target_roles AS r
LEFT JOIN public_acl AS pa ON pa.relid = c.oid
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relname, r.rolname;

-- 9. Column-level grants on public tables.
-- Shows explicit column ACL entries, which are important when a role has
-- column-specific access but no table-level privilege. It includes PUBLIC
-- entries (grantee_oid = 0) and named role entries. Effective inherited
-- column privileges should be compared with query 8 and role membership.
SELECT
    n.nspname AS schema_name,
    tbl.relname AS table_name,
    att.attname AS column_name,
    CASE WHEN x.grantee = 0 THEN 'PUBLIC'
         ELSE pg_get_userbyid(x.grantee) END AS grantee,
    x.privilege_type,
    x.is_grantable
FROM pg_catalog.pg_class AS tbl
JOIN pg_catalog.pg_namespace AS n ON n.oid = tbl.relnamespace
JOIN pg_catalog.pg_attribute AS att
  ON att.attrelid = tbl.oid AND att.attnum > 0 AND NOT att.attisdropped
CROSS JOIN LATERAL aclexplode(att.attacl) AS x
WHERE n.nspname = 'public'
  AND tbl.relkind IN ('r', 'p')
  AND att.attacl IS NOT NULL
ORDER BY tbl.relname, att.attnum, grantee, x.privilege_type;

-- 10. Schema USAGE and CREATE privileges.
-- Shows effective checks for target roles (including inherited membership)
-- and direct PUBLIC grants on public/auth/curepulse_private schemas where
-- those schemas are visible. Missing optional schemas simply return no row.
WITH target_roles AS (
    SELECT oid, rolname FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role')
), schemas AS (
    SELECT oid, nspname, nspacl, nspowner FROM pg_catalog.pg_namespace
    WHERE nspname IN ('public', 'auth', 'curepulse_private')
)
SELECT
    s.nspname AS schema_name,
    r.rolname AS role_name,
    has_schema_privilege(r.oid, s.oid, 'USAGE') AS can_use,
    has_schema_privilege(r.oid, s.oid, 'CREATE') AS can_create,
    EXISTS (
        SELECT 1 FROM aclexplode(
            COALESCE(s.nspacl, acldefault('n', s.nspowner))
        ) AS x
        WHERE x.grantee = 0 AND x.privilege_type = 'USAGE'
    ) AS public_acl_has_usage,
    EXISTS (
        SELECT 1 FROM aclexplode(
            COALESCE(s.nspacl, acldefault('n', s.nspowner))
        ) AS x
        WHERE x.grantee = 0 AND x.privilege_type = 'CREATE'
    ) AS public_acl_has_create
FROM schemas AS s
CROSS JOIN target_roles AS r
ORDER BY s.nspname, r.rolname;

-- 11. Sequence ownership and effective privileges.
-- Shows public sequence names/owners and effective USAGE, SELECT and UPDATE
-- checks for anon/authenticated/service_role. These privileges may be needed
-- for inserts into identity/serial-backed tables. Do not grant all sequences
-- based only on this report; identify exact sequences used by inserts.
WITH target_roles AS (
    SELECT oid, rolname FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role')
)
SELECT
    n.nspname AS schema_name,
    s.relname AS sequence_name,
    pg_get_userbyid(s.relowner) AS owner_name,
    r.rolname AS role_name,
    has_sequence_privilege(r.oid, s.oid, 'USAGE') AS can_use,
    has_sequence_privilege(r.oid, s.oid, 'SELECT') AS can_select,
    has_sequence_privilege(r.oid, s.oid, 'UPDATE') AS can_update
FROM pg_catalog.pg_class AS s
JOIN pg_catalog.pg_namespace AS n ON n.oid = s.relnamespace
CROSS JOIN target_roles AS r
WHERE n.nspname = 'public' AND s.relkind = 'S'
ORDER BY s.relname, r.rolname;

-- 12. Explicit sequence ACL entries.
-- Shows PUBLIC and named-role ACL entries on public sequences. NULL ACLs are
-- interpreted using the catalog default ACL.
SELECT
    n.nspname AS schema_name,
    s.relname AS sequence_name,
    CASE WHEN x.grantee = 0 THEN 'PUBLIC'
         ELSE pg_get_userbyid(x.grantee) END AS grantee,
    x.privilege_type,
    x.is_grantable
FROM pg_catalog.pg_class AS s
JOIN pg_catalog.pg_namespace AS n ON n.oid = s.relnamespace
CROSS JOIN LATERAL aclexplode(
    COALESCE(s.relacl, acldefault('S', s.relowner))
) AS x
WHERE n.nspname = 'public' AND s.relkind = 'S'
ORDER BY s.relname, grantee, x.privilege_type;

-- 13. Role attributes.
-- Shows whether target roles exist and relevant role flags. Role memberships
-- are reported separately in query 14.
SELECT
    r.rolname,
    r.rolsuper AS is_superuser,
    r.rolinherit AS inherits_privileges,
    r.rolcreaterole AS can_create_roles,
    r.rolcreatedb AS can_create_databases,
    r.rolcanlogin AS can_login,
    r.rolreplication AS can_replicate,
    r.rolbypassrls AS bypasses_rls,
    r.rolconnlimit AS connection_limit
FROM pg_catalog.pg_roles AS r
WHERE r.rolname IN (
    'anon', 'authenticated', 'service_role', 'postgres', 'authenticator'
)
ORDER BY r.rolname;

-- 14. Role membership edges relevant to Supabase application/API roles.
-- Shows direct memberships touching anon/authenticated/service_role and
-- platform roles that can affect effective permissions. Catalog visibility
-- may be restricted; missing rows should be cross-checked by an owner.
SELECT
    member_role.rolname AS member_role,
    granted_role.rolname AS granted_role,
    grantor_role.rolname AS grantor_role,
    m.admin_option,
    (to_jsonb(m)->>'inherit_option')::boolean AS inherit_option,
    (to_jsonb(m)->>'set_option')::boolean AS set_option
FROM pg_catalog.pg_auth_members AS m
JOIN pg_catalog.pg_roles AS member_role ON member_role.oid = m.member
JOIN pg_catalog.pg_roles AS granted_role ON granted_role.oid = m.roleid
LEFT JOIN pg_catalog.pg_roles AS grantor_role ON grantor_role.oid = m.grantor
WHERE member_role.rolname IN (
        'anon', 'authenticated', 'service_role', 'authenticator', 'postgres'
    )
   OR granted_role.rolname IN (
        'anon', 'authenticated', 'service_role', 'authenticator', 'postgres'
    )
ORDER BY member_role.rolname, granted_role.rolname;

-- 15. Default privileges for tables, sequences and functions.
-- Shows the owner, optional schema, object class, and ACL entries configured
-- for future objects. A NULL schema_oid means global defaults. This is not the
-- same as current object privileges; compare with queries 8-12.
SELECT
    pg_get_userbyid(d.defaclrole) AS object_creator_role,
    CASE WHEN d.defaclnamespace = 0 THEN NULL
         ELSE ns.nspname END AS schema_name,
    CASE d.defaclobjtype
        WHEN 'r' THEN 'tables/views'
        WHEN 'S' THEN 'sequences'
        WHEN 'f' THEN 'functions'
        WHEN 'T' THEN 'types'
        WHEN 'n' THEN 'schemas'
        ELSE d.defaclobjtype::text
    END AS object_type,
    CASE WHEN x.grantee = 0 THEN 'PUBLIC'
         ELSE pg_get_userbyid(x.grantee) END AS grantee,
    x.privilege_type,
    x.is_grantable
FROM pg_catalog.pg_default_acl AS d
LEFT JOIN pg_catalog.pg_namespace AS ns ON ns.oid = d.defaclnamespace
CROSS JOIN LATERAL aclexplode(d.defaclacl) AS x
ORDER BY object_creator_role, schema_name, object_type, grantee,
         x.privilege_type;

-- 16. Owners of public tables, views, materialized views and sequences.
-- Ownership may provide powers beyond ordinary ACL grants and may interact
-- with RLS unless FORCE RLS is enabled. This reports owners; it changes none.
SELECT
    n.nspname AS schema_name,
    c.relname AS object_name,
    c.relkind AS relation_kind_code,
    pg_get_userbyid(c.relowner) AS owner_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
ORDER BY c.relkind, c.relname;

-- 17. Triggers attached to public tables.
-- Shows user-defined trigger name, enabled state, and definition for each
-- public table. Internal FK triggers are excluded because they are system
-- implementation details; constraints are listed by query 3.
SELECT
    n.nspname AS table_schema,
    tbl.relname AS table_name,
    trg.tgname AS trigger_name,
    trg.tgenabled AS enabled_state,
    pg_get_triggerdef(trg.oid, true) AS trigger_definition,
    pg_get_userbyid(proc.proowner) AS function_owner,
    proc_ns.nspname AS function_schema,
    proc.proname AS function_name
FROM pg_catalog.pg_trigger AS trg
JOIN pg_catalog.pg_class AS tbl ON tbl.oid = trg.tgrelid
JOIN pg_catalog.pg_namespace AS n ON n.oid = tbl.relnamespace
JOIN pg_catalog.pg_proc AS proc ON proc.oid = trg.tgfoid
JOIN pg_catalog.pg_namespace AS proc_ns ON proc_ns.oid = proc.pronamespace
WHERE n.nspname = 'public'
  AND tbl.relkind IN ('r', 'p')
  AND NOT trg.tgisinternal
ORDER BY tbl.relname, trg.tgname;

-- 18. Views and materialized views that depend on public tables.
-- Shows the view and each referenced public table as recorded through rewrite
-- dependencies. A view may also depend on functions or other schemas, which
-- are not represented as public-table dependencies in this result.
SELECT DISTINCT
    view_ns.nspname AS view_schema,
    view_rel.relname AS view_name,
    CASE view_rel.relkind WHEN 'v' THEN 'view'
         WHEN 'm' THEN 'materialized view' END AS view_kind,
    table_ns.nspname AS referenced_schema,
    table_rel.relname AS referenced_table
FROM pg_catalog.pg_class AS view_rel
JOIN pg_catalog.pg_namespace AS view_ns ON view_ns.oid = view_rel.relnamespace
JOIN pg_catalog.pg_rewrite AS rw ON rw.ev_class = view_rel.oid
JOIN pg_catalog.pg_depend AS dep ON dep.objid = rw.oid
JOIN pg_catalog.pg_class AS table_rel ON table_rel.oid = dep.refobjid
JOIN pg_catalog.pg_namespace AS table_ns ON table_ns.oid = table_rel.relnamespace
WHERE view_ns.nspname = 'public'
  AND view_rel.relkind IN ('v', 'm')
  AND table_ns.nspname = 'public'
  AND table_rel.relkind IN ('r', 'p')
ORDER BY view_name, referenced_table;

-- 19. Functions in public and curepulse_private schemas.
-- Shows signatures, owner, SECURITY DEFINER flag, volatility, configured
-- search_path, and result type. Other function-level settings and function
-- source are omitted to avoid exporting arbitrary configuration values.
SELECT
    ns.nspname AS function_schema,
    proc.proname AS function_name,
    pg_get_function_identity_arguments(proc.oid) AS identity_arguments,
    pg_get_userbyid(proc.proowner) AS owner_name,
    proc.prosecdef AS is_security_definer,
    proc.provolatile AS volatility_code,
    (
        SELECT setting
        FROM unnest(proc.proconfig) AS settings(setting)
        WHERE split_part(setting, '=', 1) = 'search_path'
        LIMIT 1
    ) AS search_path_setting,
    pg_get_function_result(proc.oid) AS result_type
FROM pg_catalog.pg_proc AS proc
JOIN pg_catalog.pg_namespace AS ns ON ns.oid = proc.pronamespace
WHERE ns.nspname IN ('public', 'curepulse_private')
ORDER BY ns.nspname, proc.proname,
         pg_get_function_identity_arguments(proc.oid);

-- 20. Function EXECUTE privileges for target roles and PUBLIC.
-- Shows effective EXECUTE checks for anon/authenticated/service_role plus
-- direct PUBLIC ACL entries, together with function ownership and definer
-- status. The query is limited to public and curepulse_private functions.
WITH target_roles AS (
    SELECT oid, rolname FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role')
), public_acl AS (
    SELECT
        p.oid AS procid,
        bool_or(x.privilege_type = 'EXECUTE') AS public_execute
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    CROSS JOIN LATERAL aclexplode(
        COALESCE(p.proacl, acldefault('f', p.proowner))
    ) AS x
    WHERE n.nspname IN ('public', 'curepulse_private')
      AND x.grantee = 0
    GROUP BY p.oid
)
SELECT
    ns.nspname AS function_schema,
    proc.proname AS function_name,
    pg_get_function_identity_arguments(proc.oid) AS identity_arguments,
    pg_get_userbyid(proc.proowner) AS owner_name,
    proc.prosecdef AS is_security_definer,
    r.rolname AS role_name,
    has_function_privilege(r.oid, proc.oid, 'EXECUTE') AS can_execute,
    COALESCE(pa.public_execute, false) AS public_acl_has_execute
FROM pg_catalog.pg_proc AS proc
JOIN pg_catalog.pg_namespace AS ns ON ns.oid = proc.pronamespace
CROSS JOIN target_roles AS r
LEFT JOIN public_acl AS pa ON pa.procid = proc.oid
WHERE ns.nspname IN ('public', 'curepulse_private')
ORDER BY ns.nspname, proc.proname, identity_arguments, r.rolname;

-- 21. Relation ACL entries for public tables.
-- Shows direct ACL grantees and privileges so effective privileges from query
-- 8 can be traced to named grants or PUBLIC. Compare with role memberships
-- (query 14) and default privileges (query 15).
SELECT
    ns.nspname AS schema_name,
    tbl.relname AS table_name,
    CASE WHEN acl.grantee = 0 THEN 'PUBLIC'
         ELSE pg_catalog.pg_get_userbyid(acl.grantee)
    END AS grantee,
    acl.privilege_type,
    acl.is_grantable,
    tbl.relacl IS NULL AS relation_acl_is_null
FROM pg_catalog.pg_class AS tbl
JOIN pg_catalog.pg_namespace AS ns ON ns.oid = tbl.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(tbl.relacl, pg_catalog.acldefault('r', tbl.relowner))
) AS acl
WHERE ns.nspname = 'public'
  AND tbl.relkind IN ('r', 'p')
ORDER BY tbl.relname, grantee, acl.privilege_type;

-- RUN / EXPORT INSTRUCTIONS (comments only; no SQL execution occurs here):
-- 1. Open Supabase Dashboard -> SQL Editor using an account authorized to read
--    metadata. Do not paste credentials or patient data into this file.
-- 2. Review this entire script, then run each numbered SELECT (1-21)
--    separately so the SQL Editor preserves a distinct result set per section.
--    Run SQL statements from this file, not CSV headers or exported result text.
-- 3. Export/download each result as CSV, naming it with the query number and
--    title (for example, 01_public_relations.csv). Keep the query text with
--    the export and record the audit time/project environment.
-- 4. If a query errors due to restricted catalog access, do not broaden
--    privileges or switch to a production secret. Ask a database owner to run
--    that specific read-only query and return only the metadata result.
-- 5. Treat NULL/empty catalog results cautiously: they may mean absent object,
--    insufficient visibility, or an optional schema not present. Confirm with
--    the Supabase database owner before concluding absence.
-- 6. Do not execute remediation SQL from another file as part of this audit.
