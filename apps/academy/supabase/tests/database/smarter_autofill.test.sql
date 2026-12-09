-- Autofill keeps teachers within the workload rules when it can, and "Fill all" starts with the busiest teachers' classes.
begin;
select plan(6);

select public.provision_tenant('test-smart-fill', 'Smart Co', 'owner@smartfill.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as c2 from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@smartfill.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@smartfill.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Ms Sana');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;
insert into public.timetable_constraint (tenant_id, campus_id, key, int_value, is_enabled)
values (:'tenant_id', :'campus_id', 'max_periods_per_day', 1, true);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec_a \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'B', 30) as sec_b \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c2'::uuid, 'A', 30) as sec_c \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('ART', 'Art', 'آرٹ') as art \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 1::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c2'::uuid, :'art'::uuid, 1::smallint);
select public.set_section_subject_teacher(:'sec_a'::uuid, :'eng'::uuid, :'t_uid'::uuid);
select public.set_section_subject_teacher(:'sec_b'::uuid, :'eng'::uuid, :'t_uid'::uuid);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset

select is((select array_agg(section_id) from public.autofill_section_order(:'v'::uuid))::uuid[],
  array[:'sec_a', :'sec_b', :'sec_c']::uuid[], 'the classes sharing the busy teacher are filled first');

select public.autofill_section_timetable(:'v'::uuid, :'sec_a'::uuid);
select public.autofill_section_timetable(:'v'::uuid, :'sec_b'::uuid);
select is((select count(distinct weekday)::int from public.timetable_slot where timetable_version_id = :'v' and staff_id = :'t_uid'), 2,
  'with one period a day allowed, her two lessons go on two days');

select ok(app.fn_teacher_fits(:'v'::uuid, :'t_uid'::uuid, 3::smallint, 1::smallint, null, 2), 'a free day fits');
select ok(not app.fn_teacher_fits(:'v'::uuid, :'t_uid'::uuid,
  (select weekday from public.timetable_slot where timetable_version_id = :'v' and section_id = :'sec_a'), 2::smallint, 1, null),
  'a second lesson on her day does not fit one a day');

select weekday as aday, period_no as aper from public.timetable_slot where timetable_version_id = :'v' and section_id = :'sec_a' \gset
select ok(not app.fn_teacher_fits(:'v'::uuid, :'t_uid'::uuid, :'aday'::smallint, (:'aper'::int + 1)::smallint, null, 1),
  'the period straight after her lesson makes a run of two, over a limit of one');
select ok(app.fn_teacher_fits(:'v'::uuid, :'t_uid'::uuid, :'aday'::smallint, (:'aper'::int + 1)::smallint, null, 2), 'but within a limit of two');

select * from finish();
rollback;
