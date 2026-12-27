-- Practicals come as two periods in a row, and elective groups each get a room of their own.
begin;
select plan(5);

select public.provision_tenant('test-doubles', 'Doubles Co', 'owner@doubles.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as c2 from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
select gen_random_uuid() as owner_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values (:'owner_uid', 'o@doubles.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_uid', :'tenant_id', 'owner', 'Owner');
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
select :'am', n, n, 'TEACHING', make_time(7 + n, 0, 0), make_time(7 + n, 40, 0) from generate_series(1, 6) n;
insert into public.room (tenant_id, campus_id, code, name, room_type, capacity) values
  (:'tenant_id', :'campus_id', 'R1', 'Room 1', 'CLASSROOM', 40),
  (:'tenant_id', :'campus_id', 'R2', 'Room 2', 'CLASSROOM', 40),
  (:'tenant_id', :'campus_id', 'R3', 'Room 3', 'CLASSROOM', 40);
select id as r1 from public.room where tenant_id = :'tenant_id' and code = 'R1' \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec_a \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c2'::uuid, 'A', 30) as sec_b \gset
update public.class_section set home_room_id = :'r1' where id = :'sec_b';
select public.create_subject('PHY', 'Physics', 'فزکس') as phy \gset
select public.create_subject('BIO', 'Biology', 'حیاتیات') as bio \gset
select public.create_subject('CMP', 'Computer', 'کمپیوٹر') as cmp \gset
select public.set_subject_double_periods(:'phy'::uuid, 2::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'phy'::uuid, 5::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c2'::uuid, :'bio'::uuid, 2::smallint, null, false, 1::smallint, 1::smallint);
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c2'::uuid, :'cmp'::uuid, 2::smallint, null, false, 1::smallint, 1::smallint);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Draft') as v \gset

select public.autofill_section_timetable(:'v'::uuid, :'sec_a'::uuid);
select is((select count(*)::int from public.timetable_slot a join public.timetable_slot b
             on b.timetable_version_id = a.timetable_version_id and b.section_id = a.section_id and b.weekday = a.weekday
            and b.period_no = a.period_no + 1 and b.subject_id = a.subject_id
          where a.timetable_version_id = :'v' and a.section_id = :'sec_a'), 2, 'Physics has two double periods');
select is((select count(*)::int from public.timetable_slot where timetable_version_id = :'v' and section_id = :'sec_a'), 5, 'and one single, five in all');
select is((select count(distinct weekday)::int from public.timetable_slot where timetable_version_id = :'v' and section_id = :'sec_a'), 3, 'on three different days');

select public.autofill_section_timetable(:'v'::uuid, :'sec_b'::uuid);
select is((select count(*)::int from public.timetable_slot where timetable_version_id = :'v' and section_id = :'sec_b' and room_id is null), 0,
  'every elective group has a room');
select ok((select bool_and(n = 2) from (select count(distinct room_id) n from public.timetable_slot
           where timetable_version_id = :'v' and section_id = :'sec_b' group by weekday, period_no) x),
  'the two groups of a period are in different rooms');

select * from finish();
rollback;
