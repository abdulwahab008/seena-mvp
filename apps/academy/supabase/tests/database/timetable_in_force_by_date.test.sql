-- Pages show the timetable in force on each date: a timetable published to start next week leaves
-- this week's in place, holidays hide lessons, and the new session's timetable closes last session's.
begin;
select plan(8);

select public.provision_tenant('test-tt-in-force', 'Force Co', 'owner@ttforce.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@ttforce.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@ttforce.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Ms Sana');
update public.campus set working_days = '{1,2,3,4,5,6,7}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 2) n;
select date_trunc('week', current_date)::date as mon \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('MTH', 'Maths', 'ریاضی') as mth \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 1::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'mth'::uuid, 1::smallint);
select public.set_section_subject_teacher(:'sec'::uuid, :'eng'::uuid, :'t_uid'::uuid);
select public.set_section_subject_teacher(:'sec'::uuid, :'mth'::uuid, :'t_uid'::uuid);

-- This week's timetable: English on Monday period 1.
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Now') as v1 \gset
select public.upsert_timetable_slot(:'v1'::uuid, :'sec'::uuid, 1::smallint, 1::smallint, :'eng'::uuid, :'t_uid'::uuid);
select public.publish_timetable(:'v1'::uuid, :'mon'::date - 7, 'short in this test');
-- Next week's: Maths instead.
select public.clone_timetable_version(:'v1'::uuid) as v2 \gset
select public.upsert_timetable_slot(:'v2'::uuid, :'sec'::uuid, 1::smallint, 1::smallint, :'mth'::uuid, :'t_uid'::uuid);
select public.publish_timetable(:'v2'::uuid, :'mon'::date + 7, 'short in this test');

select is((select subject_name_en from public.teacher_timetable(:'t_uid'::uuid, :'mon'::date) where weekday = 1), 'English',
  'this week the teacher still sees this week''s lesson');
select is((select subject_name_en from public.teacher_timetable(:'t_uid'::uuid, :'mon'::date + 7) where weekday = 1), 'Maths',
  'and next week''s from next week');
select is((select s ->> 'subject_name_en' from jsonb_array_elements(public.section_week(:'sec'::uuid, :'mon'::date) -> 'slots') s), 'English',
  'parents see this week''s lesson too');
select is((select count(*)::int from public.period_attendance_slots(:'mon'::date)), 1, 'Monday''s period is there to mark');

-- Monday is a holiday.
reset role;
insert into public.holiday_calendar (tenant_id, campus_id, holiday_date, name) values (:'tenant_id', :'campus_id', :'mon', 'Quaid Day');
set local role authenticated;
select is((select count(*)::int from public.teacher_timetable(:'t_uid'::uuid, :'mon'::date)), 0, 'on a holiday the teacher has no lessons');
select is((select count(*)::int from public.period_attendance_slots(:'mon'::date)), 0, 'and nothing to mark');
select is(public.section_week(:'sec'::uuid, :'mon'::date) -> 'holidays', jsonb_build_array(jsonb_build_object('weekday', 1, 'name', 'Quaid Day')),
  'parents see the holiday instead');

-- A new session's timetable closes last session's.
reset role;
insert into public.academic_session (tenant_id, campus_id, name, starts_on, ends_on, is_current)
select tenant_id, campus_id, 'Next year', starts_on + 365, ends_on + 365, false from public.academic_session where id = :'session_id' returning id as s2 \gset
insert into public.timetable_version (tenant_id, campus_id, session_id, shift, name, status, version_no)
values (:'tenant_id', :'campus_id', :'s2', 'MORNING', 'Next year', 'DRAFT', 1) returning id as v3 \gset
set local role authenticated;
select public.publish_timetable(:'v3'::uuid, :'mon'::date + 60, 'empty in this test');
select is((select effective_to from public.timetable_version where id = :'v2'), :'mon'::date + 59, 'and the old session''s timetable ends the day before');

select * from finish();
rollback;
