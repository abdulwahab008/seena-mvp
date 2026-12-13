-- pgTAP tests for 20270121010000_audit_calendar_times.sql (audit finding CAL-01).
--
-- The calendar screen now saves the typed date and time as Pakistan time, and the days of a
-- calendar holiday are Pakistan days. The one-off move of the rows saved the old way is checked on
-- rows written here the old way, with the same expression the migration uses.
begin;
select plan(17);

select public.provision_tenant('test-audit-cal-co', 'Audit Calendar Co', 'owner@auditcal.test');
select id as tenant_id from public.tenant where slug = 'test-audit-cal-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
-- Every weekday is a school day here, so only the holiday decides the answers below.
update public.campus set working_days = '{1,2,3,4,5,6,7}' where id = :'campus_id';

select app.fn_karachi_today() as today \gset
select (:'today'::date + 10) as hol \gset
select (:'today'::date + 20) as old_day \gset
select (:'today'::date + 30) as old_timed \gset

select gen_random_uuid() as owner_id \gset
select gen_random_uuid() as teacher_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
select u, u::text || '@auditcal.test', 'x', now(), 'authenticated', 'authenticated'
  from unnest(array[:'owner_id', :'teacher_id']::uuid[]) u;
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_id', :'tenant_id', 'owner', 'Owner'),
  (:'teacher_id', :'tenant_id', 'class_teacher', 'Class Teacher');
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text as owner_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'teacher_id')::text as teacher_claims \gset

-- ══ A holiday saved the new way: the typed day, in Pakistan time ═════════════════════════════════
-- The form sends one date and time for an all-day event; midnight in Pakistan is 19:00 UTC of the
-- day before, which is the case the old UTC reading got wrong.
insert into public.campus_event (tenant_id, campus_id, title, event_type, starts_at, ends_at, is_all_day)
values (:'tenant_id', :'campus_id', 'Founders Day', 'holiday', (:'hol' || ' 00:00+05')::timestamptz, (:'hol' || ' 00:00+05')::timestamptz, true);

select is(app.resolve_attendance_holiday_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, :'hol'::date), 'Founders Day',
  'CAL-01: a holiday typed for a day is a holiday on that day');
select is(app.resolve_attendance_holiday_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, :'hol'::date - 1), null,
  'CAL-01: and not on the day before');
select is(app.resolve_attendance_holiday_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, :'hol'::date + 1), null,
  'CAL-01: and not on the day after');
select is(public.is_working_day(:'campus_id'::uuid, :'hol'::date), false, 'CAL-01: it is not a working day');
select is(public.is_working_day(:'campus_id'::uuid, :'hol'::date - 1), true, 'CAL-01: the day before is');

-- A holiday that runs to the last minute of its last day stays inside that day.
insert into public.campus_event (tenant_id, campus_id, title, event_type, starts_at, ends_at, is_all_day)
values (:'tenant_id', :'campus_id', 'Winter Break', 'holiday', ((:'hol'::date + 3)::text || ' 00:00+05')::timestamptz, ((:'hol'::date + 4)::text || ' 23:59+05')::timestamptz, true);
select is(app.resolve_attendance_holiday_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, :'hol'::date + 4), 'Winter Break',
  'CAL-01: the last day of a break is a holiday');
select is(app.resolve_attendance_holiday_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, :'hol'::date + 5), null,
  'CAL-01: the day after a break that ends at 23:59 is not');

-- ══ Rows saved the old way are moved once ════════════════════════════════════════════════════════
-- Before this change the typed time was stored as if it were UTC.
insert into public.campus_event (tenant_id, campus_id, title, event_type, starts_at, ends_at, is_all_day)
values (:'tenant_id', :'campus_id', 'Old Holiday', 'holiday', (:'old_day' || ' 00:00+00')::timestamptz, (:'old_day' || ' 23:59+00')::timestamptz, true)
returning id as old_holiday_id \gset
insert into public.campus_event (tenant_id, campus_id, title, event_type, starts_at, ends_at, is_all_day)
values (:'tenant_id', :'campus_id', 'Old Parents Meeting', 'ptm', (:'old_timed' || ' 09:00+00')::timestamptz, (:'old_timed' || ' 11:30+00')::timestamptz, false)
returning id as old_ptm_id \gset
insert into public.campus_event_override (event_id, campus_id, override_type, starts_at, ends_at, reason)
values (:'old_ptm_id', :'campus_id', 'rescheduled', ((:'old_timed'::date + 1)::text || ' 10:00+00')::timestamptz, null, 'Hall booked');

-- The migration's own statements, on these rows only.
update public.campus_event
   set starts_at = (starts_at at time zone 'UTC') at time zone 'Asia/Karachi',
       ends_at   = (ends_at   at time zone 'UTC') at time zone 'Asia/Karachi'
 where id in (:'old_holiday_id', :'old_ptm_id');
update public.campus_event_override
   set starts_at = (starts_at at time zone 'UTC') at time zone 'Asia/Karachi',
       ends_at   = (ends_at   at time zone 'UTC') at time zone 'Asia/Karachi'
 where event_id = :'old_ptm_id';

select is(
  (select to_char(starts_at at time zone 'Asia/Karachi', 'YYYY-MM-DD HH24:MI') || ' to ' || to_char(ends_at at time zone 'Asia/Karachi', 'HH24:MI')
     from public.campus_event where id = :'old_ptm_id'),
  :'old_timed' || ' 09:00 to 11:30',
  'CAL-01: a meeting typed for 09:00 is at 09:00 Pakistan time after the move (it was shown at 14:00)');
select is(
  (select to_char(starts_at at time zone 'Asia/Karachi', 'YYYY-MM-DD HH24:MI') from public.campus_event_override where event_id = :'old_ptm_id'),
  (:'old_timed'::date + 1)::text || ' 10:00',
  'CAL-01: a campus change to an event is moved the same way');
select is((select ends_at from public.campus_event_override where event_id = :'old_ptm_id'), null, 'CAL-01: and an empty end stays empty');
select is(
  (select string_agg((:'old_day'::date + g)::text, ',' order by g)
     from generate_series(-1, 1) g
    where app.resolve_attendance_holiday_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, :'old_day'::date + g) = 'Old Holiday'),
  :'old_day',
  'CAL-01: a holiday saved the old way is still a holiday on its own day only');

-- ══ The count for a holiday entered after the day (recompute) uses Pakistan days ═════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1'::uuid, 'A', 40) as section_id \gset
select public.assign_class_teacher(:'section_id'::uuid, :'teacher_id'::uuid, (:'today'::date - 60));
select public.set_attendance_policy(p_campus_id => :'campus_id'::uuid, p_session_id => :'session_id'::uuid, p_lock_window_hours => 24, p_min_attendance_pct => 75);
select public.create_student(:'campus_id'::uuid, 'Plain Pupil', '2015-01-01'::date, 'male') as s1 \gset
select public.enrol_student(:'section_id'::uuid, :'s1'::uuid) as e1 \gset
reset role;
update public.enrolment set joined_on = :'today'::date - 60 where id = :'e1';
set local role authenticated;
select set_config('request.jwt.claims', :'teacher_claims', true);
select lives_ok(
  format($$ select public.save_attendance_register(%L, %L, %L) $$, :'section_id', :'today', jsonb_build_array(jsonb_build_object('enrolment_id', :'e1', 'status', 'present'))),
  'today''s register is saved');
reset role;
insert into public.campus_event (tenant_id, campus_id, title, event_type, starts_at, ends_at, is_all_day)
values (:'tenant_id', :'campus_id', 'Declared Late', 'holiday', (:'today' || ' 00:00+05')::timestamptz, (:'today' || ' 00:00+05')::timestamptz, true)
returning id as late_id \gset
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is((public.recompute_past_holiday_impact(:'late_id'::uuid) ->> 'affected_attendance_records')::int, 1,
  'CAL-01: a holiday declared for today counts today''s register, not yesterday''s');
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok(format($$ select public.recompute_past_holiday_impact(%L) $$, :'late_id'), '42501', null, 'the count stays closed to visitors who are not signed in');
reset role;

-- ══ The move keeps the old times, and is never done twice ══════════════════════════════════════
select ok(not has_table_privilege('authenticated', 'app.calendar_time_fix_backup', 'select'),
  'CAL-01: signed-in users cannot read the backup of the old times');
select is(
  (select count(*)::int from information_schema.columns
    where table_schema = 'app' and table_name = 'calendar_time_fix_backup'
      and column_name in ('table_name', 'row_id', 'old_starts_at', 'old_ends_at', 'new_starts_at', 'new_ends_at')),
  6,
  'CAL-01: the backup holds each moved row''s old and new times, so the move can be undone'
);
select is(
  (select count(*)::int from pg_constraint
    where conrelid = 'app.calendar_time_fix_backup'::regclass and contype = 'p'
      and pg_get_constraintdef(oid) = 'PRIMARY KEY (table_name, row_id)'),
  1,
  'CAL-01: a row is in the backup once, so running the move again does not move it again'
);

select * from finish();
rollback;
