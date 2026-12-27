-- A staff member registered without an email gets a login later from their record, linked on accept.
begin;
select plan(8);

select public.provision_tenant('test-staff-login-co', 'Staff Login Co', 'owner@stafflogin.test');
select id as tenant_id from public.tenant where slug = 'test-staff-login-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select gen_random_uuid() as owner_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'owner_id', 'owner@stafflogin.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_id', :'tenant_id', 'owner', 'Owner');
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name)
values (:'tenant_id', :'campus_id', 'L1', '35202-6666666-6', 'female', 'Ayesha Khan') returning id as staff_id \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select public.invite_staff_login(:'staff_id'::uuid, 'ayesha@stafflogin.test', 'subject_teacher') as invite_id \gset
reset role;
select is((select staff_id from public.tenant_invitation where id = :'invite_id'), :'staff_id'::uuid, 'the invitation names the staff record');
select is((select login_role::text from public.staff where id = :'staff_id'), 'subject_teacher', 'and the record remembers the role it was sent with');
select is((select campus_ids from public.tenant_invitation where id = :'invite_id'), array[:'campus_id'::uuid], 'and gives the staff member''s campus');
select token as tok from public.tenant_invitation where id = :'invite_id' \gset

select gen_random_uuid() as uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'uid', 'ayesha@stafflogin.test', 'x', now(), 'authenticated', 'authenticated');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid', 'role', 'authenticated')::text, true);
select public.accept_invitation(:'tok');
reset role;
select is((select user_id from public.staff where id = :'staff_id'::uuid), :'uid'::uuid, 'accepting links the login to the staff record');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select throws_ok(format($$ select public.invite_staff_login(%L, 'other@stafflogin.test', 'subject_teacher') $$, :'staff_id'), '23505', 'STAFF_ALREADY_HAS_LOGIN', 'a staff member with a login cannot be invited again');
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'uid')::text, true);
select throws_ok(format($$ select public.invite_staff_login(%L, 'x@stafflogin.test', 'owner') $$, :'staff_id'), '42501', null, 'a teacher cannot invite anyone');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select (public.register_staff_member(p_campus_id => :'campus_id'::uuid, p_full_name => 'Bilal Accounts', p_gender => 'male', p_cnic => '35202-7777777-7', p_role => 'accountant') ->> 'staff_id')::uuid as acc_id \gset
reset role;
select is((select login_role::text from public.staff where id = :'acc_id'), 'accountant', 'registering someone records their role, even without an email');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select public.set_staff_login_role(:'acc_id'::uuid, 'librarian');
reset role;
select is((select login_role::text from public.staff where id = :'acc_id'), 'librarian', 'and the role can be changed before they have a login');

select * from finish();
rollback;
