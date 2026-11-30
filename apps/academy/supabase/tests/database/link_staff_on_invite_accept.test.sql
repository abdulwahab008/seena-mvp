begin;
select plan(3);

select public.provision_tenant('test-link-staff-co', 'Link Staff Co', 'owner@linkstaff.test');
select id as tenant_id from public.tenant where slug = 'test-link-staff-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset

select gen_random_uuid() as owner_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'owner_id', 'owner@linkstaff.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_id', :'tenant_id', 'owner', 'Owner');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select (public.register_staff_member(
  p_campus_id => :'campus_id'::uuid, p_full_name => 'Linked Teacher', p_gender => 'female', p_id_document_type => 'cnic',
  p_cnic => '12345-1234567-2', p_passport_no => null, p_full_name_ur => null, p_contract_type => 'permanent',
  p_dob => '1990-01-01', p_doj => current_date, p_mobile => '03001234567', p_alt_mobile => null, p_address => null,
  p_emergency_contact => null, p_role => 'class_teacher', p_email => 'linked@linkstaff.test', p_department_id => null
) ->> 'staff_id')::uuid as staff_id \gset
-- Re-sending the invitation keeps the link to the staff record.
select public.invite_user('linked@linkstaff.test', 'class_teacher', array[:'campus_id'::uuid]);
reset role;

select is((select staff_id from public.tenant_invitation where email = 'linked@linkstaff.test' and accepted_at is null), :'staff_id'::uuid,
  'the re-sent invitation still names the staff record');
select token as tok from public.tenant_invitation where email = 'linked@linkstaff.test' and accepted_at is null \gset

select gen_random_uuid() as uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'uid', 'linked@linkstaff.test', 'x', now(), 'authenticated', 'authenticated');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid', 'role', 'authenticated')::text, true);
select lives_ok(format('select public.accept_invitation(%L)', :'tok'), 'the teacher accepts the invitation');
reset role;
select is((select user_id from public.staff where id = :'staff_id'::uuid), :'uid'::uuid, 'their staff record is linked to the new login');

select * from finish();
rollback;
