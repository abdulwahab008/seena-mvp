-- A class that goes home after period N (Pre-primary): autofill stops there, the check flags a
-- lesson after it, its parents see the shorter day, and only an Owner or Principal can set it.
begin;
select plan(8);

select public.provision_tenant('test-last-period', 'Early Co', 'owner@lastperiod.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as kg from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@lastperiod.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@lastperiod.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Teacher');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';

insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 6) n;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'kg'::uuid, 'A', 30) as sec \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('MTH', 'Maths', 'ریاضی') as mth \gset
-- 24 periods asked for, more than the 20 the class is there for.
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'kg'::uuid, :'eng'::uuid, 12::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'kg'::uuid, :'mth'::uuid, 12::smallint);

select throws_ok(format('select public.set_class_level_last_period(%L, 0::smallint)', :'kg'), '22023', 'LAST_PERIOD_INVALID', 'a last period must be 1 to 15');
select lives_ok(format('select public.set_class_level_last_period(%L, 4::smallint)', :'kg'), 'an Owner sets the class to go home after period 4');

select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset
select public.autofill_section_timetable(:'v'::uuid, :'sec'::uuid);
select is((select max(period_no)::int from public.timetable_slot where section_id = :'sec'), 4, 'autofill stops at period 4');
select is((select count(*)::int from public.timetable_slot where section_id = :'sec'), 20, 'and fills every period up to it, 4 a day');

select public.upsert_timetable_slot(:'v'::uuid, :'sec'::uuid, 1::smallint, 6::smallint, :'eng'::uuid, null);
select is((select detail from public.validate_timetable_version(:'v') where code = 'OUTSIDE_TIMING' and period_no = 6),
  'Class 1 goes home after period 4', 'a lesson after the class goes home is flagged');

select is((select count(*)::int from jsonb_to_recordset(public.section_week(:'sec', current_date) -> 'times') t(weekday int, period_no int, start_time time, end_time time) where weekday = 1), 4, 'the class''s week shows four periods a day');
select is((select end_time from jsonb_to_recordset(public.section_week(:'sec', current_date) -> 'times') t(weekday int, period_no int, start_time time, end_time time) where weekday = 1 order by period_no desc limit 1), '11:40'::time, 'ending at period 4''s time');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'sub', :'t_uid')::text, true);
select throws_ok(format('select public.set_class_level_last_period(%L, null)', :'kg'), '42501', 'FORBIDDEN', 'a teacher cannot change it');

select * from finish();
rollback;
