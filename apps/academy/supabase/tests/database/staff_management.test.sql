-- Editing a staff member, changing their role and username, and deleting a record added by mistake.
begin;
select plan(14);

select public.provision_tenant('test-staff-manage', 'Staff Manage Co', 'owner@staffmanage.test');
select id as tenant_id from public.tenant where slug = 'test-staff-manage' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' limit 1 \gset
select gen_random_uuid() as owner_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values (:'owner_id', 'owner@staffmanage.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_id', :'tenant_id', 'owner', 'Owner');
insert into public.department (tenant_id, code, name_en) values (:'tenant_id', 'ADM', 'Administration') returning id as dept_id \gset

-- Bilal has a username login; Sana has no login; Hina has attendance on record.
select gen_random_uuid() as bilal_uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values (:'bilal_uid', 'bilal@test-staff-manage.users.seena.local', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name, username) values (:'bilal_uid', :'tenant_id', 'accountant', 'Bilal', 'bilal');
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'bilal_uid', :'tenant_id', :'campus_id');
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name, user_id, login_role)
values (:'tenant_id', :'campus_id', 'M1', '35202-9000001-1', 'male', 'Bilal Ahmed', :'bilal_uid', 'accountant') returning id as bilal \gset
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name)
values (:'tenant_id', :'campus_id', 'M2', '35202-9000002-2', 'female', 'Sana') returning id as sana \gset
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name)
values (:'tenant_id', :'campus_id', 'M3', '35202-9000003-3', 'female', 'Hina') returning id as hina \gset
insert into public.staff_attendance (tenant_id, campus_id, staff_id, att_date, status)
values (:'tenant_id', :'campus_id', :'hina', current_date, 'present');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select throws_ok(format($$ select public.update_staff_details(%L, 'X', null, 'female', null, null, 'permanent', null, null, null, null, null, null) $$, :'sana'), '42501', null, 'a teacher cannot edit a colleague');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select lives_ok(format($$ select public.update_staff_details(%L, 'Sana Malik', 'ثنا', 'female', '1990-05-01', '2024-04-01', 'visiting', null, %L, '0300-1112223', null, 'Main Road', null) $$, :'sana', :'dept_id'), 'the owner edits the details');
select throws_ok(format($$ select public.update_staff_details(%L, ' ', null, 'female', null, null, 'permanent', null, null, null, null, null, null) $$, :'sana'), '22023', 'NAME_REQUIRED', 'a name is needed');
select lives_ok(format($$ select public.set_staff_role(%L, 'class_teacher') $$, :'sana'), 'a role is set for someone with no login');
select lives_ok(format($$ select public.set_staff_role(%L, 'receptionist') $$, :'bilal'), 'and changed for someone who signs in');
select throws_ok(format($$ select public.set_staff_username(%L, 'bilal.ahmed') $$, :'sana'), 'P0002', 'NO_LOGIN', 'someone with no login has no username to change');
select is(public.set_staff_username(:'bilal'::uuid, 'Bilal.Ahmed') ->> 'email', 'bilal.ahmed@test-staff-manage.users.seena.local', 'a new username gives the new sign-in address');
select throws_ok(format($$ select public.delete_staff_added_by_mistake(%L) $$, :'hina'), '23503', 'STAFF_HAS_RECORDS', 'someone with attendance cannot be deleted, only marked as leaving');
select is(public.delete_staff_added_by_mistake(:'bilal'::uuid) ->> 'user_id', :'bilal_uid', 'a record with nothing on it is deleted, and its login is handed back for removal');
reset role;

select is((select full_name || '|' || contract_type || '|' || department_id::text from public.staff where id = :'sana'), 'Sana Malik|visiting|' || :'dept_id', 'the details are saved');
select is((select mobile from public.staff_private_contact where staff_id = :'sana'), '0300-1112223', 'with the mobile');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select public.update_staff_details(:'hina'::uuid, 'Hina', null, 'female', null, null, 'permanent', null, null, null, null, null, null, true);
reset role;
select is((select also_teaches from public.staff where id = :'hina'), true, 'someone in a non-teaching role can be marked as also teaching');
select is((select count(*)::int from public.staff where id = :'bilal'), 0, 'the mistaken record is gone');
select is((select count(*)::int from public.app_user where user_id = :'bilal_uid'), 0, 'and its login with it');

select * from finish();
rollback;
