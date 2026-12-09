-- A parent sees their child's week with each day's own times (a short Friday), not another child's;
-- the print payload carries each day's own periods and only the timetable's own shift's sections.
begin;
select plan(7);

select public.provision_tenant('test-tt-views', 'Views Co', 'owner@ttviews.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values (:'owner_uid', 'o@ttviews.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_uid', :'tenant_id', 'owner', 'Owner');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';

-- Three periods Monday to Thursday; Friday has two, shorter.
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'FRI', 'Friday', false) returning id as fri \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 3) n;
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'fri', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 30, 0) from generate_series(1, 2) n;
insert into public.bell_calendar_rule (tenant_id, campus_id, shift, bell_template_id, weekday) values (:'tenant_id', :'campus_id', 'MORNING', :'fri', 5);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 40) as s_a \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'B', 40) as s_b \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'P', 40, 'ENGLISH', 'AFTERNOON') as s_pm \gset
select public.create_student(:'campus_id'::uuid, 'Kid A', '2015-01-01'::date, 'male') as kid_a \gset
select public.enrol_student(:'s_a'::uuid, :'kid_a'::uuid);
select public.fn_find_or_create_guardian(p_name_en => 'Parent A', p_phone_e164 => '+923005550001') as guardian_id \gset
select public.link_guardian(:'kid_a'::uuid, :'guardian_id'::uuid, 'father'::public.guardian_relationship, true, true);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Morning') as v_am \gset
reset role;
insert into public.timetable_export_job (tenant_id, campus_id, timetable_version_id, layout, requested_by)
values (:'tenant_id', :'campus_id', :'v_am', 'section', :'owner_uid') returning id as job \gset
set local role authenticated;

select is((select count(*)::int from jsonb_to_recordset(public.section_week(:'s_a', current_date) -> 'times') t(weekday int, period_no int, start_time time, end_time time) where weekday = 5), 2, 'Friday has its own two periods');
select is((select end_time from jsonb_to_recordset(public.section_week(:'s_a', current_date) -> 'times') t(weekday int, period_no int, start_time time, end_time time) where weekday = 5 and period_no = 1), '08:30'::time, 'at Friday''s own times');
select is((select count(*)::int from jsonb_to_recordset(public.section_week(:'s_a', current_date) -> 'times') t(weekday int, period_no int, start_time time, end_time time) where weekday = 1), 3, 'and Monday its three');

select is((select count(*)::int from jsonb_array_elements(public.timetable_export_payload(:'job') -> 'day_periods') d where (d ->> 'weekday')::int = 5), 2,
  'the print carries Friday''s own periods');
select is((select count(*)::int from jsonb_array_elements(public.timetable_export_payload(:'job') -> 'sections') x where x ->> 'id' = :'s_pm'), 0,
  'and no page for an afternoon section in a morning timetable');

reset role;
select gen_random_uuid() as parent_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values (:'parent_uid', 'p@ttviews.test', 'x', 'authenticated', 'authenticated');
update public.guardian set auth_user_id = :'parent_uid'::uuid where id = :'guardian_id'::uuid;
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'parent', 'sub', :'parent_uid')::text, true);

select is((select count(*)::int from jsonb_to_recordset(public.section_week(:'s_a', current_date) -> 'times') t(weekday int, period_no int, start_time time, end_time time)), 14, 'a parent gets their child''s week');
select is((select count(*)::int from jsonb_to_recordset(public.section_week(:'s_b', current_date) -> 'times') t(weekday int, period_no int, start_time time, end_time time)), 0, 'and nothing for another class');

select * from finish();
rollback;
