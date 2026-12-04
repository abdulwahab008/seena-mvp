-- Staff import: a row may have no role yet, and the preview learns which CNICs and mobiles are taken.
begin;
select plan(6);

select public.provision_tenant('test-staff-imp-up', 'Staff Import Up', 'owner@staffimpup.test');
select id as tenant_id from public.tenant where slug = 'test-staff-imp-up' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select gen_random_uuid() as owner_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'owner_id', 'owner@staffimpup.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_id', :'tenant_id', 'owner', 'Owner');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select public.register_staff_member(p_campus_id => :'campus_id'::uuid, p_full_name => 'No Role Yet', p_gender => 'female', p_cnic => '35202-3333333-3', p_mobile => '0300-1112223', p_role => null) as r1 \gset
select throws_ok(
  format($$ select public.register_staff_member(p_campus_id => %L, p_full_name => 'X', p_gender => 'male', p_cnic => '35202-4444444-4', p_role => null, p_email => 'x@staffimpup.test') $$, :'campus_id'),
  '22023', 'ROLE_NOT_SET', 'an invitation needs a role');
select is(
  public.staff_import_conflicts(array['35202-3333333-3', '35202-5555555-5', '3520233333333'], array['+92 300 1112223', '0300-9999999']),
  '{"cnics": ["35202-3333333-3", "3520233333333"], "mobiles": ["+92 300 1112223"]}'::jsonb,
  'the CNICs and mobiles already on staff are named, however they are written');
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select throws_ok($$ select public.staff_import_conflicts(array['35202-3333333-3'], '{}') $$, '42501', null, 'a teacher cannot look CNICs up');
reset role;

select is((select login_role from public.staff where id = (:'r1'::jsonb ->> 'staff_id')::uuid), null, 'a row with no role is registered with the role not set');
select is((select count(*)::int from public.tenant_invitation where tenant_id = :'tenant_id' and email = 'x@staffimpup.test'), 0, 'and nobody is invited without a role');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text, true);
select public.register_staff_member(p_campus_id => :'campus_id'::uuid, p_full_name => 'Has Role', p_gender => 'male', p_cnic => '35202-6666666-6', p_role => 'accountant') as r2 \gset
reset role;
select is((select login_role::text from public.staff where id = (:'r2'::jsonb ->> 'staff_id')::uuid), 'accountant', 'a role given is still recorded');

select * from finish();
rollback;
