-- Auto-fill places periods only where each day's own timing has them, on the campus's own school days.
begin;
select plan(6);

select public.provision_tenant('test-tt-realweek', 'Real Week Co', 'owner@ttrealweek.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values (:'owner_uid', 'o@ttrealweek.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_uid', :'tenant_id', 'owner', 'Owner');

-- Four periods on a normal day, two on Friday.
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values (:'tenant_id', :'campus_id', 'MORNING', 'STD', 'Standard', true) returning id as std_id \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'std_id', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 4) n;
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values (:'tenant_id', :'campus_id', 'MORNING', 'FRI', 'Friday', false) returning id as fri_id \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'fri_id', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 2) n;
insert into public.bell_calendar_rule (tenant_id, campus_id, shift, bell_template_id, weekday) values (:'tenant_id', :'campus_id', 'MORNING', :'fri_id', 5);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 40) as sec_a \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_subject('URD', 'Urdu', 'اردو') as urd \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, :'eng'::uuid, 12::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, :'urd'::uuid, 12::smallint);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as version_id \gset

-- Monday to Saturday: 5 days × 4 + Friday's 2 = 22 places for 24 periods.
select is(public.autofill_section_timetable(:'version_id', :'sec_a') -> 'placed', '22'::jsonb, 'fills every period the real week has, and no more');
reset role;
select is((select count(*)::int from public.timetable_slot where section_id = :'sec_a' and weekday = 5 and period_no > 2), 0,
  'nothing goes in periods Friday does not have');

-- A school closed on Saturday: Saturday's lessons are not refilled once cleared.
delete from public.timetable_slot where section_id = :'sec_a';
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select is(public.autofill_section_timetable(:'version_id', :'sec_a') -> 'placed', '18'::jsonb, 'a five-day school gets four days of four and a Friday of two');
reset role;
select is((select count(*)::int from public.timetable_slot where section_id = :'sec_a' and weekday = 6), 0, 'nothing on Saturday when the school is closed');

-- A Sunday–Thursday school: Sunday lessons are stored as weekday 0.
delete from public.timetable_slot where section_id = :'sec_a';
update public.campus set working_days = '{7,1,2,3,4}' where id = :'campus_id';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select is(public.autofill_section_timetable(:'version_id', :'sec_a') -> 'placed', '20'::jsonb, 'a Sunday–Thursday school gets five days of four');
reset role;
select is((select count(*)::int from public.timetable_slot where section_id = :'sec_a' and weekday = 0), 4, 'Sunday gets its lessons');

select * from finish();
rollback;
