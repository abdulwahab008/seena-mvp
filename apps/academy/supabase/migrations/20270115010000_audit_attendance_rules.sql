-- Attendance rules (audit findings ACAD-07, ACAD-08, ACAD-09, ACAD-10 and the correction part of ACAD-16).
--
-- What was wrong
--   * A "school day" had three different meanings. The monthly percentage treated every day except
--     Sunday as a school day, whatever the campus's own school days said, so a campus that is off on
--     Saturday lost about a sixth of every pupil's percentage. It also counted the days of the month
--     that had not happened yet.
--   * Holidays live in two places. The register read only the old holiday list, which no screen
--     writes to; a holiday entered on the school calendar never reached the register, the unmarked
--     register check or the percentage.
--   * The shortage warning and the monthly summary used different sums for the same percentage.
--   * The register accepted tomorrow's date, a Sunday and a date outside the school year.
--   * A register nobody marked could never be filled in: after the lock, the only way was one
--     correction request and one approval per pupil. Vice principals and cover teachers could not
--     mark at all.
--   * Approved leave never reached the register: the pupil defaulted to present, and if marked
--     absent the parent was sent an absence message.
--   * A principal could request, approve or reject a correction in a campus that is not theirs, and
--     approve their own request.
--
-- What this file does
--   * One definition of a school day: a weekday the campus works (campus.working_days) that is not a
--     holiday, where a holiday is a row of the old list or a holiday on the school calendar.
--   * One percentage: weighted days attended divided by the days the register was taken, up to
--     today. The monthly summary, the shortage warning and the report card all use it. The summary
--     also keeps the number of school days so far, so a missed register shows as a gap instead of
--     as an absence against every pupil.
--   * The register refuses a future date, a weekly off day, a holiday and a date outside the
--     section's school year. A vice principal of the campus and the teacher covering for the class
--     teacher that day can mark it.
--   * A missed register can be filled in once, with a reason, by the owner, a principal or a vice
--     principal. Every row is written to the attendance audit trail and no absence message is sent
--     for a day that is already past.
--   * Approved leave is stored as "excused": by default when the register is saved, in place of an
--     "absent" mark, and for rows already marked absent when the leave is approved later.
--   * Corrections: campus scope for principals, no future dates, and a principal cannot approve a
--     request they made themselves (an owner can).

set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------
-- 1. One definition of a holiday and of a school day
-- ---------------------------------------------------------------------------------------------

-- The calendar screen saves the date and time exactly as typed, with no time zone, so the stored
-- value read in UTC gives back the day the user chose. This is the one place that reads a
-- calendar holiday's days; if the calendar is later changed to store real Pakistan times, change
-- the two "at time zone" lines here with it.
create or replace function app.resolve_attendance_holiday_unscoped(p_tenant_id uuid, p_campus_id uuid, p_date date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select x.name
    from (
      select h.name, 0 as source_rank, (h.campus_id is null)::int as tenant_wide
        from public.holiday_calendar h
       where h.tenant_id = p_tenant_id
         and (h.campus_id is null or h.campus_id = p_campus_id)
         and h.holiday_date = p_date
      union all
      select ve.title, 1, 0
        from public.v_effective_campus_events ve
       where ve.tenant_id = p_tenant_id
         and ve.campus_id = p_campus_id
         and ve.event_type = 'holiday'
         and not ve.is_cancelled
         and p_date between (ve.starts_at at time zone 'UTC')::date and (ve.ends_at at time zone 'UTC')::date
    ) x
   order by x.source_rank, x.tenant_wide, x.name
   limit 1;
$$;

create or replace function app.fn_is_school_day(p_tenant_id uuid, p_campus_id uuid, p_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select extract(isodow from p_date)::smallint = any (coalesce(c.working_days, '{1,2,3,4,5,6}'::smallint[]))
       from public.campus c
      where c.id = p_campus_id and c.tenant_id = p_tenant_id),
    false
  )
  and app.resolve_attendance_holiday_unscoped(p_tenant_id, p_campus_id, p_date) is null;
$$;

revoke execute on function app.fn_is_school_day(uuid, uuid, date) from public, anon;

create or replace function app.fn_school_days(p_tenant_id uuid, p_campus_id uuid, p_from date, p_to date)
returns setof date
language sql
stable
security definer
set search_path = ''
as $$
  select d::date
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
   where app.fn_is_school_day(p_tenant_id, p_campus_id, d::date);
$$;

revoke execute on function app.fn_school_days(uuid, uuid, date, date) from public, anon;

-- Staff leave and unpaid-day counts use this too, so they now follow the campus's school days and
-- the school calendar as well.
create or replace function app.working_days_between_unscoped(p_tenant_id uuid, p_campus_id uuid, p_from date, p_to date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::numeric from app.fn_school_days(p_tenant_id, p_campus_id, p_from, p_to);
$$;

create or replace function public.is_working_day(p_campus_id uuid, p_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select app.fn_is_school_day(c.tenant_id, c.id, p_date) from public.campus c where c.id = p_campus_id),
    false
  );
$$;

-- Why a register cannot be taken for a day, or null when it can. The same answer is used by the
-- register, by filling in a missed register and by the screen.
create or replace function app.fn_register_day_block(p_tenant_id uuid, p_campus_id uuid, p_date date)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_holiday text;
begin
  if p_date > app.fn_karachi_today() then
    return 'ATT_FUTURE_DATE';
  end if;
  v_holiday := app.resolve_attendance_holiday_unscoped(p_tenant_id, p_campus_id, p_date);
  if v_holiday is not null then
    return 'HOLIDAY:' || v_holiday;
  end if;
  if not app.fn_is_school_day(p_tenant_id, p_campus_id, p_date) then
    return 'NOT_A_SCHOOL_DAY';
  end if;
  return null;
end;
$$;

revoke execute on function app.fn_register_day_block(uuid, uuid, date) from public, anon;

-- ---------------------------------------------------------------------------------------------
-- 2. One percentage
-- ---------------------------------------------------------------------------------------------

alter table public.attendance_month_summary
  add column if not exists marked_days integer not null default 0;

comment on column public.attendance_month_summary.marked_days is
  'Days in the month on which this pupil''s register was taken. The percentage is present_days divided by this.';
comment on column public.attendance_month_summary.working_days is
  'School days in the month so far for this pupil: the campus''s school days, less holidays, up to today. Shown beside marked_days so a missed register is visible.';

-- Rows written before this file: the number of days marked is exactly the number of register rows,
-- so the new figure and the percentage can be worked out without waiting for a recompute.
update public.attendance_month_summary s
   set marked_days = t.n,
       attendance_pct = case when t.n = 0 then null else round(s.present_days / t.n * 100, 2) end
  from (
    select a.enrolment_id,
           extract(year from a.attendance_date)::smallint as y,
           extract(month from a.attendance_date)::smallint as m,
           count(*)::int as n
      from public.attendance_day a
     group by 1, 2, 3
  ) t
 where t.enrolment_id = s.enrolment_id and t.y = s.year and t.m = s.month;

-- The count behind every attendance percentage: the register rows of one pupil between two dates,
-- never later than today, each weighted by the campus's own weights.
create or replace function app.fn_attendance_tally(p_enrolment_id uuid, p_from date, p_to date)
returns table (marked_days integer, attended numeric, absent_days integer, late_count integer, half_day_count integer, leave_days integer)
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int,
         coalesce(sum(coalesce(w.weight, case a.status when 'present' then 1 when 'late' then 1 when 'half_day' then 0.5 else 0 end)), 0)::numeric,
         (count(*) filter (where a.status = 'absent'))::int,
         (count(*) filter (where a.status = 'late'))::int,
         (count(*) filter (where a.status = 'half_day'))::int,
         (count(*) filter (where a.status = 'excused'))::int
    from public.attendance_day a
    left join public.attendance_status_weight w
      on w.campus_id = a.campus_id and w.session_id = a.session_id and w.status = a.status
   where a.enrolment_id = p_enrolment_id
     and a.attendance_date between p_from and least(p_to, app.fn_karachi_today());
$$;

revoke execute on function app.fn_attendance_tally(uuid, date, date) from public, anon;

create or replace function public.compute_month_attendance(p_campus_id uuid, p_year integer, p_month integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month_start date := make_date(p_year, p_month, 1);
  v_month_end   date := (v_month_start + interval '1 month' - interval '1 day')::date;
  v_last        date := least(v_month_end, app.fn_karachi_today());
  v_tenant_id   uuid;
  v_days        date[];
  v_row         record;
  v_tally       record;
  v_from        date;
  v_to          date;
  v_working     int;
  v_count       int := 0;
begin
  if app.auth_tenant_id() is not null then
    if app.auth_role() not in ('super_admin', 'owner', 'principal') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids())) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = app.auth_tenant_id()) then
      raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;

  select tenant_id into v_tenant_id from public.campus where id = p_campus_id;

  -- The school days of the month so far, worked out once for the campus.
  select coalesce(array_agg(d), '{}'::date[]) into v_days
    from app.fn_school_days(v_tenant_id, p_campus_id, v_month_start, v_last) d;

  for v_row in
    select e.id as enrolment_id, e.tenant_id, e.campus_id, e.session_id, e.joined_on, e.left_on
      from public.enrolment e
     where e.campus_id = p_campus_id
       and e.joined_on <= v_month_end
       and (e.left_on is null or e.left_on >= v_month_start)
  loop
    v_from := greatest(v_month_start, v_row.joined_on);
    v_to   := least(v_last, coalesce(v_row.left_on, v_last));

    select count(*)::int into v_working from unnest(v_days) d where d between v_from and v_to;
    select * into v_tally from app.fn_attendance_tally(v_row.enrolment_id, v_from, v_to);

    insert into public.attendance_month_summary (
      tenant_id, campus_id, session_id, enrolment_id, year, month,
      working_days, marked_days, present_days, absent_days, late_count, half_day_count, leave_days,
      attendance_pct, computed_at
    ) values (
      v_row.tenant_id, v_row.campus_id, v_row.session_id, v_row.enrolment_id, p_year, p_month,
      v_working, v_tally.marked_days, v_tally.attended, v_tally.absent_days, v_tally.late_count, v_tally.half_day_count, v_tally.leave_days,
      case when v_tally.marked_days = 0 then null else round(v_tally.attended / v_tally.marked_days * 100, 2) end,
      clock_timestamp()
    )
    on conflict (enrolment_id, year, month) do update
       set working_days   = excluded.working_days,
           marked_days    = excluded.marked_days,
           present_days   = excluded.present_days,
           absent_days    = excluded.absent_days,
           late_count     = excluded.late_count,
           half_day_count = excluded.half_day_count,
           leave_days     = excluded.leave_days,
           attendance_pct = excluded.attendance_pct,
           recomputed_at  = clock_timestamp(),
           stale          = false;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- The report card adds the months up with the same division: days attended over days marked.
create or replace function app.fn_report_card_attendance(p_enrolment_id uuid, p_session_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with clipped as (
    select s.present_days,
           s.working_days,
           s.marked_days,
           greatest(make_date(s.year, s.month, 1), e.joined_on) as from_date,
           least(
             (make_date(s.year, s.month, 1) + interval '1 month - 1 day')::date,
             coalesce(e.left_on, (make_date(s.year, s.month, 1) + interval '1 month - 1 day')::date)
           ) as to_date
      from public.attendance_month_summary s
      join public.enrolment e on e.id = s.enrolment_id
     where s.enrolment_id = p_enrolment_id
       and s.session_id = p_session_id
  )
  select jsonb_build_object(
           'months_counted', count(*)::int,
           'present_days',   coalesce(sum(present_days), 0),
           'working_days',   coalesce(sum(working_days), 0)::int,
           'marked_days',    coalesce(sum(marked_days), 0)::int,
           'pct',            case when coalesce(sum(marked_days), 0) > 0
                                  then round(sum(present_days) / sum(marked_days) * 100, 2)
                             end,
           'from_date',      min(from_date),
           'to_date',        max(to_date)
         )
    from clipped;
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. Leave and the register
-- ---------------------------------------------------------------------------------------------

create or replace function app.fn_on_approved_leave(p_enrolment_id uuid, p_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.student_leave_application a
     where a.enrolment_id = p_enrolment_id
       and a.status = 'approved'
       and p_date between a.from_date and a.to_date
  );
$$;

revoke execute on function app.fn_on_approved_leave(uuid, date) from public, anon;

-- Who may take a section's register for a day: the owner; a principal or vice principal of the
-- campus; the section's class teacher; or the teacher covering for the class teacher that day.
create or replace function app.fn_can_mark_register(p_section_id uuid, p_campus_id uuid, p_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when app.auth_role() in ('super_admin', 'owner') then true
    when app.auth_role() in ('principal', 'vice_principal') then p_campus_id = any (app.auth_campus_ids())
    else exists (
           select 1 from public.section_class_teacher t
            where t.section_id = p_section_id and t.staff_id = auth.uid() and t.validity @> p_date
         )
      or exists (
           select 1
             from public.timetable_substitution ts
             join public.timetable_slot sl on sl.id = ts.slot_id
             join public.section_class_teacher t
               on t.section_id = sl.section_id and t.staff_id = ts.absent_staff_id and t.validity @> p_date
            where sl.section_id = p_section_id
              and ts.sub_date = p_date
              and ts.status = 'active'
              and ts.substitute_staff_id = auth.uid()
         )
  end;
$$;

revoke execute on function app.fn_can_mark_register(uuid, uuid, date) from public, anon;

create or replace function public.save_attendance_register(
  p_section_id uuid,
  p_attendance_date date,
  p_marks jsonb,
  p_marked_at timestamptz default null,
  p_source public.student_attendance_source default 'web',
  p_synced_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id     uuid := app.auth_tenant_id();
  v_section       public.class_section%rowtype;
  v_session       public.academic_session%rowtype;
  v_campus_tz     text;
  v_block         text;
  v_policy        jsonb;
  v_mark          record;
  v_status        public.student_attendance_status;
  v_arrival       time;
  v_marked_at     timestamptz := coalesce(p_marked_at, clock_timestamp());
  v_saved         int := 0;
begin
  select * into v_section from public.class_section where id = p_section_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not app.fn_can_mark_register(p_section_id, v_section.campus_id, p_attendance_date) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- A future date, a holiday or a weekly off day: there is no register to take.
  v_block := app.fn_register_day_block(v_section.tenant_id, v_section.campus_id, p_attendance_date);
  if v_block is not null then
    raise exception using message = v_block, errcode = '55000';
  end if;

  v_policy := app.resolve_attendance_policy_unscoped(v_section.tenant_id, v_section.campus_id, v_section.session_id);
  if v_policy is null then
    raise exception 'POLICY_NOT_CONFIGURED' using errcode = '55000';
  end if;

  if public.is_attendance_locked(p_section_id, p_attendance_date) then
    raise exception 'ATT_LOCKED' using errcode = '55000';
  end if;

  select * into v_session from public.academic_session where id = v_section.session_id;
  if p_attendance_date < v_session.starts_on or p_attendance_date > v_session.ends_on then
    raise exception 'ATT_OUTSIDE_SESSION' using errcode = '55000',
      detail = format('The school year of this section runs from %s to %s.', v_session.starts_on, v_session.ends_on);
  end if;

  select timezone into v_campus_tz from public.campus where id = v_section.campus_id;

  for v_mark in
    select * from jsonb_to_recordset(p_marks)
      as m(enrolment_id uuid, status public.student_attendance_status, arrival_time time, departure_time time)
  loop
    if not exists (
      select 1 from public.enrolment e join public.student s on s.id = e.student_id
       where e.id = v_mark.enrolment_id and e.section_id = p_section_id and e.status = 'active' and s.status = 'active' and e.deleted_at is null and s.deleted_at is null
    ) then
      continue;
    end if;

    -- A pupil on approved leave who is not in class is excused, not absent: no absence message goes
    -- out and the percentage counts the day by the campus's weight for leave.
    v_status := case
      when v_mark.status = 'absent' and app.fn_on_approved_leave(v_mark.enrolment_id, p_attendance_date) then 'excused'
      else v_mark.status
    end;

    -- FR-G06: an unset arrival_time on a 'late' mark defaults to the
    -- campus wall-clock time the mark was CAPTURED at, not sync time —
    -- v_marked_at is now the honest source for both.
    v_arrival := case
      when v_status = 'late' and v_mark.arrival_time is null then (v_marked_at at time zone v_campus_tz)::time
      else v_mark.arrival_time
    end;

    insert into public.attendance_day (
      tenant_id, campus_id, session_id, section_id, enrolment_id, attendance_date, status, marked_by,
      marked_at, source, synced_at, arrival_time, departure_time
    ) values (
      v_tenant_id, v_section.campus_id, v_section.session_id, p_section_id, v_mark.enrolment_id, p_attendance_date, v_status, auth.uid(),
      v_marked_at, p_source, p_synced_at, v_arrival, v_mark.departure_time
    )
    on conflict (enrolment_id, attendance_date) do update
      set status = excluded.status, marked_by = excluded.marked_by, marked_at = excluded.marked_at,
          source = excluded.source, synced_at = excluded.synced_at,
          arrival_time = excluded.arrival_time, departure_time = excluded.departure_time;

    v_saved := v_saved + 1;
  end loop;

  return jsonb_build_object('saved', v_saved);
end;
$$;

-- A register that was never taken and is now locked. It can be filled in once: pupils who already
-- have a row for the day are left alone (those go through a correction), every new row is written
-- to the attendance audit trail with the reason, and no absence message is sent for a past day.
create or replace function public.backfill_attendance_register(
  p_section_id uuid,
  p_attendance_date date,
  p_exceptions jsonb default '[]'::jsonb,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_section   public.class_section%rowtype;
  v_session   public.academic_session%rowtype;
  v_block     text;
  v_reason    text := btrim(coalesce(p_reason, ''));
  v_row       record;
  v_status    public.student_attendance_status;
  v_saved     int := 0;
  v_skipped   int := 0;
begin
  select * into v_section from public.class_section where id = p_section_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'vice_principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_section.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if char_length(v_reason) < 10 then
    raise exception 'REASON_TOO_SHORT' using errcode = '23514';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'REASON_TOO_LONG' using errcode = '22001';
  end if;

  v_block := app.fn_register_day_block(v_section.tenant_id, v_section.campus_id, p_attendance_date);
  if v_block is not null then
    raise exception using message = v_block, errcode = '55000';
  end if;

  select * into v_session from public.academic_session where id = v_section.session_id;
  if p_attendance_date < v_session.starts_on or p_attendance_date > v_session.ends_on then
    raise exception 'ATT_OUTSIDE_SESSION' using errcode = '55000';
  end if;

  -- While the day is still open the ordinary register is the way to mark it.
  if not public.is_attendance_locked(p_section_id, p_attendance_date) then
    raise exception 'ATT_NOT_LOCKED' using errcode = '55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('att-backfill:' || p_section_id::text || ':' || p_attendance_date::text, 0));

  for v_row in
    select e.id as enrolment_id, x.status, x.arrival_time,
           exists (select 1 from public.attendance_day a where a.enrolment_id = e.id and a.attendance_date = p_attendance_date) as has_row
      from public.enrolment e
      join public.student s on s.id = e.student_id
      left join jsonb_to_recordset(p_exceptions)
        as x(enrolment_id uuid, status public.student_attendance_status, arrival_time time)
        on x.enrolment_id = e.id
     where e.section_id = p_section_id
       and e.deleted_at is null and s.deleted_at is null
       -- the pupils who were in this section on that day, whatever has happened to them since
       and e.joined_on <= p_attendance_date
       and (e.left_on is null or e.left_on >= p_attendance_date)
  loop
    if v_row.has_row then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_status := case
      when app.fn_on_approved_leave(v_row.enrolment_id, p_attendance_date) and coalesce(v_row.status, 'absent') = 'absent' then 'excused'
      else coalesce(v_row.status, 'present')
    end;

    insert into public.attendance_day (
      tenant_id, campus_id, session_id, section_id, enrolment_id, attendance_date, status, marked_by,
      marked_at, source, arrival_time
    ) values (
      v_tenant_id, v_section.campus_id, v_section.session_id, p_section_id, v_row.enrolment_id, p_attendance_date, v_status, auth.uid(),
      clock_timestamp(), 'correction', v_row.arrival_time
    );

    insert into public.attendance_audit (
      tenant_id, campus_id, session_id, enrolment_id, attendance_date, old_status, new_status, reason,
      requested_by, approved_by
    ) values (
      v_tenant_id, v_section.campus_id, v_section.session_id, v_row.enrolment_id, p_attendance_date, null, v_status,
      'Missed register filled in: ' || v_reason, auth.uid(), auth.uid()
    );

    v_saved := v_saved + 1;
  end loop;

  update public.attendance_month_summary s
     set stale = true
   where s.year = extract(year from p_attendance_date)::smallint
     and s.month = extract(month from p_attendance_date)::smallint
     and s.enrolment_id in (select e.id from public.enrolment e where e.section_id = p_section_id);

  return jsonb_build_object('saved', v_saved, 'already_marked', v_skipped);
end;
$$;

revoke execute on function public.backfill_attendance_register(uuid, date, jsonb, text) from public, anon;
grant execute on function public.backfill_attendance_register(uuid, date, jsonb, text) to authenticated, service_role;

-- What the register screen needs to know about a section and a day, in one answer.
create or replace function public.register_day_info(p_section_id uuid, p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_section public.class_section%rowtype;
  v_session public.academic_session%rowtype;
  v_block   text;
  v_admin   boolean;
begin
  select * into v_section from public.class_section where id = p_section_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() in ('parent', 'student') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner')
     and not (v_section.campus_id = any (app.auth_campus_ids()))
     and not app.fn_can_mark_register(p_section_id, v_section.campus_id, p_date) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_session from public.academic_session where id = v_section.session_id;
  v_block := app.fn_register_day_block(v_section.tenant_id, v_section.campus_id, p_date);
  v_admin := app.auth_role() in ('super_admin', 'owner')
          or (app.auth_role() in ('principal', 'vice_principal') and v_section.campus_id = any (app.auth_campus_ids()));

  return jsonb_build_object(
    'holiday', case when v_block like 'HOLIDAY:%' then substr(v_block, 9) end,
    'future', coalesce(v_block = 'ATT_FUTURE_DATE', false),
    'weekly_off', coalesce(v_block = 'NOT_A_SCHOOL_DAY', false),
    'outside_session', (p_date < v_session.starts_on or p_date > v_session.ends_on),
    'can_mark', app.fn_can_mark_register(p_section_id, v_section.campus_id, p_date),
    'can_backfill', v_admin,
    'marked_count', (select count(*)::int from public.attendance_day a where a.section_id = p_section_id and a.attendance_date = p_date),
    'on_leave', coalesce((
      select jsonb_agg(e.id)
        from public.enrolment e
       where e.section_id = p_section_id and e.deleted_at is null
         and app.fn_on_approved_leave(e.id, p_date)
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.register_day_info(uuid, date) from public, anon;
grant execute on function public.register_day_info(uuid, date) to authenticated, service_role;

-- The sections a teacher is covering today, so the register screen can offer them.
create or replace function public.my_cover_sections(p_date date default null)
returns table (section_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct sl.section_id
    from public.timetable_substitution ts
    join public.timetable_slot sl on sl.id = ts.slot_id
    join public.section_class_teacher t
      on t.section_id = sl.section_id and t.staff_id = ts.absent_staff_id and t.validity @> ts.sub_date
   where ts.tenant_id = app.auth_tenant_id()
     and ts.substitute_staff_id = auth.uid()
     and ts.status = 'active'
     and ts.sub_date = coalesce(p_date, app.fn_karachi_today());
$$;

revoke execute on function public.my_cover_sections(date) from public, anon;
grant execute on function public.my_cover_sections(date) to authenticated, service_role;

-- The quick register: everyone defaults to present, except a pupil on approved leave.
CREATE OR REPLACE FUNCTION public.rpc_bulk_mark_attendance(p_section_id uuid, p_date date, p_exceptions jsonb DEFAULT '[]'::jsonb, p_idempotency_key uuid DEFAULT NULL::uuid, p_captured_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_section     public.class_section%rowtype;
  v_campus_tz   text;
  v_marks       jsonb;
  v_log         public.attendance_sync_log%rowtype;
  v_captured_at timestamptz;
  v_synced_at   timestamptz := clock_timestamp();
  v_newest      timestamptz;
  v_mark        record;
  v_correction  uuid;
  v_corrections uuid[] := '{}'::uuid[];
  v_skipped     int := 0;
  v_result      public.attendance_sync_result;
  v_error       text;
  v_response    jsonb;
begin
  -- The roster is expanded server-side at SYNC time, not capture time —
  -- a student struck off while the device was offline is dropped by
  -- save_attendance_register()'s own both-tables-active filter, and one
  -- enrolled since capture is defaulted present rather than left unmarked.
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'enrolment_id', e.id,
      -- a pupil on approved leave defaults to excused; the teacher can still mark them present
      'status', coalesce(x.status, (case when app.fn_on_approved_leave(e.id, p_date) then 'excused' else 'present' end)::public.student_attendance_status),
      'arrival_time', x.arrival_time,
      'departure_time', x.departure_time
    )),
    '[]'::jsonb
  )
    into v_marks
    from public.enrolment e
    join public.student s on s.id = e.student_id
    left join jsonb_to_recordset(p_exceptions)
      as x(enrolment_id uuid, status public.student_attendance_status, arrival_time time, departure_time time)
      on x.enrolment_id = e.id
   where e.section_id = p_section_id and e.status = 'active' and s.status = 'active' and e.deleted_at is null and s.deleted_at is null;

  if p_idempotency_key is null then
    return public.save_attendance_register(p_section_id, p_date, v_marks);
  end if;

  select * into v_section from public.class_section where id = p_section_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_captured_at := coalesce(p_captured_at, v_synced_at);

  -- AC2: serialize every concurrent retry of one key behind the first,
  -- so the loser sees the winner's committed ledger row rather than
  -- racing it into a second write.
  perform pg_advisory_xact_lock(hashtextextended('att-sync:' || p_idempotency_key::text, 0));

  select * into v_log from public.attendance_sync_log where idempotency_key = p_idempotency_key;
  if found then
    if v_log.tenant_id <> v_tenant_id then
      raise exception 'IDEMPOTENCY_KEY_CONFLICT' using errcode = '23505';
    end if;
    -- The ORIGINAL result, verbatim — a replay is indistinguishable from
    -- the call it replays, which is the whole point of AC2.
    return v_log.response;
  end if;

  if public.is_attendance_locked(p_section_id, p_date) then
    v_result := 'rejected_locked';
    v_error := 'attendance_locked';
    select timezone into v_campus_tz from public.campus where id = v_section.campus_id;

    for v_mark in
      select * from jsonb_to_recordset(v_marks) as m(enrolment_id uuid, status public.student_attendance_status)
    loop
      if exists (
        select 1 from public.attendance_day
         where enrolment_id = v_mark.enrolment_id and attendance_date = p_date and status = v_mark.status
      ) then
        continue;
      end if;

      -- request_attendance_correction() allows exactly one pending
      -- request per (enrolment, date) — a second queued submission for
      -- the same locked date skips rather than failing the whole sync.
      if exists (
        select 1 from public.attendance_correction_request
         where enrolment_id = v_mark.enrolment_id and attendance_date = p_date and status = 'pending'
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      v_correction := public.request_attendance_correction(
        v_mark.enrolment_id,
        p_date,
        v_mark.status,
        'Captured offline at ' || to_char(v_captured_at at time zone v_campus_tz, 'YYYY-MM-DD HH24:MI')
          || ', synced after this date was locked'
      );
      v_corrections := v_corrections || v_correction;
    end loop;

    v_response := jsonb_build_object(
      'result', 'rejected_locked',
      'error', 'attendance_locked',
      'saved', 0,
      'corrections_requested', cardinality(v_corrections),
      'corrections_skipped', v_skipped,
      'correction_ids', to_jsonb(v_corrections)
    );
  else
    select max(marked_at) into v_newest
      from public.attendance_day
     where section_id = p_section_id and attendance_date = p_date;

    if v_newest is not null and v_newest > v_captured_at then
      v_result := 'rejected_stale';
      v_error := 'attendance_stale';
      v_response := jsonb_build_object(
        'result', 'rejected_stale',
        'error', 'attendance_stale',
        'saved', 0,
        'server_marked_at', v_newest
      );
    else
      v_result := 'applied';
      v_response := public.save_attendance_register(p_section_id, p_date, v_marks, v_captured_at, 'offline_sync', v_synced_at)
                    || jsonb_build_object('result', 'applied');
    end if;
  end if;

  insert into public.attendance_sync_log (
    tenant_id, campus_id, section_id, idempotency_key, teacher_id, attendance_date,
    payload, captured_at, synced_at, result, response, error_text
  ) values (
    v_tenant_id, v_section.campus_id, p_section_id, p_idempotency_key, auth.uid(), p_date,
    p_exceptions, v_captured_at, v_synced_at, v_result, v_response, v_error
  );

  return v_response;
end;
$function$;

-- ---------------------------------------------------------------------------------------------
-- 4. Leave approved after the register was taken
-- ---------------------------------------------------------------------------------------------

create or replace function app.fn_apply_leave_to_register(p_leave_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a     public.student_leave_application%rowtype;
  v_day   record;
  v_count int := 0;
begin
  select * into v_a from public.student_leave_application where id = p_leave_id and status = 'approved';
  if not found then
    return 0;
  end if;

  for v_day in
    select a.id, a.attendance_date
      from public.attendance_day a
     where a.enrolment_id = v_a.enrolment_id
       and a.attendance_date between v_a.from_date and v_a.to_date
       and a.status = 'absent'
     for update
  loop
    update public.attendance_day set status = 'excused', corrected = true where id = v_day.id;

    insert into public.attendance_audit (
      tenant_id, campus_id, session_id, enrolment_id, attendance_date, old_status, new_status, reason,
      requested_by, approved_by
    ) values (
      v_a.tenant_id, v_a.campus_id, v_a.session_id, v_a.enrolment_id, v_day.attendance_date, 'absent', 'excused',
      'Leave approved for ' || to_char(v_a.from_date, 'DD Mon YYYY') || ' to ' || to_char(v_a.to_date, 'DD Mon YYYY'),
      auth.uid(), auth.uid()
    );

    update public.attendance_month_summary
       set stale = true
     where enrolment_id = v_a.enrolment_id
       and year = extract(year from v_day.attendance_date)::smallint
       and month = extract(month from v_day.attendance_date)::smallint;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke execute on function app.fn_apply_leave_to_register(uuid) from public, anon;


-- Approving leave now reaches the register.
CREATE OR REPLACE FUNCTION public.decide_student_leave(p_leave_id uuid, p_approve boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a public.student_leave_application%rowtype;
begin
  if app.auth_role() not in ('owner', 'super_admin', 'principal', 'vice_principal', 'admissions_officer', 'receptionist', 'class_teacher', 'head_of_department') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_a from public.student_leave_application
   where id = p_leave_id and tenant_id = app.auth_tenant_id()
     and (app.auth_role() in ('owner', 'super_admin') or campus_id = any (app.auth_campus_ids()))
   for update;
  if not found then
    raise exception 'LEAVE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_a.status <> 'pending' then
    raise exception 'LEAVE_NOT_PENDING' using errcode = '55000';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'NOTE_TOO_LONG' using errcode = '22001';
  end if;
  update public.student_leave_application
     set status = case when p_approve then 'approved' else 'rejected' end::public.student_leave_status,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note), '')
   where id = p_leave_id;

  -- Days already marked absent inside the leave become excused, with a line in the attendance audit trail.
  if p_approve then
    perform app.fn_apply_leave_to_register(p_leave_id);
  end if;
end;
$function$;

-- No absence message for a day older than yesterday.
CREATE OR REPLACE FUNCTION public.trg_fn_attendance_absent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rule record;
begin
  if NEW.status = 'absent' then
    -- A day that is already past (a missed register filled in, an old correction) is not news to a parent.
    if NEW.attendance_date < app.fn_karachi_today() - 1 then
      return NEW;
    end if;
    if not public.is_working_day(NEW.campus_id, NEW.attendance_date) then
      return NEW;
    end if;

    for v_rule in
      select id, tenant_id
      from public.comm_trigger_rule
      where tenant_id = NEW.tenant_id
        and is_enabled = true
        and event_type = 'attendance_absent'
        and (campus_id is null or campus_id = NEW.campus_id)
    loop
      insert into public.comm_trigger_fire (tenant_id, rule_id, entity_id, fire_key, status, metadata)
      values (
        NEW.tenant_id,
        v_rule.id,
        NEW.enrolment_id,
        NEW.attendance_date::text,
        'pending',
        jsonb_build_object(
          'attendance_date', NEW.attendance_date,
          'campus_id', NEW.campus_id,
          'session_id', NEW.session_id,
          'section_id', NEW.section_id
        )
      )
      on conflict (rule_id, entity_id, fire_key) do nothing;
    end loop;
  end if;

  return NEW;
end;
$function$;

-- ---------------------------------------------------------------------------------------------
-- 5. The unmarked register check and corrections
-- ---------------------------------------------------------------------------------------------


-- A weekly off day has no register to chase.
CREATE OR REPLACE FUNCTION public.run_unmarked_attendance_check(p_campus_id uuid, p_date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid;
  v_holiday   text;
  v_row       record;
  v_sections  jsonb := '[]'::jsonb;
begin
  if app.auth_tenant_id() is not null and app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_tenant_id() is not null and app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select tenant_id into v_tenant_id from public.campus where id = p_campus_id;
  if v_tenant_id is null or (app.auth_tenant_id() is not null and v_tenant_id <> app.auth_tenant_id()) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- AC2: a declared holiday skips the check entirely — no rows logged,
  -- no notification content produced.
  v_holiday := public.resolve_attendance_holiday(p_campus_id, p_date);
  if v_holiday is not null then
    return jsonb_build_object('skipped', true, 'reason', v_holiday, 'sections', '[]'::jsonb);
  end if;
  if not app.fn_is_school_day(v_tenant_id, p_campus_id, p_date) then
    return jsonb_build_object('skipped', true, 'reason', 'Not a school day', 'sections', '[]'::jsonb);
  end if;

  for v_row in
    select u.* from public.check_unmarked_attendance(p_campus_id, p_date) u
     where not exists (
       select 1 from public.attendance_gap_log g
        where g.section_id = u.section_id and g.attendance_date = p_date
     )
  loop
    insert into public.attendance_gap_log (tenant_id, campus_id, section_id, attendance_date, enrolled_count, marked_count)
    values (v_tenant_id, p_campus_id, v_row.section_id, p_date, v_row.enrolled_count, v_row.marked_count)
    on conflict (section_id, attendance_date) do nothing;

    v_sections := v_sections || jsonb_build_array(jsonb_build_object(
      'section_id', v_row.section_id,
      'section_label', v_row.section_label,
      'class_teacher_name', v_row.class_teacher_name,
      'enrolled_count', v_row.enrolled_count,
      'marked_count', v_row.marked_count,
      'status', case when v_row.marked_count = 0 then 'unmarked' else format('partially marked (%s/%s)', v_row.marked_count, v_row.enrolled_count) end
    ));
  end loop;

  return jsonb_build_object('skipped', false, 'sections', v_sections);
end;
$function$;

-- A correction cannot be asked for a future date, and only by someone who may take that register.
CREATE OR REPLACE FUNCTION public.request_attendance_correction(p_enrolment_id uuid, p_attendance_date date, p_new_status student_attendance_status, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_enrol     public.enrolment%rowtype;
  v_day       public.attendance_day%rowtype;
  v_id        uuid;
begin
  select * into v_enrol from public.enrolment where id = p_enrolment_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_attendance_date > app.fn_karachi_today() then
    raise exception 'ATT_FUTURE_DATE' using errcode = '55000';
  end if;

  -- The same people who may take the register: a principal or vice principal only in their own campus.
  if not app.fn_can_mark_register(v_enrol.section_id, v_enrol.campus_id, p_attendance_date) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('correction-pending:' || p_enrolment_id::text || ':' || p_attendance_date::text, 0));

  if exists (
    select 1 from public.attendance_correction_request
     where enrolment_id = p_enrolment_id and attendance_date = p_attendance_date and status = 'pending'
  ) then
    raise exception 'CORRECTION_ALREADY_PENDING' using errcode = '23514';
  end if;

  select * into v_day from public.attendance_day where enrolment_id = p_enrolment_id and attendance_date = p_attendance_date;

  insert into public.attendance_correction_request (
    tenant_id, campus_id, session_id, enrolment_id, attendance_date, old_status, new_status, reason, requested_by
  ) values (
    v_tenant_id, v_enrol.campus_id, v_enrol.session_id, p_enrolment_id, p_attendance_date, v_day.status, p_new_status, p_reason, auth.uid()
  )
  returning id into v_id;

  return v_id;
end;
$function$;

-- A principal approves corrections of their own campus only, and never their own request.
CREATE OR REPLACE FUNCTION public.approve_attendance_correction(p_correction_id uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_req        public.attendance_correction_request%rowtype;
  v_day        public.attendance_day%rowtype;
  v_marked     boolean;
  v_section_id uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_req from public.attendance_correction_request where id = p_correction_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'CORRECTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_req.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'CORRECTION_NOT_PENDING' using errcode = '55000';
  end if;
  -- Two people for a change to a locked register: a principal cannot approve their own request.
  if app.auth_role() not in ('super_admin', 'owner') and v_req.requested_by = auth.uid() then
    raise exception 'CORRECTION_SELF_APPROVAL' using errcode = '42501';
  end if;

  -- v_day is all-NULL when there is no row, so v_day.status below is the
  -- genuine absent prior state rather than a placeholder.
  select * into v_day from public.attendance_day where enrolment_id = v_req.enrolment_id and attendance_date = v_req.attendance_date;
  v_marked := found;

  if v_marked then
    update public.attendance_day
       set status = v_req.new_status, corrected = true
     where enrolment_id = v_req.enrolment_id and attendance_date = v_req.attendance_date;
  else
    select section_id into v_section_id from public.enrolment where id = v_req.enrolment_id;

    insert into public.attendance_day (
      tenant_id, campus_id, session_id, section_id, enrolment_id, attendance_date, status,
      marked_by, marked_at, source, synced_at, corrected
    ) values (
      v_tenant_id, v_req.campus_id, v_req.session_id, v_section_id, v_req.enrolment_id, v_req.attendance_date, v_req.new_status,
      v_req.requested_by, clock_timestamp(), 'correction', null, true
    );
  end if;

  insert into public.attendance_audit (
    tenant_id, campus_id, session_id, enrolment_id, attendance_date, old_status, new_status, reason,
    requested_by, approved_by, source_correction_id
  ) values (
    v_tenant_id, v_req.campus_id, v_req.session_id, v_req.enrolment_id, v_req.attendance_date, v_day.status, v_req.new_status, v_req.reason,
    v_req.requested_by, auth.uid(), v_req.id
  );

  update public.attendance_correction_request
     set status = 'approved', decided_by = auth.uid(), decided_at = clock_timestamp(), decision_note = p_note
   where id = p_correction_id;

  -- AC4: flags the enclosing month's summary stale so a recompute picks
  -- this correction up. A no-op if that month hasn't been computed yet.
  update public.attendance_month_summary
     set stale = true
   where enrolment_id = v_req.enrolment_id
     and year = extract(year from v_req.attendance_date)::smallint
     and month = extract(month from v_req.attendance_date)::smallint;
end;
$function$;

-- A principal rejects corrections of their own campus only.
CREATE OR REPLACE FUNCTION public.reject_attendance_correction(p_correction_id uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'NOTE_TOO_SHORT' using errcode = '23514';
  end if;

  update public.attendance_correction_request
     set status = 'rejected', decided_by = auth.uid(), decided_at = clock_timestamp(), decision_note = p_note
   where id = p_correction_id and tenant_id = v_tenant_id and status = 'pending'
     and (app.auth_role() in ('super_admin', 'owner') or campus_id = any (app.auth_campus_ids()));

  if not found then
    raise exception 'CORRECTION_NOT_PENDING' using errcode = '55000';
  end if;
end;
$function$;

-- The shortage warning uses the same count as the monthly summary: the campus's weights, the days the
-- register was taken, nothing later than today.
CREATE OR REPLACE FUNCTION public.evaluate_attendance_shortage(p_campus_id uuid, p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant  uuid;
  v_ses     public.academic_session%rowtype;
  v_min     numeric;
  r         record;
  v_open    public.attendance_shortage_warning%rowtype;
  v_id      uuid;
  v_raised  int := 0;
  v_escal   int := 0;
  v_recov   int := 0;
  v_skipped int := 0;
begin
  select tenant_id into v_tenant from public.campus where id = p_campus_id;
  if v_tenant is null then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_tenant_id() is not null then
    if v_tenant <> app.auth_tenant_id() then
      raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
    end if;
    if app.auth_role() not in ('owner', 'super_admin', 'principal', 'exam_controller') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if app.auth_role() not in ('owner', 'super_admin') and not (p_campus_id = any(app.auth_campus_ids())) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  select * into v_ses from public.academic_session where id = p_session_id and tenant_id = v_tenant;
  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  select (app.resolve_attendance_policy_unscoped(v_tenant, p_campus_id, p_session_id) ->> 'min_attendance_pct')::numeric into v_min;
  if v_min is null then
    return jsonb_build_object('raised', 0, 'escalated', 0, 'recovered', 0, 'skipped', 0, 'threshold', null);
  end if;

  for r in
    select e.id as enrolment_id, t.marked_days as recorded, t.attended
      from public.enrolment e
      cross join lateral app.fn_attendance_tally(e.id, v_ses.starts_on, v_ses.ends_on) t
     where e.campus_id = p_campus_id and e.session_id = p_session_id and e.status = 'active' and e.deleted_at is null
  loop
    select * into v_open from public.attendance_shortage_warning where enrolment_id = r.enrolment_id and status = 'open';
    if r.recorded < 20 then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    declare
      v_pct numeric(5, 2) := round(100.0 * r.attended / r.recorded, 2);
    begin
      if v_pct >= v_min then
        if v_open.id is not null then
          update public.attendance_shortage_warning set status = 'recovered', closed_at = now(), closed_reason = 'recovered' where id = v_open.id;
          v_recov := v_recov + 1;
        end if;
      elsif v_open.id is null then
        insert into public.attendance_shortage_warning (tenant_id, campus_id, session_id, enrolment_id, level, pct_at_warning)
        values (v_tenant, p_campus_id, p_session_id, r.enrolment_id, 1, v_pct) returning id into v_id;
        perform app.fn_notify_shortage(v_id);
        v_raised := v_raised + 1;
      elsif v_open.level < 3 and v_open.last_escalated_at <= now() - interval '6 days' then
        update public.attendance_shortage_warning
           set level = level + 1, pct_at_warning = v_pct, last_escalated_at = now()
         where id = v_open.id;
        perform app.fn_notify_shortage(v_open.id);
        v_escal := v_escal + 1;
      end if;
    end;
  end loop;
  return jsonb_build_object('raised', v_raised, 'escalated', v_escal, 'recovered', v_recov, 'skipped', v_skipped, 'threshold', v_min);
end;
$function$;
