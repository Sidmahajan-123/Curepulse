# CurePulse RLS and Table Permission Remediation — Review Draft

**Status: REVIEW ONLY. No SQL was executed. This update records partial Query 2 metadata, previously supplied Query 11/13 results, a partial Query 21 privilege summary, and backend source inspection. It does not establish deployment or security readiness.**

## Executive summary

The supplied live metadata says RLS is enabled on 22 public tables, FORCE RLS is disabled on all 22, and the only returned policy is `users_select_own_profile` (`SELECT`, `auth.uid() = auth_user_id`). It reports authenticated `SELECT` on `users` and CRUD on `patients`, with no CRUD privileges returned for the other tables or for `service_role`. These remain supplied-export findings; the complete raw Query 8 results are not present in this review.

The backend uses a caller-token, request-scoped Supabase client for ordinary hospital database operations. These requests use the caller's Supabase database role (normally `authenticated`); Express application roles such as admin, doctor, or receptionist do not themselves become PostgreSQL roles. Registration and staff invitation/provisioning use a separate service-role client. Registration uses it for `users` SELECT/INSERT, `patients` INSERT with a returned-column SELECT, and cleanup DELETEs on both tables; staff provisioning uses it for `users` INSERT/DELETE and Supabase Auth administration. PostgreSQL table and sequence privileges still matter even when `service_role` bypasses RLS.

The SQL draft proposes row-scoped policies and operation-level grants for workflows visible in routes/controllers. It does not enable or force RLS because the supplied live audit says RLS is already enabled. It does not grant authenticated access to five candidate tables that have no reviewed backend route/controller. Query 2 has now supplied rows through all seven columns of `medicine_batches`; later Query 2 rows and the complete live inventory are still missing. Reconcile the candidate inventory, columns, constraints, schema privileges, sequences, and effective grants against complete live metadata before considering any implementation.

**Important constraint:** API and direct browser requests use the same Supabase `authenticated` role because `req.supabase` forwards the user's bearer token. RLS can enforce row scope, but it cannot distinguish the controller's validated field set from a direct update to another mutable column on an allowed row. The proposed operation grants therefore do not, by themselves, reproduce all controller field-level validation. Direct browser writes must remain disabled or separately constrained until column-level/database-function boundaries or another approved design are tested. This draft is not production-ready.

## Audit continuation — evidence status and backend compatibility

### Verified database facts from supplied exports

- **Query 2 is incomplete.** The received column rows end at `public.medicine_batches`, ordinal 7, `purchase_price`. In that table, `purchase_price` is `numeric(10,2)`, nullable, with no default; `quantity` is ordinal 6 (`integer`, non-null, default `0`). The full seven-column `medicine_batches` metadata has been received, along with earlier alphabetical table rows.
- Query 2 orders by `tbl.relname, attr.attnum`; the next relation after `medicine_batches` is `medicines` if present. Based on the previously supplied Query 1 inventory, Query 2 rows still missing are for `medicines`, `patients`, `payments`, `prescription_items`, `prescriptions`, `stock_movements`, `users`, and `wards`. This list is kept separate from Query 2 evidence; no columns for those tables are inferred.
- In the received Query 2 rows, the listed ID columns for `admissions`, `appointments`, `audit_logs`, `beds`, `departments`, `discharges`, `doctors`, `hospital_settings`, `invoice_items`, `invoices`, `lab_reports`, `lab_tests`, `medical_records`, and `medicine_batches` have `nextval(...)` defaults and NULL identity markers. This verifies those specific supplied column definitions only.
- **Query 3 is missing.** Query 2 column metadata is not evidence of PK/FK enforcement. No relationship or constraint is inferred here.
- **Query 8 is incomplete.** A prior summary reported limited authenticated CRUD and no service-role CRUD, but the complete per-table effective privilege rows are not available in this report.
- **Query 9 is missing.** Table-level privilege summaries do not rule out column-level grants.
- **Queries 14 and 15 are missing.** Role membership and default-privilege provenance remain unverified.
- **Query 21 is incomplete.** Only a summary of some reported privileges was supplied; the complete direct ACL rows, table names, and grantee rows are unavailable.
- Previously supplied **Query 11** reported `USAGE`, `SELECT`, and `UPDATE` false for `anon`, `authenticated`, and `service_role` on the 22 listed public sequences. Previously supplied **Query 13** reported `service_role` has `BYPASSRLS=true` but is not a superuser. These are supplied results, not a fresh database check.

### Verified backend client boundaries

- `authMiddleware.js` validates the bearer token and creates `req.supabase` with that token. Ordinary controller and helper database calls use this client, so their database role is normally `authenticated`; route-level roles are Express checks, not distinct PostgreSQL roles.
- `authController.js` creates the service-role client for patient registration and cleanup. `staffController.js` uses it for admin-gated staff invitations, profile creation, and cleanup. The Supabase Auth admin/sign-up operations are Auth API calls, not direct writes to the public tables.
- `billingController.js` passes `req.supabase` into `recalculateInvoice`; its invoice, invoice-item, and payment reads/updates remain caller-token operations, not a hidden service-role path.
- `patientScope.js` and `doctorPatientAccess.js` add authenticated-client reads of `patients`, `doctors`, and `appointments`. The controller operations below are not the only required reads.

### Backend table-operation inventory

`S/I/U/D` mean SELECT/INSERT/UPDATE/DELETE. App roles shown below are enforced by Express routes; database requests still use the caller-token `authenticated` role unless explicitly marked service-role. Field names are those read or written in source; `select("*")` / `.select()` means the code requests all current columns.

| Table | Caller-token operations and app-role gates | Service-role operations | Source fields / result scope | Sequence status |
|---|---|---|---|---|
| `users` | S for auth/profile, patient/doctor serializers, and reports; U for the authenticated profile (`full_name`, `phone`). Staff/doctor/patient management also reads selected user fields. | Registration: S/I/D; staff onboarding: I/D. | Reads include `user_id`, `auth_user_id`, `role`, `status`, `full_name`, `email`, `phone`, `created_at`; service inserts write `auth_user_id`, `full_name`, `email`, `phone`, `role`, `status`. | Query 2 has not reached `users`; generated column/default is unverified. |
| `patients` | S for patient self, admin/receptionist lists and doctor-scoped lookups; I admin/receptionist; U admin/receptionist; D admin. | I during registration, with SELECT needed for returned `patient_id,user_id`; D during cleanup. No separate patient SELECT query was found. | Code reads/writes `patient_id`, `user_id`, `date_of_birth`, `gender`, `blood_group`, `address`, `emergency_contact`; doctor scope also resolves linked patient IDs. | Query 2 has not reached `patients`; generated column/default is unverified. |
| `doctors` | S for directory and linked doctor/department lookups; I/U admin. No delete route found. | None found. | `doctor_id`, `user_id`, `department_id`, `specialization`, `qualification`, `experience_years`, `consultation_fee`; some responses use `*`. | `doctor_id` has a `nextval(...)` default in received Query 2; Query 11 reports no role sequence privileges. |
| `departments` | S for all recognized app roles; I/U/D admin. Also read by doctor, appointment, and report flows. | None found. | `department_id`, `department_name`, `description`, `status`; list/detail responses use `*`. | `department_id` has a `nextval(...)` default in received Query 2; Query 11 reports no role sequence privileges. |
| `appointments` | S/I/U for patient, doctor, receptionist, admin; D for doctor, receptionist, admin. | None found. | `appointment_id`, `patient_id`, `doctor_id`, `department_id`, `appointment_date`, `appointment_time`, `reason`, `status`; many responses use `*`. | `appointment_id` has a `nextval(...)` default in received Query 2; Query 11 reports no role sequence privileges. |
| `admissions` | S/I/U for receptionist, doctor, admin; no delete operation found. | None found. | `admission_id`, `patient_id`, `doctor_id`, `bed_id`, optional `admission_date` and `reason`; reads/responses also use `*`. | `admission_id` has a `nextval(...)` default in received Query 2; Query 11 reports no role sequence privileges. |
| `discharges` | S/I/U for receptionist, doctor, admin; D admin. | None found. | `discharge_id`, `admission_id`, `discharge_date`, `discharge_summary`, `follow_up_instructions`, `final_diagnosis`; responses use `*`. | `discharge_id` has a `nextval(...)` default in received Query 2; Query 11 reports no role sequence privileges. |
| `medical_records` | S for doctor/admin/patient; I/U doctor/admin; D admin. | None found. | `record_id`, `patient_id`, `doctor_id`, `appointment_id`, `diagnosis`, `symptoms`, `treatment`, `notes`, `record_date`; list/detail responses use `*`. | `record_id` has a `nextval(...)` default in received Query 2; Query 11 reports no role sequence privileges. |
| `lab_tests` | S for laboratory staff, doctor, admin. No write operation found. | None found. | Laboratory controller requests `*`. | `test_id` has a `nextval(...)` default in received Query 2; no backend insert was found. |
| `lab_reports` | S for laboratory staff, doctor, admin, patient. No write operation found. | None found. | Laboratory controller requests `*`. | `report_id` has a `nextval(...)` default in received Query 2; no backend insert was found. |
| `invoices` | S for billing staff/admin/patient; I/U billing staff/admin; D admin. Recalculation also reads and updates invoices. | None found. | Reads include `invoice_id`, `discount`, `tax`, plus `patient_id`, `appointment_id`, `admission_id`, totals and `payment_status`; several handlers request `*`. | `invoice_id` has a `nextval(...)` default in received Query 2; Query 11 reports no role sequence privileges. |
| `invoice_items` | S for billing staff/admin/patient; I/U/D billing staff/admin. | None found. | Writes use `invoice_id`, `item_description`, `quantity`, `unit_price`, `subtotal`; reads also use `invoice_item_id` and `*`. | `invoice_item_id` has a `nextval(...)` default in received Query 2. Normal inserts omit it; one rollback reinsert restores a previously read item object. Query 11 reports no role sequence privileges. |
| `payments` | S for billing staff/admin/patient; I billing staff/admin; D only in best-effort cleanup after payment creation/recalculation failure. No public update/delete route found. | None found. | Reads include `payment_id`, `invoice_id`, `amount`, `payment_status`, `payment_date`; insert writes `invoice_id`, `amount`, `payment_method`, `transaction_reference`, `payment_status`. | Query 2 has not reached `payments`; generated column/default is unverified. |
| `medicines` | S/I/U pharmacist/admin; D admin. | None found. | Insert/update source fields include `medicine_name`, `unit_price`, `category`, `manufacturer`, `description`, `status`; responses use `*`. Schema match is unverified. | Query 2 has not reached `medicines`; generated column/default is unverified. |
| `hospital_settings` | S/I/U/D admin. | None found. | `setting_id`, `setting_key`, `setting_value`, `description`; reads/responses use `*` or `.select()`. | `setting_id` has a `nextval(...)` default in received Query 2; Query 11 reports no role sequence privileges. |
| `wards` | S receptionist/admin. No write operation found. | None found. | Ward controller requests `*`. | No backend insert found. |
| `beds` | S/U receptionist/admin; update changes `status`. No insert/delete operation found. | None found. | Bed reads/responses use `*`; writes use `status`. | No backend insert found. |

The report controllers perform caller-token SELECTs across `payments`, `invoices`, `appointments`, `admissions`, `doctors`, `departments`, `patients`, and `users`, using explicit fields such as payment amount/status/date, invoice and relationship IDs, department names, user role/date, and appointment status. They do not use the service-role client.

No public-table operations were found in `backend/src` for `audit_logs`, `medicine_batches`, `prescriptions`, `prescription_items`, or `stock_movements`. This is a code-search finding, not proof those tables have no other consumers.

### Sequence dependency and compatibility findings

The confirmed `nextval(...)` defaults cover several tables for which the backend performs INSERTs: `appointments`, `admissions`, `departments`, `doctors`, `discharges`, `medical_records`, `invoices`, `invoice_items`, and `hospital_settings`. These inserts omit their primary-key fields, so PostgreSQL must evaluate the column default. The supplied Query 11 result says the caller roles lack both sequence `USAGE` and `UPDATE`; PostgreSQL requires one of those privileges for `nextval()`. These inserts are therefore expected to fail at the sequence permission check, independently of table grants and RLS.

The normal API uses `authenticated` for these inserts. Registration and staff provisioning use `service_role`, but Query 2 has not reached `users` or `patients`, and has not reached `medicines` or `payments`; do not assert their exact sequence defaults from sequence names alone. If their defaults call `nextval()`, Query 11's false `USAGE`/`UPDATE` results predict the same failure for the relevant role. Several writes append `.select()` or `.select("*")`, which additionally require SELECT permission on returned columns and an applicable RLS visibility policy.

### Application compatibility and authorization mismatches

The supplied policy summary reports only `users_select_own_profile` (`SELECT`) while RLS is enabled on all 22 public tables. If that policy export is complete, the following caller-token operations are denied by default unless another policy exists: all reads/writes on tables other than `users`, and `UPDATE` on `users` (the sole reported policy is SELECT-only). This includes the authenticated profile update endpoint, patient/doctor/appointment relationship lookups, and normal operational CRUD. Table grants alone do not override RLS default-deny.

Specific compatibility concerns from the code and supplied metadata:

- The authenticated profile route updates only `users.full_name` and `users.phone`, filtered by `auth_user_id`, and returns selected user fields. No UPDATE policy was present in the supplied policy summary.
- Patient creation verifies `users.user_id, role`, checks for an existing `patients.patient_id`, then inserts a patient. The current reported users self-read policy cannot expose an unrelated selected user, and the reported metadata has no `patients` policy.
- Doctor creation reads a selected `users` row and department before inserting into `doctors`; appointment, admission, discharge, clinical, billing, and report flows likewise read related tables. The backend performs Express ownership/role checks, but those reads still require database grants and RLS visibility.
- The service-role registration path and admin-gated staff onboarding are separate from these authenticated API paths. A missing `service_role` table grant is not fixed by `BYPASSRLS`; missing sequence privileges independently affect any generated-ID insert.
- Many controllers request `select("*")` or append `.select()` to INSERT/UPDATE/DELETE. This expands the required SELECT surface to all returned columns, subject to column privileges and RLS, and can return columns not explicitly listed in the input payload. Complete schema/column grants are needed to assess exposure.
- Department-head is an Express role, not a PostgreSQL role. The current department list route does not filter to an assigned department; no actual database mapping is inferred.

### Department Head mapping status

The received Query 2 metadata shows `departments.department_id` and `doctors.department_id` (nullable), but it does not yet include `users`. Query 3 constraints/FKs have not been supplied. Therefore it is **uncertain** whether `users` has a department assignment column or whether any Department Head-to-department relation is constrained by a foreign key. No mapping is concluded.

Separately, backend code includes `department_head` in the recognized role list and permits all recognized roles to call department list/detail routes; the list controller selects departments without a Department Head-specific filter. This is a verified route behavior, not evidence of a database relationship. Any intended per-department restriction is not currently expressed in that route.

## Supplemental Query 21 and privilege review

### Verified from the query source

Query 21 uses `aclexplode(COALESCE(tbl.relacl, acldefault('r', tbl.relowner)))` for public ordinary and partitioned tables. It expands the relation ACL into grantee/privilege rows. When `relation_acl_is_null = false`, the query is using the table's non-NULL `pg_class.relacl` array; it is not substituting `acldefault`. This confirms that an ACL array is stored for that relation, but does not identify who originally granted an entry or whether it was created by a per-object GRANT or applied from default privileges.

Query 21 reports ACL entries, not effective privileges. It does not expand role membership and does not calculate ownership-derived or inherited permissions. It can show a `PUBLIC` ACL entry, but it does not show which individual role gains that privilege through membership in another grantee role. Query 8's `has_table_privilege` checks are the effective-privilege comparison. Query 21 also omits `grantor` from its output, so it cannot establish grant provenance.

The supplied Query 21 summary says `MAINTAIN`, `REFERENCES`, `TRIGGER`, and `TRUNCATE` were present for `anon`, `authenticated`, and `service_role` on tables represented in the excerpt. Because the actual rows, table names, `grantee` values, and `relation_acl_is_null` values were not supplied, this report cannot independently confirm the exact grantee/table combinations or whether the excerpt was filtered. The summary is not evidence that these privileges exist on every public table, nor evidence that ordinary CRUD is absent from the complete export.

### Risks and application need

- `TRUNCATE` can remove all rows from a table and is not constrained by row-level policies. No reviewed backend route requires it.
- `TRIGGER` permits trigger creation on a table, subject to the other PostgreSQL requirements. A trigger can run during writes and can disrupt or alter data flows. No reviewed backend route requires it.
- `REFERENCES` permits use of the table's columns as a foreign-key target, subject to the constraints on the referencing table and schema. No reviewed backend route requires it.
- On a PostgreSQL version supporting `MAINTAIN`, this privilege permits table-maintenance operations such as VACUUM, ANALYZE, CLUSTER, REINDEX, and refreshing materialized views. It is not a hospital API CRUD permission, and no reviewed route requires it.

These are not justified for `anon` or `authenticated` by the reviewed backend operations. They are also not required by the reviewed service-role registration or staff-provisioning flows. Treat them as potential over-grants pending exact row-level confirmation and an operational-owner explanation; do not issue blanket revokes based only on the excerpt.

### Cross-check status and apparent mismatches

- **Query 8:** The earlier supplied summary reports no effective CRUD for `service_role`, authenticated CRUD only on `patients` plus SELECT on `users`, and unexpected effective non-CRUD privileges. The raw per-table rows are absent here. If Query 8 shows one of the four supplied non-CRUD privileges as effective for the same role and table where Query 21 shows a direct ACL entry, the results are consistent. If Query 8 says false for that exact role/table/privilege, the exports need reconciliation (different database/time, mismatched rows, or query/result handling); a direct grant to that role should be effective.
- **MAINTAIN measurement:** Query 8 does not check `MAINTAIN`; its absence from Query 8 cannot confirm or refute that privilege. Query 21 can show a direct `MAINTAIN` ACL entry, but a separate effective-privilege check is needed to account for membership and ownership.
- **Column privileges:** Query 8 checks table-level privileges and Query 21 expands relation ACLs; neither reports column ACLs. Query 9 is required before concluding that `SELECT`, `INSERT`, or `UPDATE` is wholly absent. Column grants cannot explain missing table-level `DELETE`, `TRUNCATE`, or `TRIGGER`; Query 9 results were not supplied.
- **Query 11:** The previously supplied output showed all three effective sequence privileges false for `anon`, `authenticated`, and `service_role` on the 22 listed public sequences. In particular, `USAGE`/`UPDATE` absence can block inserts whose defaults call `nextval()`.
- **Query 13:** The previously supplied output showed `service_role` has `BYPASSRLS=true` but is not a superuser. `BYPASSRLS` bypasses row policies; it does not grant table or sequence privileges and does not explain missing CRUD.
- **Query 14:** Membership output was not supplied. Thus inherited privileges cannot be independently traced from membership edges, though Query 8's effective checks should account for effective role membership in the database context used.
- **Query 15:** Default-privilege output was not supplied. Query 21's non-NULL `relacl` does not show whether any entries originated from default privileges applied when the table was created. Default privileges affect object creation; they are not themselves a substitute for checking each current object's ACL.
- **Service-role CRUD:** Missing CRUD is not a contradiction with the four non-CRUD ACL entries. PostgreSQL privileges are independent. If the full Query 8 output indeed reports no effective CRUD, the service role lacks those effective operations unless it is using another database role/path. `BYPASSRLS` cannot fill that gap.

### Backend compatibility

`authMiddleware.js` creates `req.supabase` with the user's bearer token; normal controllers therefore rely on the caller's database role and RLS in addition to Express `authorizeRoles` checks. By contrast, `authController.js` and `staffController.js` create a service-role client for registration and staff provisioning. This distinction means a grant or policy that fixes one path does not necessarily fix the other.

The supplied Query 11 output is a compatibility concern for these insert paths: registration inserts into `users` and `patients` without supplying their generated IDs; staff provisioning inserts into `users` without a generated ID. Query 2 has not yet supplied the `users` or `patients` columns/defaults, so whether those exact inserts invoke `nextval()` remains unverified. If they do, effective sequence `USAGE`/`UPDATE` false for `service_role` predicts failure. Cleanup DELETE operations do not need sequence privileges.

Ordinary authenticated API controllers also perform inserts and updates across operational tables. If the prior Query 8 summary is accurate and effective CRUD is absent for those tables, those endpoints are incompatible with the database grants; if RLS is enabled with no applicable policy, grants alone would still not permit the requests. Conversely, authenticated `patients` CRUD does not establish that the specific route-level authorization or patient/doctor ownership boundaries are enforced by RLS.

### Least-privilege direction (proposal only)

After obtaining complete, same-environment results, remove only confirmed unnecessary `MAINTAIN`, `TRUNCATE`, `REFERENCES`, and `TRIGGER` grants from API roles, accounting for `PUBLIC`, role membership, object ownership, and default privileges. Grant only the table operations required by verified backend paths and pair authenticated access with reviewed row policies. Keep service-role access server-only and narrowly limited to the exact `users`/`patients` operations used by registration/staff provisioning, plus only the exact sequences those inserts consume. Do not infer the final object list or issue SQL from the current excerpt.

### Exact additional evidence required

1. The complete, unfiltered Query 21 export, preserving every row and all six columns, with the project/environment and capture time; do not send a filtered excerpt.
2. Same-environment Query 8 results for every table/role, plus an effective `MAINTAIN` check; Query 8 as written does not test it.
3. Complete Query 9 column-grant output, to distinguish table-level from column-level SELECT/INSERT/UPDATE grants.
4. Query 14 membership, Query 15 default-privilege, and Query 16 table-owner exports from the same environment/time.
5. Complete Query 2 columns and Query 3 constraints/FKs, especially generated-ID defaults and FK relationships used by `users`, `patients`, and department-head mapping.
6. Query 7 full policy output and Query 10 schema privileges, to reconcile effective API access with RLS and schema access.
7. Query 11 and Query 13 exports captured with the same audit run if exact temporal comparison is required; the earlier supplied results indicate no sequence privileges and `service_role` bypassing RLS without superuser status.

## Evidence reviewed

- Backend token/profile/role handling: `backend/src/middleware/authMiddleware.js`, `roles.js`, `authorizeRoles.js`, and `patientScope.js`.
- Doctor/patient access checks: `backend/src/services/doctorPatientAccess.js` and patient, appointment, admission, discharge, medical-record, and laboratory controllers.
- Billing and management routes/controllers, including invoice, payment, department, ward/bed, medicine and settings workflows.
- `backend/src/controllers/authController.js` for service-role database operations.
- `backend/src/controllers/staffController.js` and `backend/src/routes/staffRoutes.js` for admin-gated staff invitation and service-role profile provisioning.
- Query 21 source in `security/review/live_supabase_metadata_audit.sql` and the user-supplied partial privilege summary; complete Query 21 rows were not supplied.
- Existing SQL proposal: `supabase/migrations/202607110001_curepulse_rls_proposal.sql` (not treated as live schema evidence).
- Existing ownership/auth tests were inspected as code evidence only; no tests were run as part of this draft task.

The reviewed app code uses these public table names: `users`, `patients`, `doctors`, `departments`, `appointments`, `admissions`, `discharges`, `wards`, `beds`, `medical_records`, `medicines`, `lab_tests`, `lab_reports`, `invoices`, `invoice_items`, `payments`, `hospital_settings`. The earlier proposal additionally names `audit_logs`, `medicine_batches`, `prescriptions`, `prescription_items`, and `stock_movements`. Query 2 has supplied columns through the complete `medicine_batches` table; the remaining rows and complete 22-table export are not yet available.

## Role and ownership rules used for this draft

The backend canonical roles are `admin`, `doctor`, `patient`, `receptionist`, `pharmacist`, `laboratory_staff`, `billing_staff`, and `department_head`; the role helper also normalizes a small set of aliases. No `nurse` or `lab_technician` role is granted by this draft. Confirm database role values before rollout; do not silently map those roles.

Doctor identity is linked through authenticated `users.user_id` to `doctors.user_id`. Doctor-directory patient access uses scheduled/confirmed appointments; clinical access uses scheduled/confirmed/completed. Cancelled/no-show-only appointments do not qualify. Discharge access must follow the admission's doctor and patient plus an eligible appointment. Patient access follows the linked `patients.user_id`. These relationships are verified in application queries, but their live foreign-key constraints must still be confirmed against catalog output.

## Table-by-table proposed effective permissions

`R` = SELECT, `C` = INSERT, `U` = UPDATE, `D` = DELETE. “Own/linked” describes proposed RLS row scope; it does not imply live verification. Table grants and RLS both need to permit an operation.

| Table | anon | authenticated / role scope | service_role draft | Workflow evidence / caveat |
|---|---|---|---|---|
| `users` | None | R: self, admin, linked doctor/patient display rows for backend lookups; U: self `full_name`/`phone` through the profile route. No app-role C/D. | R/C/D only | Auth profile lookup/update; patient/doctor/appointment serializers. Auth controller creates and removes registration profiles. User fields are column-limited in the draft; live columns must match. |
| `patients` | None | Admin: CRUD; receptionist: R/C/U; doctor: R for eligible clinical patient; patient: R own. | C/D plus SELECT on the insert-return columns | Patient routes and registration. Patient delete is admin route only. Registration returns `patient_id,user_id`; no separate service-role patient SELECT query was found. RLS cannot distinguish doctor directory (scheduled/confirmed) from individual clinical access (includes completed). |
| `doctors` | None | Admin: R/C/U; all recognized roles: R directory. No authenticated D. | None | Doctor routes allow directory reads to `ROLES`, admin creates/updates. The endpoint queries linked user rows as well. |
| `departments` | None | Admin: CRUD; all recognized roles: R. | None | Department routes; no department-specific head scoping exists. |
| `appointments` | None | Admin/receptionist/doctor: CRUD on authorized rows; patient: R/C/U own rows, no D. | None | Appointment routes expose these methods by role. Doctor rows bind to linked doctor ID; patient rows bind to linked patient profile. Backend validates field/status rules. |
| `admissions` | None | Admin/receptionist/doctor: R/C/U; doctor row must match linked doctor and eligible appointment. No D. | None | Admission routes/controllers. Doctor access includes eligible appointment checks. |
| `discharges` | None | Admin: CRUD; receptionist: R/C/U; doctor: R/C/U only through owned admission and eligible appointment. | None | Discharge routes. Delete is admin-only; policy is intentionally not `FOR ALL` for receptionist/doctor. |
| `wards` | None | Admin/receptionist: R only. | None | Ward routes list wards/beds; no write endpoint reviewed. |
| `beds` | None | Admin/receptionist: R/U only. | None | Bed route updates bed status; no create/delete endpoint reviewed. |
| `medical_records` | None | Admin: CRUD; doctor: R/C/U for linked doctor + eligible appointment; patient: R own. | None | Medical-record routes/controller and ownership helper. Delete is admin-only. |
| `medicines` | None | Admin: CRUD; pharmacist: R/C/U. | None | Medicine routes; pharmacist delete is not allowed, admin delete is. |
| `lab_tests` | None | Admin, doctor, laboratory_staff: R only. | None | Laboratory route is read-only. Admin write policy is not granted by this draft because no API operation was found. |
| `lab_reports` | None | Admin/laboratory_staff: R; doctor: R with eligible appointment; patient: R own. | None | Laboratory route/controller is read-only. No lab staff write API was found. |
| `invoices` | None | Admin: CRUD; billing_staff: R/C/U plus D in best-effort rollback after invoice-item creation fails; patient: R own. | None | The public delete route is admin-only, but `createInvoice` attempts an invoice DELETE using the billing caller client on an item-insert failure. A billing DELETE grant/policy would also permit direct authenticated deletion unless separately constrained. Billing updates do not include patient reassignment. |
| `invoice_items` | None | Admin/billing_staff: CRUD; patient: R through own invoice. | None | Billing routes/controller. Patient relation goes through invoice. |
| `payments` | None | Admin: R/C; billing_staff: R/C plus D for the controller's best-effort payment rollback; patient: R through own invoice. No U. | None | No public delete route exists, but `createPayment` attempts DELETE if invoice recalculation fails. Granting D to the caller role solely for compensation has direct-API implications and needs an explicit design decision. |
| `hospital_settings` | None | Admin: CRUD. | None | Settings routes are admin-only. |
| `audit_logs` | None | No grant/policy proposed. | None | No reviewed route/controller usage. Do not infer access from table name or the earlier proposal. |
| `medicine_batches` | None | No grant/policy proposed. | None | Query 2 has supplied all seven columns; no reviewed controller/API usage was found. Query 3 relationships remain unverified. |
| `prescriptions` | None | No grant/policy proposed. | None | No prescription route/controller found in reviewed backend. Existing pharmacy API is medicines only. |
| `prescription_items` | None | No grant/policy proposed. | None | No reviewed API or verified workflow. |
| `stock_movements` | None | No grant/policy proposed. | None | No reviewed API or verified workflow. |

The SQL's admin `FOR ALL` policies are still limited by operation-level grants. For example, tables whose backend exposes no delete operation do not receive a DELETE table grant even if an admin policy predicate is present.

## Proposed policies explained

- **Profile helpers:** derive active application user and canonical role from the row linked to `auth.uid()`. The doctor helper derives a doctor record through that authenticated profile. Client-provided role, user ID, and doctor ID are not inputs.
- **`users`:** preserve the live `users_select_own_profile` policy. Add admin management and only the linked user rows currently needed by doctor/patient/receptionist serializers. Use column SELECT grants to avoid granting browser access to unreviewed credential columns. Confirm actual columns first.
- **Patient/clinical scope:** patients see only their own linked row. Receptionists/admins retain operational patient access. Doctors match the linked doctor record and eligible appointment status. The backend's directory and clinical status sets differ; a single RLS SELECT policy cannot know which endpoint is being called, so its row set must include completed clinical history. This is broader than the directory endpoint alone and must be tested/accepted explicitly.
- **Appointments:** patient predicates derive their linked patient row; doctor predicates require the linked doctor ID. Admin/receptionist retain route-supported workflows. RLS does not fully encode controller-specific status transitions or per-field mutability.
- **Admissions/discharges:** doctor admission rows require matching doctor identity and an eligible appointment for the patient; discharge rows additionally resolve through the actual `admission_id` relationship. Receptionist discharge policy is limited to select/insert/update because delete is admin-only in the route.
- **Medical records/lab reports:** doctor read/write predicates (where an API write exists) require linked doctor and eligible appointment. Patient rows are limited to linked patient identity. Current lab route is read-only, so lab staff has no write grant in this draft.
- **Billing:** patient invoices are filtered by linked patient. Invoice items and payments are filtered through the invoice-to-patient relationship. Billing staff has no public invoice-delete route, but `createInvoice` attempts DELETE during rollback; payment creation also attempts DELETE if invoice recalculation fails. Such cleanup requires DELETE under the caller role, while granting that capability broadly would exceed the public route surface. The proposal does not currently resolve this boundary; prefer a transactional/server-side cleanup design over silently broadening direct authenticated DELETE access.
- **Directory/operations:** department-head is directory-read-only. No department-specific row permission is inferred. Pharmacy access is limited to the existing medicines controller; the draft does not enable unimplemented prescriptions or stock workflows.
- **Unused tables:** no authenticated grants/policies are proposed for tables without reviewed backend APIs. Their live schema, owners and integrations must be discovered before any access is granted.

## Helper-function security decision

The draft uses `SECURITY DEFINER` helpers only for identity/relationship lookups that cross RLS-protected tables. An invoker helper could encounter recursive policy evaluation (`users` policy checking patient assignment, assignment checking appointments, appointment policy checking patient), or fail because the caller lacks SELECT on the related table. Each function fixes an empty `search_path`, schema-qualifies referenced objects, disables row security for its trusted owner, takes no role/user identity from the client, revokes execution from `PUBLIC`/`anon`, and grants execution only to `authenticated`.

This is a **design proposal, not proof of safe ownership**. Before use, verify that the function owner is a trusted non-login database role allowed to read the referenced tables despite RLS; otherwise `row_security = off` will error. Review function exposure, `auth.uid()` availability, volatility, ownership and search path in the target Supabase version. Do not broaden function execute rights or make the private schema PostgREST-exposed as a shortcut.

## Unresolved schema and permission dependencies

1. **Table inventory:** the supplied Query 2 export is partial through `medicine_batches.purchase_price`. Candidate names beyond the received range still require the complete catalog output; code references and the earlier proposal are not substitutes for live schema evidence.
2. **Columns/types:** the draft relies on columns observed in code (`auth_user_id`, `user_id`, `patient_id`, `doctor_id`, `appointment_id`, `status`, `admission_id`, `invoice_id`, etc.). It deliberately casts IDs to text to avoid choosing integer vs bigint. Verify every name/type. The user profile column list and service-role insert columns especially need catalog confirmation.
3. **Foreign keys:** rely on code relationships for queries but do not add constraints. Obtain the audited FK list, including `users.auth_user_id -> auth.users.id` status. The live audit says that FK was missing from its FK output; do not add it until duplicates, orphaned links, delete behavior and dependencies are checked.
4. **Default/inherited/column privileges:** direct table ACL rows do not show role-membership expansion, ownership effects, or the origin of ACL entries. Query 9 (column ACLs), Query 14 (memberships), and Query 15 (default ACLs) outputs are missing; compare them with Query 8 effective checks before deciding whether privileges are inherited, public, owner-derived, column-level, or defaulted.
5. **Sequences:** the previously supplied Query 11 output reports no effective sequence privileges for `anon`, `authenticated`, or `service_role` on the 22 listed public sequences. Registration and staff provisioning insert into `users` without supplying a `user_id`; registration also inserts into `patients` without supplying a `patient_id`. Obtain complete Query 2 to verify whether those columns use sequence defaults and confirm their exact sequence mappings before specifying any sequence grant.
6. **Service role:** the auth controller uses `service_role` for registration; the staff controller also uses it for admin-gated invitation profile creation and cleanup. The supplied effective table summary reports no service-role CRUD. A BYPASSRLS attribute does not grant table privileges; confirm the complete Query 8/14/15 results before choosing narrow `users`/`patients` grants. Do not use service_role for routine hospital API operations.
7. **Writes through authenticated API:** because the API passes the user's token through, operation grants allow the same database operations to direct authenticated clients. RLS row predicates do not enforce all mutable-column rules (for example, appointment status and date changes, patient profile ownership reassignment, invoice foreign-key changes). Resolve this before allowing browser direct writes; do not weaken backend validation.
8. **Policy names:** current live metadata reports one policy, but verify exact policy names and effective policy expressions before creating new named policies. PostgreSQL policies are permissive by default and combine with OR; any additional policy can widen access.
9. **Schema usage/PostgREST exposure:** public schema USAGE and exposed schemas were not in the supplied results. Review separately; this draft does not revoke schema access or change API-exposed schemas.
10. **Unexpected table privileges:** a partial Query 21 summary reports `MAINTAIN`, `REFERENCES`, `TRIGGER`, and `TRUNCATE` for the three API roles on some shown tables. Exact relation/grantee rows and Query 8/14/15 cross-checks are missing. No reviewed route requires these privileges; confirm exact scope and provenance before any targeted removal. Function/view metadata remains subject to the separate catalog exports.

## Risk and rollback considerations

- A privilege revoke or policy change can break profile verification, registration cleanup, dashboard reads, or CRUD workflows. Exercise each route with actual user JWTs in a non-production project before rollout.
- Adding a policy while leaving another permissive policy may not narrow access. Inventory all policies and role grants first; compare `pg_policies` and effective privileges rather than policy names alone.
- A mistaken `SECURITY DEFINER` owner/search path can elevate data access. Review function definition/owner and test with RLS enabled.
- Existing `users_select_own_profile` must be retained; never drop it during review. Test login/profile and linked patient/doctor serialization after changes.
- RLS does not protect table owners and bypass roles in the same way as ordinary authenticated requests. FORCE RLS is intentionally not included and must not be enabled automatically.
- Rollback should be a separately reviewed script that removes only newly added policy/function/grant changes by exact name and restores captured prior effective grants. Do not blindly restore broad grants or drop shared objects.

## Non-production test plan

1. Provision a disposable Supabase project from a reviewed schema export; do not seed real patient data or reuse production credentials.
2. Capture pre-change table grants, schema grants, sequence grants, owners, defaults, RLS/force flags and policies.
3. Test `anon` has no access to protected public tables, including direct PostgREST calls.
4. Test an active patient can read own profile/appointments/clinical/billing records and cannot query another patient's IDs, including nested invoice items/payments.
5. Test a doctor with scheduled/confirmed assignment, completed-only history, cancelled-only, no-show-only, mixed appointments, unrelated patient, unrelated admission and unrelated discharge. Verify `doctor_id` is derived from linked profile.
6. Test admin/receptionist routes for patient, appointment, admission, discharge, bed, department and billing operations, including route-prohibited deletes.
7. Test pharmacist, laboratory staff and billing staff operations exactly as current routes allow. Verify department_head has directory reads only. Confirm nurse/lab_technician behavior is explicitly decided rather than mapped.
8. Test unauthorized inserts/updates that spoof `patient_id`, `doctor_id`, `user_id`, `admission_id`, `invoice_id`, and ownership/status fields directly through PostgREST. If RLS permits a field mutation the API would reject, block direct writes or design a tested database/API boundary before rollout.
9. Test auth login/profile lookup and patient registration failure cleanup with service_role. Verify only the required table and sequence privileges; ensure service_role credentials remain server-only.
10. Test helper-function owner, search path, execute privileges, RLS recursion, error/fail-closed behavior, and behavior when profile/doctor/patient/appointment linkage is missing.
11. Run existing backend tests and endpoint integration tests against the disposable project, then compare behavior and effective grants with the captured baseline.
12. Prepare and review a rollback plan before any approved production change. Do not apply this draft to production as-is.

## Recommended sequence

1. Obtain the complete read-only live catalog export: all 22 table names/columns, PK/FK/unique/index metadata, policy expressions, RLS/force flags, table/schema/sequence grants, owners, role memberships and default privileges.
2. Reconcile exact schema objects and investigate the absent `users.auth_user_id` foreign key without changing data.
3. Resolve the direct-client-vs-API write boundary and verify authenticated write requirements.
4. Prototype the helper functions and policies in a disposable Supabase project; adjust only from verified schema.
5. Run the role/ownership/field-mutation matrix and confirm auth + registration workflows.
6. Produce a final migration and rollback plan for explicit approval. This draft is not that migration.
