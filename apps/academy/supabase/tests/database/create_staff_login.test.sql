-- A staff member gets a username login straight from their record, with the role and campus on it.
begin;
select plan(7);

select public.provision_tenant('test-staff-auto-co', 'Staff Auto Co', 'owner@staffauto.test');
select id as tenant_id from public.tenant where slug = 'test-staff-auto-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select gen_random_uuid() as owner_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'owner_id', 'owner@staffauto.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_id', :'tenant_id', 'owner', 'Owner');
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name, login_role)
values (:'tenant_id', :'campus_id', 'A1', '35202-6666661-6', 'male', 'Abdul Wahab', 'accountant') returning id as staff_id \gset
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name)
values (:'tenant_id', :'campus_id', 'A2', '35202-6666662-6', 'female', 'No Role') returning id as norole_id \gset

select gen_random_uuid() as uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'uid', 'abdul001@test-staff-auto-co.users.seena.local', 'x', now(), 'authenticated', 'authenticated');
select gen_random_uuid() as uid2 \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'uid2', 'norole002@test-staff-auto-co.users.seena.local', 'x', now(), 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select throws_ok(format($$ select public.create_staff_login(%L, %L, 'abdul001') $$, :'staff_id', :'uid'), '42501', null, 'a teacher cannot give logins');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select throws_ok(format($$ select public.create_staff_login(%L, %L, 'norole002') $$, :'norole_id', :'uid2'), '22023', 'ROLE_NOT_SET', 'a record with no role cannot be given a login');
select throws_ok(format($$ select public.create_staff_login(%L, %L, 'someoneelse') $$, :'staff_id', :'uid'), '42501', 'ACCOUNT_NOT_LINKABLE', 'the username must match the login''s address');
select lives_ok(format($$ select public.create_staff_login(%L, %L, 'abdul001') $$, :'staff_id', :'uid'), 'the owner gives a username login');
reset role;

select is((select user_id from public.staff where id = :'staff_id'), :'uid'::uuid, 'the record is linked to the login');
select is((select app_role::text || ' ' || username::text from public.app_user where user_id = :'uid'), 'accountant abdul001', 'with the record''s role and the username');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select throws_ok(format($$ select public.create_staff_login(%L, %L, 'norole002') $$, :'staff_id', :'uid2'), '23505', 'STAFF_ALREADY_HAS_LOGIN', 'a record with a login cannot get a second one');

select * from finish();
rollback;
