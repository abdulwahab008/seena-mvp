-- A student file naming sections that do not exist yet: the commit makes them, then imports into them.
begin;
select plan(8);

select public.provision_tenant('test-imp-sections', 'Import Sections Co', 'owner@impsections.test');
select id as tenant_id from public.tenant where slug = 'test-imp-sections' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as class2_id from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
insert into public.academic_session (tenant_id, campus_id, name, starts_on, ends_on, status)
values (:'tenant_id', null, 'Sections Session', current_date - 30, current_date + 300, 'active') returning id as session_id \gset
insert into public.campus (tenant_id, name, code) values (:'tenant_id', 'Campus S', 'CS') returning id as campus_id \gset
insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity)
values (:'tenant_id', :'campus_id', :'session_id', :'class1_id', 'A', 200) returning id as section_1a \gset

create function pg_temp.row_of(p_no int, p_class uuid, p_new text, p_name text default null) returns jsonb language sql as $$
  select jsonb_build_object('row_no', p_no, 'raw', jsonb_build_object('name_en', coalesce(p_name, 'Child ' || p_no)), 'errors', '[]'::jsonb,
    'normalised', jsonb_build_object('name_en', coalesce(p_name, 'Child ' || p_no), 'father_name_en', 'Father ' || p_no, 'dob', '2016-01-01',
                                     'gender', 'female', 'class_level_id', p_class, 'new_section', p_new));
$$;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);

select (public.create_import_batch(:'campus_id'::uuid, :'session_id'::uuid, 'school.csv') ->> 'batch_id') as batch_id \gset
select public.stage_import_rows(:'batch_id'::uuid, jsonb_build_array(
  pg_temp.row_of(2, :'class1_id'::uuid, 'B'),
  pg_temp.row_of(3, :'class1_id'::uuid, 'B'),
  pg_temp.row_of(4, :'class2_id'::uuid, 'A'),
  pg_temp.row_of(5, :'class1_id'::uuid, null)
));
select public.finalise_import_batch(:'batch_id'::uuid);

select is(public.student_import_conflicts('{}', '{}', array['child 2|father 2|2016-01-01']), '{"gr_numbers": [], "bform_digits": [], "people": []}'::jsonb, 'nobody is enrolled before the commit');

select public.commit_import_batch(:'batch_id'::uuid) as result \gset
select is((:'result'::jsonb ->> 'committed_rows')::int, 4, 'every row is imported');

reset role;
select is((select count(*)::int from public.class_section where campus_id = :'campus_id' and session_id = :'session_id'), 3, 'Class 1 B and Class 2 A are made, and Class 1 A is not made twice');
select is((select capacity from public.class_section where campus_id = :'campus_id' and class_level_id = :'class2_id' and name = 'A'), 40, 'a new section starts with 40 seats');
select is(
  (select count(*)::int from public.enrolment e join public.class_section cs on cs.id = e.section_id
    where e.session_id = :'session_id' and cs.class_level_id = :'class1_id' and cs.name = 'B'),
  2, 'the students who said Section B are in the new Section B');
select is((select count(*)::int from public.enrolment where section_id = :'section_1a'), 1, 'a row with no section still goes to the existing one');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is(public.student_import_conflicts('{}', '{}', array['child 2|father 2|2016-01-01', 'child 9|father 9|2016-01-01']) -> 'people', '["child 2|father 2|2016-01-01"]'::jsonb, 'afterwards the same child is recognised as already enrolled');

-- An admissions officer may import, but not make sections.
select (public.create_import_batch(:'campus_id'::uuid, :'session_id'::uuid, 'more.csv') ->> 'batch_id') as batch2 \gset
select public.stage_import_rows(:'batch2'::uuid, jsonb_build_array(pg_temp.row_of(2, :'class2_id'::uuid, 'C', 'Other child')));
select public.finalise_import_batch(:'batch2'::uuid);
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'admissions_officer', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select throws_ok(format('select public.commit_import_batch(%L)', :'batch2'), '42501', 'SECTION_CREATE_FORBIDDEN', 'an admissions officer cannot make sections through an import');

select * from finish();
rollback;
