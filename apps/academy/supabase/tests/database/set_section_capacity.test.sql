begin;
select plan(8);

select public.provision_tenant('test-capacity-co', 'Capacity Co', 'owner@capacityco.test');
select id as tenant_id from public.tenant where slug = 'test-capacity-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class6_id from public.class_level where tenant_id = :'tenant_id' and code = '6' \gset
select public.provision_tenant('test-capacity-other-co', 'Capacity Other Co', 'owner@capacityotherco.test');
select id as other_tenant_id from public.tenant where slug = 'test-capacity-other-co' \gset

insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender, status)
values (:'tenant_id', :'campus_id', 'GR-1', 'Kid One', '2015-01-01', 'male', 'active') returning id as kid1 \gset
insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender, status)
values (:'tenant_id', :'campus_id', 'GR-2', 'Kid Two', '2015-01-01', 'female', 'active') returning id as kid2 \gset

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.create_section(p_campus_id => :'campus_id', p_session_id => :'session_id', p_class_level_id => :'class6_id', p_name => 'A', p_capacity => 30) as section_id \gset

reset role;
insert into public.enrolment (tenant_id, campus_id, session_id, class_level_id, section_id, student_id, joined_on)
values (:'tenant_id', :'campus_id', :'session_id', :'class6_id', :'section_id', :'kid1', '2025-08-01'),
       (:'tenant_id', :'campus_id', :'session_id', :'class6_id', :'section_id', :'kid2', '2025-08-01');
set local role authenticated;

select lives_ok(format('select public.set_section_capacity(%L, 35)', :'section_id'), 'the owner raises a section''s capacity');
select is((select capacity from public.class_section where id = :'section_id'), 35, 'the new capacity is saved');
select lives_ok(format('select public.set_section_capacity(%L, 2)', :'section_id'), 'capacity can drop to exactly the enrolled count');
select throws_ok(format('select public.set_section_capacity(%L, 1)', :'section_id'), '23514', 'CAPACITY_BELOW_ENROLMENT', 'capacity cannot drop below the enrolled students');
select throws_ok(format('select public.set_section_capacity(%L, 201)', :'section_id'), '23514', 'CAPACITY_OUT_OF_RANGE', 'capacity above 200 is refused');
select throws_ok(format('select public.set_section_capacity(%L, 0)', :'section_id'), '23514', 'CAPACITY_OUT_OF_RANGE', 'capacity of 0 is refused');

select set_config('request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select throws_ok(format('select public.set_section_capacity(%L, 40)', :'section_id'), '42501', 'FORBIDDEN', 'a teacher cannot change capacity');

select set_config('request.jwt.claims',
  json_build_object('tenant_id', :'other_tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array())::text, true);
select throws_ok(format('select public.set_section_capacity(%L, 40)', :'section_id'), 'P0002', 'SECTION_NOT_FOUND', 'another school''s owner cannot find the section');

select * from finish();
rollback;
