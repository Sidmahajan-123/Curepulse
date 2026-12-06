-- REVIEW ONLY — DO NOT APPLY WITHOUT EXPLICIT APPROVAL.
-- Purpose: enable department-head data scoping (P1-3).
-- The live schema (per SUPABASE_AUDIT.md) has no user -> department mapping,
-- so department_head scoping cannot be enforced until this column exists.
-- This draft is intentionally NOT applied. It is additive and nullable, so it
-- preserves all existing rows (including users with NULL auth_user_id).

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS department_id bigint
    REFERENCES public.departments(department_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS users_department_id_idx
    ON public.users(department_id);

-- After applying (manually, with approval), set each department head's
-- department_id, e.g.:
--   UPDATE public.users SET department_id = <dept> WHERE user_id = <head>;
-- Then the application helper (backend/src/middleware/departmentScope.js)
-- enforces same-department access for the department_head role.