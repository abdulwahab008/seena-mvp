-- A draft's lessons can be cleared for one class or for every class; a published timetable can't.
begin;
select plan(5);

select public.provision_tenant('test-tt-clear', 'Clear Co', 'owner@ttclear.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@ttclear.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@ttclear.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Ms Sana');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec_a \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'B', 30) as sec_b \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 3::smallint);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset
select public.autofill_section_timetable(:'v'::uuid, :'sec_a'::uuid);
select public.autofill_section_timetable(:'v'::uuid, :'sec_b'::uuid);

select is(public.clear_section_timetable(:'v'::uuid, :'sec_a'::uuid), 3, 'clearing one class removes its three lessons');
select is((select count(*)::int from public.timetable_slot where timetable_version_id = :'v' and section_id = :'sec_b'), 3, 'and leaves the other class alone');
select is(public.clear_section_timetable(:'v'::uuid), 3, 'clearing everything removes the rest');

select public.autofill_section_timetable(:'v'::uuid, :'sec_a'::uuid);
select public.publish_timetable(:'v'::uuid, current_date, 'short in this test');
select throws_ok(format('select public.clear_section_timetable(%L)', :'v'), '55000', 'VERSION_IMMUTABLE', 'a published timetable cannot be cleared');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'t_uid')::text, true);
select throws_ok(format('select public.clear_section_timetable(%L)', :'v'), '42501', 'FORBIDDEN', 'a teacher cannot clear the timetable');

select * from finish();
rollback;
