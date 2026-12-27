-- Timetable clash checks look at the right timetables.
-- * A lesson is checked against this timetable and the other campuses' and shift's timetables (published
--   and in force, or being drafted), not against old, published or other draft copies of the same
--   timetable. Re-saving a lesson after "Make changes" no longer clashes with its own published copy,
--   and a second draft fills properly.
-- * Only the lesson's own row is skipped, so one teacher can't take two subjects of an elective block,
--   and two elective subjects can't share one room.
-- * The check before publishing treats a combined class (same subject, same room) as one lesson, as saving does.
-- * Publish refuses a timetable with clashes, and a correction published the same day replaces the first.
-- * A morning timetable takes morning sections only.
-- * A missing elective group number is reported as such again (20261219000100 reported a period mismatch).

create or replace function app.fn_clash_scope(p_version_id uuid, p_other_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select p_other_id = p_version_id or exists (
    select 1 from public.timetable_version me, public.timetable_version o
     where me.id = p_version_id and o.id = p_other_id
       and (o.status = 'DRAFT' or (o.status = 'PUBLISHED' and (o.effective_to is null or o.effective_to >= app.fn_karachi_today())))
       and (o.campus_id, o.shift) is distinct from (me.campus_id, me.shift)
  )
$$;

CREATE OR REPLACE FUNCTION public.upsert_timetable_slot(p_version_id uuid, p_section_id uuid, p_weekday smallint, p_period_no smallint, p_subject_id uuid, p_staff_id uuid DEFAULT NULL::uuid, p_room_id uuid DEFAULT NULL::uuid, p_elective_bucket smallint DEFAULT NULL::smallint, p_parallel_group_id uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_override_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id       uuid := app.auth_tenant_id();
  v_role            text := app.auth_role();
  v_campus_ids      uuid[] := app.auth_campus_ids();
  v_campus_id       uuid;
  v_shift           public.section_shift;
  v_version_status  public.timetable_version_status;
  v_class_level_id  uuid;
  v_stream_id       uuid;
  v_group_weekday   smallint;
  v_group_period    smallint;
  v_group_bucket    smallint;
  v_self_start      time;
  v_self_end        time;
  v_clash_visible   boolean;
  v_clash_section   text;
  v_clash_start     time;
  v_clash_end       time;
  v_total_students  int;
  v_room_capacity   int;
  v_old_room_id     uuid;
  v_id              uuid;
  v_own_id          uuid;
begin
  if v_role not in ('super_admin', 'owner', 'principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select campus_id, shift, status into v_campus_id, v_shift, v_version_status
    from public.timetable_version where id = p_version_id and tenant_id = v_tenant_id;
  if v_campus_id is null then
    raise exception 'VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_role not in ('super_admin', 'owner') and not (v_campus_id = any(v_campus_ids)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_version_status <> 'DRAFT' then
    raise exception 'VERSION_IMMUTABLE' using errcode = '55000';
  end if;

  select class_level_id, stream_id into v_class_level_id, v_stream_id
    from public.class_section where id = p_section_id and tenant_id = v_tenant_id;
  if v_class_level_id is null then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- A morning timetable holds morning sections only: the clash times below come from the version's shift.
  if (select shift from public.class_section where id = p_section_id) <> v_shift then
    raise exception 'SECTION_SHIFT_MISMATCH' using errcode = '23514';
  end if;

  -- The row this write replaces, so the clash checks skip only it (not the other subjects of an elective block).
  if p_parallel_group_id is null then
    select id into v_own_id from public.timetable_slot
     where timetable_version_id = p_version_id and section_id = p_section_id
       and weekday = p_weekday and period_no = p_period_no and parallel_group_id is null;
  else
    select id into v_own_id from public.timetable_slot where parallel_group_id = p_parallel_group_id and subject_id = p_subject_id;
  end if;

  if not exists (
    select 1 from public.class_subject cs
     where cs.class_level_id = v_class_level_id
       and (cs.stream_id is null or cs.stream_id = v_stream_id)
       and cs.subject_id = p_subject_id
  ) then
    raise exception 'SUBJECT_NOT_OFFERED' using errcode = '23514';
  end if;

  -- Captured before this cell's own room can change below — needed to
  -- recompute (or drop) the room it's about to VACATE's own capacity
  -- warning, which this write would otherwise leave stale.
  if p_parallel_group_id is null then
    select room_id into v_old_room_id from public.timetable_slot
     where timetable_version_id = p_version_id and section_id = p_section_id
       and weekday = p_weekday and period_no = p_period_no and parallel_group_id is null;
  else
    select room_id into v_old_room_id from public.timetable_slot
     where parallel_group_id = p_parallel_group_id and subject_id = p_subject_id;
  end if;

  if p_parallel_group_id is not null then
    select weekday, period_no, elective_bucket into v_group_weekday, v_group_period, v_group_bucket
      from public.timetable_parallel_group
     where id = p_parallel_group_id and tenant_id = v_tenant_id and timetable_version_id = p_version_id and section_id = p_section_id;
    if v_group_weekday is null then
      raise exception 'PARALLEL_GROUP_NOT_FOUND' using errcode = 'P0002';
    end if;
    if v_group_bucket <> 0 and p_elective_bucket is null then
      raise exception 'PARALLEL_BLOCK_REQUIRES_BUCKET' using errcode = '23514';
    end if;
    if v_group_weekday <> p_weekday or v_group_period <> p_period_no then
      raise exception 'PARALLEL_BLOCK_PERIOD_MISMATCH' using errcode = '23514';
    end if;
  end if;

  -- Group 0 is an alternate pair side by side (Islamiyat with Ethics): its lessons carry no elective
  -- group, so every student still sees them as now; each must be one of the same alternate pair.
  if p_parallel_group_id is not null and v_group_bucket = 0 then
    if p_elective_bucket is not null then
      raise exception 'PARALLEL_BLOCK_BUCKET_MISMATCH' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.class_subject cs3
        join public.subject s3 on s3.id = cs3.subject_id
        join public.subject me on me.id = p_subject_id
       where cs3.class_level_id = v_class_level_id
         and (cs3.stream_id is null or cs3.stream_id = v_stream_id)
         and cs3.subject_id <> p_subject_id
         and coalesce(s3.alternate_of_subject_id, s3.id) = coalesce(me.alternate_of_subject_id, me.id)
    ) or exists (
      select 1 from public.timetable_slot o
        join public.subject os on os.id = o.subject_id
        join public.subject me on me.id = p_subject_id
       where o.parallel_group_id = p_parallel_group_id
         and coalesce(os.alternate_of_subject_id, os.id) <> coalesce(me.alternate_of_subject_id, me.id)
    ) then
      raise exception 'SUBJECT_NOT_IN_BUCKET' using errcode = '23514';
    end if;
  elsif p_parallel_group_id is not null then
    if p_elective_bucket is null then
      raise exception 'PARALLEL_BLOCK_REQUIRES_BUCKET' using errcode = '23514';
    end if;
    if v_group_bucket <> p_elective_bucket then
      raise exception 'PARALLEL_BLOCK_BUCKET_MISMATCH' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.class_subject cs2
       where cs2.class_level_id = v_class_level_id
         and (cs2.stream_id is null or cs2.stream_id = v_stream_id)
         and cs2.subject_id = p_subject_id
         and cs2.elective_bucket = p_elective_bucket
    ) then
      raise exception 'SUBJECT_NOT_IN_BUCKET' using errcode = '23514';
    end if;
  else
    -- AC: a plain write is rejected outright if this exact cell is
    -- already committed to an established parallel block — the section-
    -- level double-booking guarantee this FR is named for.
    if exists (
      select 1 from public.timetable_slot
       where timetable_version_id = p_version_id and section_id = p_section_id
         and weekday = p_weekday and period_no = p_period_no and parallel_group_id is not null
    ) then
      raise exception 'SECTION_CLASH' using errcode = '23514';
    end if;
  end if;

  if p_staff_id is not null and not public.can_teach(p_staff_id, p_subject_id, v_class_level_id, v_stream_id) then
    if p_override_reason is null or btrim(p_override_reason) = '' then
      raise exception 'TEACH_SCOPE_VIOLATION' using errcode = '23514';
    end if;
  end if;

  if p_staff_id is not null then
    -- Serializes concurrent writes for the same teacher so two racing
    -- transactions can't both pass the clash check against a snapshot
    -- that doesn't yet see the other's uncommitted insert — a plain
    -- unique/exclude constraint can't express this since the clash
    -- condition depends on a resolved bell-period join, not raw columns.
    perform pg_advisory_xact_lock(hashtextextended('teacher-clash:' || p_staff_id::text, 0));

    -- This campus is already known to be in scope (checked above), so the
    -- guarded resolver is the right one for the slot being written.
    select bp.start_time, bp.end_time into v_self_start, v_self_end
      from public.bell_period bp
     where bp.bell_template_id = public.resolve_bell_template_for_weekday(v_campus_id, v_shift, p_weekday)
       and bp.period_no = p_period_no;

    if v_self_start is not null then
      -- Unscoped deliberately: a teacher cannot be in two places at once
      -- regardless of which of those places this caller administers.
      select (v_role in ('super_admin', 'owner') or vct.campus_id = any(v_campus_ids)), cs.name, vct.start_time, vct.end_time
        into v_clash_visible, v_clash_section, v_clash_start, v_clash_end
        from app.v_slot_clock_time_unscoped vct
        join public.class_section cs on cs.id = vct.section_id
       where vct.tenant_id = v_tenant_id
         and vct.staff_id = p_staff_id
         and vct.weekday = p_weekday
         and vct.slot_id is distinct from v_own_id
         and app.fn_clash_scope(p_version_id, vct.timetable_version_id)
         and public.timerange(vct.start_time, vct.end_time) && public.timerange(v_self_start, v_self_end)
       order by 1 desc
       limit 1;

      if found then
        if v_clash_visible then
          raise exception 'TEACHER_CLASH: section % at %-%', v_clash_section, to_char(v_clash_start, 'HH24:MI'), to_char(v_clash_end, 'HH24:MI')
            using errcode = '23514';
        else
          -- Names nothing about the other campus — not its name, its
          -- section, its class, its subject, its room, nor the competing
          -- clock range. Only that the refusal is real.
          raise exception 'TEACHER_CLASH: this teacher is already booked at another campus in an overlapping period'
            using errcode = '23514';
        end if;
      end if;
    end if;
  end if;

  if p_room_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('room-clash:' || p_room_id::text, 0));

    select bp.start_time, bp.end_time into v_self_start, v_self_end
      from public.bell_period bp
     where bp.bell_template_id = public.resolve_bell_template_for_weekday(v_campus_id, v_shift, p_weekday)
       and bp.period_no = p_period_no;

    if v_self_start is not null then
      -- AC2: a DIFFERENT subject competing for this room at an
      -- overlapping time is a real clash; the SAME subject booked by
      -- another section is a deliberate joint/combined lecture.
      select cs.name, vct.start_time, vct.end_time
        into v_clash_section, v_clash_start, v_clash_end
        from public.v_slot_clock_time vct
        join public.class_section cs on cs.id = vct.section_id
        join public.timetable_slot ts2 on ts2.id = vct.slot_id
       where vct.tenant_id = v_tenant_id
         and vct.room_id = p_room_id
         and vct.weekday = p_weekday
         and vct.slot_id is distinct from v_own_id
         and app.fn_clash_scope(p_version_id, vct.timetable_version_id)
         and ts2.subject_id <> p_subject_id
         and public.timerange(vct.start_time, vct.end_time) && public.timerange(v_self_start, v_self_end)
       limit 1;

      if found then
        raise exception 'ROOM_CLASH: section % at %-%', v_clash_section, to_char(v_clash_start, 'HH24:MI'), to_char(v_clash_end, 'HH24:MI')
          using errcode = '23514';
      end if;

      -- AC4: combined bookings for the same room-cell can overflow the
      -- room — flagged, never blocked. Replaces any prior warning for
      -- this exact room-cell so a fix (or a room swap) clears it.
      select coalesce(sum(cs3.capacity), 0) + (select capacity from public.class_section where id = p_section_id)
        into v_total_students
        from public.v_slot_clock_time vct2
        join public.timetable_slot ts3 on ts3.id = vct2.slot_id
        join public.class_section cs3 on cs3.id = vct2.section_id
       where vct2.tenant_id = v_tenant_id
         and vct2.room_id = p_room_id
         and vct2.weekday = p_weekday
         and vct2.slot_id is distinct from v_own_id
         and app.fn_clash_scope(p_version_id, vct2.timetable_version_id)
         and ts3.subject_id = p_subject_id
         and public.timerange(vct2.start_time, vct2.end_time) && public.timerange(v_self_start, v_self_end);

      select capacity into v_room_capacity from public.room where id = p_room_id and tenant_id = v_tenant_id;

      delete from public.timetable_room_capacity_warning
       where timetable_version_id = p_version_id and room_id = p_room_id and weekday = p_weekday and period_no = p_period_no;

      if v_room_capacity is not null and v_total_students > v_room_capacity then
        insert into public.timetable_room_capacity_warning
          (tenant_id, campus_id, timetable_version_id, room_id, weekday, period_no, total_students, room_capacity)
        values (v_tenant_id, v_campus_id, p_version_id, p_room_id, p_weekday, p_period_no, v_total_students, v_room_capacity);
      end if;
    end if;
  end if;

  -- This write is moving the cell to a different room (or clearing its
  -- room outright) — the room it's LEAVING may have only been over
  -- capacity because of this section's own contribution, so its warning
  -- (if any) is recomputed from whoever is actually left behind.
  if v_old_room_id is not null and v_old_room_id is distinct from p_room_id then
    select coalesce(sum(cs4.capacity), 0) into v_total_students
      from public.timetable_slot ts4
      join public.class_section cs4 on cs4.id = ts4.section_id
     where ts4.timetable_version_id = p_version_id
       and ts4.room_id = v_old_room_id
       and ts4.weekday = p_weekday
       and ts4.period_no = p_period_no
       and ts4.section_id <> p_section_id;

    select capacity into v_room_capacity from public.room where id = v_old_room_id and tenant_id = v_tenant_id;

    delete from public.timetable_room_capacity_warning
     where timetable_version_id = p_version_id and room_id = v_old_room_id and weekday = p_weekday and period_no = p_period_no;

    if v_room_capacity is not null and v_total_students > v_room_capacity then
      insert into public.timetable_room_capacity_warning
        (tenant_id, campus_id, timetable_version_id, room_id, weekday, period_no, total_students, room_capacity)
      values (v_tenant_id, v_campus_id, p_version_id, v_old_room_id, p_weekday, p_period_no, v_total_students, v_room_capacity);
    end if;
  end if;

  if p_parallel_group_id is null then
    insert into public.timetable_slot (
      tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no,
      subject_id, staff_id, room_id, elective_bucket, parallel_group_id, note
    )
    values (
      v_tenant_id, v_campus_id, p_version_id, p_section_id, p_weekday, p_period_no,
      p_subject_id, p_staff_id, p_room_id, p_elective_bucket, p_parallel_group_id, p_note
    )
    on conflict (timetable_version_id, section_id, weekday, period_no) where parallel_group_id is null
    do update set
      subject_id = excluded.subject_id,
      staff_id = excluded.staff_id,
      room_id = excluded.room_id,
      note = excluded.note
    returning id into v_id;
  else
    insert into public.timetable_slot (
      tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no,
      subject_id, staff_id, room_id, elective_bucket, parallel_group_id, note
    )
    values (
      v_tenant_id, v_campus_id, p_version_id, p_section_id, p_weekday, p_period_no,
      p_subject_id, p_staff_id, p_room_id, p_elective_bucket, p_parallel_group_id, p_note
    )
    on conflict (parallel_group_id, subject_id) where parallel_group_id is not null
    do update set
      staff_id = excluded.staff_id,
      room_id = excluded.room_id,
      note = excluded.note
    returning id into v_id;
  end if;

  -- AC: an override is recorded per-write, naming who approved it and why
  -- — never a standing exemption. A prior override row for this exact
  -- cell (from an earlier save) is superseded, not accumulated.
  delete from public.teach_scope_override where assignment_type = 'timetable_slot' and assignment_id = v_id;
  if p_staff_id is not null and p_override_reason is not null and btrim(p_override_reason) <> ''
     and not public.can_teach(p_staff_id, p_subject_id, v_class_level_id, v_stream_id) then
    insert into public.teach_scope_override (tenant_id, assignment_type, assignment_id, approved_by, reason)
    values (v_tenant_id, 'timetable_slot', v_id, auth.uid(), p_override_reason);
  end if;

  return v_id;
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

   order by 1, 2, 7, 8;
end;
$function$;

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
   where campus_id = v_version.campus_id and session_id = v_version.session_id and shift = v_version.shift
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

CREATE OR REPLACE FUNCTION public.autofill_section_timetable(p_version_id uuid, p_section_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_version public.timetable_version%rowtype;
  v_section public.class_section%rowtype;
  v_placed  int := 0;
  v_short   jsonb := '[]'::jsonb;
  v_mine    uuid[] := '{}';
  s record;
  c record;
  m record;
  e record;
  b record;
  v_group uuid;
  v_blocks int;
  v_need int;
  v_have int;
  v_ok boolean;
begin
  select * into v_version from public.timetable_version where id = p_version_id and tenant_id = app.auth_tenant_id();
  select * into v_section from public.class_section where id = p_section_id and tenant_id = app.auth_tenant_id();
  if v_version.id is null or v_section.id is null then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_version.status <> 'DRAFT' then
    raise exception 'VERSION_IMMUTABLE' using errcode = '55000';
  end if;
  if v_section.shift <> v_version.shift then
    raise exception 'SECTION_SHIFT_MISMATCH' using errcode = '22023';
  end if;
  if not exists (select 1 from public.bell_template
                  where campus_id = v_version.campus_id and shift = v_section.shift and is_default) then
    raise exception 'NO_BELL_TEMPLATE' using errcode = '55000', hint = 'Set a default bell template for this campus and shift first.';
  end if;

  for b in
    select cs.elective_bucket as bucket,
           max(cs.weekly_periods - (select count(*) from public.timetable_slot t
                                     where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                                       and t.subject_id = cs.subject_id)) as need
      from public.class_subject cs
     where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id
       and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
       and cs.weekly_periods > 0 and cs.elective_bucket is not null
     group by cs.elective_bucket
     order by cs.elective_bucket
  loop
    v_blocks := 0;
    while v_blocks < b.need loop
      v_ok := false;
      for c in
        select f.day, f.period_no from app.fn_section_free_cells(p_version_id, p_section_id) f
         order by (select count(*) from public.timetable_parallel_group g
                    where g.timetable_version_id = p_version_id and g.section_id = p_section_id
                      and g.elective_bucket = b.bucket and g.weekday = f.day),
                  f.period_no, f.day
      loop
        begin
          insert into public.timetable_parallel_group (tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no, elective_bucket)
          values (v_version.tenant_id, v_version.campus_id, p_version_id, p_section_id, c.day, c.period_no, b.bucket)
          returning id into v_group;
          for s in
            select cs.subject_id,
                   (select d.staff_id from public.prefill_slot_defaults(p_section_id, cs.subject_id) d) as staff_id
              from public.class_subject cs
             where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id
               and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
               and cs.elective_bucket = b.bucket
               and cs.weekly_periods > (select count(*) from public.timetable_slot t
                                         where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                                           and t.subject_id = cs.subject_id)
          loop
            perform public.upsert_timetable_slot(p_version_id, p_section_id, c.day, c.period_no, s.subject_id, s.staff_id, null, b.bucket, v_group);
          end loop;
          v_ok := true;
        exception
          when sqlstate '23514' then null; -- a teacher is busy here: undo this block and try the next cell
        end;
        exit when v_ok;
      end loop;
      exit when not v_ok;
      v_blocks := v_blocks + 1;
      v_placed := v_placed + 1;
    end loop;
    if v_blocks < b.need then
      v_short := v_short || jsonb_build_object('subject', 'Elective group ' || b.bucket, 'missing', b.need - v_blocks);
    end if;
  end loop;

  -- An alternate pair (Islamiyat with Ethics): one block per period, both side by side, for the
  -- periods the larger of the two still needs.
  for b in
    select coalesce(sub.alternate_of_subject_id, sub.id) as root,
           max(cs.weekly_periods - (select count(*) from public.timetable_slot t
                                     where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                                       and t.subject_id = cs.subject_id)) as need,
           min(sub.name_en) filter (where sub.alternate_of_subject_id is null) as name_en
      from public.class_subject cs
      join public.subject sub on sub.id = cs.subject_id
     where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id
       and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
       and cs.weekly_periods > 0 and cs.elective_bucket is null
     group by 1
    having count(*) > 1
  loop
    v_blocks := 0;
    while v_blocks < b.need loop
      v_ok := false;
      for c in
        select f.day, f.period_no from app.fn_section_free_cells(p_version_id, p_section_id) f
         order by (select count(*) from public.timetable_parallel_group g
                    where g.timetable_version_id = p_version_id and g.section_id = p_section_id
                      and g.elective_bucket = 0 and g.weekday = f.day),
                  f.period_no, f.day
      loop
        begin
          insert into public.timetable_parallel_group (tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no, elective_bucket)
          values (v_version.tenant_id, v_version.campus_id, p_version_id, p_section_id, c.day, c.period_no, 0)
          returning id into v_group;
          for s in
            select cs.subject_id,
                   (select d.staff_id from public.prefill_slot_defaults(p_section_id, cs.subject_id) d) as staff_id
              from public.class_subject cs
              join public.subject sub on sub.id = cs.subject_id
             where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id
               and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
               and cs.elective_bucket is null
               and coalesce(sub.alternate_of_subject_id, sub.id) = b.root
               and cs.weekly_periods > (select count(*) from public.timetable_slot t
                                         where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                                           and t.subject_id = cs.subject_id)
          loop
            perform public.upsert_timetable_slot(p_version_id, p_section_id, c.day, c.period_no, s.subject_id, s.staff_id, null, null, v_group);
          end loop;
          v_ok := true;
        exception
          when sqlstate '23514' then null; -- a teacher is busy here: undo this block and try the next cell
        end;
        exit when v_ok;
      end loop;
      exit when not v_ok;
      v_blocks := v_blocks + 1;
      v_placed := v_placed + 1;
    end loop;
    if v_blocks < b.need then
      v_short := v_short || jsonb_build_object('subject', coalesce(b.name_en, 'Alternate subjects'), 'missing', b.need - v_blocks);
    end if;
  end loop;

  for s in
    select x.* from (
      select cs.subject_id, sub.name_en, cs.weekly_periods,
             (select d.staff_id from public.prefill_slot_defaults(p_section_id, cs.subject_id) d) as staff_id
        from public.class_subject cs
        join public.subject sub on sub.id = cs.subject_id
       where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id
         and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
         and cs.weekly_periods > 0 and cs.elective_bucket is null
         and not exists (select 1 from public.class_subject cs2
                           join public.subject sub2 on sub2.id = cs2.subject_id
                          where cs2.class_level_id = cs.class_level_id and cs2.session_id = cs.session_id
                            and (cs2.stream_id is null or cs2.stream_id = v_section.stream_id)
                            and cs2.elective_bucket is null and cs2.subject_id <> cs.subject_id
                            and coalesce(sub2.alternate_of_subject_id, sub2.id) = coalesce(sub.alternate_of_subject_id, sub.id))
    ) x
    order by x.staff_id is null,
             (select count(*) from public.timetable_slot t where t.timetable_version_id = p_version_id and t.staff_id = x.staff_id) desc,
             x.weekly_periods desc, x.name_en
  loop
    select count(*) into v_have from public.timetable_slot
     where timetable_version_id = p_version_id and section_id = p_section_id and subject_id = s.subject_id;
    v_need := s.weekly_periods - v_have;
    while v_need > 0 loop
      v_ok := false;
      -- The emptiest day for this subject first, then the earliest free period.
      for c in
        select f.day, f.period_no from app.fn_section_free_cells(p_version_id, p_section_id) f
         order by (select count(*) from public.timetable_slot t
                    where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                      and t.weekday = f.day and t.subject_id = s.subject_id),
                  f.period_no, f.day
      loop
        if app.fn_try_slot(p_version_id, p_section_id, c.day, c.period_no, s.subject_id, s.staff_id, v_section.home_room_id) then
          v_ok := true;
          v_mine := v_mine || (select t.id from public.timetable_slot t where t.timetable_version_id = p_version_id
                                  and t.section_id = p_section_id and t.weekday = c.day and t.period_no = c.period_no);
          exit;
        end if;
      end loop;

      -- No free cell suits this teacher: move a lesson this run placed out of a cell where the teacher
      -- is free, into another free cell. Hand-placed lessons are never moved.
      -- ponytail: one move deep; a chain of moves, or moving other sections' lessons, if this falls short.
      if not v_ok and s.staff_id is not null then
        <<make_room>>
        for m in
          select t.id, t.weekday, t.period_no, t.subject_id, t.staff_id, t.room_id
            from public.timetable_slot t
           where t.id = any(v_mine) and t.subject_id <> s.subject_id
             and not exists (select 1 from public.timetable_slot o
                              where o.timetable_version_id = p_version_id and o.staff_id = s.staff_id
                                and o.weekday = t.weekday and o.period_no = t.period_no)
        loop
          for e in select f.day, f.period_no from app.fn_section_free_cells(p_version_id, p_section_id) f order by f.period_no, f.day loop
            begin
              delete from public.timetable_slot where id = m.id;
              if not app.fn_try_slot(p_version_id, p_section_id, e.day, e.period_no, m.subject_id, m.staff_id, m.room_id)
                 or not app.fn_try_slot(p_version_id, p_section_id, m.weekday, m.period_no, s.subject_id, s.staff_id, v_section.home_room_id) then
                raise exception 'NO_ROOM';
              end if;
              v_mine := array_remove(v_mine, m.id) || array(
                select t.id from public.timetable_slot t
                 where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                   and ((t.weekday = e.day and t.period_no = e.period_no) or (t.weekday = m.weekday and t.period_no = m.period_no)));
              v_ok := true;
              exit make_room;
            exception
              when raise_exception then null; -- undoes the delete and any placement in this block
            end;
          end loop;
        end loop;
      end if;

      exit when not v_ok;
      v_placed := v_placed + 1;
      v_need := v_need - 1;
    end loop;
    if v_need > 0 then
      v_short := v_short || jsonb_build_object('subject', s.name_en, 'missing', v_need);
    end if;
  end loop;
  return jsonb_build_object('placed', v_placed, 'unplaced', v_short);
end;
$function$;

