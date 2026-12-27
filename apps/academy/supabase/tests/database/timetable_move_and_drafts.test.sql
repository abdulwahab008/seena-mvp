-- A lesson moves to a free period or swaps with another; a clash refuses the whole move; a draft can
-- be deleted; "Make changes" copies get readable names.
begin;
select plan(8);

select public.provision_tenant('test-tt-move', 'Move Co', 'owner@ttmove.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@ttmove.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@ttmove.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Ms Sana');
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec_a \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'B', 30) as sec_b \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('MTH', 'Maths', 'ریاضی') as mth \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 2::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'mth'::uuid, 2::smallint);
select public.set_section_subject_teacher(:'sec_a'::uuid, :'eng'::uuid, :'t_uid'::uuid);
select public.set_section_subject_teacher(:'sec_b'::uuid, :'eng'::uuid, :'t_uid'::uuid);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Term 1') as v \gset
select public.upsert_timetable_slot(:'v'::uuid, :'sec_a'::uuid, 1::smallint, 1::smallint, :'eng'::uuid, :'t_uid'::uuid);
select public.upsert_timetable_slot(:'v'::uuid, :'sec_a'::uuid, 1::smallint, 2::smallint, :'mth'::uuid);
select public.upsert_timetable_slot(:'v'::uuid, :'sec_b'::uuid, 1::smallint, 3::smallint, :'eng'::uuid, :'t_uid'::uuid);

select is(public.move_timetable_lesson(:'v'::uuid, :'sec_a'::uuid, 1::smallint, 1::smallint, 2::smallint, 1::smallint), false, 'a lesson moves to a free period');
select is((select subject_id from public.timetable_slot where section_id = :'sec_a' and weekday = 2 and period_no = 1), :'eng'::uuid, 'and is there now');
select is(public.move_timetable_lesson(:'v'::uuid, :'sec_a'::uuid, 2::smallint, 1::smallint, 1::smallint, 2::smallint), true, 'moving onto another lesson swaps them');
select is((select subject_id from public.timetable_slot where section_id = :'sec_a' and weekday = 2 and period_no = 1), :'mth'::uuid, 'Maths took English''s old place');
select throws_like(format('select public.move_timetable_lesson(%L, %L, 1::smallint, 2::smallint, 1::smallint, 3::smallint)', :'v', :'sec_a'),
  'TEACHER_CLASH%', 'moving English to when its teacher is in 1 B is refused');
select is((select count(*)::int from public.timetable_slot where section_id = :'sec_a' and weekday = 1 and period_no = 2 and subject_id = :'eng'), 1,
  'and English stays where it was');

select public.clone_timetable_version(:'v'::uuid) as v2 \gset
select is((select name from public.timetable_version where id = :'v2'), 'Term 1 (changes ' || to_char(app.fn_karachi_today(), 'FMDD Mon') || ')', 'a copy is named for the day the changes start');
select public.delete_timetable_draft(:'v2'::uuid);
select is((select count(*)::int from public.timetable_version where id = :'v2'), 0, 'a draft can be deleted');

select * from finish();
rollback;
