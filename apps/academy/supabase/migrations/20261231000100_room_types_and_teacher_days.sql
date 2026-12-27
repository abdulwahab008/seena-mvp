-- Labs and part-time teachers.
-- * A subject can need a kind of room (Computer -> computer lab). Autofill (and copying a class's week)
--   books a free room of that kind for it, and skips a period where none is free.
-- * A teacher can have teaching days (a part-timer who comes Mon-Wed). Autofill and copying never put
--   them on another day, and the timetable check flags a lesson placed there by hand.

alter table public.subject add column needs_room_type public.room_type_enum;
alter table public.staff add column teaching_days smallint[]
  check (teaching_days is null or (cardinality(teaching_days) > 0 and teaching_days <@ '{0,1,2,3,4,5,6}'::smallint[]));
comment on column public.staff.teaching_days is 'Weekdays (0 = Sunday) the teacher teaches; null means every school day.';
-- Staff columns are granted one by one (sensitive ones are not); teaching days are not sensitive.
grant select (teaching_days) on public.staff to authenticated;

create function public.set_subject_room_type(p_id uuid, p_room_type public.room_type_enum)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.subject set needs_room_type = p_room_type where id = p_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.set_subject_room_type(uuid, public.room_type_enum) from public, anon;
grant execute on function public.set_subject_room_type(uuid, public.room_type_enum) to authenticated;

create function public.set_teacher_days(p_user_id uuid, p_days smallint[])
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.staff
     set teaching_days = case when p_days is null or cardinality(p_days) = 0 or cardinality(p_days) = 7 then null else p_days end
   where user_id = p_user_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.set_teacher_days(uuid, smallint[]) from public, anon;
grant execute on function public.set_teacher_days(uuid, smallint[]) to authenticated;

create or replace function app.fn_try_slot(p_version_id uuid, p_section_id uuid, p_weekday smallint, p_period_no smallint, p_subject_id uuid, p_staff_id uuid, p_room_id uuid)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_type public.room_type_enum;
  r record;
begin
  if p_staff_id is not null and exists (
    select 1 from public.staff st
     where st.user_id = p_staff_id and st.teaching_days is not null and not (p_weekday = any(st.teaching_days))
  ) then
    return false;
  end if;

  select needs_room_type into v_type from public.subject where id = p_subject_id;
  if v_type is null then
    perform public.upsert_timetable_slot(p_version_id, p_section_id, p_weekday, p_period_no, p_subject_id, p_staff_id, p_room_id);
    return true;
  end if;

  -- The first room of the kind that is free then; the save itself refuses a booked one.
  for r in
    select rm.id from public.room rm
      join public.class_section cs on cs.id = p_section_id and cs.campus_id = rm.campus_id
     where rm.room_type = v_type and rm.is_active
     order by rm.code
  loop
    begin
      perform public.upsert_timetable_slot(p_version_id, p_section_id, p_weekday, p_period_no, p_subject_id, p_staff_id, r.id);
      return true;
    exception
      when others then
        if sqlstate = '42501' then
          raise;
        end if;
    end;
  end loop;
  return false;
exception
  when others then
    if sqlstate = '42501' then
      raise;
    end if;
    return false;
end;
$$;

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
    select ts.id, ts.section_id, ts.staff_id, ts.room_id, ts.weekday, ts.period_no, ts.subject_id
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
  -- The same subject in one room for several sections is a combined class, allowed when saving too.
  having count(distinct s.subject_id) > 1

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

  union all

  -- A lesson on a day its teacher doesn't come in (a part-time teacher).
  select 'WARNING'::text, 'TEACHER_DAY_OFF'::text,
         format('%s period %s', to_char(date '2024-01-07' + s.weekday::int, 'FMDay'), s.period_no),
         s.staff_id, s.section_id, null::uuid, s.weekday, s.period_no
    from slot s
    join public.staff st on st.user_id = s.staff_id
   where st.teaching_days is not null and not (s.weekday = any(st.teaching_days))

   order by 1, 2, 7, 8;
end;
$function$;
