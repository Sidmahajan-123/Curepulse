# CurePulse RLS Catalog Comparison and Corrected Proposal

**Status:** Review proposal only. The supplied output is a user-provided export, not a database connection made by this assistant. No SQL was executed and no migration was applied.

## Evidence quality and limits

The export provides useful live catalog evidence, but it is incomplete/malformed:

- The public relation inventory, constraints, indexes, RLS flags/policies, effective table privileges, schema privileges, some sequence ACLs, membership/default-privilege output, and function metadata are present.
- The column catalog result (query 2) is absent. Exact column types, nullability, defaults, and identity definitions therefore remain unverified.
- The effective sequence privilege result (query 11) and role-attribute result (query 13) are absent.
- The output contains SQL errors near `schema_name` and `ELECT`. Because result sets were pasted without section labels, the affected query sections cannot be reliably identified. Re-run failed/missing sections before producing executable SQL.
- The export does not establish a Department Head-to-department mapping. The complete constraint result has no FK from `users` or a Department Head relation to `departments`, but the missing column result means an unconstrained column cannot be ruled out.

Do not treat the existing drafts as proof of live state. The findings below distinguish reported catalog output from backend-source evidence.

## Live catalog findings reported in the export

### Public relations

The export lists these 22 public tables, all owned by `postgres`: `admissions`, `appointments`, `audit_logs`, `beds`, `departments`, `discharges`, `doctors`, `hospital_settings`, `invoice_items`, `invoices`, `lab_reports`, `lab_tests`, `medical_records`, `medicine_batches`, `medicines`, `patients`, `payments`, `prescription_items`, `prescriptions`, `stock_movements`, `users`, and `wards`.

RLS is enabled on all 22, and FORCE RLS is false on all 22.

### Relationships and constraints

These are catalog-reported constraints (types of the underlying columns were not included):

- `users.auth_user_id -> auth.users.id` (`users_auth_user_id_fkey`, `ON DELETE SET NULL`); `users.email` is unique; `auth_user_id` has a unique partial index for non-NULL values.
- `patients.user_id -> users.user_id` (`ON DELETE SET NULL`) and is unique.
- `doctors.user_id -> users.user_id` (`ON DELETE SET NULL`) and is unique. `doctors.department_id -> departments.department_id` (`ON DELETE SET NULL`).
- `appointments.patient_id -> patients.patient_id`; `doctor_id -> doctors.doctor_id`; `department_id -> departments.department_id` (`ON DELETE SET NULL`). Its status check allows `scheduled`, `confirmed`, `completed`, `cancelled`, and `no_show`.
- `admissions.patient_id -> patients.patient_id`, `doctor_id -> doctors.doctor_id`, and `bed_id -> beds.bed_id`. Its status check allows `admitted`, `discharged`, and `transferred`.
- `discharges.admission_id -> admissions.admission_id` and is unique (at most one discharge per admission).
- `beds.ward_id -> wards.ward_id`; `(ward_id, bed_number)` is unique.
- `medical_records.patient_id -> patients.patient_id`, `doctor_id -> doctors.doctor_id`, and `appointment_id -> appointments.appointment_id` (`ON DELETE SET NULL`).
- `lab_reports.patient_id -> patients.patient_id`, `doctor_id -> doctors.doctor_id` (`ON DELETE SET NULL`), `record_id -> medical_records.record_id` (`ON DELETE SET NULL`), `technician_id -> users.user_id` (`ON DELETE SET NULL`), and `test_id -> lab_tests.test_id`.
- `invoices.patient_id -> patients.patient_id`, `appointment_id -> appointments.appointment_id` (`ON DELETE SET NULL`), and `admission_id -> admissions.admission_id` (`ON DELETE SET NULL`). A check prevents both appointment and admission links from being non-NULL at once.
- `invoice_items.invoice_id -> invoices.invoice_id` (`ON DELETE CASCADE`); `payments.invoice_id -> invoices.invoice_id`.
- `prescriptions.patient_id -> patients.patient_id`, `doctor_id -> doctors.doctor_id`, and `record_id -> medical_records.record_id` (`ON DELETE SET NULL`). `prescription_items.prescription_id -> prescriptions.prescription_id` (`ON DELETE CASCADE`) and `medicine_id -> medicines.medicine_id`.
- `medicine_batches.medicine_id -> medicines.medicine_id`; `stock_movements.batch_id -> medicine_batches.batch_id`; `stock_movements.user_id -> users.user_id` (`ON DELETE SET NULL`).
- `beds.status`, `doctors.experience_years`/`consultation_fee`, medicine/billing quantities and amounts, and other listed checks enforce the reported nonnegative/allowed-value constraints.
- `audit_logs.user_id -> users.user_id` (`ON DELETE SET NULL`).

The export reports no FK that assigns a Department Head to a department. `doctors.department_id` and `appointments.department_id` are the only reported department relationships. Do not infer a Department Head mapping from either one.

### Roles, current policies, and grants

- The only policy returned is permissive `users_select_own_profile`, for `authenticated SELECT`, with `USING (auth.uid() = auth_user_id)`.
- Effective table privileges reported: `anon` has no SELECT/INSERT/UPDATE/DELETE; `authenticated` has SELECT on `users` and CRUD on `patients`, with no CRUD on the other tables; `service_role` has no CRUD on the listed tables.
- The same effective-privilege rows unexpectedly report `TRUNCATE`, `REFERENCES`, and `TRIGGER` as true for `anon`, `authenticated`, and `service_role` on public tables, while the explicit PUBLIC ACL flags are false. This indicates role-specific or inherited grants, not a PUBLIC grant. Treat this as a high-priority overgrant and inspect actual ACL entries/membership before revoking.
- The default-privilege output for `postgres` in `public` reports `MAINTAIN`, `REFERENCES`, `TRIGGER`, and `TRUNCATE` for `anon`, `authenticated`, and `service_role` on future tables/views. These defaults should be removed after confirming the complete default-ACL owners/results.
- Column-privilege output reports no rows.
- `public` and `auth` schema USAGE are true for the API roles; CREATE is false. No `curepulse_private` schema result was supplied.
- The sequence ACL rows show `postgres` as the only grantee with explicit `USAGE` on the listed public sequences. The effective sequence privilege query is missing, so effective privileges need confirmation.
- Default privileges for public sequences show only `postgres` `SELECT`/`UPDATE`/`USAGE`.
- The function output reports `public.handle_new_auth_user`, owned by `postgres`, `SECURITY DEFINER`, return type `trigger`, and `search_path=public`. The function EXECUTE output reports `anon`, `authenticated`, and `service_role` can execute it, with PUBLIC EXECUTE true. Its body and its trigger attachment (especially on `auth.users`) were not supplied.

## Department Head conclusion

The export’s `users_role_check` allows `admin`, `receptionist`, `doctor`, `patient`, `nurse`, `pharmacist`, `lab_technician`, and `billing_staff`; it does **not** allow `department_head` or `laboratory_staff`.

The backend’s canonical roles include `department_head` and `laboratory_staff`, and staff onboarding accepts both. Thus those profile inserts conflict with the live role check and can fail even when performed by a service-role client; constraints still apply to that client. Conversely, `nurse` and `lab_technician` are allowed by the check but are not accepted as canonical backend roles.

No verified Department Head assignment key is present in the FK result. The column export is missing, so the exact user-to-department mapping cannot be determined. Do not add a Department Head RLS predicate or grant based on `doctors.department_id`; doing so would assign department authority to the wrong entity. Until an actual mapping and role constraint are agreed and verified, Department Head access should fail closed.

## Backend-to-database comparison

The backend passes the caller's bearer token to its request-scoped Supabase client. Express role and ownership checks therefore do not protect direct PostgREST calls made with the same user's token.

### Main authorization conflicts

- **Default-deny behavior:** With RLS on all tables and only the users self-read policy, authenticated routes that query other tables are blocked by RLS even where `authenticated` has table ACLs. The reported users/patients ACLs do not make those rows visible absent a matching policy.
- **Missing table ACLs:** The backend reads/writes appointments, admissions, discharges, doctors, departments, beds, medical records, medicines, lab tables, billing tables, and settings. The reported ACLs grant authenticated no CRUD on these tables. The current state therefore cannot support those routes.
- **Registration/service-role:** `authController` inserts/reads/deletes `users` and `patients` through a service-role client. Staff invitation also inserts/deletes `users` through service role. The catalog reports no service-role CRUD, so these operations are not authorized by the reported table ACLs. BYPASSRLS, if present, would not replace table privileges.
- **Patient operations:** Backend patient routes need patient list/detail/create/update and own-profile lookup. `authenticated` has patient CRUD in the reported ACL, but no patient RLS policy exists, so those operations remain RLS-blocked. The existing users policy permits only the row whose `auth_user_id` matches the JWT; it does not permit the linked profile rows queried by several serializers.
- **Receptionist patient reads:** The backend allows receptionist patient list/detail. The original proposal has receptionist patient INSERT/UPDATE but omits SELECT, which conflicts with the GET routes.
- **Doctor assignment scope:** Backend clinical access requires a linked doctor profile plus a matching patient appointment in `scheduled`, `confirmed`, or `completed` status; doctor directory scope uses `scheduled`/`confirmed`. The original SQL proposal’s doctor patient policy accepts any appointment, and its medical-record/lab-report doctor policies check doctor ID without the appointment relationship. Those predicates are broader than backend authorization. The remediation draft’s helper approach better matches the clinical status check, but its schema dependencies and function owner are not live-verified.
- **Appointment operations:** Backend has patient cancellation/update and doctor/receptionist/admin delete routes. The original SQL proposal omits patient UPDATE and doctor/receptionist DELETE policies, so those routes would fail. The remediation draft adds broad patient UPDATE and doctor/receptionist `FOR ALL`; direct PostgREST callers could change fields/statuses beyond the controller’s validated operations.
- **Clinical-field restrictions:** Backend rejects spoofed `patient_id`, `doctor_id`, and other ownership fields. RLS row predicates alone do not enforce which columns may change. The remediation draft’s broad table UPDATE grants do not preserve those field-level checks against direct PostgREST.
- **Billing report:** Billing routes include department revenue. The controller reads payments/invoices and then appointments/admissions/doctors/departments. The remediation draft does not grant Billing reads on appointments/admissions, and the original draft restricts doctor directory reads further. That report can fail or be incomplete under those policies. Do not solve this by granting Billing unrestricted clinical tables; use a department/report-scoped database boundary.
- **Laboratory reports:** Backend returns unfiltered lab reports for `laboratory_staff`; doctor/patient paths have additional relationship filters. The old policy grants lab staff all reports. Restricting this safely requires a verified lab assignment/workflow and corresponding backend filter; do not broaden the policy to compensate.
- **Department Head directory access:** Current department and doctor GET endpoints are authorized for every known role and query unfiltered lists. If a Department Head profile becomes possible, backend could return unrelated departments/doctors. Appointment, reporting, and medical-record routes do not currently authorize this role. Require backend scoping and matching RLS before enabling it.
- **Sequence access:** There are public sequences for generated IDs across the 22 tables. Authenticated insert workflows need `USAGE` on only the exact sequences whose defaults they invoke; service-role registration needs the users/patients sequences if the defaults call `nextval`. The supplied export lacks effective sequence results, but explicit/default ACL results show no app-role sequence grants. The remediation draft has no authenticated sequence grants; the registration draft proposes only users/patients service-role sequence usage. Verify query 11 and defaults before finalizing grants.
- **Provisioning trigger:** `handle_new_auth_user` is a SECURITY DEFINER trigger function with PUBLIC EXECUTE. Inspect its body and trigger attachment. If it creates `public.users` on Auth signup, it may conflict with `authController.register`, which explicitly inserts a users row after `signUp`; consolidate to one profile-provisioning path. Harden the function owner/search path and execution exposure only after verifying trigger semantics.

## Corrected remediation proposal (non-executable)

Do not run the existing RLS proposal or remediation draft as-is. The corrected sequence should be:

1. **Resolve incomplete evidence first:** obtain the actual column/type/default/identity output, effective sequence privilege output, role attributes, and complete default ACL/trigger results. Re-run the two failed queries and label each result by section.
2. **Tighten unnecessary privileges:** remove `TRUNCATE`, `REFERENCES`, and `TRIGGER` from `anon`, `authenticated`, and `service_role` on existing public tables; remove the corresponding `MAINTAIN`/`REFERENCES`/`TRIGGER`/`TRUNCATE` default grants for future public tables. Preserve only operation grants required by verified routes. Confirm the exact ACL grantees first.
3. **Align canonical role values:** decide whether `department_head` and `laboratory_staff` are supported DB roles and whether legacy `nurse`/`lab_technician` values must remain. Then update the role CHECK/normalization as a separately reviewed schema prerequisite; do not silently map legacy roles or remove valid stored roles.
4. **Preserve the users self-profile policy.** Add only validated profile visibility/update predicates and column grants needed for own-profile and linked display queries. Do not expose credential columns or allow self-role/identity changes.
5. **Add table ACLs and RLS together:** grant only route-required operations; add policies for active canonical roles and exact row relationships. Keep anon denied. Avoid blanket `GRANT ALL`, blanket sequence grants, and non-admin `FOR ALL` policies.
6. **Enforce patient ownership and clinical assignment in RLS:** patient rows derive from the authenticated users-to-patients relationship; doctors derive their doctor ID from users-to-doctors and require eligible appointment status for patient/record access. Apply the same predicates to admissions, discharges, and lab reports through verified FKs.
7. **Constrain field writes:** use column-level privileges or narrowly defined database functions/RPCs for patient cancellation and doctor/receptionist updates so direct PostgREST cannot mutate ownership/status fields that Express rejects. Otherwise do not grant direct authenticated writes to those operations.
8. **Billing:** retain patient reads only through own invoices. For Billing department reports, use a constrained report function/view or explicitly scoped joins instead of broad access to appointments/admissions/clinical rows.
9. **Department Head:** grant no department-specific access until an actual mapping is established. Then enforce own-department predicates on department/doctor/appointment/report reads, require explicit verified permission plus assigned-doctor relationship for any medical record access, and exclude hospital-wide billing/admin data. Add matching backend filters; no schedule table/API is currently evidenced.
10. **Provisioning:** limit service-role table and sequence privileges to `users`/`patients` registration and cleanup, then verify registration/invitation against actual FK/trigger behavior. Keep the service key server-only.
11. **Unimplemented tables:** keep authenticated access denied for `audit_logs`, `medicine_batches`, `prescriptions`, `prescription_items`, and `stock_movements` unless a reviewed backend workflow/trigger requires access.
12. **Do not change RLS enable/force flags:** the export reports RLS already enabled and FORCE disabled. Do not disable RLS or add FORCE automatically.

## Required verification before approval

1. Re-run and retain outputs for column definitions (section 2), effective sequence rights (11), role attributes (13), and the failed/missing trigger/view sections. Verify the complete effective ACL source for the surprising TRUNCATE/REFERENCES/TRIGGER privileges.
2. Confirm Department Head mapping from an actual column/FK or explicitly decide that no mapping exists. Confirm the canonical role CHECK values and any stored legacy role values using aggregate counts only.
3. In a disposable Supabase project, test all eight roles through both Express and direct PostgREST using synthetic users. Verify allowed and denied SELECT/INSERT/UPDATE/DELETE, including spoofed owner/doctor/department IDs, appointment status/field changes, medical-record assignment/permission, Billing report scope, and Department Head isolation.
4. Test unauthenticated/anon access, sequence-backed inserts, service-role registration and cleanup, staff invitation, and any Auth signup trigger. Do not expose tokens or use real patient data.
5. Capture effective ACL/RLS state before and after the staging migration; confirm no anon access, no unnecessary truncate/reference/trigger/maintain grants, and no policy broadening.
6. Obtain explicit approval before applying any migration to the target database. No SQL was executed in this review.
