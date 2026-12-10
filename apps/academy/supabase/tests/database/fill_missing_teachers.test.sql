-- Lessons placed before a teacher was assigned get that teacher on the next fill, unless the teacher is busy then.
begin;
select plan(4);

select public.provision_tenant('test-tt-missing', 'Missing Teachers Co', 'owner@ttmissing.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as c2 from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t1 \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@ttmissing.test', 'x', 'authenticated', 'authenticated'),
  (:'t1', 't1@ttmissing.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t1', :'tenant_id', 'subject_teacher', 'T1');

insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values (:'tenant_id', :'campus_id', 'MORNING', 'STD', 'Standard', true) returning id as std \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'std', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 3) n;
update public.campus set working_days = '{1,2}' where id = :'campus_id';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 40) as s1 \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c2'::uuid, 'A', 40) as s2 \gset
select public.create_subject('ROB', 'Robotics', 'روبوٹکس') as rob \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, c, :'rob'::uuid, 2::smallint) from unnest(array[:'c1', :'c2']::uuid[]) c;
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset

-- Both classes get Robotics on Monday 1 and Tuesday 1, with no teacher yet.
select public.autofill_section_timetable(:'v', :'s1');
select public.autofill_section_timetable(:'v', :'s2');
select public.create_staff_teachable_subject(:'t1'::uuid, :'rob'::uuid, :'c1'::uuid, :'c2'::uuid);
select public.assign_subject_teacher(:'s1'::uuid, :'rob'::uuid, :'t1'::uuid, current_date - 30);
select public.assign_subject_teacher(:'s2'::uuid, :'rob'::uuid, :'t1'::uuid, current_date - 30);

select is(public.fill_missing_teachers(:'v', :'s1'), 2, 'class 1 lessons get their teacher');
select is(public.fill_missing_teachers(:'v', :'s2'), 0, 'class 2 lessons stay without one: the teacher is in class 1 then');
select is(public.fill_missing_teachers(:'v', :'s1'), 0, 'a second fill changes nothing');
reset role;
select is((select count(*)::int from public.timetable_slot where timetable_version_id = :'v' and staff_id = :'t1'), 2, 'the teacher is in two lessons');

select * from finish();
rollback;
