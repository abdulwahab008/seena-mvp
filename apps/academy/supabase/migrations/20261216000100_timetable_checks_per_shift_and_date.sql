-- Timetable checks that ignored the shift, the real week or the date:
-- * Only one timetable per campus and session could be published at a time, and publishing one
--   replaced the other shift's. Each shift now has its own published timetable.
-- * The publish check required every afternoon section in a morning timetable, and Islamiyat and its
--   alternate Ethics each in full. It now checks the timetable's own shift, and an alternate pair once.
-- * Lessons left in a period their day no longer has are flagged (OUTSIDE_TIMING).
-- * A teacher's own timetable left out Sunday lessons and Sunday cover.
-- * Substitute suggestions used the weekday's normal timing, not that date's (Ramadan), and counted
--   draft timetables as making a teacher busy.

alter table public.timetable_version drop constraint ex_published_version_no_overlap;
alter table public.timetable_version add constraint ex_published_version_no_overlap
  exclude using gist (campus_id with =, session_id with =, shift with =, validity with &&) where (status = 'PUBLISHED');

create or replace view public.v_scheduled_vs_required_periods
with (security_invoker = true) as
with required as (
  select tv.id as timetable_version_id, cs_sec.id as section_id, cs_sec.name as section_name,
         coalesce(subj.alternate_of_subject_id, subj.id) as group_subject_id,
         max(csub.weekly_periods) as required_periods
    from public.timetable_version tv
    join public.class_section cs_sec on cs_sec.campus_id = tv.campus_id and cs_sec.session_id = tv.session_id
                                    and cs_sec.is_active and cs_sec.shift = tv.shift
    join public.class_subject csub on csub.campus_id = tv.campus_id and csub.session_id = tv.session_id
                                  and csub.class_level_id = cs_sec.class_level_id
                                  and (csub.stream_id is null or csub.stream_id = cs_sec.stream_id)
    join public.subject subj on subj.id = csub.subject_id
   group by 1, 2, 3, 4
)
select r.timetable_version_id, r.section_id, r.section_name, r.group_subject_id as subject_id, g.code as subject_code,
       r.required_periods,
       (select count(*) from public.timetable_slot ts
          join public.subject s on s.id = ts.subject_id
         where ts.timetable_version_id = r.timetable_version_id and ts.section_id = r.section_id
           and coalesce(s.alternate_of_subject_id, s.id) = r.group_subject_id) as scheduled_periods
  from required r
  join public.subject g on g.id = r.group_subject_id;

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

  -- Soft constraints are counted, never consulted: there is no branch
  -- below in which v_warnings can prevent the publish.
  select count(*)::int into v_warnings
    from public.validate_timetable_version(p_version_id) c
   where c.severity = 'WARNING';

  select id into v_prior_id from public.timetable_version
   where campus_id = v_version.campus_id and session_id = v_version.session_id and shift = v_version.shift
     and status = 'PUBLISHED' and effective_to is null
     and id <> p_version_id and effective_from < p_effective_from;
  if v_prior_id is not null then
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

CREATE OR REPLACE FUNCTION public.validate_timetable_version(p_version_id uuid)
 RETURNS TABLE(severity text, code text, detail text, staff_id uuid, section_id uuid, room_id uuid, weekday smallint, period_no smallint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id     uuid := app.auth_tenant_id();
  v_campus_id     uuid;
  v_shift         public.section_shift;
  -- NULL means "this constraint is switched off for the campus", which
  -- every comparison below then fails, so it contributes no warnings
  -- (AC5) — rather than a second `if` around each branch.
  v_max_per_day   int;
  v_max_consec    int;
  v_flag_isolated boolean;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select tv.campus_id, tv.shift into v_campus_id, v_shift
    from public.timetable_version tv where tv.id = p_version_id and tv.tenant_id = v_tenant_id;
  if v_campus_id is null then
    raise exception 'VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if app.timetable_constraint_enabled(v_campus_id, 'max_periods_per_day') then
    v_max_per_day := app.timetable_constraint_int(v_campus_id, 'max_periods_per_day', 7);
  end if;
  if app.timetable_constraint_enabled(v_campus_id, 'max_consecutive_periods') then
    v_max_consec := app.timetable_constraint_int(v_campus_id, 'max_consecutive_periods', 4);
  end if;
  v_flag_isolated := app.timetable_constraint_enabled(v_campus_id, 'flag_isolated_free_period');

  return query
  with slot as (
    select ts.id, ts.section_id, ts.staff_id, ts.room_id, ts.weekday, ts.period_no
      from public.timetable_slot ts
     where ts.timetable_version_id = p_version_id
  ),
  -- distinct: a teacher double-booked in the same period (an ERROR in
  -- its own right, below) must not also inflate her day's load.
  taught as (
    select distinct s.staff_id, s.weekday, s.period_no from slot s where s.staff_id is not null
  ),
  run as (
    select t.staff_id, t.weekday,
           t.period_no - (row_number() over (partition by t.staff_id, t.weekday order by t.period_no))::int as grp
      from taught t
  ),
  run_length as (
    select r.staff_id, r.weekday, count(*)::int as len from run r group by r.staff_id, r.weekday, r.grp
  ),
  -- A gap of exactly one period between two taught periods. A run of two
  -- or more free periods gives nxt - period_no >= 3 and raises nothing.
  gap as (
    select g.staff_id, g.weekday, (g.period_no + 1)::smallint as free_period
      from (
        select t.staff_id, t.weekday, t.period_no,
               lead(t.period_no) over (partition by t.staff_id, t.weekday order by t.period_no) as nxt
          from taught t
      ) g
     where g.nxt - g.period_no = 2
  )

  select 'ERROR'::text, 'TEACHER_CLASH'::text,
         format('%s sections at period %s, %s', count(*), s.period_no, to_char(date '2024-01-07' + s.weekday::int, 'FMDay')),
         s.staff_id, null::uuid, null::uuid, s.weekday, s.period_no
    from slot s
   where s.staff_id is not null
   group by s.staff_id, s.weekday, s.period_no
  having count(*) > 1

  union all

  select 'ERROR'::text, 'ROOM_CLASH'::text,
         format('%s sections at period %s, %s', count(*), s.period_no, to_char(date '2024-01-07' + s.weekday::int, 'FMDay')),
         null::uuid, null::uuid, s.room_id, s.weekday, s.period_no
    from slot s
   where s.room_id is not null
   group by s.room_id, s.weekday, s.period_no
  having count(*) > 1

  union all

  select 'WARNING'::text, 'TEACHER_OVERLOADED'::text,
         format('%s > %s, %s', l.period_count, v_max_per_day, to_char(date '2024-01-07' + l.weekday::int, 'FMDay')),
         l.staff_id, null::uuid, null::uuid, l.weekday, null::smallint
    from public.v_teacher_daily_load l
   where l.version_id = p_version_id and l.period_count > v_max_per_day

  union all

  select 'WARNING'::text, 'TEACHER_CONSECUTIVE'::text,
         format('%s > %s', max(rl.len), v_max_consec),
         rl.staff_id, null::uuid, null::uuid, rl.weekday, null::smallint
    from run_length rl
   group by rl.staff_id, rl.weekday
  having max(rl.len) > v_max_consec

  union all

  select 'WARNING'::text, 'ISOLATED_FREE_PERIOD'::text,
         format('%s period %s', to_char(date '2024-01-07' + g.weekday::int, 'FMDay'), g.free_period),
         g.staff_id, null::uuid, null::uuid, g.weekday, g.free_period
    from gap g
   where v_flag_isolated

  union all

  select 'WARNING'::text, 'SLOT_UNASSIGNED'::text,
         format('%s period %s', to_char(date '2024-01-07' + s.weekday::int, 'FMDay'), s.period_no),
         null::uuid, s.section_id, null::uuid, s.weekday, s.period_no
    from slot s
   where s.staff_id is null

  union all

  select 'WARNING'::text, 'ROOM_OVER_CAPACITY'::text,
         format('%s > %s', w.total_students, w.room_capacity),
         null::uuid, null::uuid, w.room_id, w.weekday, w.period_no
    from public.timetable_room_capacity_warning w
   where w.timetable_version_id = p_version_id

  union all

  -- A lesson in a period its day's timing no longer has (the school shortened that day).
  select 'WARNING'::text, 'OUTSIDE_TIMING'::text,
         format('%s has no period %s', to_char(date '2024-01-07' + s.weekday::int, 'FMDay'), s.period_no),
         null::uuid, s.section_id, null::uuid, s.weekday, s.period_no
    from slot s
   where public.resolve_bell_template_for_weekday(v_campus_id, v_shift, s.weekday) is not null
     and not exists (select 1 from public.bell_period bp
                      where bp.bell_template_id = public.resolve_bell_template_for_weekday(v_campus_id, v_shift, s.weekday)
                        and bp.kind = 'TEACHING' and bp.period_no = s.period_no)

   order by 1, 2, 7, 8;
end;
$function$;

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
    join public.timetable_version tv on tv.id = ts.timetable_version_id and tv.status = 'PUBLISHED'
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

CREATE OR REPLACE FUNCTION public.suggest_substitutes(p_slot_id uuid, p_sub_date date)
 RETURNS TABLE(staff_id uuid, full_name text, is_free boolean, can_teach_subject boolean, periods_covered_today integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id      uuid := app.auth_tenant_id();
  v_slot           public.timetable_slot%rowtype;
  v_shift          public.section_shift;
  v_class_level_id uuid;
  v_stream_id      uuid;
  v_self_start     time;
  v_self_end       time;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_slot from public.timetable_slot where id = p_slot_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SLOT_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Verbatim from create_substitution(): this read must not answer for a
  -- slot the write would refuse.
  if app.auth_role() not in ('super_admin', 'owner') and not (v_slot.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if extract(dow from p_sub_date)::smallint <> v_slot.weekday then
    raise exception 'SUB_DATE_WEEKDAY_MISMATCH' using errcode = '23514';
  end if;

  select tv.shift into v_shift from public.timetable_version tv where tv.id = v_slot.timetable_version_id;
  select cs.class_level_id, cs.stream_id into v_class_level_id, v_stream_id
    from public.class_section cs where cs.id = v_slot.section_id;

  -- That date's own timing, so a Ramadan or other date-range timing is used on its days.
  select bp.start_time, bp.end_time into v_self_start, v_self_end
    from public.bell_period bp
   where bp.bell_template_id = app.resolve_bell_template_unscoped(v_slot.campus_id, v_shift, p_sub_date)
     and bp.period_no = v_slot.period_no;

  return query
    select
      au.user_id,
      au.full_name,
      (
        v_self_start is null
        or (
          -- Busy in this lesson's own timetable or one published and in force that date, at that date's
          -- times; other draft timetables don't count.
          not exists (
            select 1
              from public.timetable_slot o
              join public.timetable_version ov on ov.id = o.timetable_version_id
                                              and (ov.id = v_slot.timetable_version_id
                                                   or (ov.status = 'PUBLISHED' and ov.effective_from <= p_sub_date
                                                       and (ov.effective_to is null or ov.effective_to >= p_sub_date)))
              join public.bell_period obp on obp.bell_template_id = app.resolve_bell_template_unscoped(o.campus_id, ov.shift, p_sub_date)
                                         and obp.period_no = o.period_no
             where o.tenant_id = v_tenant_id and o.staff_id = au.user_id and o.weekday = v_slot.weekday
               and o.id <> v_slot.id
               and public.timerange(obp.start_time, obp.end_time) && public.timerange(v_self_start, v_self_end)
          )
          and not exists (
            select 1
              from public.timetable_substitution other_sub
              join public.timetable_slot other_slot on other_slot.id = other_sub.slot_id
              join public.timetable_version other_v on other_v.id = other_slot.timetable_version_id
              join public.bell_period other_bp on other_bp.bell_template_id = app.resolve_bell_template_unscoped(other_slot.campus_id, other_v.shift, p_sub_date)
                                              and other_bp.period_no = other_slot.period_no
             where other_sub.substitute_staff_id = au.user_id
               and other_sub.sub_date = p_sub_date
               and other_sub.status = 'active'
               and other_sub.slot_id <> p_slot_id
               and public.timerange(other_bp.start_time, other_bp.end_time) && public.timerange(v_self_start, v_self_end)
          )
        )
      ) as is_free,
      public.can_teach(au.user_id, v_slot.subject_id, v_class_level_id, v_stream_id) as can_teach_subject,
      (
        select count(*)::int from public.timetable_substitution ts2
         where ts2.substitute_staff_id = au.user_id and ts2.sub_date = p_sub_date and ts2.status = 'active'
      ) as periods_covered_today
    from public.app_user au
   where au.tenant_id = v_tenant_id
     and (au.app_role in ('subject_teacher', 'class_teacher', 'head_of_department')
          or exists (select 1 from public.staff st where st.user_id = au.user_id and st.also_teaches))
     and (v_slot.staff_id is null or au.user_id <> v_slot.staff_id)
    order by 3 desc, 4 desc, 5 asc, au.full_name asc;
end;
$function$;

