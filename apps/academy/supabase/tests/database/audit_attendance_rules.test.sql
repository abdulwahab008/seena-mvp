-- pgTAP tests for 20270115010000_audit_attendance_rules.sql
-- (audit findings ACAD-07, ACAD-08, ACAD-09, ACAD-10 and the correction part of ACAD-16).
--
-- The register now refuses a weekly off day, so this school works all seven days: the file has to
-- pass whatever day of the week it runs on. The off-day rule itself is tested by taking today's
-- weekday out of the campus's school days and putting it back.
begin;
select plan(52);

select public.provision_tenant('test-audit-att-co', 'Audit Attendance Co', 'owner@auditatt.test');
select id as tenant_id from public.tenant where slug = 'test-audit-att-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
insert into public.campus (tenant_id, name, code) values (:'tenant_id', 'Second Campus', 'C2') returning id as campus2_id \gset
update public.campus set working_days = '{1,2,3,4,5,6,7}' where tenant_id = :'tenant_id';

select app.fn_karachi_today() as today \gset
select extract(isodow from :'today'::date)::int as today_dow \gset
select date_trunc('month', :'today'::date)::date as month_start \gset

select gen_random_uuid() as owner_id \gset
select gen_random_uuid() as principal_id \gset
select gen_random_uuid() as teacher_id \gset
select gen_random_uuid() as cover_id \gset
select gen_random_uuid() as stranger_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
select u, u::text || '@auditatt.test', 'x', now(), 'authenticated', 'authenticated'
  from unnest(array[:'owner_id', :'principal_id', :'teacher_id', :'cover_id', :'stranger_id']::uuid[]) u;
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_id', :'tenant_id', 'owner', 'Owner'),
  (:'principal_id', :'tenant_id', 'principal', 'Principal'),
  (:'teacher_id', :'tenant_id', 'class_teacher', 'Class Teacher'),
  (:'cover_id', :'tenant_id', 'subject_teacher', 'Cover Teacher'),
  (:'stranger_id', :'tenant_id', 'subject_teacher', 'Another Teacher');

select json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text as owner_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'principal_id')::text as principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus2_id'), 'sub', :'stranger_id')::text as other_principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'vice_principal', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'stranger_id')::text as vp_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'vice_principal', 'campus_ids', json_build_array(:'campus2_id'), 'sub', :'stranger_id')::text as other_vp_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'teacher_id')::text as teacher_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'cover_id')::text as cover_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'stranger_id')::text as stranger_claims \gset

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1'::uuid, 'A', 40) as section_id \gset
select public.assign_class_teacher(:'section_id'::uuid, :'teacher_id'::uuid, (:'today'::date - 60));
select public.set_attendance_policy(p_campus_id => :'campus_id'::uuid, p_session_id => :'session_id'::uuid, p_lock_window_hours => 24, p_min_attendance_pct => 75);
select public.create_student(:'campus_id'::uuid, 'Plain Pupil', '2015-01-01'::date, 'male') as s1 \gset
select public.enrol_student(:'section_id'::uuid, :'s1'::uuid) as e1 \gset
select public.create_student(:'campus_id'::uuid, 'On Leave', '2015-01-01'::date, 'female') as s2 \gset
select public.enrol_student(:'section_id'::uuid, :'s2'::uuid) as e2 \gset
select public.create_student(:'campus_id'::uuid, 'Leave Later', '2015-01-01'::date, 'male') as s3 \gset
select public.enrol_student(:'section_id'::uuid, :'s3'::uuid) as e3 \gset

reset role;
-- The pupils have been in the section for a while, so past days belong to them.
update public.enrolment set joined_on = :'today'::date - 60 where id in (:'e1', :'e2', :'e3');
-- Approved leave for the second pupil, today and tomorrow.
insert into public.student_leave_application (tenant_id, campus_id, session_id, enrolment_id, applied_by_user_id, applied_via, from_date, to_date, reason_category, status)
select :'tenant_id', :'campus_id', :'session_id', :'e2', :'owner_id', 'office', :'today'::date, :'today'::date + 1, (enum_range(null::public.student_leave_category))[1], 'approved';
-- A timetable slot of the section whose teacher is the class teacher, covered today by the cover teacher.
insert into public.subject (tenant_id, code, name_en, name_ur) values (:'tenant_id', 'AUD-ENG', 'English', 'انگریزی') returning id as subject_id \gset
insert into public.timetable_version (tenant_id, campus_id, session_id, shift, name, status, published_at, version_no, effective_from)
values (:'tenant_id', :'campus_id', :'session_id', 'MORNING', 'Audit timetable', 'PUBLISHED', now(), 1, :'today'::date - 30) returning id as ver \gset
insert into public.timetable_slot (tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no, subject_id, staff_id)
values (:'tenant_id', :'campus_id', :'ver', :'section_id', extract(dow from :'today'::date)::int, 1, :'subject_id', :'teacher_id') returning id as slot_id \gset
insert into public.timetable_substitution (tenant_id, campus_id, slot_id, sub_date, absent_staff_id, substitute_staff_id, reason)
values (:'tenant_id', :'campus_id', :'slot_id', :'today'::date, :'teacher_id', :'cover_id', 'other');
set local role authenticated;

select jsonb_build_array(jsonb_build_object('enrolment_id', :'e1', 'status', 'present')) as one_mark \gset

-- ══ ACAD-09: days on which there is no register ══════════════════════════════════════════════
select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today'::date + 1, :'one_mark'),
  '55000', 'ATT_FUTURE_DATE', 'ACAD-09: tomorrow''s register is refused'
);
select throws_ok(
  format($$ select public.rpc_bulk_mark_attendance(%L, %L, '[]'::jsonb) $$, :'section_id', :'today'::date + 1),
  '55000', 'ATT_FUTURE_DATE', 'ACAD-09: also through the quick register'
);

reset role;
update public.campus set working_days = (select array_agg(d) from generate_series(1, 7) d where d <> :today_dow)::smallint[] where id = :'campus_id';
set local role authenticated;
select throws_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today', :'one_mark'),
  '55000', 'NOT_A_SCHOOL_DAY', 'ACAD-09: a weekly off day has no register'
);
-- is_working_day is closed to signed-in users (server jobs only), so it is asked as the database owner.
reset role;
select is(public.is_working_day(:'campus_id'::uuid, :'today'::date), false, 'ACAD-07: and it is not a working day for anything else either');
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is(
  (public.run_unmarked_attendance_check(:'campus_id'::uuid, :'today'::date) ->> 'reason'),
  'Not a school day', 'ACAD-07: the unmarked-register check does not chase a weekly off day'
);
select is((public.register_day_info(:'section_id'::uuid, :'today'::date) ->> 'weekly_off')::boolean, true, 'the screen is told it is a weekly off day');
reset role;
update public.campus set working_days = '{1,2,3,4,5,6,7}' where id = :'campus_id';

-- A holiday entered on the school calendar (the screen saves the typed date and time as Pakistan time).
insert into public.campus_event (tenant_id, campus_id, title, event_type, starts_at, ends_at)
values (:'tenant_id', :'campus_id', 'Founders Day', 'holiday', (:'today' || ' 00:00+05')::timestamptz, (:'today' || ' 23:59+05')::timestamptz)
returning id as event_id \gset
set local role authenticated;
select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today', :'one_mark'),
  '55000', 'HOLIDAY:Founders Day', 'ACAD-07: a holiday on the school calendar closes the register'
);
select set_config('request.jwt.claims', :'owner_claims', true);
select is(public.working_days_between(:'campus_id'::uuid, :'today'::date, :'today'::date), 0::numeric, 'ACAD-07: and is not counted as a working day');
select is((public.register_day_info(:'section_id'::uuid, :'today'::date) ->> 'holiday'), 'Founders Day', 'the screen is told which holiday it is');
reset role;
delete from public.campus_event where id = :'event_id';

-- A section of next year: today is outside its school year.
insert into public.academic_session (tenant_id, campus_id, name, starts_on, ends_on)
values (:'tenant_id', :'campus_id', 'next year', :'today'::date + 400, :'today'::date + 700) returning id as next_session \gset
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_section(:'campus_id'::uuid, :'next_session'::uuid, :'class1'::uuid, 'A', 40) as next_section \gset
select public.set_attendance_policy(p_campus_id => :'campus_id'::uuid, p_session_id => :'next_session'::uuid, p_lock_window_hours => 24);
select throws_ok(
  format($$ select public.save_attendance_register(%L, %L, '[]'::jsonb) $$, :'next_section', :'today'),
  '55000', 'ATT_OUTSIDE_SESSION', 'ACAD-09: a date outside the section''s school year is refused'
);

-- ══ ACAD-08: who can take the register ═══════════════════════════════════════════════════════
select set_config('request.jwt.claims', :'stranger_claims', true);
select throws_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today', :'one_mark'),
  '42501', 'FORBIDDEN', 'a teacher with no tie to the section cannot mark it'
);
select set_config('request.jwt.claims', :'other_vp_claims', true);
select throws_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today', :'one_mark'),
  '42501', 'FORBIDDEN', 'ACAD-08: nor a vice principal of another campus'
);
select set_config('request.jwt.claims', :'other_principal_claims', true);
select throws_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today', :'one_mark'),
  '42501', 'FORBIDDEN', 'ACAD-16: nor a principal of another campus'
);
select set_config('request.jwt.claims', :'cover_claims', true);
select lives_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today', :'one_mark'),
  'ACAD-08: the teacher covering for the class teacher today can mark the register'
);
select is((select count(*)::int from public.my_cover_sections(:'today'::date)), 1, 'ACAD-08: and is offered the section');
select set_config('request.jwt.claims', :'vp_claims', true);
select lives_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today', :'one_mark'),
  'ACAD-08: a vice principal of the campus can mark the register'
);

-- ══ ACAD-10: approved leave reaches the register ═════════════════════════════════════════════
select set_config('request.jwt.claims', :'teacher_claims', true);
select public.rpc_bulk_mark_attendance(:'section_id'::uuid, :'today'::date, '[]'::jsonb);
select is((select status::text from public.attendance_day where enrolment_id = :'e2' and attendance_date = :'today'), 'excused', 'ACAD-10: a pupil on approved leave defaults to excused');
select is((select status::text from public.attendance_day where enrolment_id = :'e1' and attendance_date = :'today'), 'present', 'everyone else still defaults to present');
select is((public.register_day_info(:'section_id'::uuid, :'today'::date) -> 'on_leave'), jsonb_build_array(:'e2'), 'ACAD-10: the screen is told who is on leave');
select public.rpc_bulk_mark_attendance(:'section_id'::uuid, :'today'::date, jsonb_build_array(jsonb_build_object('enrolment_id', :'e2', 'status', 'absent')));
select is((select status::text from public.attendance_day where enrolment_id = :'e2' and attendance_date = :'today'), 'excused', 'ACAD-10: marked absent while on approved leave is stored as excused');
select public.rpc_bulk_mark_attendance(:'section_id'::uuid, :'today'::date, jsonb_build_array(jsonb_build_object('enrolment_id', :'e2', 'status', 'present')));
select is((select status::text from public.attendance_day where enrolment_id = :'e2' and attendance_date = :'today'), 'present', 'ACAD-10: a pupil who came in anyway can still be marked present');

-- Leave approved after the register was taken.
select public.rpc_bulk_mark_attendance(:'section_id'::uuid, :'today'::date, jsonb_build_array(jsonb_build_object('enrolment_id', :'e3', 'status', 'absent')));
select is((select status::text from public.attendance_day where enrolment_id = :'e3' and attendance_date = :'today'), 'absent', 'a pupil with no leave is absent');
reset role;
insert into public.student_leave_application (tenant_id, campus_id, session_id, enrolment_id, applied_by_user_id, applied_via, from_date, to_date, reason_category)
select :'tenant_id', :'campus_id', :'session_id', :'e3', :'owner_id', 'office', :'today'::date, :'today'::date, (enum_range(null::public.student_leave_category))[1]
returning id as late_leave \gset
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.decide_student_leave(:'late_leave'::uuid, true);
select is((select status::text || '|' || corrected::text from public.attendance_day where enrolment_id = :'e3' and attendance_date = :'today'), 'excused|true', 'ACAD-10: approving the leave turns the absent mark into excused');
reset role;
select is(
  (select count(*)::int from public.attendance_audit where enrolment_id = :'e3' and attendance_date = :'today' and old_status = 'absent' and new_status = 'excused'),
  1, 'ACAD-10: with a line in the attendance audit trail'
);

-- ══ ACAD-08: a missed register ═══════════════════════════════════════════════════════════════
-- An absence rule is switched on, so a message would be queued for any new absent mark.
insert into public.comm_trigger_rule (tenant_id, name, event_type, condition, channel, is_enabled)
values (:'tenant_id', 'Absent today', 'attendance_absent', '{}', 'sms', true) returning id as rule_id \gset
select (:'today'::date - 3) as missed \gset
set local role authenticated;
select jsonb_build_array(jsonb_build_object('enrolment_id', :'e1', 'status', 'absent')) as missed_marks \gset

select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok(
  format($$ select public.backfill_attendance_register(%L, %L, %L, 'The class teacher was away that day') $$, :'section_id', :'missed', :'missed_marks'),
  '42501', 'FORBIDDEN', 'ACAD-08: a class teacher cannot fill in a missed register alone'
);
select set_config('request.jwt.claims', :'other_vp_claims', true);
select throws_ok(
  format($$ select public.backfill_attendance_register(%L, %L, %L, 'The class teacher was away that day') $$, :'section_id', :'missed', :'missed_marks'),
  '42501', 'FORBIDDEN', 'ACAD-08: nor a vice principal of another campus'
);
select set_config('request.jwt.claims', :'vp_claims', true);
select throws_ok(
  format($$ select public.backfill_attendance_register(%L, %L, %L, 'late') $$, :'section_id', :'missed', :'missed_marks'),
  '23514', 'REASON_TOO_SHORT', 'ACAD-08: a reason is required'
);
select throws_ok(
  format($$ select public.backfill_attendance_register(%L, %L, '[]'::jsonb, 'The class teacher was away that day') $$, :'section_id', :'today'),
  '55000', 'ATT_NOT_LOCKED', 'ACAD-08: a day that is still open is marked in the usual way'
);
select throws_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'missed', :'missed_marks'),
  '55000', 'ATT_LOCKED', 'the ordinary register is still locked for that day'
);
select public.backfill_attendance_register(:'section_id'::uuid, :'missed'::date, :'missed_marks'::jsonb, 'The class teacher was away that day') as filled \gset
select is((:'filled'::jsonb ->> 'saved')::int, 3, 'ACAD-08: a vice principal fills in the whole missed register in one go');
select is((select status::text from public.attendance_day where enrolment_id = :'e1' and attendance_date = :'missed'), 'absent', 'with the marks given');
select is((select status::text from public.attendance_day where enrolment_id = :'e2' and attendance_date = :'missed'), 'present', 'and present for everyone else');
select public.backfill_attendance_register(:'section_id'::uuid, :'missed'::date, '[]'::jsonb, 'Trying a second time over') as refilled \gset
select is((:'refilled'::jsonb ->> 'saved')::int || '/' || (:'refilled'::jsonb ->> 'already_marked')::int, '0/3', 'ACAD-08: a second go changes nothing: existing marks go through a correction');
reset role;
select is(
  (select count(*)::int from public.attendance_audit where attendance_date = :'missed' and enrolment_id in (:'e1', :'e2', :'e3') and reason like 'Missed register filled in:%'),
  3, 'ACAD-08: every filled-in mark is in the attendance audit trail'
);
select is(
  (select count(*)::int from public.comm_trigger_fire where rule_id = :'rule_id' and fire_key = :'missed'),
  0, 'ACAD-08: no absence message is queued for a day that is already past'
);

-- ══ ACAD-16: corrections ═════════════════════════════════════════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok(
  format($$ select public.request_attendance_correction(%L, %L, 'present', 'He was in class all day long') $$, :'e1', :'today'::date + 2),
  '55000', 'ATT_FUTURE_DATE', 'ACAD-16: a correction cannot be asked for a future date'
);
select set_config('request.jwt.claims', :'other_principal_claims', true);
select throws_ok(
  format($$ select public.request_attendance_correction(%L, %L, 'present', 'He was in class all day long') $$, :'e1', :'missed'),
  '42501', 'FORBIDDEN', 'ACAD-16: a principal of another campus cannot ask for a correction here'
);
select set_config('request.jwt.claims', :'principal_claims', true);
select public.request_attendance_correction(:'e1'::uuid, :'missed'::date, 'present', 'He was in class all day long') as corr_id \gset
select throws_ok(
  format($$ select public.approve_attendance_correction(%L, 'looks right to me') $$, :'corr_id'),
  '42501', 'CORRECTION_SELF_APPROVAL', 'ACAD-16: a principal cannot approve their own request'
);
select set_config('request.jwt.claims', :'other_principal_claims', true);
select throws_ok(
  format($$ select public.approve_attendance_correction(%L, 'looks right to me') $$, :'corr_id'),
  '42501', 'FORBIDDEN', 'ACAD-16: a principal of another campus cannot approve it'
);
select throws_ok(
  format($$ select public.reject_attendance_correction(%L, 'not in my campus at all') $$, :'corr_id'),
  '55000', 'CORRECTION_NOT_PENDING', 'ACAD-16: or reject it'
);
select set_config('request.jwt.claims', :'owner_claims', true);
select lives_ok(format($$ select public.approve_attendance_correction(%L, 'checked with the teacher') $$, :'corr_id'), 'ACAD-16: the owner approves it');
select is((select status::text from public.attendance_day where enrolment_id = :'e1' and attendance_date = :'missed'), 'present', 'and the mark changes');

-- ══ ACAD-07: one percentage ══════════════════════════════════════════════════════════════════
-- The first pupil gets twenty more recorded days well in the past: 12 absent, 4 present, 4 excused.
reset role;
insert into public.attendance_day (tenant_id, campus_id, session_id, section_id, enrolment_id, attendance_date, status, source)
select :'tenant_id', :'campus_id', :'session_id', :'section_id', :'e1', :'today'::date - 9 - g,
       (case when g <= 12 then 'absent' when g <= 16 then 'present' else 'excused' end)::public.student_attendance_status, 'web'
  from generate_series(1, 20) g;
-- This campus counts an excused day as attended.
insert into public.attendance_status_weight (tenant_id, campus_id, session_id, status, weight)
values (:'tenant_id', :'campus_id', :'session_id', 'excused', 1);
-- What the single formula should give for the pupil over the whole year so far.
select count(*)::int as e1_marked,
       sum(case status when 'present' then 1 when 'late' then 1 when 'half_day' then 0.5 when 'excused' then 1 else 0 end)::numeric as e1_attended
  from public.attendance_day where enrolment_id = :'e1' \gset
select round(:e1_attended::numeric / :e1_marked * 100, 2) as e1_pct \gset

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.evaluate_attendance_shortage(:'campus_id'::uuid, :'session_id'::uuid);
select is(
  (select pct_at_warning from public.attendance_shortage_warning where enrolment_id = :'e1' and status = 'open'),
  :e1_pct::numeric,
  'ACAD-07: the shortage warning uses the campus''s weights, over the days the register was taken'
);

-- The monthly summary: school days follow the campus's own week, and only days up to today count.
reset role;
update public.campus set working_days = '{1,2,3,4,5}' where id = :'campus_id';
select count(*)::int as weekdays_so_far
  from generate_series(:'month_start'::timestamp, :'today'::timestamp, interval '1 day') d where extract(isodow from d) <= 5 \gset
select count(*)::int as month_marked,
       sum(case status when 'present' then 1 when 'late' then 1 when 'half_day' then 0.5 when 'excused' then 1 else 0 end)::numeric as month_attended
  from public.attendance_day where enrolment_id = :'e1' and attendance_date between :'month_start' and :'today' \gset
set local role authenticated;
select public.compute_month_attendance(:'campus_id'::uuid, extract(year from :'today'::date)::int, extract(month from :'today'::date)::int);
select is(
  (select working_days from public.attendance_month_summary where enrolment_id = :'e1' and year = extract(year from :'today'::date) and month = extract(month from :'today'::date)),
  :weekdays_so_far,
  'ACAD-07: school days are the campus''s own (Monday to Friday here), and only those up to today'
);
select is(
  (select marked_days from public.attendance_month_summary where enrolment_id = :'e1' and year = extract(year from :'today'::date) and month = extract(month from :'today'::date)),
  :month_marked,
  'ACAD-07: the days the register was taken are kept beside them'
);
select is(
  (select attendance_pct from public.attendance_month_summary where enrolment_id = :'e1' and year = extract(year from :'today'::date) and month = extract(month from :'today'::date)),
  round(:month_attended::numeric / :month_marked * 100, 2),
  'ACAD-07: the monthly percentage is days attended over days marked, with the same weights'
);
-- Next month has not happened: nothing is counted for it.
select public.compute_month_attendance(:'campus_id'::uuid, extract(year from :'today'::date + interval '1 month')::int, extract(month from :'today'::date + interval '1 month')::int);
select is(
  (select working_days::text || '|' || marked_days::text || '|' || coalesce(attendance_pct::text, 'none')
     from public.attendance_month_summary
    where enrolment_id = :'e1' and year = extract(year from :'today'::date + interval '1 month') and month = extract(month from :'today'::date + interval '1 month')),
  '0|0|none',
  'ACAD-07: a month that has not started counts no days at all'
);
-- Staff leave counts follow the same week.
select is(
  public.working_days_between(:'campus_id'::uuid, :'month_start'::date, :'today'::date),
  :weekdays_so_far::numeric,
  'ACAD-07: working days between two dates use the same definition'
);
reset role;
select is(
  (app.fn_report_card_attendance(:'e1'::uuid, :'session_id'::uuid) ->> 'marked_days')::int,
  (select sum(marked_days)::int from public.attendance_month_summary where enrolment_id = :'e1' and session_id = :'session_id'),
  'ACAD-07: the report card adds up the days marked'
);
select is(
  (app.fn_report_card_attendance(:'e1'::uuid, :'session_id'::uuid) ->> 'pct')::numeric,
  (select round(sum(present_days) / sum(marked_days) * 100, 2) from public.attendance_month_summary where enrolment_id = :'e1' and session_id = :'session_id'),
  'ACAD-07: and its percentage is days attended over days marked'
);

-- The helpers are not open to the outside.
select is(has_function_privilege('anon', 'public.backfill_attendance_register(uuid, date, jsonb, text)', 'execute'), false, 'a visitor cannot call the back-fill');
select is(has_function_privilege('authenticated', 'app.fn_attendance_tally(uuid, date, date)', 'execute'), false, 'the tally helper is closed to signed-in users');

select * from finish();
rollback;
