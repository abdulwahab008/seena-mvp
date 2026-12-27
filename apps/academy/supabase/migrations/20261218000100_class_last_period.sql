-- Classes that go home early (Pre-primary): a class can end after period N while keeping the
-- school's bell times. Autofill stops at that period, the timetable check flags lessons after it,
-- and the parent, student and print views show the class's own shorter day.

alter table public.class_level add column last_period smallint check (last_period between 1 and 15);

create or replace function public.set_class_level_last_period(p_id uuid, p_last_period smallint)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_last_period is not null and p_last_period not between 1 and 15 then
    raise exception 'LAST_PERIOD_INVALID' using errcode = '22023';
  end if;
  update public.class_level set last_period = p_last_period where id = p_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'CLASS_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.set_class_level_last_period(uuid, smallint) from public, anon;
grant execute on function public.set_class_level_last_period(uuid, smallint) to authenticated;

CREATE OR REPLACE FUNCTION app.fn_section_free_cells(p_version_id uuid, p_section_id uuid)
 RETURNS TABLE(day smallint, period_no smallint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with ctx as (
    select v.campus_id, s.shift, c.working_days, cl.last_period,
           (select bt.id from public.bell_template bt where bt.campus_id = v.campus_id and bt.shift = s.shift and bt.is_default) as default_id
      from public.timetable_version v
      join public.class_section s on s.id = p_section_id
      join public.class_level cl on cl.id = s.class_level_id
      join public.campus c on c.id = v.campus_id
     where v.id = p_version_id
  )
  select d.day::smallint, bp.period_no::smallint
    from ctx
    cross join lateral (select distinct x % 7 as day from unnest(ctx.working_days) x) d
    join public.bell_period bp on bp.kind = 'TEACHING' and bp.bell_template_id = coalesce(
      (select r.bell_template_id from public.bell_calendar_rule r
        where r.campus_id = ctx.campus_id and r.shift = ctx.shift and r.date_from is null and r.weekday = d.day
        order by r.precedence desc
        limit 1),
      ctx.default_id)
   where (ctx.last_period is null or bp.period_no <= ctx.last_period)
     and not exists (select 1 from public.timetable_slot t
                      where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                        and t.weekday = d.day and t.period_no = bp.period_no);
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

  union all

  -- A lesson after the period the class goes home (Pre-primary leaving early).
  select 'WARNING'::text, 'OUTSIDE_TIMING'::text,
         format('%s goes home after period %s', cl.name_en, cl.last_period),
         null::uuid, s.section_id, null::uuid, s.weekday, s.period_no
    from slot s
    join public.class_section cs on cs.id = s.section_id
    join public.class_level cl on cl.id = cs.class_level_id
   where s.period_no > cl.last_period

   order by 1, 2, 7, 8;
end;
$function$;

CREATE OR REPLACE FUNCTION public.section_week_times(p_section_id uuid)
 RETURNS TABLE(weekday smallint, period_no smallint, start_time time without time zone, end_time time without time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with sec as (
    select cs.campus_id, cs.shift, (select cl.last_period from public.class_level cl where cl.id = cs.class_level_id) as last_period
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
    select (d % 7)::smallint as weekday,
           app.resolve_bell_template_for_weekday_unscoped(sec.campus_id, sec.shift, (d % 7)::smallint) as template_id,
           sec.last_period
      from sec
      join public.campus c on c.id = sec.campus_id
      cross join lateral unnest(c.working_days) d
  )
  select day.weekday, bp.period_no, bp.start_time, bp.end_time
    from day
    left join public.bell_period bp on bp.bell_template_id = day.template_id and bp.kind = 'TEACHING'
                                   and (day.last_period is null or bp.period_no <= day.last_period)
$function$;

CREATE OR REPLACE FUNCTION public.timetable_export_payload(p_job_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_role       text := app.auth_role();
  v_job        public.timetable_export_job%rowtype;
  v_version    public.timetable_version%rowtype;
  v_bell_date  date;
  v_template   uuid;
  v_result     jsonb;
begin
  select * into v_job from public.timetable_export_job where id = p_job_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'JOB_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_job.requested_by is distinct from (select auth.uid())
     and not (
       v_role in ('super_admin', 'owner')
       or (v_role in ('principal', 'vice_principal', 'exam_controller') and v_job.campus_id = any(app.auth_campus_ids()))
     ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_version from public.timetable_version where id = v_job.timetable_version_id;

  -- Real clock times come from whichever bell template is in force for
  -- this version's own shift — on its effective date if it has one, else
  -- today for a draft being proofread before publication.
  v_bell_date := coalesce(v_version.effective_from, current_date);
  v_template := app.resolve_bell_template_unscoped(v_job.campus_id, v_version.shift, v_bell_date);

  select jsonb_build_object(
    'job', jsonb_build_object(
      'id', v_job.id,
      'layout', v_job.layout,
      'scope_staff_id', v_job.scope_staff_id,
      'scope_section_ids', to_jsonb(v_job.scope_section_ids)
    ),
    'tenant', (
      select jsonb_build_object('name', t.name, 'name_ur', t.name_ur)
        from public.tenant t where t.id = v_tenant_id
    ),
    'campus', (
      select jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'name_ur', c.name_ur)
        from public.campus c where c.id = v_job.campus_id
    ),
    'session', (
      select jsonb_build_object('id', s.id, 'name', s.name)
        from public.academic_session s where s.id = v_version.session_id
    ),
    'version', jsonb_build_object(
      'id', v_version.id,
      'name', v_version.name,
      'version_no', v_version.version_no,
      'status', v_version.status,
      'shift', v_version.shift,
      'effective_from', v_version.effective_from,
      'effective_to', v_version.effective_to
    ),
    'logo_storage_path', (app.resolve_branding_unscoped(v_job.campus_id, 'logo'::public.branding_asset_type)) ->> 'storage_path',
    'periods', coalesce((
      select jsonb_agg(jsonb_build_object('period_no', bp.period_no, 'start_time', bp.start_time, 'end_time', bp.end_time)
                       order by bp.period_no)
        from public.bell_period bp
       where bp.bell_template_id = v_template and bp.kind = 'TEACHING' and bp.period_no is not null
    ), '[]'::jsonb),
    -- Each school day's own periods: a short Friday or a Saturday half-day prints its own times.
    'day_periods', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', d.weekday, 'period_no', bp.period_no, 'start_time', bp.start_time, 'end_time', bp.end_time)
                       order by d.weekday, bp.period_no)
        from (select distinct (w % 7)::smallint as weekday
                from public.campus c, unnest(c.working_days) w where c.id = v_job.campus_id) d
        join public.bell_period bp
          on bp.bell_template_id = app.resolve_bell_template_for_weekday_unscoped(v_job.campus_id, v_version.shift, d.weekday)
         and bp.kind = 'TEACHING' and bp.period_no is not null
    ), '[]'::jsonb),
    'sections', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', cs.id,
               'name', cs.name,
               'medium', cs.medium,
               'class_level_name_en', cl.name_en,
               'class_level_name_ur', cl.name_ur,
               'class_level_ordinal', cl.ordinal,
               'last_period', cl.last_period
             ) order by cl.ordinal, cs.name)
        from public.class_section cs
        join public.class_level cl on cl.id = cs.class_level_id
       where cs.campus_id = v_job.campus_id
         and cs.session_id = v_version.session_id
         and cs.is_active
         and cs.shift = v_version.shift
         and (v_job.scope_section_ids is null or cs.id = any(v_job.scope_section_ids))
    ), '[]'::jsonb),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object(
               'section_id', ts.section_id,
               'weekday', ts.weekday,
               'period_no', ts.period_no,
               'subject_code', subj.code,
               'subject_name_en', subj.name_en,
               'subject_name_ur', subj.name_ur,
               'staff_id', ts.staff_id,
               'teacher_name', au.full_name,
               'room_code', r.code,
               'elective_bucket', ts.elective_bucket
             ) order by ts.weekday, ts.period_no)
        from public.timetable_slot ts
        join public.subject subj on subj.id = ts.subject_id
        join public.class_section cs on cs.id = ts.section_id
        left join public.room r on r.id = ts.room_id
        left join public.app_user au on au.user_id = ts.staff_id
       where ts.timetable_version_id = v_job.timetable_version_id
         and (v_job.scope_section_ids is null or ts.section_id = any(v_job.scope_section_ids))
         and (v_job.scope_staff_id is null or ts.staff_id = v_job.scope_staff_id)
         and cs.is_active
    ), '[]'::jsonb),
    -- A scoped teacher is listed whether or not she has a single period in
    -- this version: her sheet is "one A4 page, entirely free" rather than a
    -- zero-page PDF that looks like the export silently failed.
    'teachers', case
      when v_job.scope_staff_id is not null then coalesce((
        select jsonb_agg(jsonb_build_object('id', au.user_id, 'name', au.full_name))
          from public.app_user au where au.user_id = v_job.scope_staff_id
      ), '[]'::jsonb)
      else coalesce((
        select jsonb_agg(distinct jsonb_build_object('id', au.user_id, 'name', au.full_name))
          from public.timetable_slot ts
          join public.app_user au on au.user_id = ts.staff_id
         where ts.timetable_version_id = v_job.timetable_version_id
           and (v_job.scope_section_ids is null or ts.section_id = any(v_job.scope_section_ids))
      ), '[]'::jsonb)
    end
  ) into v_result;

  return v_result;
end;
$function$;

