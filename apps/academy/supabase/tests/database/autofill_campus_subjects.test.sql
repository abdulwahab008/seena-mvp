-- Autofill uses only the timetable's own campus's subjects, even when two campuses share a session.
begin;
select plan(2);

select public.provision_tenant('test-af-campus', 'Two Campus Co', 'owner@afcampus.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
insert into public.campus (tenant_id, code, name) values (:'tenant_id', 'B', 'Branch') returning id as campus_b \gset
select gen_random_uuid() as owner_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values (:'owner_uid', 'o@afcampus.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_uid', :'tenant_id', 'owner', 'Owner');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id', :'campus_b'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('MTH', 'Maths', 'ریاضی') as mth \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 2::smallint);
select public.upsert_class_subject(:'campus_b'::uuid, :'session_id'::uuid, :'c1'::uuid, :'mth'::uuid, 3::smallint);

select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset
select public.autofill_section_timetable(:'v'::uuid, :'sec'::uuid) as result \gset

select is((select count(*)::int from public.timetable_slot where section_id = :'sec' and subject_id = :'eng'), 2, 'this campus''s English is placed');
select is((select count(*)::int from public.timetable_slot where section_id = :'sec' and subject_id = :'mth'), 0, 'the branch''s Maths is not');

select * from finish();
rollback;
