-- A section's shift and medium can be changed, except a shift change while it has lessons in a timetable.
begin;
select plan(4);

select public.provision_tenant('test-sec-shift', 'Shift Co', 'owner@secshift.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as t_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@secshift.test', 'x', 'authenticated', 'authenticated'), (:'t_uid', 't@secshift.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Ms Sana');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec \gset

select public.set_section_shift_medium(:'sec'::uuid, 'AFTERNOON', 'URDU');
select is((select shift::text || ' ' || medium::text from public.class_section where id = :'sec'), 'AFTERNOON URDU', 'shift and medium change');

select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 1::smallint);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'AFTERNOON'::public.section_shift, 'PM') as v \gset
select public.upsert_timetable_slot(:'v'::uuid, :'sec'::uuid, 1::smallint, 1::smallint, :'eng'::uuid);

select throws_ok(format('select public.set_section_shift_medium(%L, ''MORNING'', ''URDU'')', :'sec'), '23514', 'SECTION_HAS_LESSONS',
  'a section with lessons keeps its shift');
select lives_ok(format('select public.set_section_shift_medium(%L, ''AFTERNOON'', ''ENGLISH'')', :'sec'), 'but its medium can still change');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'t_uid')::text, true);
select throws_ok(format('select public.set_section_shift_medium(%L, ''AFTERNOON'', ''URDU'')', :'sec'), '42501', 'FORBIDDEN', 'a teacher cannot change sections');

select * from finish();
rollback;
