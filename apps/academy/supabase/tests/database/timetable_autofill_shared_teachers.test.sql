-- Auto-fill with teachers shared between sections: a shared teacher's subject goes first, and when it
-- still finds no cell, a lesson auto-fill itself placed is moved to make room. Hand-placed lessons stay.
begin;
select plan(7);

select public.provision_tenant('test-tt-shared', 'Shared Teachers Co', 'owner@ttshared.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as c2 from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
select id as c3 from public.class_level where tenant_id = :'tenant_id' and code = '3' \gset
select id as c4 from public.class_level where tenant_id = :'tenant_id' and code = '4' \gset
select id as c5 from public.class_level where tenant_id = :'tenant_id' and code = '5' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t1 \gset
select gen_random_uuid() as t3 \gset
select gen_random_uuid() as t4 \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@ttshared.test', 'x', 'authenticated', 'authenticated'),
  (:'t1', 't1@ttshared.test', 'x', 'authenticated', 'authenticated'),
  (:'t3', 't3@ttshared.test', 'x', 'authenticated', 'authenticated'),
  (:'t4', 't4@ttshared.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t1', :'tenant_id', 'subject_teacher', 'T1'),
  (:'t3', :'tenant_id', 'subject_teacher', 'T3'), (:'t4', :'tenant_id', 'subject_teacher', 'T4');

-- Monday to Wednesday, three periods a day: nine cells.
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values (:'tenant_id', :'campus_id', 'MORNING', 'STD', 'Standard', true) returning id as std \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'std', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 3) n;
update public.campus set working_days = '{1,2,3}' where id = :'campus_id';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code not in ('1', '2', '3', '4', '5');
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 40) as s1 \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c2'::uuid, 'A', 40) as s2 \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c3'::uuid, 'A', 40) as s3 \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c4'::uuid, 'A', 40) as s4 \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c5'::uuid, 'A', 40) as s5 \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('ROB', 'Robotics', 'روبوٹکس') as rob \gset
select public.create_subject('ART', 'Art', 'آرٹ') as art \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, c, :'eng'::uuid, 6::smallint) from unnest(array[:'c1', :'c2']::uuid[]) c;
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, c, :'rob'::uuid, 3::smallint) from unnest(array[:'c1', :'c2']::uuid[]) c;
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c3'::uuid, :'rob'::uuid, 5::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c4'::uuid, :'rob'::uuid, 4::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c4'::uuid, :'art'::uuid, 1::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c5'::uuid, :'art'::uuid, 7::smallint);
select public.create_staff_teachable_subject(:'t1'::uuid, :'rob'::uuid, :'c1'::uuid, :'c2'::uuid);
select public.create_staff_teachable_subject(:'t3'::uuid, :'rob'::uuid, :'c3'::uuid, :'c4'::uuid);
select public.create_staff_teachable_subject(:'t4'::uuid, :'art'::uuid, :'c4'::uuid, :'c5'::uuid);
select public.assign_subject_teacher(:'s1'::uuid, :'rob'::uuid, :'t1'::uuid, current_date - 30);
select public.assign_subject_teacher(:'s2'::uuid, :'rob'::uuid, :'t1'::uuid, current_date - 30);
select public.assign_subject_teacher(:'s4'::uuid, :'rob'::uuid, :'t3'::uuid, current_date - 30);
select public.assign_subject_teacher(:'s4'::uuid, :'art'::uuid, :'t4'::uuid, current_date - 30);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset

-- Class 1 fills English then Robotics in period 3; class 2 used to fill English first and find T1 busy
-- in every cell it had left.
select is(public.autofill_section_timetable(:'v', :'s1'), '{"placed": 9, "unplaced": []}'::jsonb, 'class 1 fills');
select is(public.autofill_section_timetable(:'v', :'s2'), '{"placed": 9, "unplaced": []}'::jsonb,
  'class 2 also fills: its shared Robotics teacher is placed first, where they are free');

-- Hand-placed: T3 is busy Monday 1 and 3 and all Wednesday; T4 Monday 1 and all of Tuesday and Wednesday.
select public.upsert_timetable_slot(:'v'::uuid, :'s3'::uuid, d::smallint, p::smallint, :'rob'::uuid, :'t3'::uuid, null)
  from (values (1, 1), (1, 3), (3, 1), (3, 2), (3, 3)) x(d, p);
select public.upsert_timetable_slot(:'v'::uuid, :'s5'::uuid, d::smallint, p::smallint, :'art'::uuid, :'t4'::uuid, null)
  from (values (1, 1), (2, 1), (2, 2), (2, 3), (3, 1), (3, 2), (3, 3)) x(d, p);
-- Class 4: busier T4's Art goes first and takes Monday 2, the only Monday cell Robotics (T3) could use.
select is(public.autofill_section_timetable(:'v', :'s4'), '{"placed": 5, "unplaced": []}'::jsonb,
  'Art is moved to make room, so all four Robotics periods fit');
reset role;
select is((select weekday * 10 + period_no from public.timetable_slot where section_id = :'s4' and subject_id = :'art'), 13,
  'Art ends on Monday 3, where its teacher is free');
select is((select count(*)::int from public.timetable_slot where section_id = :'s4' and subject_id = :'rob' and staff_id = :'t3'), 4,
  'Robotics gets all four periods with its teacher');
select is((select count(*)::int from (select staff_id, weekday, period_no from public.timetable_slot
  where timetable_version_id = :'v' and staff_id is not null group by 1, 2, 3 having count(*) > 1) x), 0, 'no teacher is in two places at once');
select is((select count(*)::int from public.timetable_slot where section_id in (:'s3', :'s5')), 12, 'hand-placed lessons are not moved');

select * from finish();
rollback;
