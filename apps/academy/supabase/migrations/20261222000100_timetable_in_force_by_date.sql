-- Every page shows the timetable in force on that date, not whichever was published last.
-- * Publishing a timetable that starts next week leaves this week's in place until then: teachers'
--   timetables, period attendance, the student day view and the cover feed all go by the date.
-- * Publishing the new session's timetable closes last session's (it used to stay open alongside it).
-- * Parents and students get one call for the week: each day's lessons from the timetable in force
--   that day, at that day's times (Ramadan included), and the day's holiday if there is one.
-- * Holidays hide lessons from teachers' timetables and the period attendance list.

CREATE OR REPLACE FUNCTION public.publish_timetable(p_version_id uuid, p_effective_from date, p_override_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_version    public.timetable_version%rowtype;
  v_summary    text;
  v_warnings   int;
  v_prior_id   uuid;
  v_prior_from date;
  v_errors     text;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_version from public.timetable_version where id = p_version_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_version.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_version.status <> 'DRAFT' then
    raise exception 'VERSION_NOT_DRAFT' using errcode = '55000';
  end if;

  select string_agg(v.section_name || ' ' || v.subject_code || ' ' || v.scheduled_periods || '/' || v.required_periods, ', ' order by v.section_name, v.subject_code)
    into v_summary
    from public.v_scheduled_vs_required_periods v
   where v.timetable_version_id = p_version_id and v.scheduled_periods < v.required_periods;

  if v_summary is not null then
    if p_override_reason is null or length(btrim(p_override_reason)) < 10 then
      raise exception 'QUOTA_SHORTFALL: %', v_summary using errcode = '23514';
    end if;

    insert into public.timetable_publish_exception (
      tenant_id, timetable_version_id, section_id, subject_id, required_periods, scheduled_periods, reason, created_by
    )
    select v_tenant_id, p_version_id, v.section_id, v.subject_id, v.required_periods, v.scheduled_periods, p_override_reason, auth.uid()
      from public.v_scheduled_vs_required_periods v
     where v.timetable_version_id = p_version_id and v.scheduled_periods < v.required_periods;
  end if;

  -- Clashes (a teacher or room in two places at once) must be fixed before publishing.
  select string_agg(c.detail, '; ') into v_errors
    from public.validate_timetable_version(p_version_id) c
   where c.severity = 'ERROR';
  if v_errors is not null then
    raise exception 'TIMETABLE_HAS_CLASHES: %', v_errors using errcode = '23514';
  end if;

  -- Soft constraints are counted, never consulted: there is no branch
  -- below in which v_warnings can prevent the publish.
  select count(*)::int into v_warnings
    from public.validate_timetable_version(p_version_id) c
   where c.severity = 'WARNING';

  select id, effective_from into v_prior_id, v_prior_from from public.timetable_version
   where campus_id = v_version.campus_id and shift = v_version.shift
     and status = 'PUBLISHED' and effective_to is null
     and id <> p_version_id and effective_from <= p_effective_from;
  if v_prior_from = p_effective_from then
    -- A correction published the same day replaces the earlier one outright: it was never in force alone.
    update public.timetable_version set status = 'SUPERSEDED', effective_from = null, effective_to = null where id = v_prior_id;
  elsif v_prior_id is not null then
    update public.timetable_version set status = 'SUPERSEDED', effective_to = p_effective_from - 1 where id = v_prior_id;
  end if;

  begin
    update public.timetable_version
       set status = 'PUBLISHED', effective_from = p_effective_from, effective_to = null,
           published_by = auth.uid(), published_at = clock_timestamp(), warning_count = v_warnings
     where id = p_version_id;
  exception
    when exclusion_violation then
      raise exception 'VERSION_RANGE_OVERLAP' using errcode = '23P01';
  end;

  return p_version_id;
end;
$function$;

-- Last session's timetables that are still open once a later session's has been published.
update public.timetable_version old
   set effective_to = nxt.effective_from - 1
  from public.timetable_version nxt
 where old.status = 'PUBLISHED' and old.effective_to is null
   and nxt.status = 'PUBLISHED' and nxt.campus_id = old.campus_id and nxt.shift = old.shift
   and nxt.session_id <> old.session_id and nxt.effective_from > old.effective_from;

CREATE OR REPLACE FUNCTION public.teacher_timetable(p_staff_id uuid, p_week_start date)
 RETURNS TABLE(weekday smallint, occurs_on date, period_no smallint, start_time time without time zone, end_time time without time zone, campus_code text, section_id uuid, section_name text, class_level_name text, subject_code text, subject_name_en text, room_code text, is_substitution boolean, absent_teacher_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_monday    date := date_trunc('week', p_week_start)::date;
begin
  if p_staff_id <> (select auth.uid()) and app.auth_role() not in ('principal', 'hr_manager', 'super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return query
    select
      ts.weekday,
      (v_monday + (ts.weekday + 6) % 7)::date as occurs_on,
      ts.period_no,
      bp.start_time,
      bp.end_time,
      c.code as campus_code,
      ts.section_id,
      cs.name as section_name,
      cl.name_en as class_level_name,
      subj.code as subject_code,
      subj.name_en as subject_name_en,
      r.code as room_code,
      false as is_substitution,
      null::text as absent_teacher_name
    from public.timetable_slot ts
    join public.timetable_version tv on tv.id = ts.timetable_version_id
     and tv.status in ('PUBLISHED', 'SUPERSEDED') and tv.validity @> (v_monday + (ts.weekday + 6) % 7)::date
    join public.class_section cs on cs.id = ts.section_id
    join public.class_level cl on cl.id = cs.class_level_id
    join public.campus c on c.id = ts.campus_id
    join public.subject subj on subj.id = ts.subject_id
    left join public.room r on r.id = ts.room_id
    -- Unscoped deliberately: the role/self check above already granted
    -- this caller these rows, and this FR's whole point is the campuses
    -- her own claim does not cover.
    left join lateral (
      select bp_inner.start_time, bp_inner.end_time
        from public.bell_period bp_inner
       where bp_inner.bell_template_id = app.resolve_bell_template_unscoped(ts.campus_id, tv.shift, (v_monday + (ts.weekday + 6) % 7)::date)
         and bp_inner.period_no = ts.period_no
    ) bp on true
    where ts.staff_id = p_staff_id and ts.tenant_id = v_tenant_id and ts.weekday between 0 and 6
      and app.resolve_attendance_holiday_unscoped(v_tenant_id, ts.campus_id, (v_monday + (ts.weekday + 6) % 7)::date) is null

    union all

    -- AC: today's (or any day this week's) substitution coverage renders
    -- alongside her regular grid, distinctly flagged, naming who she's
    -- covering for.
    select
      extract(dow from sub.sub_date)::smallint,
      sub.sub_date,
      slot2.period_no,
      bp2.start_time,
      bp2.end_time,
      c2.code,
      slot2.section_id,
      cs2.name,
      cl2.name_en,
      subj2.code,
      subj2.name_en,
      r2.code,
      true,
      absent_au.full_name
    from public.timetable_substitution sub
    join public.timetable_slot slot2 on slot2.id = sub.slot_id
    join public.timetable_version tv2 on tv2.id = slot2.timetable_version_id
    join public.class_section cs2 on cs2.id = slot2.section_id
    join public.class_level cl2 on cl2.id = cs2.class_level_id
    join public.campus c2 on c2.id = slot2.campus_id
    join public.subject subj2 on subj2.id = slot2.subject_id
    left join public.room r2 on r2.id = slot2.room_id
    left join public.app_user absent_au on absent_au.user_id = sub.absent_staff_id
    left join lateral (
      select bp2_inner.start_time, bp2_inner.end_time
        from public.bell_period bp2_inner
       where bp2_inner.bell_template_id = app.resolve_bell_template_unscoped(slot2.campus_id, tv2.shift, sub.sub_date)
         and bp2_inner.period_no = slot2.period_no
    ) bp2 on true
    where sub.substitute_staff_id = p_staff_id and sub.tenant_id = v_tenant_id
      and sub.status = 'active' and sub.sub_date between v_monday and v_monday + 6;
end;
$function$;

CREATE OR REPLACE FUNCTION public.period_attendance_slots(p_date date)
 RETURNS TABLE(slot_id uuid, section_label text, period_no smallint, subject_name text, marked_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id, cl.name_en || ' · ' || sec.name, s.period_no, sub.name_en,
         (select count(*) from public.attendance_period ap where ap.timetable_slot_id = s.id and ap.attendance_date = p_date)
    from public.timetable_slot s
    join public.timetable_version v on v.id = s.timetable_version_id
     and v.status in ('PUBLISHED', 'SUPERSEDED') and v.validity @> p_date
    join public.class_section sec on sec.id = s.section_id
    join public.class_level cl on cl.id = sec.class_level_id
    join public.subject sub on sub.id = s.subject_id
   where s.tenant_id = app.auth_tenant_id() and s.weekday = extract(dow from p_date)::smallint
     and app.resolve_attendance_holiday_unscoped(s.tenant_id, s.campus_id, p_date) is null
     and (
       app.auth_role() in ('super_admin', 'owner')
       or (app.auth_role() in ('principal', 'vice_principal', 'exam_controller') and s.campus_id = any(app.auth_campus_ids()))
       or app.fn_teaches_slot(s.id, p_date)
     )
   order by s.period_no, 2;
$function$;

CREATE OR REPLACE FUNCTION public.save_period_attendance(p_slot_id uuid, p_date date, p_marks jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_slot   public.timetable_slot%rowtype;
  v_ver    public.timetable_version%rowtype;
  v_policy jsonb;
  v_holiday text;
  v_bad    int;
  v_saved  int;
begin
  v_slot := app.fn_slot_access(p_slot_id, p_date);
  select * into v_ver from public.timetable_version where id = v_slot.timetable_version_id;
  if v_ver.status not in ('PUBLISHED', 'SUPERSEDED') or not v_ver.validity @> p_date then
    raise exception 'TIMETABLE_NOT_PUBLISHED' using errcode = '55000';
  end if;
  if p_date > app.fn_karachi_today() then
    raise exception 'DATE_IN_FUTURE' using errcode = '22023';
  end if;
  if extract(dow from p_date)::smallint <> v_slot.weekday then
    raise exception 'DATE_NOT_ON_SLOT_WEEKDAY' using errcode = '22023';
  end if;
  v_policy := app.resolve_attendance_policy_unscoped(v_slot.tenant_id, v_slot.campus_id, v_ver.session_id);
  if v_policy is null or v_policy ->> 'mode' <> 'period' then
    raise exception 'CAMPUS_NOT_IN_PERIOD_MODE' using errcode = '55000';
  end if;
  v_holiday := public.resolve_attendance_holiday(v_slot.campus_id, p_date);
  if v_holiday is not null then
    raise exception 'HOLIDAY: %', v_holiday using errcode = '55000';
  end if;
  if public.is_attendance_locked(v_slot.section_id, p_date) then
    raise exception 'ATTENDANCE_LOCKED' using errcode = '55000';
  end if;
  if jsonb_typeof(p_marks) <> 'array' or jsonb_array_length(p_marks) = 0 or jsonb_array_length(p_marks) > 300 then
    raise exception 'MARKS_MUST_BE_1_TO_300' using errcode = '22023';
  end if;

  select count(*) into v_bad
    from jsonb_to_recordset(p_marks) as m(enrolment_id uuid, status text)
   where not exists (select 1 from public.period_attendance_roster(p_slot_id, p_date) r where r.enrolment_id = m.enrolment_id);
  if v_bad > 0 then
    raise exception 'STUDENT_NOT_ON_THIS_ROSTER' using errcode = '22023', detail = format('count=%s', v_bad);
  end if;

  insert into public.attendance_period (tenant_id, campus_id, session_id, timetable_slot_id, subject_id, enrolment_id, attendance_date, status, marked_by)
  select v_slot.tenant_id, v_slot.campus_id, v_ver.session_id, p_slot_id, v_slot.subject_id, m.enrolment_id, p_date, m.status::public.student_attendance_status, (select auth.uid())
    from jsonb_to_recordset(p_marks) as m(enrolment_id uuid, status text)
  on conflict (enrolment_id, timetable_slot_id, attendance_date)
  do update set status = excluded.status, marked_by = excluded.marked_by, marked_at = clock_timestamp()
     where public.attendance_period.status is distinct from excluded.status;
  get diagnostics v_saved = row_count;
  return jsonb_build_object('saved', v_saved, 'marked', jsonb_array_length(p_marks));
end;
$function$;

CREATE OR REPLACE FUNCTION public.student_timetable(p_enrolment_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id      uuid := app.auth_tenant_id();
  v_enrolment      public.enrolment%rowtype;
  v_class_level_id uuid;
  v_weekday        smallint;
  v_is_guardian    boolean;
begin
  select * into v_enrolment from public.enrolment where id = p_enrolment_id;
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_is_guardian := v_enrolment.student_id = any(app.auth_guardian_student_ids());
  if not v_is_guardian
     and (v_enrolment.tenant_id <> v_tenant_id
          or (app.auth_role() not in ('super_admin', 'owner') and not (v_enrolment.campus_id = any(app.auth_campus_ids())))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select class_level_id into v_class_level_id from public.class_section where id = v_enrolment.section_id;
  v_weekday := extract(dow from p_date)::smallint;

  return coalesce(
    (
      select jsonb_agg(jsonb_build_object(
               'slot_id', ts.id,
               'period_no', ts.period_no,
               'subject_code', subj.code,
               'subject_name_en', subj.name_en,
               'subject_name_ur', subj.name_ur,
               'teacher_name', app.display_name_for_user(ts.staff_id),
               'room_code', r.code,
               'elective_bucket', ts.elective_bucket
             ) order by ts.period_no)
        from public.timetable_slot ts
        join public.timetable_version tv on tv.id = ts.timetable_version_id
         and tv.status in ('PUBLISHED', 'SUPERSEDED') and tv.validity @> p_date
        join public.subject subj on subj.id = ts.subject_id
        left join public.room r on r.id = ts.room_id
       where ts.section_id = v_enrolment.section_id and ts.weekday = v_weekday
         and (
           ts.parallel_group_id is null
           or exists (
             select 1 from public.student_elective_choice sec
              where sec.student_id = v_enrolment.student_id and sec.session_id = v_enrolment.session_id
                and sec.class_level_id = v_class_level_id and sec.elective_bucket = ts.elective_bucket
                and sec.subject_id = ts.subject_id
           )
         )
    ),
    '[]'::jsonb
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_suspension_cover_feed(p_campus_id uuid, p_from date, p_to date)
 RETURNS TABLE(sub_date date, staff_user_id uuid, staff_name text, slot_id uuid, period_no smallint, section_name text, subject_code text, substitution_id uuid, substitute_staff_id uuid, substitution_status substitution_status)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'vice_principal', 'hr_manager')
     or (app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any (app.auth_campus_ids()))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 92 then
    raise exception 'RANGE_INVALID' using errcode = '22023';
  end if;
  return query
    select d::date, s.user_id, s.full_name, ts.id, ts.period_no, cs.name, sj.code, sub.id, sub.substitute_staff_id, sub.status
      from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
      join public.staff s on s.tenant_id = app.auth_tenant_id() and s.campus_id = p_campus_id and s.user_id is not null
      join public.timetable_slot ts on ts.staff_id = s.user_id and ts.campus_id = p_campus_id and ts.weekday = extract(dow from d)::smallint
      join public.timetable_version tv on tv.id = ts.timetable_version_id and tv.status in ('PUBLISHED', 'SUPERSEDED') and tv.validity @> d::date
      join public.class_section cs on cs.id = ts.section_id
      join public.subject sj on sj.id = ts.subject_id
      left join public.timetable_substitution sub on sub.slot_id = ts.id and sub.sub_date = d::date
     where public.is_staff_suspended(s.id, d::date)
     order by d::date, ts.period_no, s.full_name;
end;
$function$;

drop function public.section_week_times(uuid);

create function public.section_week(p_section_id uuid, p_week_start date)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  with sec as (
    select cs.id, cs.tenant_id, cs.campus_id, cs.session_id, cs.shift,
           (select cl.last_period from public.class_level cl where cl.id = cs.class_level_id) as last_period
      from public.class_section cs
     where cs.id = p_section_id and cs.tenant_id = app.auth_tenant_id()
       and (
         (app.auth_role() not in ('parent', 'student', 'none')
          and (app.auth_role() in ('super_admin', 'owner') or cs.campus_id = any(app.auth_campus_ids())))
         or exists (select 1 from public.enrolment e
                     where e.section_id = cs.id and e.status = 'active'
                       and (e.student_id = any(app.auth_guardian_student_ids()) or e.student_id = public.my_student_id()))
       )
  ),
  day as (
    -- campus.working_days counts 1 = Monday .. 7 = Sunday; slots count 0 = Sunday .. 6 = Saturday.
    select (d % 7)::smallint as weekday, dt, sec.*,
           app.resolve_bell_template_unscoped(sec.campus_id, sec.shift, dt) as template_id,
           app.resolve_attendance_holiday_unscoped(sec.tenant_id, sec.campus_id, dt) as holiday,
           (select tv.id from public.timetable_version tv
             where tv.campus_id = sec.campus_id and tv.session_id = sec.session_id and tv.shift = sec.shift
               and tv.status in ('PUBLISHED', 'SUPERSEDED') and tv.validity @> dt) as version_id
      from sec
      join public.campus c on c.id = sec.campus_id
      cross join lateral unnest(c.working_days) d
      cross join lateral (select date_trunc('week', p_week_start)::date + (d - 1)) x(dt)
  )
  select jsonb_build_object(
    'times', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', day.weekday, 'period_no', bp.period_no, 'start_time', bp.start_time, 'end_time', bp.end_time))
        from day
        left join public.bell_period bp on bp.bell_template_id = day.template_id and bp.kind = 'TEACHING'
                                       and (day.last_period is null or bp.period_no <= day.last_period)), '[]'::jsonb),
    'holidays', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', day.weekday, 'name', day.holiday)) from day where day.holiday is not null), '[]'::jsonb),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object(
               'slot_id', ts.id, 'weekday', ts.weekday, 'period_no', ts.period_no, 'subject_name_en', subj.name_en,
               'teacher_name', app.display_name_for_user(ts.staff_id), 'room_code', r.code))
        from day
        join public.timetable_slot ts on ts.timetable_version_id = day.version_id and ts.section_id = day.id and ts.weekday = day.weekday
        join public.subject subj on subj.id = ts.subject_id
        left join public.room r on r.id = ts.room_id
       where day.holiday is null), '[]'::jsonb)
  )
  from (select 1) one
  where exists (select 1 from sec)
$$;
revoke all on function public.section_week(uuid, date) from public, anon;
grant execute on function public.section_week(uuid, date) to authenticated;

create function public.holidays_between(p_from date, p_to date)
returns table(on_date date, name text)
language sql
stable security definer
set search_path to ''
as $$
  select distinct on (d::date) d::date, h.name
    from generate_series(p_from, least(p_to, p_from + 31), interval '1 day') d
    cross join public.campus c
    cross join lateral (select app.resolve_attendance_holiday_unscoped(c.tenant_id, c.id, d::date) as name) h
   where c.tenant_id = app.auth_tenant_id() and h.name is not null
     and (app.auth_role() in ('super_admin', 'owner') or c.id = any(app.auth_campus_ids()))
   order by d::date, h.name
$$;
revoke all on function public.holidays_between(date, date) from public, anon;
grant execute on function public.holidays_between(date, date) to authenticated;
