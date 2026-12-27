-- A branch can let a class go home earlier than the school-wide setting, and stop teaching a class.
begin;
select plan(6);

select public.provision_tenant('test-campus-class', 'Branch Co', 'owner@campusclass.test') as tenant_id \gset
select id as main_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as c2 from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
insert into public.campus (tenant_id, code, name) values (:'tenant_id', 'BR', 'Branch') returning id as branch_id \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as p_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@campusclass.test', 'x', 'authenticated', 'authenticated'), (:'p_uid', 'p@campusclass.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'p_uid', :'tenant_id', 'principal', 'Main Principal');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'main_id', :'branch_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_last_period(:'c1'::uuid, 6::smallint);
select public.set_campus_class_level(:'branch_id'::uuid, :'c1'::uuid, 4::smallint, true);
select is(app.fn_class_last_period(:'branch_id'::uuid, :'c1'::uuid)::int, 4, 'the branch sends Class 1 home after period 4');
select is(app.fn_class_last_period(:'main_id'::uuid, :'c1'::uuid)::int, 6, 'the main campus keeps the school-wide period 6');
select public.set_campus_class_level(:'branch_id'::uuid, :'c1'::uuid, null, true);
select is(app.fn_class_last_period(:'branch_id'::uuid, :'c1'::uuid), null, 'a branch can keep a full day');

select public.create_section(:'main_id'::uuid, :'session_id'::uuid, :'c2'::uuid, 'A', 30);
select throws_ok(format('select public.set_campus_class_level(%L, %L, null, false)', :'main_id', :'c2'), '23514', 'CLASS_HAS_SECTIONS',
  'a class with sections cannot be hidden from its campus');
select lives_ok(format('select public.set_campus_class_level(%L, %L, null, false)', :'branch_id', :'c2'), 'the branch stops teaching Class 2');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'main_id'), 'sub', :'p_uid')::text, true);
select throws_ok(format('select public.set_campus_class_level(%L, %L, 3::smallint, true)', :'branch_id', :'c1'), '42501', 'FORBIDDEN',
  'a principal cannot change another campus');

select * from finish();
rollback;
