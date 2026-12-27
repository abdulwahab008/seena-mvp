-- A subject that needs a lab gets a free lab from autofill; a part-time teacher is only put on her days.
begin;
select plan(5);

select public.provision_tenant('test-labs-days', 'Labs Co', 'owner@labsdays.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@labsdays.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@labsdays.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Ms Sana');
insert into public.staff (tenant_id, campus_id, user_id, employee_code, cnic, gender, full_name)
values (:'tenant_id', :'campus_id', :'t_uid', 'T-1', '42101-1111111-1', 'female', 'Ms Sana');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;
insert into public.room (tenant_id, campus_id, code, name, room_type, capacity)
values (:'tenant_id', :'campus_id', 'CL-1', 'Computer Lab', 'COMPUTER_LAB', 40) returning id as lab \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec_a \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'B', 30) as sec_b \gset
select public.create_subject('CMP', 'Computer', 'کمپیوٹر') as cmp \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.set_subject_room_type(:'cmp'::uuid, 'COMPUTER_LAB');
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'cmp'::uuid, 1::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 2::smallint);
select public.set_section_subject_teacher(:'sec_a'::uuid, :'eng'::uuid, :'t_uid'::uuid);
select public.set_teacher_days(:'t_uid'::uuid, '{2}'::smallint[]);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset

select public.autofill_section_timetable(:'v'::uuid, :'sec_a'::uuid);
select public.autofill_section_timetable(:'v'::uuid, :'sec_b'::uuid);

select is((select array_agg(distinct room_id) from public.timetable_slot where timetable_version_id = :'v' and subject_id = :'cmp')::uuid[],
  array[:'lab']::uuid[], 'Computer lessons are booked into the computer lab');
select is((select count(distinct (weekday, period_no))::int from public.timetable_slot where timetable_version_id = :'v' and subject_id = :'cmp'), 2,
  'the two classes use the one lab at different times');
select is((select array_agg(distinct weekday) from public.timetable_slot where timetable_version_id = :'v' and staff_id = :'t_uid')::smallint[],
  '{2}'::smallint[], 'the part-time teacher is only put on Tuesday');

select public.upsert_timetable_slot(:'v'::uuid, :'sec_b'::uuid, 4::smallint, 4::smallint, :'eng'::uuid, :'t_uid'::uuid);
select ok(exists (select 1 from public.validate_timetable_version(:'v'::uuid) where code = 'TEACHER_DAY_OFF'),
  'a lesson put by hand on her day off is flagged');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'t_uid')::text, true);
select throws_ok(format('select public.set_teacher_days(%L, ''{1}'')', :'t_uid'), '42501', 'FORBIDDEN', 'a teacher cannot set teaching days');

select * from finish();
rollback;
