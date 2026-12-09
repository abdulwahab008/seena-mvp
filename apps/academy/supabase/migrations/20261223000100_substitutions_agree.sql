-- Substitution suggestions and saving agree.
-- * Suggestions list only active teachers who aren't absent or on leave that day, leaving out those
--   who belong only to other campuses.
-- * Saving uses the same free/busy rule as the list (that date's timetable in force and that date's
--   timing), refuses a holiday, a lesson not in force that day, and a substitute who is away.
-- * Only the substitute marks attendance for a covered period, not the absent teacher.

create or replace function app.fn_staff_away(p_user_id uuid, p_date date)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.staff s
     where s.user_id = p_user_id
       and (exists (select 1 from public.staff_attendance sa
                     where sa.staff_id = s.id and sa.att_date = p_date and sa.status in ('absent', 'on_leave'))
            or exists (select 1 from public.leave_application la
                        where la.staff_id = s.id and la.status = 'approved' and not la.is_half_day
                          and p_date between la.from_date and la.to_date))
  )
$$;

-- Whether a teacher is teaching or covering something else between p_start and p_end on p_date:
-- in the lesson's own timetable, or any timetable in force that date, at that date's times.
create or replace function app.fn_substitute_busy(p_user_id uuid, p_slot_id uuid, p_date date, p_start time, p_end time)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select exists (
    select 1
      from public.timetable_slot me
      join public.timetable_slot o on o.tenant_id = me.tenant_id and o.staff_id = p_user_id and o.weekday = me.weekday and o.id <> me.id
      join public.timetable_version ov on ov.id = o.timetable_version_id
                                      and (ov.id = me.timetable_version_id
                                           or (ov.status in ('PUBLISHED', 'SUPERSEDED') and ov.validity @> p_date))
      join public.bell_period obp on obp.bell_template_id = app.resolve_bell_template_unscoped(o.campus_id, ov.shift, p_date)
                                 and obp.period_no = o.period_no
     where me.id = p_slot_id
       and public.timerange(obp.start_time, obp.end_time) && public.timerange(p_start, p_end)
  ) or exists (
    select 1
      from public.timetable_substitution other_sub
      join public.timetable_slot other_slot on other_slot.id = other_sub.slot_id
      join public.timetable_version other_v on other_v.id = other_slot.timetable_version_id
      join public.bell_period other_bp on other_bp.bell_template_id = app.resolve_bell_template_unscoped(other_slot.campus_id, other_v.shift, p_date)
                                      and other_bp.period_no = other_slot.period_no
     where other_sub.substitute_staff_id = p_user_id
       and other_sub.sub_date = p_date
       and other_sub.status = 'active'
       and other_sub.slot_id <> p_slot_id
       and public.timerange(other_bp.start_time, other_bp.end_time) && public.timerange(p_start, p_end)
  )
$$;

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
      not app.fn_substitute_busy(au.user_id, v_slot.id, p_sub_date, v_self_start, v_self_end) as is_free,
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
     -- Only teachers who are here that day: active, of this campus, not marked absent or on leave.
     and au.status = 'active'
     and (exists (select 1 from public.user_campus uc where uc.user_id = au.user_id and uc.campus_id = v_slot.campus_id and uc.is_active)
          or not exists (select 1 from public.user_campus uc where uc.user_id = au.user_id and uc.is_active))
     and not app.fn_staff_away(au.user_id, p_sub_date)
    order by 3 desc, 4 desc, 5 asc, au.full_name asc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_substitution(p_slot_id uuid, p_sub_date date, p_substitute_staff_id uuid, p_reason substitution_reason DEFAULT 'other'::substitution_reason)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_slot       public.timetable_slot%rowtype;
  v_shift      public.section_shift;
  v_self_start time;
  v_self_end   time;
  v_clash      boolean;
  v_id         uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_slot from public.timetable_slot where id = p_slot_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SLOT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_slot.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_slot.staff_id is null then
    raise exception 'SLOT_HAS_NO_TEACHER' using errcode = '23514';
  end if;
  if extract(dow from p_sub_date)::smallint <> v_slot.weekday then
    raise exception 'SUB_DATE_WEEKDAY_MISMATCH' using errcode = '23514';
  end if;
  if p_substitute_staff_id = v_slot.staff_id then
    raise exception 'SUBSTITUTE_IS_ABSENT_TEACHER' using errcode = '23514';
  end if;

  -- Same reasoning as upsert_timetable_slot's per-teacher lock: serializes
  -- two racing assignments of the same substitute so neither's clash check
  -- runs against a snapshot that doesn't yet see the other's insert.
  perform pg_advisory_xact_lock(hashtextextended('substitution:' || p_substitute_staff_id::text || p_sub_date::text, 0));

  select tv.shift into v_shift from public.timetable_version tv
   where tv.id = v_slot.timetable_version_id and tv.status in ('PUBLISHED', 'SUPERSEDED') and tv.validity @> p_sub_date;
  if v_shift is null then
    raise exception 'SLOT_NOT_IN_FORCE' using errcode = '23514';
  end if;
  if app.resolve_attendance_holiday_unscoped(v_tenant_id, v_slot.campus_id, p_sub_date) is not null then
    raise exception 'SUB_DATE_HOLIDAY' using errcode = '23514';
  end if;
  if app.fn_staff_away(p_substitute_staff_id, p_sub_date) then
    raise exception 'SUBSTITUTE_AWAY' using errcode = '23514';
  end if;

  -- That date's own timing, as suggest_substitutes uses.
  select bp.start_time, bp.end_time into v_self_start, v_self_end
    from public.bell_period bp
   where bp.bell_template_id = app.resolve_bell_template_unscoped(v_slot.campus_id, v_shift, p_sub_date)
     and bp.period_no = v_slot.period_no;

  if v_self_start is not null then
    v_clash := app.fn_substitute_busy(p_substitute_staff_id, p_slot_id, p_sub_date, v_self_start, v_self_end);

    if v_clash then
      raise exception 'SUBSTITUTE_CLASH' using errcode = '23514';
    end if;
  end if;

  insert into public.timetable_substitution (
    tenant_id, campus_id, slot_id, sub_date, absent_staff_id, substitute_staff_id, reason, status, created_by
  )
  values (
    v_tenant_id, v_slot.campus_id, p_slot_id, p_sub_date, v_slot.staff_id, p_substitute_staff_id, p_reason, 'active', auth.uid()
  )
  on conflict (slot_id, sub_date) do update set
    substitute_staff_id = excluded.substitute_staff_id,
    reason = excluded.reason,
    status = 'active',
    created_by = excluded.created_by
  returning id into v_id;

  return v_id;
end;
$function$;

create or replace function app.fn_teaches_slot(p_slot_id uuid, p_date date)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  -- A covered period belongs to the substitute that day, not the absent teacher.
  select exists (select 1 from public.timetable_slot s where s.id = p_slot_id and s.staff_id = (select auth.uid())
                    and not exists (select 1 from public.timetable_substitution sub
                                     where sub.slot_id = p_slot_id and sub.sub_date = p_date and sub.status = 'active'))
      or exists (select 1 from public.timetable_substitution sub
                  where sub.slot_id = p_slot_id and sub.sub_date = p_date and sub.status = 'active'
                    and sub.substitute_staff_id = (select auth.uid()));
$$;
