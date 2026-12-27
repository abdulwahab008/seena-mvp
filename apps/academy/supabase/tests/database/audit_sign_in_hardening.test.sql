-- pgTAP tests for audit step 2.24 (ACADEMY_AUDIT.md: SEC-11, AUTH-06).
--
-- SEC-11: the lockout ledger is kept by the sign-in service's own hooks, so wrong passwords sent
--         straight to it count. AUTH-06: a session that should have a second step and has not taken
--         it carries two_step_pending, and the database answers it as it would a stranger.
begin;
select plan(54);

-- ── fixtures, as the database owner ──────────────────────────────────────────
select public.provision_tenant('test-audit24-a', 'Sign In A', 'owner@audit24-a.test');
select id as tenant_a from public.tenant where slug = 'test-audit24-a' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' limit 1 \gset

select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as principal_a \gset
select gen_random_uuid() as accountant_a \gset
select gen_random_uuid() as teacher_a \gset
select gen_random_uuid() as platform_user \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_a', 'Head@Audit24-A.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'principal_a', 'principal@audit24-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'accountant_a', 'accounts@audit24-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'teacher_a', 'teacher@audit24-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'platform_user', 'platform@audit24.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'tenant_a', 'owner', 'Head A'),
  (:'principal_a', :'tenant_a', 'principal', 'Principal A'),
  (:'accountant_a', :'tenant_a', 'accountant', 'Accounts A'),
  (:'teacher_a', :'tenant_a', 'class_teacher', 'Teacher A');
insert into public.user_campus (user_id, tenant_id, campus_id) values
  (:'principal_a', :'tenant_a', :'campus_a'),
  (:'accountant_a', :'tenant_a', :'campus_a'),
  (:'teacher_a', :'tenant_a', :'campus_a');
insert into public.platform_admin (user_id) values (:'platform_user');

-- ═════════════════════════════════════════════════════════════════════════════
-- SEC-11: wrong passwords count wherever they are sent
-- ═════════════════════════════════════════════════════════════════════════════

select is(
  public.hook_password_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', false)) ->> 'decision',
  'continue', 'a first wrong password is let through to the usual "did not match" answer');
select is(
  (select count(*)::int from public.login_attempt where identifier = 'head@audit24-a.test' and not succeeded and source = 'auth'),
  1, 'and is written in the ledger under the account''s email, lower case, marked as counted by the sign-in service');

-- The app's own form reports the same attempt a moment later: it must not count twice.
select public.register_login_attempt('head@audit24-a.test', false);
select is(
  (select count(*)::int from public.login_attempt where identifier = 'head@audit24-a.test'),
  1, 'the app''s copy of an attempt the sign-in service has just counted is dropped');

-- nine more, straight to the sign-in service
select public.hook_password_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', false))
  from generate_series(1, 9);
select is(public.is_login_locked('head@audit24-a.test'), true, 'ten wrong passwords lock the account');

select is(
  public.hook_password_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', true)) ->> 'decision',
  'reject', 'while it is locked, the right password is refused');
select is(
  public.hook_password_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', false)),
  public.hook_password_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', true)),
  'a locked account answers a right and a wrong password the same way');
select is(
  (public.hook_password_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', true)) ->> 'should_logout_user')::boolean,
  false, 'the refusal does not sign the person out of sessions they already have');
select is(
  (select count(*)::int from public.login_attempt where identifier = 'head@audit24-a.test'),
  10, 'nothing more is written while the account is locked');

-- the lock ends by itself
update public.login_attempt set created_at = now() - interval '16 minutes' where identifier = 'head@audit24-a.test';
select is(public.is_login_locked('head@audit24-a.test'), false, 'the lock ends 15 minutes after the failures');
select is(
  public.hook_password_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', true)) ->> 'decision',
  'continue', 'the right password works again');
select is(
  (select count(*)::int from public.login_attempt where identifier = 'head@audit24-a.test' and succeeded and source = 'auth'),
  1, 'and the success is written, which clears the count');

-- without the hook (a plan that does not offer it), the app's form still keeps the ledger itself
select public.register_login_attempt('principal@audit24-a.test', false);
select is(
  (select count(*)::int from public.login_attempt where identifier = 'principal@audit24-a.test' and source = 'app'),
  1, 'with no hook row to defer to, the app''s form writes the attempt itself');

select is(
  public.hook_password_verification_attempt(jsonb_build_object('user_id', gen_random_uuid(), 'valid', false)) ->> 'decision',
  'continue', 'an account that does not exist is left to the usual answer');
select is(
  public.hook_password_verification_attempt('{}'::jsonb) ->> 'decision',
  'continue', 'a malformed call never stops a sign-in');

-- the second step has the same rule, under its own key
select is(
  public.hook_mfa_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'factor_id', gen_random_uuid(), 'valid', false)) ->> 'decision',
  'continue', 'a first wrong code is let through');
select public.hook_mfa_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', false)) from generate_series(1, 9);
select is(public.is_login_locked('two-step:' || :'owner_a'), true, 'ten wrong codes lock the second step for that account');
select is(
  (public.hook_mfa_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', true)) #>> '{error,http_code}')::int,
  429, 'while it is locked, the right code is refused as "too many attempts"');
select ok(
  not (public.hook_mfa_verification_attempt(jsonb_build_object('user_id', :'owner_a', 'valid', true)) ? 'decision'),
  'and not with "reject", which would also sign the person out everywhere');
select is(public.is_login_locked('head@audit24-a.test'), false, 'a locked second step does not lock the password');
delete from public.login_attempt where identifier = 'two-step:' || :'owner_a';

-- nobody but the sign-in service may call the hooks
select ok(not has_function_privilege('authenticated', 'public.hook_password_verification_attempt(jsonb)', 'execute')
      and not has_function_privilege('anon', 'public.hook_password_verification_attempt(jsonb)', 'execute')
      and not has_function_privilege('authenticated', 'public.hook_mfa_verification_attempt(jsonb)', 'execute')
      and not has_function_privilege('anon', 'public.hook_mfa_verification_attempt(jsonb)', 'execute'),
  'a signed-in person cannot call the hooks to lock someone else out or clear their own count');
select ok(has_function_privilege('supabase_auth_admin', 'public.hook_password_verification_attempt(jsonb)', 'execute')
      and has_function_privilege('supabase_auth_admin', 'public.hook_mfa_verification_attempt(jsonb)', 'execute'),
  'the sign-in service can');
select ok(not has_function_privilege('authenticated', 'public.register_login_attempt(text, boolean)', 'execute'),
  'and nobody signed in can write the ledger directly');

-- ═════════════════════════════════════════════════════════════════════════════
-- AUTH-06: the token says when a second step is still owed
-- ═════════════════════════════════════════════════════════════════════════════

select ok(
  not (public.custom_access_token_hook(jsonb_build_object('user_id', :'owner_a', 'claims', jsonb_build_object('aal', 'aal1'))) -> 'claims' ? 'two_step_pending'),
  'someone with no authenticator, in a school that does not require one, signs in as before');
select is(
  public.custom_access_token_hook(jsonb_build_object('user_id', :'owner_a', 'claims', jsonb_build_object('aal', 'aal1'))) #>> '{claims,app_role}',
  'owner', 'and the token still carries their role');

insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values (gen_random_uuid(), :'owner_a', 'Authenticator app', 'totp', 'verified', now(), now(), 'not-a-real-secret');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values (gen_random_uuid(), :'teacher_a', 'Abandoned set-up', 'totp', 'unverified', now(), now(), 'not-a-real-secret');

select is(
  public.custom_access_token_hook(jsonb_build_object('user_id', :'owner_a', 'claims', jsonb_build_object('aal', 'aal1'))) #>> '{claims,two_step_pending}',
  'true', 'with an authenticator set up, a password alone gives a token marked "second step owed"');
select ok(
  not (public.custom_access_token_hook(jsonb_build_object('user_id', :'owner_a', 'claims', jsonb_build_object('aal', 'aal2'))) -> 'claims' ? 'two_step_pending'),
  'once the code has been accepted the mark is gone');
select ok(
  not (public.custom_access_token_hook(jsonb_build_object('user_id', :'teacher_a', 'claims', jsonb_build_object('aal', 'aal1'))) -> 'claims' ? 'two_step_pending'),
  'a set-up that was started and never finished changes nothing');
select is(
  public.custom_access_token_hook(jsonb_build_object('user_id', :'owner_a', 'claims', '{}'::jsonb)) #>> '{claims,two_step_pending}',
  'true', 'a token with no level at all counts as first step only');

-- the school's rule
select ok(
  not (public.custom_access_token_hook(jsonb_build_object('user_id', :'accountant_a', 'claims', jsonb_build_object('aal', 'aal1'))) -> 'claims' ? 'two_step_pending'),
  'before the school requires it, an accountant without an authenticator signs in as before');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'principal', 'sub', :'principal_a')::text, true);
select throws_ok($$ select public.set_two_step_required(true) $$, '42501', null, 'a principal cannot change the school''s sign-in rule');
select throws_ok($$ insert into public.tenant_setting (tenant_id, key, value) select tenant_id, 'security.two_step_required', 'false'::jsonb from public.app_user limit 1 $$,
  '42501', null, 'nor write the setting directly');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'sub', :'owner_a')::text, true);
select is(public.my_two_step_required(), false, 'the owner is told it is not required yet');
select is(public.set_two_step_required(true), true, 'the owner requires two-step sign-in for the school');
select is(public.my_two_step_required(), true, 'and is told it is now required of them');
select is(
  (select enabled from public.list_two_step_status() where user_id = :'owner_a'), true,
  'the people who manage accounts see who has it on');
select is(
  (select enabled from public.list_two_step_status() where user_id = :'accountant_a'), false,
  'and who has not');


-- resetting it for someone who lost their phone
select is(public.note_two_step_reset(:'accountant_a'), 'staff', 'the owner may reset an accountant''s two-step sign-in');
select throws_ok(format('select public.note_two_step_reset(%L)', :'owner_a'), '42501', null, 'but not their own');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'principal', 'sub', :'principal_a')::text, true);
select throws_ok(format('select public.note_two_step_reset(%L)', :'owner_a'), '42501', null,
  'a principal cannot reset the owner''s: only someone ranked above an account may');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'class_teacher', 'sub', :'teacher_a')::text, true);
select throws_ok($$ select * from public.list_two_step_status() $$, '42501', null, 'a teacher does not see who has two-step sign-in on');
select is(public.my_two_step_required(), false, 'the school''s rule does not cover a teacher');
select throws_ok(format('select public.note_two_step_reset(%L)', :'accountant_a'), '42501', null, 'and cannot reset anyone''s');

reset role;
select set_config('request.jwt.claims', '', true);
select is(
  (select count(*)::int from public.audit_log
    where tenant_id = :'tenant_a' and table_name = 'app_user' and row_id = :'accountant_a'
      and after ->> 'two_step_reset' = 'true' and actor_user_id = :'owner_a'),
  1, 'the reset is written in the audit trail, with who did it');
select is(
  (select after ->> 'security.two_step_required' from public.audit_log
    where tenant_id = :'tenant_a' and table_name = 'tenant_setting' and after ? 'security.two_step_required'
      and actor_user_id = :'owner_a'),
  'true', 'and so is the change to the school''s rule');
select is(
  public.custom_access_token_hook(jsonb_build_object('user_id', :'accountant_a', 'claims', jsonb_build_object('aal', 'aal1'))) #>> '{claims,two_step_pending}',
  'true', 'once the school requires it, an accountant without an authenticator is marked too, and must set one up');
select ok(
  not (public.custom_access_token_hook(jsonb_build_object('user_id', :'teacher_a', 'claims', jsonb_build_object('aal', 'aal1'))) -> 'claims' ? 'two_step_pending'),
  'a teacher is not');

-- the platform's rule
select ok(
  not (public.custom_access_token_hook(jsonb_build_object('user_id', :'platform_user', 'claims', jsonb_build_object('aal', 'aal1'))) -> 'claims' ? 'two_step_pending'),
  'a platform admin is not marked until the platform requires it');
select public.set_platform_two_step(true);
select is(
  public.custom_access_token_hook(jsonb_build_object('user_id', :'platform_user', 'claims', jsonb_build_object('aal', 'aal1'))) #>> '{claims,two_step_pending}',
  'true', 'once it does, a platform admin''s password alone gives a marked token');
select public.set_platform_two_step(false);

-- ── what a marked session can reach ──────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'sub', :'owner_a', 'aal', 'aal1', 'two_step_pending', true)::text, true);
select ok(app.auth_tenant_id() = app.no_school_id() and app.auth_role() = 'none',
  'a session that owes its second step belongs to no school and has no role');
select is((select count(*)::int from public.campus), 0, 'so it reads nothing');
select throws_ok($$ select public.set_two_step_required(false) $$, '42501', null, 'and cannot switch the rule off to let itself in');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'platform_user', 'aal', 'aal1')::text, true);
select is(public.is_platform_admin(), true, 'a platform admin with a finished sign-in has platform powers');
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'platform_user',
  'aal', 'aal1', 'two_step_pending', true)::text, true);
select is(public.is_platform_admin(), false, 'a platform admin one step in has none');
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'platform_user',
  'app_metadata', json_build_object('must_change_password', true))::text, true);
select is(public.is_platform_admin(), false, 'nor does one still on a temporary password');

select * from finish();
rollback;
