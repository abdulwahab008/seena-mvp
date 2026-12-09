-- A teacher assigned to a class's subject on the Teachers page may teach it without a separate
-- "Teachable Subjects" entry, and autofill says why a subject didn't fit.
begin;
select plan(6);

select public.provision_tenant('test-assigned-teach', 'Assign Co', 'owner@assignteach.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as c2 from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
select gen_random_uuid() as u_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@assignteach.test', 'x', 'authenticated', 'authenticated'),
  (:'t_uid', 't@assignteach.test', 'x', 'authenticated', 'authenticated'),
  (:'u_uid', 'u@assignteach.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Ms Sana'), (:'u_uid', :'tenant_id', 'subject_teacher', 'Mr Umar');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 2) n;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c2'::uuid, 'A', 30) as sec2 \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('MTH', 'Maths', 'ریاضی') as mth \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 5::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'mth'::uuid, 12::smallint);
select public.set_section_subject_teacher(:'sec'::uuid, :'eng'::uuid, :'t_uid'::uuid);

select ok(public.can_teach(:'t_uid'::uuid, :'eng'::uuid, :'c1'::uuid), 'a teacher assigned to Class 1 English may teach it');
select ok(not public.can_teach(:'t_uid'::uuid, :'eng'::uuid, :'c2'::uuid), 'but not Class 2 English, which they are not assigned to');
select ok(not public.can_teach(:'u_uid'::uuid, :'eng'::uuid, :'c1'::uuid), 'and an unassigned teacher still may not');

select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset
select public.autofill_section_timetable(:'v'::uuid, :'sec'::uuid) as result \gset

select is((select count(*)::int from public.timetable_slot where section_id = :'sec' and subject_id = :'eng' and staff_id = :'t_uid'), 5,
  'autofill places all of English with the assigned teacher');
select is((select u ->> 'reason' from jsonb_array_elements(:'result'::jsonb -> 'unplaced') u where u ->> 'subject' = 'Maths'), 'class_full',
  'Maths did not fit because the class has no free periods left');
select is((select (u ->> 'missing')::int from jsonb_array_elements(:'result'::jsonb -> 'unplaced') u where u ->> 'subject' = 'Maths'), 7,
  'and says how many periods are short');

select * from finish();
rollback;
