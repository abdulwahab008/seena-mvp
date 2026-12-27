begin;
select plan(2);

select public.provision_tenant('test-att-deleted-co', 'Att Deleted Co', 'owner@attdeletedco.test');
select id as tenant_id from public.tenant where slug = 'test-att-deleted-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
-- Every day is a school day here, so the register can be taken whatever day the test runs.
update public.campus set working_days = '{1,2,3,4,5,6,7}' where id = :'campus_id';
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text,
  true
);

select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 40) as section_id \gset
select public.create_student(:'campus_id'::uuid, 'Kept Kid', '2015-01-01'::date, 'male') as kept_id \gset
select public.enrol_student(:'section_id'::uuid, :'kept_id'::uuid) as kept_enrol \gset
select public.create_student(:'campus_id'::uuid, 'Deleted Kid', '2015-01-01'::date, 'female') as gone_id \gset
select public.enrol_student(:'section_id'::uuid, :'gone_id'::uuid) as gone_enrol \gset
select public.soft_delete('student', :'gone_id'::uuid);

select public.rpc_bulk_mark_attendance(:'section_id'::uuid, current_date, '[]'::jsonb, null, null);

reset role;
select is(
  (select count(*)::int from public.attendance_day where enrolment_id = :'kept_enrol'::uuid and attendance_date = current_date),
  1,
  'the remaining student is marked present'
);
select is(
  (select count(*)::int from public.attendance_day where enrolment_id = :'gone_enrol'::uuid),
  0,
  'a student in the Recycle Bin gets no attendance row'
);

select * from finish();
rollback;
