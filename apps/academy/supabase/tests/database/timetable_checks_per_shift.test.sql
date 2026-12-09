-- Timetable checks follow the timetable's own shift and the real week: each shift publishes on its own,
-- the publish check sees only its shift's sections and counts an alternate pair once, a lesson outside
-- its day's timing is flagged, and a teacher's own week includes Sunday.
begin;
select plan(8);

select public.provision_tenant('test-tt-checks', 'Checks Co', 'owner@ttchecks.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@ttchecks.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@ttchecks.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Teacher');

-- Four periods a day in each shift; Friday morning has two.
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'AFTERNOON', 'PM', 'Afternoon', true) returning id as pm \gset
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'FRI', 'Friday', false) returning id as fri \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select t, n, n, 'TEACHING', make_time(h + n, 0, 0), make_time(h + n, 40, 0)
  from (values (:'am'::uuid, 7), (:'pm'::uuid, 12)) x(t, h), generate_series(1, 4) n;
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'fri', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 2) n;
insert into public.bell_calendar_rule (tenant_id, campus_id, shift, bell_template_id, weekday) values (:'tenant_id', :'campus_id', 'MORNING', :'fri', 5);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 40) as s_am \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'B', 40, 'ENGLISH', 'AFTERNOON') as s_pm \gset
select public.create_subject('ISL', 'Islamiyat', 'اسلامیات') as isl \gset
select public.create_subject('ETH', 'Ethics', 'اخلاقیات', p_alternate_of_subject_id => :'isl'::uuid) as eth \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'isl'::uuid, 2::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eth'::uuid, 2::smallint);
select public.create_staff_teachable_subject(:'t_uid'::uuid, :'isl'::uuid, :'c1'::uuid, :'c1'::uuid);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Morning') as v_am \gset
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'AFTERNOON'::public.section_shift, 'Afternoon') as v_pm \gset

-- Morning: Islamiyat twice (Sunday period 1 and Monday period 1), and a lesson on Friday period 3.
select public.upsert_timetable_slot(:'v_am'::uuid, :'s_am'::uuid, 0::smallint, 1::smallint, :'isl'::uuid, :'t_uid'::uuid);
select public.upsert_timetable_slot(:'v_am'::uuid, :'s_am'::uuid, 1::smallint, 1::smallint, :'isl'::uuid, null);
select public.upsert_timetable_slot(:'v_am'::uuid, :'s_am'::uuid, 5::smallint, 3::smallint, :'eth'::uuid, null);

select is((select count(*)::int from public.v_scheduled_vs_required_periods where timetable_version_id = :'v_am' and section_id = :'s_pm'), 0,
  'the morning timetable''s publish check does not ask for afternoon sections');
select is((select scheduled_periods::int || '/' || required_periods from public.v_scheduled_vs_required_periods where timetable_version_id = :'v_am' and section_id = :'s_am'),
  '3/2', 'Islamiyat and its alternate Ethics are one requirement of 2, met by either');
select is((select count(*)::int from public.validate_timetable_version(:'v_am') where code = 'OUTSIDE_TIMING' and weekday = 5 and period_no = 3), 1,
  'a lesson in a period Friday does not have is flagged');
select is((select count(*)::int from public.validate_timetable_version(:'v_am') where code = 'OUTSIDE_TIMING'), 1, 'and nothing else is');

select public.publish_timetable(:'v_am'::uuid, '2026-09-01'::date);
select public.upsert_timetable_slot(:'v_pm'::uuid, :'s_pm'::uuid, 1::smallint, 1::smallint, :'isl'::uuid, null);
select public.upsert_timetable_slot(:'v_pm'::uuid, :'s_pm'::uuid, 2::smallint, 1::smallint, :'isl'::uuid, null);
select lives_ok(format('select public.publish_timetable(%L, %L)', :'v_pm', '2026-09-01'), 'the afternoon timetable publishes for the same dates');
select is((select status::text from public.timetable_version where id = :'v_am'), 'PUBLISHED', 'and the morning one stays published');

-- The teacher's own week, Monday 2026-09-07 to Sunday 2026-09-13.
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'sub', :'t_uid')::text, true);
select is((select count(*)::int from public.teacher_timetable(:'t_uid', '2026-09-07') where weekday = 0), 1, 'a teacher''s own week includes Sunday lessons');
select is((select occurs_on from public.teacher_timetable(:'t_uid', '2026-09-07') where weekday = 0), '2026-09-13'::date, 'on that week''s Sunday');

select * from finish();
rollback;
