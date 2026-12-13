-- pgTAP tests for 20270122070000_audit_no_school_is_not_the_system.sql (audit finding SEC-16).
--
-- A signed-in session with no school (a self-registered account, a temporary password, a second
-- sign-in step still to do, a suspended school) must not be read as "the system, every school".
begin;
select plan(26);

select public.provision_tenant('test-noschool-a', 'No School A', 'owner@noschool-a.test');
select public.provision_tenant('test-noschool-b', 'No School B', 'owner@noschool-b.test');
select id as tenant_a from public.tenant where slug = 'test-noschool-a' \gset
select id as tenant_b from public.tenant where slug = 'test-noschool-b' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' \gset
select id as campus_b from public.campus where tenant_id = :'tenant_b' \gset

select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as owner_b \gset
select gen_random_uuid() as stranger \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
select u, u::text || '@noschool.test', 'x', now(), 'authenticated', 'authenticated'
  from unnest(array[:'owner_a', :'owner_b', :'stranger']::uuid[]) u;
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'tenant_a', 'owner', 'Owner A'),
  (:'owner_b', :'tenant_b', 'owner', 'Owner B');

select json_build_object('tenant_id', :'tenant_a', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text as owner_a_claims \gset
select json_build_object('tenant_id', :'tenant_b', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_b'), 'sub', :'owner_b')::text as owner_b_claims \gset
-- A signed-in account that belongs to no school (self-registered).
select json_build_object('sub', :'stranger', 'role', 'authenticated')::text as stranger_claims \gset
-- A member of school A still on a temporary password.
select json_build_object('tenant_id', :'tenant_a', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a',
                         'app_metadata', json_build_object('must_change_password', true))::text as temp_password_claims \gset

-- One soft-deleted student in each school, deleted long ago: what purge_soft_deleted_records removes.
set local role authenticated;
select set_config('request.jwt.claims', :'owner_a_claims', true);
select public.create_student(:'campus_a'::uuid, 'Old Student A', '2015-03-01'::date, 'male') as student_a \gset
select public.soft_delete('student', :'student_a'::uuid);
select set_config('request.jwt.claims', :'owner_b_claims', true);
select public.create_student(:'campus_b'::uuid, 'Old Student B', '2015-03-01'::date, 'female') as student_b \gset
select public.soft_delete('student', :'student_b'::uuid);
reset role;
update public.student set deleted_at = now() - interval '200 days' where id in (:'student_a', :'student_b');

-- ══ Who gets which answer ════════════════════════════════════════════════════════════════════════
-- The service key and a signed-out caller cannot run app.auth_tenant_id() themselves; the functions
-- they may run (security definer, like this one) call it for them.
create function public.test_school_seen_by_caller() returns uuid language sql stable security definer set search_path = ''
  as $$ select app.auth_tenant_id() $$;
grant execute on function public.test_school_seen_by_caller() to anon, service_role;

select set_config('request.jwt.claims', '', true);
select is(app.auth_tenant_id(), null, 'the database itself (pg_cron, the SQL editor) has no school: every school is in scope');

set local role service_role;
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
select is(public.test_school_seen_by_caller(), null, 'the service key has no school either');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', :'stranger_claims', true);
select is(app.auth_tenant_id(), app.no_school_id(), 'a signed-in account with no school gets the id that matches no school');
select is(app.auth_role(), 'none', 'and no role');
select is(public.resolved_features(), '{}'::jsonb, 'and no modules');

select set_config('request.jwt.claims', :'temp_password_claims', true);
select is(app.auth_tenant_id(), app.no_school_id(), 'a temporary password gets the same answer');

select set_config('request.jwt.claims', :'owner_a_claims', true);
select is(app.auth_tenant_id(), :'tenant_a'::uuid, 'a member of a school still gets their school');
reset role;

set local role anon;
select set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
select is(public.test_school_seen_by_caller(), '00000000-0000-0000-0000-000000000000'::uuid, 'a signed-out caller gets the id that matches no school');
reset role;

select throws_ok(
  $$insert into public.tenant (id, slug, name) values ('00000000-0000-0000-0000-000000000000', 'zz-no-school', 'No school')$$,
  '23514', null,
  'no school can ever have that id'
);

-- ══ The five sweeps refuse a signed-in account with no school ═══════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'stranger_claims', true);
select throws_ok($$select public.purge_soft_deleted_records(0)$$, '42501', 'FORBIDDEN',
  'SEC-16: an account with no school cannot purge deleted students in every school');
select throws_ok($$select public.purge_import_staging(0)$$, '42501', 'FORBIDDEN',
  'SEC-16: nor staged imports');
select throws_ok($$select public.purge_timetable_exports(0)$$, '42501', 'FORBIDDEN',
  'SEC-16: nor timetable export files');
select throws_ok($$select public.sweep_attendance_locks()$$, '42501', 'FORBIDDEN',
  'SEC-16: nor lock attendance');
select throws_ok($$select public.fn_relock_expired_unlocks()$$, '42501', 'FORBIDDEN',
  'SEC-16: nor re-lock marks');

select set_config('request.jwt.claims', :'temp_password_claims', true);
select throws_ok($$select public.purge_soft_deleted_records(0)$$, '42501', 'FORBIDDEN',
  'SEC-16: an owner still on a temporary password cannot purge either');
select throws_ok($$select public.sweep_attendance_locks()$$, '42501', 'FORBIDDEN',
  'SEC-16: nor lock attendance');
reset role;

select is((select count(*)::int from public.student where id in (:'student_a', :'student_b')), 2,
  'SEC-16: both schools'' deleted students are still there');

-- ══ "If there is a school, check it" now checks ═════════════════════════════════════════════════
-- These skipped their check when there was no school (about 45 functions are written that way).
set local role authenticated;
select set_config('request.jwt.claims', :'stranger_claims', true);
select throws_ok($$select public.fn_recompute_stale_positions(gen_random_uuid())$$, '42501', 'FORBIDDEN',
  'SEC-16: an account with no school cannot recompute class positions');
select throws_ok($$select public.fn_recompute_stale_annual_results(gen_random_uuid())$$, '42501', 'FORBIDDEN',
  'SEC-16: nor annual results');
select is((select count(*)::int from public.student), 0, 'SEC-16: and reads no students');
reset role;

-- ══ Members of a school, and the scheduled jobs, work as before ═════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'owner_a_claims', true);
select is((public.purge_soft_deleted_records(91) ->> 'students_purged')::int, 1, 'the owner of school A can purge');
reset role;
select is((select count(*)::int from public.student where id = :'student_a'), 0, 'school A''s deleted student is gone');
select is((select count(*)::int from public.student where id = :'student_b'), 1, 'school B''s is not: an owner reaches their own school only');

set local role authenticated;
select set_config('request.jwt.claims', :'owner_b_claims', true);
select ok(public.sweep_attendance_locks() >= 0, 'the owner of school B can lock attendance');
reset role;

select set_config('request.jwt.claims', '', true);
select is((public.purge_soft_deleted_records(91) ->> 'students_purged')::int >= 1, true,
  'the nightly job (no role, no school) still covers every school');
select is((select count(*)::int from public.student where id = :'student_b'), 0, 'and removes school B''s deleted student');

select * from finish();
rollback;
