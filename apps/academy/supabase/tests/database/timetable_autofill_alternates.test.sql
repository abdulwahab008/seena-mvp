-- Autofill places Islamiyat and its alternate Ethics side by side in the same periods, each with its
-- own teacher, instead of two separate periods each; and only the pair can share that block.
begin;
select plan(7);

select public.provision_tenant('test-tt-alternates', 'Alt Co', 'owner@ttalt.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as isl_uid \gset
select gen_random_uuid() as eth_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@ttalt.test', 'x', 'authenticated', 'authenticated'),
  (:'isl_uid', 'i@ttalt.test', 'x', 'authenticated', 'authenticated'),
  (:'eth_uid', 'e@ttalt.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'),
  (:'isl_uid', :'tenant_id', 'subject_teacher', 'Islamiyat Teacher'),
  (:'eth_uid', :'tenant_id', 'subject_teacher', 'Ethics Teacher');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec \gset
select public.create_subject('ISL', 'Islamiyat', 'اسلامیات') as isl \gset
select public.create_subject('ETH', 'Ethics', 'اخلاقیات', p_alternate_of_subject_id => :'isl'::uuid) as eth \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'isl'::uuid, 3::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eth'::uuid, 3::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 5::smallint);
select public.create_staff_teachable_subject(:'isl_uid'::uuid, :'isl'::uuid, :'c1'::uuid, :'c1'::uuid);
select public.create_staff_teachable_subject(:'eth_uid'::uuid, :'eth'::uuid, :'c1'::uuid, :'c1'::uuid);
reset role;
insert into public.section_subject_teacher (tenant_id, campus_id, session_id, section_id, subject_id, staff_id, effective_from) values
  (:'tenant_id', :'campus_id', :'session_id', :'sec', :'isl', :'isl_uid', '2026-01-01'),
  (:'tenant_id', :'campus_id', :'session_id', :'sec', :'eth', :'eth_uid', '2026-01-01');
set local role authenticated;

select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset
select public.autofill_section_timetable(:'v'::uuid, :'sec'::uuid) as result \gset

select is((:'result'::jsonb -> 'unplaced'), '[]'::jsonb, 'everything is placed');
select is((select count(distinct (weekday, period_no))::int from public.timetable_slot where section_id = :'sec' and subject_id in (:'isl', :'eth')), 3,
  'Islamiyat and Ethics take 3 periods between them, not 6');
select is((select count(*)::int from public.timetable_slot i join public.timetable_slot e
             on e.section_id = i.section_id and e.weekday = i.weekday and e.period_no = i.period_no and e.parallel_group_id = i.parallel_group_id
           where i.section_id = :'sec' and i.subject_id = :'isl' and e.subject_id = :'eth'), 3,
  'each Islamiyat period has Ethics alongside it');
select is((select count(*)::int from public.timetable_slot where section_id = :'sec' and subject_id = :'eth' and staff_id = :'eth_uid'), 3,
  'with the Ethics teacher');
select is((select count(*)::int from public.timetable_slot where section_id = :'sec' and subject_id in (:'isl', :'eth') and elective_bucket is not null), 0,
  'and no elective group, so every student still sees them');
select is((select scheduled_periods::int >= required_periods from public.v_scheduled_vs_required_periods
            where timetable_version_id = :'v' and section_id = :'sec' and subject_id = :'isl'), true, 'the publish check is satisfied');

select parallel_group_id as grp, weekday as gd, period_no as gp from public.timetable_slot
 where section_id = :'sec' and subject_id = :'isl' limit 1 \gset
select throws_ok(format('select public.upsert_timetable_slot(%L, %L, %s::smallint, %s::smallint, %L, null, null, null, %L)', :'v', :'sec', :'gd', :'gp', :'eng', :'grp'),
  '23514', 'SUBJECT_NOT_IN_BUCKET', 'English cannot join the Islamiyat and Ethics block');

select * from finish();
rollback;
