-- A student file naming a class the school does not have, and fathers with a phone but no CNIC.
begin;
select plan(7);

select public.provision_tenant('test-imp-classes', 'Import Classes Co', 'owner@impclasses.test');
select id as tenant_id from public.tenant where slug = 'test-imp-classes' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
insert into public.academic_session (tenant_id, campus_id, name, starts_on, ends_on, status)
values (:'tenant_id', null, 'Classes Session', current_date - 30, current_date + 300, 'active') returning id as session_id \gset
insert into public.campus (tenant_id, name, code) values (:'tenant_id', 'Campus C', 'CC') returning id as campus_id \gset
insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity)
values (:'tenant_id', :'campus_id', :'session_id', :'class1_id', 'A', 200);

create function pg_temp.row_of(p_no int, p_class uuid, p_new_class text, p_new_section text, p_father text, p_phone text) returns jsonb language sql as $$
  select jsonb_build_object('row_no', p_no, 'raw', jsonb_build_object('name_en', 'Child ' || p_no), 'errors', '[]'::jsonb,
    'normalised', jsonb_build_object('name_en', 'Child ' || p_no, 'father_name_en', p_father, 'gender', 'female',
                                     'class_level_id', p_class, 'new_class', p_new_class, 'new_section', p_new_section, 'father_phone', p_phone));
$$;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);

select (public.create_import_batch(:'campus_id'::uuid, :'session_id'::uuid, 'school.csv') ->> 'batch_id') as batch_id \gset
select public.stage_import_rows(:'batch_id'::uuid, jsonb_build_array(
  pg_temp.row_of(2, null, 'Seena Starter', 'A', 'Usman Ali', '+923001234567'),
  pg_temp.row_of(3, null, 'seena starter', 'A', 'usman ali ', '+923001234567'),
  pg_temp.row_of(4, null, 'Hifz', 'B', 'Bilal Shah', '+923001234567'),
  pg_temp.row_of(5, :'class1_id'::uuid, null, null, 'Usman Ali', '+923339876543')
));
select public.finalise_import_batch(:'batch_id'::uuid);
select is((select error_rows from public.import_batch where id = :'batch_id'), 0, 'a class marked for making does not block its rows');

select public.commit_import_batch(:'batch_id'::uuid) as result \gset
select is((:'result'::jsonb ->> 'committed_rows')::int, 4, 'every row is imported');

reset role;
select is((select count(*)::int from public.class_level where tenant_id = :'tenant_id' and lower(name_en) in ('seena starter', 'hifz')), 2,
  'Seena Starter and Hifz are made once each, however the file spells them');
select ok((select ordinal from public.class_level where tenant_id = :'tenant_id' and name_en = 'Hifz')
          > (select max(ordinal) from public.class_level where tenant_id = :'tenant_id' and name_en not in ('Seena Starter', 'Hifz')),
  'a new class goes after the existing ones');
select is(
  (select count(*)::int from public.enrolment e join public.class_section cs on cs.id = e.section_id join public.class_level cl on cl.id = cs.class_level_id
    where e.session_id = :'session_id' and cl.name_en = 'Seena Starter' and cs.name = 'A'),
  2, 'both Seena Starter children are in its new Section A');
select is(
  (select count(distinct sg.guardian_id)::int from public.student_guardian sg join public.student s on s.id = sg.student_id
    where s.tenant_id = :'tenant_id' and s.name_en in ('Child 2', 'Child 3')),
  1, 'children whose father has the same name and phone share one father');
select is((select count(*)::int from public.guardian where tenant_id = :'tenant_id'), 3,
  'the same phone with another father''s name, or the same name with another phone, is a different family');

select * from finish();
rollback;
