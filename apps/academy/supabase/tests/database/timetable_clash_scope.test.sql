-- Clash checks look at the right timetables: a copy made by "Make changes" doesn't clash with the
-- published original, one teacher can't take two subjects of an elective block, publish refuses
-- clashes, a same-day correction replaces the first publish, and a morning timetable takes morning
-- sections only.
begin;
select plan(8);

select public.provision_tenant('test-clash-scope', 'Clash Co', 'owner@clashscope.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@clashscope.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@clashscope.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Ms Sana');
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'P', 30, p_shift => 'AFTERNOON'::public.section_shift) as sec_pm \gset
select public.create_subject('BIO', 'Biology', 'حیاتیات') as bio \gset
select public.create_subject('CMP', 'Computer', 'کمپیوٹر') as cmp \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'bio'::uuid, 2::smallint, p_is_compulsory => false, p_elective_bucket => 1::smallint, p_choose_n => 1::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'cmp'::uuid, 2::smallint, p_is_compulsory => false, p_elective_bucket => 1::smallint, p_choose_n => 1::smallint);
select public.create_staff_teachable_subject(:'t_uid'::uuid, :'bio'::uuid, :'c1'::uuid, :'c1'::uuid);
select public.create_staff_teachable_subject(:'t_uid'::uuid, :'cmp'::uuid, :'c1'::uuid, :'c1'::uuid);

select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Term 1') as v1 \gset
select public.create_timetable_parallel_group(:'v1'::uuid, :'sec'::uuid, 1::smallint, 1::smallint, 1::smallint) as grp \gset
select public.upsert_timetable_slot(:'v1'::uuid, :'sec'::uuid, 1::smallint, 1::smallint, :'bio'::uuid, :'t_uid'::uuid, null, 1::smallint, :'grp'::uuid);
select throws_ok(format('select public.upsert_timetable_slot(%L, %L, 1::smallint, 1::smallint, %L, %L, null, 1::smallint, %L)', :'v1', :'sec', :'cmp', :'t_uid', :'grp'),
  '23514', null, 'one teacher cannot take two subjects of the same elective block');
select throws_ok(format('select public.upsert_timetable_slot(%L, %L, 1::smallint, 2::smallint, %L, null)', :'v1', :'sec_pm', :'bio'),
  '23514', 'SECTION_SHIFT_MISMATCH', 'an afternoon class cannot go in the morning timetable');

-- A clash slipped in some other way: publish refuses it.
reset role;
insert into public.timetable_slot (tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no, subject_id, staff_id)
values (:'tenant_id', :'campus_id', :'v1', :'sec', 2, 1, :'bio', :'t_uid');
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'B', 30) as sec_b \gset
insert into public.timetable_slot (tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no, subject_id, staff_id)
values (:'tenant_id', :'campus_id', :'v1', :'sec_b', 2, 1, :'cmp', :'t_uid');
set local role authenticated;
select throws_like(format('select public.publish_timetable(%L, %L, %L)', :'v1', current_date, 'testing the clash refusal'),
  'TIMETABLE_HAS_CLASHES%', 'publish refuses a timetable with a clash');

reset role;
delete from public.timetable_slot where section_id = :'sec_b';
set local role authenticated;
select lives_ok(format('select public.publish_timetable(%L, %L, %L)', :'v1', current_date, 'short of periods in this test'), 'once fixed it publishes');

-- "Make changes": the copy's lessons don't clash with the published original.
select public.clone_timetable_version(:'v1'::uuid) as v2 \gset
select lives_ok(format('select public.upsert_timetable_slot(%L, %L, 2::smallint, 1::smallint, %L, %L)', :'v2', :'sec', :'bio', :'t_uid'),
  're-saving a copied lesson with its own teacher works');

select lives_ok(format('select public.publish_timetable(%L, %L, %L)', :'v2', current_date, 'short of periods in this test'),
  'a correction published the same day goes through');
select is((select status::text from public.timetable_version where id = :'v1'), 'SUPERSEDED', 'and replaces the first');
select is((select status::text from public.timetable_version where id = :'v2'), 'PUBLISHED', 'which is now the one in force');

select * from finish();
rollback;
