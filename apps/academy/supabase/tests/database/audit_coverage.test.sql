-- pgTAP tests for audit step 2.26, part 2 (DB-11): access-control and configuration tables are
-- audited, platform-wide tables have their own log, and identity numbers, bank account numbers
-- and secrets are kept out of the audit log.
begin;
select plan(38);

select public.provision_tenant('test-coverage-co', 'Coverage Co', 'owner@coverageco.test');
select id as tenant_id from public.tenant where slug = 'test-coverage-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select public.provision_tenant('test-coverage-other', 'Other Coverage Co', 'owner@othercoverage.test');
select id as other_tenant from public.tenant where slug = 'test-coverage-other' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as principal_uid \gset
select gen_random_uuid() as teacher_uid \gset
select gen_random_uuid() as platform_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@coverageco.test', 'authenticated', 'authenticated', 'x'),
  (:'principal_uid', 'p@coverageco.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher_uid', 't@coverageco.test', 'authenticated', 'authenticated', 'x'),
  (:'platform_uid', 'platform@coverage.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Coverage Owner'),
  (:'principal_uid', :'tenant_id', 'principal', 'Coverage Principal'),
  (:'teacher_uid', :'tenant_id', 'subject_teacher', 'Coverage Teacher');

-- ── every table on the list has its trigger ───────────────────────────────
create temp table expected_audit (table_name text primary key, via text);
insert into expected_audit values
  ('user_campus', null), ('role_permission', 'role'), ('staff_campus', 'staff'), ('teach_scope_override', null),
  ('student_portal_account', null), ('transport_gps_credential', null), ('tenant_feature_override', null), ('tenant_subscription', null),
  ('tenant_setting', null), ('tenant_theme', null), ('tenant_comm_policy', null), ('campus_setting', 'campus'),
  ('campus_portal_policy', null), ('campus_class_level', null), ('campus_bank_account', 'campus'), ('holiday_calendar', null),
  ('department', null), ('designation', null), ('retention_policy', null), ('purge_hold', null),
  ('fee_policy', null), ('fee_settlement_policy', null), ('gateway_settlement_policy', null), ('late_fee_rule', null),
  ('fee_reminder_rule', null), ('fee_head_priority', null), ('fee_structure_line', 'fee_structure'), ('no_dues_policy', null),
  ('sibling_discount_scheme_rank', null), ('challan_template', null), ('payment_gateway_config', null), ('gl_setting', null),
  ('gl_account', null), ('inv_setting', null), ('asset_setting', null), ('house_setting', null),
  ('homework_notification_policy', null), ('comm_trigger_rule', null), ('comm_quiet_hours_override', null), ('message_template', null),
  ('board_profile', null), ('board_group_rule', null), ('leave_approval_chain', null), ('leave_ledger', null),
  ('staff_contract_pay', 'staff_contract');

select is(
  (select coalesce(string_agg(e.table_name, ', ' order by e.table_name), '')
     from expected_audit e
    where not exists (
      select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
       where t.tgrelid = ('public.' || e.table_name)::regclass and not t.tgisinternal and p.proname = 'tg_audit_row'
         and t.tgtype & 28 = 28                                                      -- insert, update and delete
         and coalesce(nullif(encode(t.tgargs, 'escape'), ''), '') = coalesce(e.via || E'\\000', ''))),
  '', 'DB-11: all 45 access-control and configuration tables are audited, each with the right parent');

-- A table added later with a tenant_id and no audit trigger shows up here: decide whether it is
-- configuration (audit it) or a log, counter, queue or computed figure (add it to the test's
-- known list). This is the count on the day of the change, so the list cannot grow unnoticed.
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and not exists (select 1 from pg_inherits i where i.inhrelid = c.oid)
      and not exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgrelid = c.oid and p.proname in ('tg_audit_row', 'tg_platform_audit_row'))),
  -- 226 since step 3.30: tenant_inactive_period is a log of when a school was suspended; the
  -- change of status itself is written to the audit log by platform_set_tenant_status.
  -- 227 with tenant_export_exclusion: a fixed list, the same for every school, written by
  -- migrations only (like tenant_export_source beside it).
  -- 226 since step 3.33: staff_grievance is audited (its text is kept out of the log).
  -- 229 since step 3.37 (HR-16): tenant_export_file_source and tenant_export_bucket_exclusion are
  -- fixed lists written by migrations only, like tenant_export_source; data_export_file_part is
  -- the record of the archive parts an export wrote, computed by the export itself.
  229, 'the number of tables without an audit trigger is the known one (see the comment above this test)');

-- ── a table with a tenant_id ──────────────────────────────────────────────
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'teacher_uid', :'tenant_id', :'campus_id');
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'user_campus' and action = 'insert' and row_id = :'teacher_uid' and campus_id = :'campus_id'), 1,
  'giving a user a campus is in the audit log');
delete from public.user_campus where user_id = :'teacher_uid' and campus_id = :'campus_id';
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'user_campus' and action = 'delete' and row_id = :'teacher_uid'), 1,
  'and so is taking it away');

insert into public.tenant_feature_override (tenant_id, feature_code, enabled) select :'tenant_id', code, false from public.feature_flag order by code limit 1;
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'tenant_feature_override' and action = 'insert'), 1,
  'switching a module off for a school is in the audit log');

-- ── tables without a tenant_id find their school through a parent ─────────
insert into public.campus_setting (campus_id, key, value) values (:'campus_id', 'audit_probe', '"on"'::jsonb);
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and campus_id = :'campus_id' and table_name = 'campus_setting' and after ->> 'key' = 'audit_probe'), 1,
  'a campus setting is audited under its campus''s school');
select is((select count(*)::int from public.audit_log where tenant_id = :'other_tenant' and table_name = 'campus_setting' and after ->> 'key' = 'audit_probe'), 0,
  'and not under another school');
select is(app.fn_audit_tenant_via('campus', jsonb_build_object('campus_id', :'campus_id')), :'tenant_id'::uuid, 'the parent lookup finds the school of a campus');
select is(app.fn_audit_tenant_via('campus', jsonb_build_object('campus_id', gen_random_uuid())), null, 'and nothing for a parent that is gone (a cascade)');
select throws_ok($$ select app.fn_audit_tenant_via('nonsense', '{}'::jsonb) $$, '22023', null, 'an unknown parent name is an error, not a silent skip');

-- ── roles: a school's own role and a built-in role ────────────────────────
insert into public.role (tenant_id, code, name) values (:'tenant_id', 'audit_probe_role', 'Audit probe role') returning id as custom_role \gset
select code as some_permission from public.permission order by code limit 1 \gset
select count(*) as platform_before from public.platform_audit_log \gset
insert into public.role_permission (role_id, permission_code) values (:'custom_role', :'some_permission');
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'role_permission' and after ->> 'role_id' = :'custom_role' and after ->> 'permission_code' = :'some_permission'), 1,
  'a permission given to a school''s own role is in that school''s audit log');
select is((select count(*) from public.platform_audit_log), :'platform_before'::bigint, 'and not in the platform log');

select rp.role_id as system_role, rp.permission_code as system_permission
  from public.role_permission rp join public.role r on r.id = rp.role_id where r.tenant_id is null order by 1, 2 limit 1 \gset
select count(*) as school_before from public.audit_log where table_name = 'role_permission' \gset
delete from public.role_permission where role_id = :'system_role' and permission_code = :'system_permission';
select is((select count(*)::int from public.platform_audit_log where table_name = 'role_permission' and action = 'delete' and before ->> 'permission_code' = :'system_permission'), 1,
  'a permission taken from a built-in role is in the platform log');
select is((select count(*) from public.audit_log where table_name = 'role_permission'), :'school_before'::bigint, 'and in no school''s log');

-- ── the platform log ──────────────────────────────────────────────────────
insert into public.platform_admin (user_id) values (:'platform_uid');
select is((select count(*)::int from public.platform_audit_log where table_name = 'platform_admin' and action = 'insert' and after ->> 'user_id' = :'platform_uid'), 1,
  'making someone a platform admin is recorded');
select is((select db_role from public.platform_audit_log where table_name = 'platform_admin' and after ->> 'user_id' = :'platform_uid'), session_user::text,
  'with the database role it came in as');
select throws_ok($$ update public.platform_audit_log set after = '{}'::jsonb $$, '42501', 'PLATFORM_AUDIT_LOG_IS_APPEND_ONLY', 'the platform log cannot be changed');
select throws_ok($$ delete from public.platform_audit_log $$, '42501', 'PLATFORM_AUDIT_LOG_IS_APPEND_ONLY', 'or emptied');
select is(has_table_privilege('anon', 'public.platform_audit_log', 'select'), false, 'a visitor cannot read it');
select is(has_table_privilege('authenticated', 'public.platform_audit_log', 'insert'), false, 'a signed-in user cannot write to it');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.platform_audit_log), 0, 'a school owner reads nothing from the platform log');
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'platform_uid')::text, true);
select ok((select count(*) from public.platform_audit_log) >= 2, 'the platform team reads it');
reset role;

-- ── redaction ─────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.fn_find_or_create_guardian(p_name_en => 'Redaction Parent', p_cnic => '35202-7654321-9', p_phone_e164 => '+923005557788') as guardian_id
\gset
reset role;
select set_config('request.jwt.claims', '', true);
select is((select after ->> 'cnic' from public.audit_log where tenant_id = :'tenant_id' and table_name = 'guardian' and action = 'insert' and row_id = :'guardian_id'), '[redacted]',
  'a guardian''s CNIC is not copied into the audit log');
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and (before::text like '%7654321%' or after::text like '%7654321%')), 0,
  'in no form (the digits-only copy is redacted too)');
select is((select after ->> 'name_en' from public.audit_log where tenant_id = :'tenant_id' and table_name = 'guardian' and action = 'insert' and row_id = :'guardian_id'), 'Redaction Parent',
  'the rest of the row is recorded as before');

update public.guardian set cnic = null where id = :'guardian_id';
select is((select (before ->> 'cnic') || ' -> ' || coalesce(after ->> 'cnic', 'empty') from public.audit_log where tenant_id = :'tenant_id' and table_name = 'guardian' and action = 'update' and row_id = :'guardian_id' order by occurred_at desc limit 1),
  '[redacted] -> empty', 'clearing a redacted value shows as "had a value, now empty", never the value');
select ok((select 'cnic' = any(changed_columns) from public.audit_log where tenant_id = :'tenant_id' and table_name = 'guardian' and action = 'update' and row_id = :'guardian_id' order by occurred_at desc limit 1),
  'and the change itself is still listed');

insert into public.campus_bank_account (campus_id, bank_name, title, account_no, iban)
values (:'campus_id', 'Probe Bank', 'Coverage Co Fees', '0011223344556677', 'PK36SCBL0000001123456702');
select is((select (after ->> 'account_no') || '/' || (after ->> 'iban') || '/' || (after ->> 'bank_name') from public.audit_log where tenant_id = :'tenant_id' and table_name = 'campus_bank_account' and action = 'insert'),
  '[redacted]/[redacted]/Probe Bank', 'a school bank account is audited with its number and IBAN redacted');

select is(
  (select coalesce(string_agg(x.t || '.' || x.c, ', ' order by 1), '')
     from (values ('student', 'b_form_no'), ('student', 'bform_digits'), ('admission_document', 'b_form_no'), ('admission_enquiry', 'parent_cnic'),
                  ('family_group', 'father_cnic'), ('guardian', 'cnic'), ('guardian', 'cnic_digits'), ('hostel_gate_pass', 'collector_cnic'),
                  ('staff', 'cnic'), ('staff', 'passport_no'), ('transport_crew', 'cnic'),
                  ('employee_bank_detail', 'account_number'), ('employee_bank_detail', 'iban'), ('staff_bank_account', 'account_no'),
                  ('campus_bank_account', 'account_no'), ('campus_bank_account', 'iban'),
                  ('student_portal_account', 'initial_password'), ('transport_gps_credential', 'secret_hash'),
                  ('biometric_device', 'api_key_hash'), ('guardian_invite', 'token_hash'), ('certificate_issue', 'verify_token')) x(t, c)
    where not exists (select 1 from public.audit_redacted_column r where r.table_name = x.t and r.column_name = x.c)
       or not exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = x.t and k.column_name = x.c)),
  '', 'every identity number, bank account number and secret on the list is redacted, and each names a real column');

-- An audited table that gains a column with one of these names must be looked at: redact it, or
-- add it to the exceptions below with the reason.
select is(
  (select coalesce(string_agg(c.table_name || '.' || c.column_name, ', ' order by 1), '')
     from information_schema.columns c
    where c.table_schema = 'public'
      and c.column_name ~* '(cnic|b_form|bform|iban|account_no|account_number|passport|password|secret_hash|api_key|token)'
      and exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                   where t.tgrelid = ('public.' || c.table_name)::regclass and p.proname = 'tg_audit_row')
      and not exists (select 1 from public.audit_redacted_column r where r.table_name = c.table_name and r.column_name = c.column_name)
      and (c.table_name, c.column_name) not in (
        ('staff', 'cnic_expires_on'),                      -- a date, not the number
        ('student', 'bform_override_reason'),              -- the reason text, not the number
        ('student_portal_account', 'must_change_password'),-- a yes/no
        ('challan_template', 'bank_account_no'),           -- printed on every challan the school hands out
        ('fee_payment', 'bank_account_id'),                -- a reference to the account row
        ('bank_statement_import', 'bank_account_id'),      -- a reference to the account row
        ('comm_provider_credential', 'credential_vault_ref'), -- the name of a vault entry, not its content
        ('payment_gateway_config', 'secret_ref')           -- the name of a vault entry, not its content
      )),
  '', 'no audited table has an identity, bank or secret column that is neither redacted nor a listed exception');

-- ── pay on a contract is for the owner ────────────────────────────────────
select is((select count(*)::int from public.audit_owner_only_table where table_name = 'staff_contract_pay'), 1, 'contract pay is on the owner-only list');
insert into public.audit_log (tenant_id, action, table_name, after) values (:'tenant_id', 'update', 'staff_contract_pay', '{"gross_salary": 9000000}'::jsonb);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'principal_uid', 'tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.audit_log where table_name = 'staff_contract_pay'), 0, 'a principal does not read contract pay in the audit log');
select ok((select count(*) from public.audit_log where table_name = 'campus_setting') >= 1, 'but still reads the settings changes');
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.audit_log where table_name = 'staff_contract_pay'), 1, 'the owner does');
select is((select count(*)::int from public.audit_log where tenant_id = :'other_tenant'), 0, 'and nobody reads another school''s log');
reset role;

-- ── the new rows are part of the chain like any other ─────────────────────
select ok(app.seal_audit_chain(:'tenant_id'::uuid) > 0, 'the new audit rows are linked into the chain');
select is((select status::text from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'ok', 'and the chain checks clean');
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and chain_seq is null), 0, 'with nothing left waiting');

select * from finish();
rollback;
