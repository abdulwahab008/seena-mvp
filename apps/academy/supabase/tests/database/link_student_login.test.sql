-- pgTAP: link_student_login() gives one student a login, in any class, and only to leadership of that school.
begin;
select plan(8);

select public.provision_tenant('test-lsl-a', 'Link Login A', 'owner@lsl-a.test');
select public.provision_tenant('test-lsl-b', 'Link Login B', 'owner@lsl-b.test');
select id as tenant_a from public.tenant where slug = 'test-lsl-a' \gset
select id as tenant_b from public.tenant where slug = 'test-lsl-b' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' \gset
select id as session_a from public.academic_session where tenant_id = :'tenant_a' \gset
select id as nur_a from public.class_level where tenant_id = :'tenant_a' order by ordinal limit 1 \gset
select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as owner_b \gset
select gen_random_uuid() as login_1 \gset
select gen_random_uuid() as login_2 \gset
select gen_random_uuid() as stranger \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_a', 'owner@lsl-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'owner_b', 'owner@lsl-b.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'stranger', 'stranger@lsl-a.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a'::uuid, :'tenant_a'::uuid, 'owner', 'Owner A'),
  (:'owner_b'::uuid, :'tenant_b'::uuid, 'owner', 'Owner B');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_a', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
set local role authenticated;
select public.create_section(:'campus_a'::uuid, :'session_a'::uuid, :'nur_a'::uuid, 'A', 40) as sec \gset
select public.create_student(:'campus_a'::uuid, 'Little One', '2022-01-01'::date, 'male') as st_1 \gset
select public.enrol_student(:'sec'::uuid, :'st_1'::uuid) as en_1 \gset
select public.create_student(:'campus_a'::uuid, 'No Class', '2022-01-01'::date, 'male') as st_2 \gset
reset role;
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'login_1', 'student.' || :'st_1' || '@student.seena.local', 'x', now(), 'authenticated', 'authenticated'),
  (:'login_2', 'student.' || :'st_2' || '@student.seena.local', 'x', now(), 'authenticated', 'authenticated');

select ok(not has_function_privilege('anon', 'public.link_student_login(uuid, uuid)', 'execute'), 'anon cannot run it');

set local role authenticated;
select throws_like(format('select public.link_student_login(%L, %L)', :'st_1', :'stranger'), '%ACCOUNT_NOT_LINKABLE%', 'another person''s account is refused');
select throws_like(format('select public.link_student_login(%L, %L)', :'st_2', :'login_2'), '%NOT_ENROLLED%', 'a student without a class is refused');
select lives_ok(format('select public.link_student_login(%L, %L)', :'st_1', :'login_1'), 'a student in the youngest class gets a login');
select throws_like(format('select public.link_student_login(%L, %L)', :'st_1', :'login_1'), '%LOGIN_EXISTS%', 'a second login is refused');
reset role;
select is((select must_change_password from public.student_portal_account where student_id = :'st_1'::uuid), true, 'the student must choose their own password');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_a', 'app_role', 'admissions_officer',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
set local role authenticated;
select throws_like(format('select public.link_student_login(%L, %L)', :'st_1', :'login_1'), '%FORBIDDEN%', 'an admissions officer is refused');
reset role;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_b', 'app_role', 'owner',
  'campus_ids', json_build_array(), 'sub', :'owner_b')::text, true);
set local role authenticated;
select throws_like(format('select public.link_student_login(%L, %L)', :'st_1', :'login_1'), '%FORBIDDEN%', 'another school is refused');

select * from finish();
rollback;
