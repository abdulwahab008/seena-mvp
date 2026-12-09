-- Substitution suggestions leave out teachers who are away or gone, saving follows the same rules
-- and refuses holidays, and only the substitute marks a covered period.
begin;
select plan(12);

select public.provision_tenant('test-subs-agree', 'Subs Co', 'owner@subsagree.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as c1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as a_uid \gset
select gen_random_uuid() as b_uid \gset
select gen_random_uuid() as c_uid \gset
select gen_random_uuid() as d_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role)
select u, e, 'x', 'authenticated', 'authenticated' from (values (:'owner_uid'::uuid, 'o@subsagree.test'), (:'a_uid'::uuid, 'a@subsagree.test'),
  (:'b_uid'::uuid, 'b@subsagree.test'), (:'c_uid'::uuid, 'c@subsagree.test'), (:'d_uid'::uuid, 'd@subsagree.test')) x(u, e);
insert into public.app_user (user_id, tenant_id, app_role, full_name, status) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner', 'active'),
  (:'a_uid', :'tenant_id', 'subject_teacher', 'Absent Asma', 'active'),
  (:'b_uid', :'tenant_id', 'subject_teacher', 'Free Bilal', 'active'),
  (:'c_uid', :'tenant_id', 'subject_teacher', 'On-leave Chand', 'active'),
  (:'d_uid', :'tenant_id', 'subject_teacher', 'Left Dania', 'terminated');
insert into public.staff (tenant_id, campus_id, user_id, full_name, employee_code, gender, cnic)
select :'tenant_id', :'campus_id', u, n, c, 'female', k from (values (:'a_uid'::uuid, 'Absent Asma', 'E1', '35202-1111111-1'), (:'c_uid'::uuid, 'On-leave Chand', 'E2', '35202-2222222-2')) x(u, n, c, k);
insert into public.leave_type (tenant_id, code, name_en, entitlement_days) values (:'tenant_id', 'CL', 'Casual', 10);
update public.campus set working_days = '{1,2,3,4,5,6,7}' where id = :'campus_id';
insert into public.bell_template (tenant_id, campus_id, shift, code, name, is_default) values
  (:'tenant_id', :'campus_id', 'MORNING', 'AM', 'Morning', true) returning id as am \gset
insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
values (:'am', 1, 1, 'TEACHING', '08:00', '08:40');
select date_trunc('week', current_date)::date as mon \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, 'A', 30) as sec \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.upsert_class_subject(:'campus_id'::uuid, :'session_id'::uuid, :'c1'::uuid, :'eng'::uuid, 1::smallint);
select public.set_section_subject_teacher(:'sec'::uuid, :'eng'::uuid, :'a_uid'::uuid);
select public.create_timetable_version(:'campus_id'::uuid, :'session_id'::uuid, 'MORNING'::public.section_shift, 'Now') as v \gset
select public.upsert_timetable_slot(:'v'::uuid, :'sec'::uuid, 1::smallint, 1::smallint, :'eng'::uuid, :'a_uid'::uuid) as slot \gset
select public.publish_timetable(:'v'::uuid, :'mon'::date - 7, 'short in this test');

reset role;
insert into public.staff_attendance (tenant_id, campus_id, staff_id, att_date, status, source)
select :'tenant_id', :'campus_id', s.id, :'mon', 'absent', 'manual' from public.staff s where s.user_id = :'a_uid';
insert into public.leave_application (tenant_id, campus_id, staff_id, leave_type_id, from_date, to_date, working_days, status)
select :'tenant_id', :'campus_id', s.id, (select id from public.leave_type where tenant_id = :'tenant_id' limit 1), :'mon', :'mon', 1, 'approved'
  from public.staff s where s.user_id = :'c_uid';
set local role authenticated;

select is((select array_agg(full_name order by full_name) from public.suggest_substitutes(:'slot'::uuid, :'mon'::date)), array['Free Bilal'],
  'only the teacher who is in and still working here is suggested');
select throws_ok(format('select public.create_substitution(%L, %L, %L)', :'slot', :'mon', :'c_uid'), '23514', 'SUBSTITUTE_AWAY',
  'a teacher on leave can''t be given the cover');
select lives_ok(format('select public.create_substitution(%L, %L, %L)', :'slot', :'mon', :'b_uid'), 'the free teacher can');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'a_uid')::text, true);
select ok(not app.fn_teaches_slot(:'slot'::uuid, :'mon'::date), 'the absent teacher no longer marks the covered period');
select ok(app.fn_teaches_slot(:'slot'::uuid, :'mon'::date + 7), 'but marks it on days without cover');
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'b_uid')::text, true);
select ok(app.fn_teaches_slot(:'slot'::uuid, :'mon'::date), 'the substitute marks it');
select ok(exists (select 1 from public.user_notification where user_id = :'b_uid' and kind = 'cover' and title like 'You are covering %'),
  'the substitute is told about the cover');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
reset role;
insert into public.holiday_calendar (tenant_id, campus_id, holiday_date, name) values (:'tenant_id', :'campus_id', :'mon'::date + 7, 'Quaid Day');
set local role authenticated;
select throws_ok(format('select public.create_substitution(%L, %L, %L)', :'slot', :'mon'::date + 7, :'b_uid'), '23514', 'SUB_DATE_HOLIDAY',
  'no cover is given on a holiday');

-- A cover flagged for review can be kept, and any cover can be removed (by the people who assign them).
select id as sub_id from public.timetable_substitution where slot_id = :'slot' and sub_date = :'mon' \gset
update public.timetable_substitution set status = 'review' where id = :'sub_id';
select public.set_substitution_outcome(:'sub_id'::uuid, true);
select is((select status::text from public.timetable_substitution where id = :'sub_id'), 'active', 'a reviewed cover can be kept');
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'b_uid')::text, true);
select throws_ok(format('select public.set_substitution_outcome(%L, false)', :'sub_id'), '42501', 'FORBIDDEN', 'a teacher cannot remove a cover');
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.set_substitution_outcome(:'sub_id'::uuid, false);
select is((select count(*)::int from public.timetable_substitution where id = :'sub_id'), 0, 'and the owner can remove it');
reset role;
select ok(exists (select 1 from public.user_notification where user_id = :'b_uid' and title like 'Cover cancelled: %'),
  'and told when it is taken away');

select * from finish();
rollback;
