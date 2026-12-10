-- pgTAP tests for audit step 2.23 (ACADEMY_AUDIT.md: AUTH-14, AUTH-09, AUTH-07, AUTH-05, SEC-15).
--
-- Two kinds of test. The first half performs each thing the audit found and expects a refusal, then
-- checks the people who should be able to do it still can. The second half is a guard over the whole
-- database: it fails when a later migration gives the anonymous role a table, lets it run a privileged
-- function, or adds a privileged function with no check on who is calling.
--
-- When the guard fails on a function you have just written:
--   * it should not be callable signed out  -> revoke execute ... from public, anon
--   * it is meant for signed-out visitors   -> add it to both lists below, with the reason
--   * it has no check because none is needed -> add it to the "reviewed" list below, with the reason
begin;
select plan(76);

-- ── fixtures, as the database owner ──────────────────────────────────────────
select public.provision_tenant('test-audit23-a', 'Audit Guard A', 'owner@audit23-a.test');
select public.provision_tenant('test-audit23-b', 'Audit Guard B', 'owner@audit23-b.test');
select id as tenant_a from public.tenant where slug = 'test-audit23-a' \gset
select id as tenant_b from public.tenant where slug = 'test-audit23-b' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' limit 1 \gset

select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as super_a \gset
select gen_random_uuid() as principal_a \gset
select gen_random_uuid() as hr_a \gset
select gen_random_uuid() as parent_a \gset
select gen_random_uuid() as student_user \gset
select gen_random_uuid() as platform_user \gset
select gen_random_uuid() as guardian_a \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_a', 'head@audit23-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'super_a', 'super@audit23-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'principal_a', 'principal@audit23-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'hr_a', 'hr@audit23-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'parent_a', 'parent@audit23-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'student_user', 'student@audit23-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'platform_user', 'platform@audit23.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'tenant_a', 'owner', 'Head A'),
  (:'super_a', :'tenant_a', 'super_admin', 'School Super Admin'),
  (:'principal_a', :'tenant_a', 'principal', 'Principal A'),
  (:'hr_a', :'tenant_a', 'hr_manager', 'HR A'),
  (:'parent_a', :'tenant_a', 'parent', 'Parent A');
insert into public.user_campus (user_id, tenant_id, campus_id) values
  (:'principal_a', :'tenant_a', :'campus_a'),
  (:'hr_a', :'tenant_a', :'campus_a');
insert into public.platform_admin (user_id) values (:'platform_user');
insert into public.tenant_subscription (tenant_id, plan_code) values (:'tenant_a', 'basic');
insert into public.guardian (id, tenant_id, auth_user_id, name_en, phone_e164)
values (:'guardian_a', :'tenant_a', :'parent_a', 'Parent A', '+923005552301');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_a', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
select public.create_student(:'campus_a'::uuid, 'Guard Child', '2012-01-01'::date, 'male') as student_a \gset
select set_config('request.jwt.claims', '', true);
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing, portal_access)
values (:'tenant_a', :'student_a', :'guardian_a', 'father', true, true, true);
insert into public.student_portal_account (tenant_id, campus_id, student_id, user_id, must_change_password)
values (:'tenant_a', :'campus_a', :'student_a', :'student_user', true);

insert into public.staff (tenant_id, campus_id, employee_code, full_name, gender, id_document_type, cnic, doj, employment_status)
values (:'tenant_a', :'campus_a', 'SG-001', 'No Login Yet', 'female', 'cnic', '35202-2300001-1', '2026-01-01', 'active')
returning id as staff_a \gset
-- a note left before this fix: "Owner" on a record with no login
insert into public.staff (tenant_id, campus_id, employee_code, full_name, gender, id_document_type, cnic, doj, employment_status, login_role)
values (:'tenant_a', :'campus_a', 'SG-002', 'Noted As Owner', 'male', 'cnic', '35202-2300002-2', '2026-01-01', 'active', 'owner')
returning id as staff_noted \gset

-- ═════════════════════════════════════════════════════════════════════════════
-- AUTH-14: a school's Super Admin does not run the platform
-- ═════════════════════════════════════════════════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'super_admin', 'sub', :'super_a')::text, true);
select throws_ok(format($$ select public.set_tenant_plan(%L, 'premium') $$, :'tenant_b'), '42501', null,
  'AUTH-14: a school super admin cannot change another school''s plan');
select throws_ok(format($$ select public.set_tenant_plan(%L, 'premium') $$, :'tenant_a'), '42501', null,
  'AUTH-14: nor their own school''s plan');
select throws_ok(format($$ select public.set_tenant_feature(%L, 'module.expenses', false) $$, :'tenant_b'), '42501', null,
  'AUTH-14: nor switch a module off for another school');
select throws_ok(format($$ select public.set_tenant_feature(%L, 'module.transport', true) $$, :'tenant_a'), '42501', null,
  'AUTH-14: nor switch a module on for their own');
select is((select count(*)::int from public.tenant_subscription where tenant_id = :'tenant_b'), 0,
  'AUTH-14: another school''s plan is not readable');
select is(public.resolved_features(:'tenant_b'::uuid), '{}'::jsonb,
  'AUTH-14: nor its list of modules');
select ok((public.resolved_features()) ? 'module.expenses',
  'AUTH-14: a school still reads its own modules');
select ok((select count(*) from public.tenant_subscription where tenant_id = :'tenant_a') >= 1,
  'AUTH-14: and its own plan');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'sub', :'owner_a')::text, true);
select throws_ok(format($$ select public.set_tenant_feature(%L, 'module.transport', true) $$, :'tenant_a'), '42501', null,
  'AUTH-14: an owner cannot give their own school a module');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'platform_user')::text, true);
select lives_ok(format($$ select public.set_tenant_plan(%L, 'premium') $$, :'tenant_b'),
  'AUTH-14: the platform team changes a school''s plan');
select lives_ok(format($$ select public.set_tenant_feature(%L, 'module.expenses', false) $$, :'tenant_b'),
  'AUTH-14: and switches a module off');
select is(public.resolved_features(:'tenant_b'::uuid) ->> 'module.expenses', 'false',
  'AUTH-14: the platform team reads the result');
select is((select plan_code from public.tenant_subscription where tenant_id = :'tenant_b' and valid_to is null), 'premium',
  'AUTH-14: and the school''s plan');
select throws_ok(format($$ select public.set_tenant_plan(%L, 'premium') $$, gen_random_uuid()), '23503', 'TENANT_NOT_FOUND',
  'AUTH-14: a plan for a school that does not exist is refused by name');
reset role;

-- ═════════════════════════════════════════════════════════════════════════════
-- AUTH-09: the role noted on a staff record
-- ═════════════════════════════════════════════════════════════════════════════
select is(app.fn_can_preset_login_role('hr_manager', 'owner'), false, 'AUTH-09: HR cannot note Owner');
select is(app.fn_can_preset_login_role('hr_manager', 'super_admin'), false, 'AUTH-09: nor Super Admin');
select is(app.fn_can_preset_login_role('hr_manager', 'principal'), false, 'AUTH-09: nor Principal');
select is(app.fn_can_preset_login_role('hr_manager', 'accountant'), true, 'AUTH-09: HR can note an ordinary role');
select is(app.fn_can_preset_login_role('hr_manager', null), true, 'AUTH-09: and leave the role not set');
select is(app.fn_can_preset_login_role('principal', 'owner'), false, 'AUTH-09: a principal cannot note Owner');
select is(app.fn_can_preset_login_role('owner', 'owner'), true, 'AUTH-09: an owner can');
select is(app.fn_can_preset_login_role('owner', 'super_admin'), false, 'AUTH-09: but not Super Admin');
select is(app.fn_can_preset_login_role('owner', 'parent'), false, 'AUTH-09: a parent is never a staff role');

select is((select login_role from public.staff where id = :'staff_noted'), 'owner'::public.app_role,
  'AUTH-09: (the fixture carries a note of Owner written directly)');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'hr_manager', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'hr_a')::text, true);
select throws_ok(format($$ select public.set_staff_login_role(%L, 'owner') $$, :'staff_a'), '42501', null,
  'AUTH-09: HR cannot note Owner on a staff record');
select throws_ok(format($$ select public.set_staff_role(%L, 'owner') $$, :'staff_a'), '42501', null,
  'AUTH-09: nor through the role change on the staff screen');
select throws_ok(format($$ select public.set_staff_login_role(%L, 'principal') $$, :'staff_a'), '42501', null,
  'AUTH-09: nor Principal');
select throws_ok(format($$ select public.register_staff_member(p_campus_id => %L::uuid, p_full_name => 'Sneaky Owner',
  p_gender => 'male', p_cnic => '35202-2300003-3', p_role => 'owner') $$, :'campus_a'), '42501', null,
  'AUTH-09: nor while registering someone new');
select lives_ok(format($$ select public.set_staff_login_role(%L, 'accountant') $$, :'staff_a'),
  'AUTH-09: HR notes an ordinary role');
select lives_ok(format($$ select public.register_staff_member(p_campus_id => %L::uuid, p_full_name => 'New Teacher',
  p_gender => 'female', p_cnic => '35202-2300004-4', p_role => 'subject_teacher') $$, :'campus_a'),
  'AUTH-09: and registers a teacher');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
select lives_ok(format($$ select public.set_staff_login_role(%L, 'principal') $$, :'staff_a'),
  'AUTH-09: an owner notes Principal');
select throws_ok(format($$ select public.set_staff_login_role(%L, 'super_admin') $$, :'staff_a'), '42501', null,
  'AUTH-09: an owner cannot note Super Admin');
reset role;
select is((select login_role from public.staff where id = :'staff_a'), 'principal'::public.app_role,
  'AUTH-09: the allowed note was saved and the refused one was not');

-- ═════════════════════════════════════════════════════════════════════════════
-- AUTH-07: a temporary password opens nothing
-- ═════════════════════════════════════════════════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a',
  'app_metadata', json_build_object('must_change_password', true))::text, true);
select is(app.auth_tenant_id(), null, 'AUTH-07: with a temporary password the session has no school');
select is(app.auth_role(), 'none', 'AUTH-07: and no role');
select is((select count(*)::int from public.campus), 0, 'AUTH-07: so it reads nothing');
select is((select count(*)::int from public.student), 0, 'AUTH-07: no students either');
select throws_ok(format($$ select public.create_student(%L::uuid, 'Should Not Exist', '2013-01-01'::date, 'female') $$, :'campus_a'),
  null, null, 'AUTH-07: and writes nothing');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a',
  'app_metadata', json_build_object('must_change_password', false))::text, true);
select is(app.auth_tenant_id(), :'tenant_a'::uuid, 'AUTH-07: once the password is changed the school is back');
select is(app.auth_role(), 'owner', 'AUTH-07: and the role');
select ok((select count(*) from public.campus) >= 1, 'AUTH-07: and the data');

-- a parent
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'parent', 'sub', :'parent_a', 'app_metadata', json_build_object('must_change_password', true))::text, true);
select is(app.auth_guardian_student_ids(), '{}'::uuid[], 'AUTH-07: a parent on a temporary password has no children to read');
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'parent', 'sub', :'parent_a')::text, true);
select is(app.auth_guardian_student_ids(), array[:'student_a'::uuid], 'AUTH-07: and has them back afterwards');

-- a student (the flag is on the portal account)
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'student', 'sub', :'student_user')::text, true);
select is(public.my_student_id(), null, 'AUTH-07: a student on the first password is nobody yet');
reset role;
update public.student_portal_account set must_change_password = false where user_id = :'student_user';
set local role authenticated;
select is(public.my_student_id(), :'student_a'::uuid, 'AUTH-07: and is the student once it is changed');
reset role;
select set_config('request.jwt.claims', '', true);

-- ═════════════════════════════════════════════════════════════════════════════
-- AUTH-05: receipts and replies come from the provider
-- ═════════════════════════════════════════════════════════════════════════════
select public.set_test_tools(false);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
select throws_ok(format($$ select public.apply_receipt(%L::uuid, 'delivered') $$, gen_random_uuid()), '42501', 'TEST_TOOLS_OFF',
  'AUTH-05: on a real server a signed-in user cannot mark a message delivered');
select throws_ok($$ select public.apply_receipt('test', '{"provider_ref":"x","status":"delivered"}'::jsonb) $$, '42501', 'TEST_TOOLS_OFF',
  'AUTH-05: nor post a provider receipt');
select throws_ok(format($$ select public.process_wa_inbound_message(%L::uuid, '+923005552301', 'hello') $$, :'tenant_a'), '42501', 'TEST_TOOLS_OFF',
  'AUTH-05: nor invent a WhatsApp reply from a parent');
select throws_ok(format($$ select public.sync_wa_template_status(%L::uuid, 'APPROVED') $$, gen_random_uuid()), '42501', 'TEST_TOOLS_OFF',
  'AUTH-05: nor approve a WhatsApp template');
select throws_ok(format($$ insert into public.inbound_sms (tenant_id, from_phone, to_mask, body) values (%L, '+923005552301', 'SEENA', 'STOP') $$, :'tenant_a'),
  '42501', null, 'AUTH-05: nor write a STOP a parent never sent');
select throws_ok($$ select public.set_test_tools(true) $$, '42501', null,
  'AUTH-05: and cannot turn the simulators on');
select is(public.test_tools_enabled(), false, 'AUTH-05: the screens can ask whether the simulators are on');
reset role;

-- the provider (the service key, no school session) is not affected by the switch
set local role service_role;
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
select lives_ok(format($$ select public.process_wa_inbound_message(%L::uuid, '+923005552301', 'hello from the provider') $$, :'tenant_a'),
  'AUTH-05: the provider''s inbound message is accepted with the simulators off');
select lives_ok(format($$ insert into public.inbound_sms (tenant_id, from_phone, to_mask, body) values (%L, '+923005552399', 'SEENA', 'hello') $$, :'tenant_a'),
  'AUTH-05: and the provider''s inbound SMS');
reset role;
select set_config('request.jwt.claims', '', true);

-- a test server
select public.set_test_tools(true);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
select lives_ok(format($$ select public.process_wa_inbound_message(%L::uuid, '+923005552301', 'simulated') $$, :'tenant_a'),
  'AUTH-05: on a test server the simulator works');
select lives_ok(format($$ insert into public.inbound_sms (tenant_id, from_phone, to_mask, body) values (%L, '+923005552398', 'SEENA', 'hello') $$, :'tenant_a'),
  'AUTH-05: and so does the simulated SMS reply');
select throws_ok(format($$ select public.process_wa_inbound_message(%L::uuid, '+923005552301', 'other school') $$, :'tenant_b'), '42501', 'FORBIDDEN',
  'AUTH-05: still only for the caller''s own school');
reset role;
select set_config('request.jwt.claims', '', true);
select public.set_test_tools(false);

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('apply_receipt', 'process_wa_inbound_message', 'sync_wa_template_status')
      and p.prosrc like '%app.assert_provider_or_test_tools()%'),
  4, 'AUTH-05: all four entry points still start with the check');

-- ═════════════════════════════════════════════════════════════════════════════
-- SEC-15: what a signed-out caller holds
-- ═════════════════════════════════════════════════════════════════════════════
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert')
        or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete')
        or has_table_privilege('anon', c.oid, 'truncate') or has_table_privilege('anon', c.oid, 'references')
        or has_table_privilege('anon', c.oid, 'trigger'))),
  0, 'SEC-15: the anonymous role holds no grant on any table or view');
select is(
  (select count(*)::int from information_schema.column_privileges where grantee = 'anon' and table_schema = 'public'),
  0, 'SEC-15: nor on any single column');
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'S'
      and (has_sequence_privilege('anon', c.oid, 'usage') or has_sequence_privilege('anon', c.oid, 'select')
        or has_sequence_privilege('anon', c.oid, 'update'))),
  0, 'SEC-15: nor on any sequence');
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'SEC-15: every table has row security switched on');
select is(
  (select count(*)::int from pg_policies where schemaname = 'public' and (roles && array['public', 'anon']::name[])),
  0, 'SEC-15: no policy is written for everyone or for the anonymous role');

-- The functions a signed-out visitor may run. Each is its own gate: a token only its holder knows,
-- or a rate limit.
select set_eq(
  $$ select p.proname::text
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_language l on l.oid = p.prolang
      where n.nspname = 'public' and l.lanname in ('sql', 'plpgsql')
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
        and has_function_privilege('anon', p.oid, 'execute') $$,
  array[
    'fn_public_school_info',          -- the public admissions form: a school's name and classes, by its code
    'submit_public_enquiry',          -- the public admissions form: rate limited by phone and address
    'get_invitation_preview',         -- accepting a staff invitation: needs the invitation's token
    'get_guardian_invite_preview',    -- activating a parent account: needs the invitation's token
    'request_claim_manual_review',    -- activating a parent account: needs the invitation's token
    'is_login_locked',                -- signing in: yes or no
    'is_otp_locked',                  -- signing in by phone: yes or no
    'issue_otp',                      -- signing in by phone: rate limited
    'classify_password_reset_token',  -- resetting a password: needs the token's hash
    'submit_school_registration',     -- asking to join: rate limited by phone
    'health_ping',                    -- the uptime check
    'normalize_pk_phone',             -- the phone-number format: text in, text out
    'verify_certificate'              -- checking a certificate: needs its token, answers with the masked name
  ],
  'SEC-15: the anonymous role can run exactly the functions written for signed-out visitors');

-- A new table starts closed to signed-out callers. (Created here the way a migration creates one.)
-- A new function does not: Postgres lets everyone run a function until its migration revokes that,
-- which is what the list above and the guard at the end of this file are for.
create table public.zz_guard_probe (id uuid primary key default gen_random_uuid());
select ok(not has_table_privilege('anon', 'public.zz_guard_probe', 'select'),
  'SEC-15: a table created from now on is not granted to the anonymous role');
select ok(has_table_privilege('authenticated', 'public.zz_guard_probe', 'select'),
  'SEC-15: a signed-in user still gets it (row security decides the rows)');
drop table public.zz_guard_probe;

-- Lookups that used to answer for any school's id.
select ok(not has_function_privilege('authenticated', 'public.check_request_quota(uuid, interval)', 'execute'),
  'SEC-15: the request count of any user is not offered through the API');

select code as open_purpose from public.consent_purpose where not requires_explicit_grant order by code limit 1 \gset
select is(public.has_consent(:'student_a'::uuid, :'open_purpose'), true,
  'SEC-15: (a purpose that needs no explicit yes is allowed for a child nobody has asked about)');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
select is(public.has_consent(:'student_a'::uuid, :'open_purpose'), true,
  'SEC-15: a school reads the consent of its own child');
select lives_ok(format($$ select public.fn_required_approver_role(%L::uuid, 100::bigint, null::uuid) $$, :'campus_a'),
  'SEC-15: and who approves a payment at its own campus');
select throws_ok(format($$ select public.is_quiet_now(%L::uuid) $$, :'tenant_b'), '42501', null,
  'SEC-15: another school''s quiet hours are not answered');
select lives_ok(format($$ select public.is_quiet_now(%L::uuid) $$, :'tenant_a'),
  'SEC-15: a school''s own are');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_b',
  'app_role', 'owner', 'sub', gen_random_uuid())::text, true);
select is(public.has_consent(:'student_a'::uuid, :'open_purpose'), false,
  'SEC-15: another school gets "no" for this school''s child');
select throws_ok(format($$ select public.fn_required_approver_role(%L::uuid, 100::bigint, null::uuid) $$, :'campus_a'), '42501', null,
  'SEC-15: and no answer about this school''s approval limits');
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok(format($$ select public.is_quiet_now(%L::uuid) $$, :'tenant_b'),
  'SEC-15: the scheduled sender, which has no school, still asks for any');

-- ═════════════════════════════════════════════════════════════════════════════
-- The guard: every privileged function a signed-in user can run checks who is calling
-- ═════════════════════════════════════════════════════════════════════════════
-- A function "checks" when it reads the caller's school, role or user id, or calls a function that
-- does (followed through as many steps as it takes). That is a tripwire, not a proof: it cannot tell
-- whether the check is the right one, only that a function with none at all has appeared.
create temp table zz_fn as
select p.oid, n.nspname, p.proname, p.prosecdef, p.prorettype::regtype::text as ret,
       regexp_replace(p.prosrc, '--[^\n]*', '', 'g') as src,
       has_function_privilege('authenticated', p.oid, 'execute') as signed_in
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'app') and p.prokind = 'f'
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
create temp table zz_checked (name text primary key);
insert into zz_checked
select distinct nspname || '.' || proname from zz_fn
 where src ~* '(auth_tenant_id|auth_role|auth\.uid|auth_campus_ids|is_platform_admin|auth\.jwt|app\.jwt|auth_impersonation)';
do $$
declare
  n int;
begin
  loop
    insert into zz_checked
    select distinct f.nspname || '.' || f.proname from zz_fn f
     where not exists (select 1 from zz_checked c where c.name = f.nspname || '.' || f.proname)
       and exists (select 1 from zz_checked c where position(c.name || '(' in f.src) > 0)
    on conflict do nothing;
    get diagnostics n = row_count;
    exit when n = 0;
  end loop;
end $$;

select set_eq(
  $$ select f.proname from zz_fn f
      where f.nspname = 'public' and f.prosecdef and f.signed_in
        and f.ret not in ('trigger', 'event_trigger')
        and not exists (select 1 from zz_checked c where c.name = 'public.' || f.proname) $$,
  array[
    -- for signed-out visitors (the list above): the token or the rate limit is the check
    'fn_public_school_info', 'submit_public_enquiry', 'get_invitation_preview', 'get_guardian_invite_preview',
    'request_claim_manual_review', 'is_login_locked', 'is_otp_locked', 'issue_otp',
    'classify_password_reset_token', 'submit_school_registration', 'verify_certificate',
    -- arithmetic and the national tax table: the same answer for every caller
    'amount_in_words', 'fn_annual_tax_paisa', 'fn_monthly_withholding_paisa',
    -- yes or no about a teacher and a subject named by their ids; the timetable builder calls it
    -- thousands of times in one run, so it is left without a per-call lookup
    'can_teach',
    -- whether this server runs with the test simulators on
    'test_tools_enabled'
  ]::name[],
  'GUARD: every privileged function a signed-in user can run checks who is calling, or is on the reviewed list');

select * from finish();
rollback;
