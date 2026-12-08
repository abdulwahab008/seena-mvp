-- Auto-fill builds elective blocks: each bucket's subjects run side by side in one period, each with
-- its own teacher, and two sections sharing those teachers get their blocks at different times.
begin;
select plan(8);

select public.provision_tenant('test-tt-electives', 'Electives Co', 'owner@ttelectives.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c9 from public.class_level where tenant_id = :'tenant_id' and code = '9' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_bio \gset
select gen_random_uuid() as t_comp \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@ttelectives.test', 'x', 'authenticated', 'authenticated'),
  (:'t_bio', 'bio@ttelectives.test', 'x', 'authenticated', 'authenticated'),
  (:'t_comp', 'comp@ttelectives.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_bio', :'tenant_id', 'subject_teacher', 'Biology Teacher'),
  (:'t_comp', :'tenant_id', 'subject_teacher', 'Computer Teacher');

-- Monday and Tuesday, four periods each: eight cells.
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values (:'tenant_id', :'campus_id', 'MORNING', 'STD', 'Standard', true) returning id as std \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'std', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;
update public.campus set working_days = '{1,2}' where id = :'campus_id';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '9';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c9'::uuid, 'A', 40) as s_a \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c9'::uuid, 'B', 40) as s_b \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('BIO', 'Biology', 'حیاتیات') as bio \gset
select public.create_subject('CMP', 'Computer', 'کمپیوٹر') as comp \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c9'::uuid, :'eng'::uuid, 5::smallint);
-- Bucket 1: each student takes Biology or Computer.
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c9'::uuid, :'bio'::uuid, 3::smallint, null, false, 1::smallint, 1::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c9'::uuid, :'comp'::uuid, 2::smallint, null, false, 1::smallint, 1::smallint);
select public.create_staff_teachable_subject(:'t_bio'::uuid, :'bio'::uuid, :'c9'::uuid, :'c9'::uuid);
select public.create_staff_teachable_subject(:'t_comp'::uuid, :'comp'::uuid, :'c9'::uuid, :'c9'::uuid);
select public.assign_subject_teacher(s, :'bio'::uuid, :'t_bio'::uuid, current_date - 30) from unnest(array[:'s_a', :'s_b']::uuid[]) s;
select public.assign_subject_teacher(s, :'comp'::uuid, :'t_comp'::uuid, current_date - 30) from unnest(array[:'s_a', :'s_b']::uuid[]) s;
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset

-- Three elective blocks and five English periods fill the eight cells.
select is(public.autofill_section_timetable(:'v', :'s_a'), '{"placed": 8, "unplaced": []}'::jsonb, '9-A: three elective blocks and five English');
select is(public.autofill_section_timetable(:'v', :'s_b'), '{"placed": 8, "unplaced": []}'::jsonb, '9-B fills too, with the same teachers');
select is(public.autofill_section_timetable(:'v', :'s_a'), '{"placed": 0, "unplaced": []}'::jsonb, 'running it again places nothing twice');
reset role;

select is((select count(*)::int from public.timetable_parallel_group where section_id = :'s_a' and elective_bucket = 1), 3, '9-A has three blocks');
select is((select count(*)::int from public.timetable_slot where section_id = :'s_a' and subject_id = :'bio' and parallel_group_id is not null and staff_id = :'t_bio'), 3,
  'Biology runs in all three, with its teacher');
select is((select count(*)::int from public.timetable_slot where section_id = :'s_a' and subject_id = :'comp' and parallel_group_id is not null and staff_id = :'t_comp'), 2,
  'Computer runs in two of them, alongside Biology');
select is((select count(*)::int from public.timetable_slot t join public.timetable_parallel_group g on g.id = t.parallel_group_id
            where t.section_id = :'s_a' and t.weekday = g.weekday and t.period_no = g.period_no), 5,
  'every elective lesson sits in its own block''s period');
select is((select count(*)::int from (select staff_id, weekday, period_no from public.timetable_slot
  where timetable_version_id = :'v' and staff_id is not null group by 1, 2, 3 having count(*) > 1) x), 0, 'no teacher is in two places at once');

select * from finish();
rollback;
