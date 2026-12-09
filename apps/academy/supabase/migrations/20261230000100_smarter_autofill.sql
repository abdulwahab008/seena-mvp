-- Smarter autofill:
-- * A teacher's lessons go first where they keep within the workload rules (most periods a day, most in a
--   row). If nothing fits, the lesson is still placed and the check flags it, as before.
-- * A lesson moved to make room goes to the day its subject has fewest lessons.
-- * autofill_section_order: "Fill all classes" starts with the classes whose teachers are busiest.

create function app.fn_teacher_fits(p_version_id uuid, p_staff_id uuid, p_day smallint, p_period smallint, p_max_day int, p_max_run int)
returns boolean
language sql
stable
set search_path to ''
as $$
  with taught as (
    select t.period_no from public.timetable_slot t
     where t.timetable_version_id = p_version_id and t.staff_id = p_staff_id and t.weekday = p_day
  )
  select p_staff_id is null or (
    (p_max_day is null or (select count(*) from taught) < p_max_day)
    and (p_max_run is null or
         -- the run this period would make: itself, the taught periods straight after it and straight before it
         1 + ((select min(g) from generate_series(p_period + 1, p_period + 30) g where g not in (select period_no from taught)) - p_period - 1)
           + (p_period - (select max(g) from generate_series(p_period - 30, p_period - 1) g where g not in (select period_no from taught)) - 1)
         <= p_max_run)
  );
$$;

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
  v_max_day int;
  v_max_run int;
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

  -- The workload rules on the Timetable page: cells that keep the teacher within them are tried first.
  if app.timetable_constraint_enabled(v_version.campus_id, 'max_periods_per_day') then
    v_max_day := app.timetable_constraint_int(v_version.campus_id, 'max_periods_per_day', 7);
  end if;
  if app.timetable_constraint_enabled(v_version.campus_id, 'max_consecutive_periods') then
    v_max_run := app.timetable_constraint_int(v_version.campus_id, 'max_consecutive_periods', 4);
  end if;

  for b in
    select cs.elective_bucket as bucket,
           max(cs.weekly_periods - (select count(*) from public.timetable_slot t
                                     where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                                       and t.subject_id = cs.subject_id)) as need
      from public.class_subject cs
     where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id and cs.campus_id = v_version.campus_id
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
             where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id and cs.campus_id = v_version.campus_id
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
      v_short := v_short || jsonb_build_object('subject', 'Elective group ' || b.bucket, 'missing', b.need - v_blocks,
                                               'reason', case when not exists (select 1 from app.fn_section_free_cells(p_version_id, p_section_id)) then 'class_full' else 'teacher_busy' end);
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
     where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id and cs.campus_id = v_version.campus_id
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
             where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id and cs.campus_id = v_version.campus_id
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
      v_short := v_short || jsonb_build_object('subject', coalesce(b.name_en, 'Alternate subjects'), 'missing', b.need - v_blocks,
                                               'reason', case when not exists (select 1 from app.fn_section_free_cells(p_version_id, p_section_id)) then 'class_full' else 'teacher_busy' end);
    end if;
  end loop;

  for s in
    select x.* from (
      select cs.subject_id, sub.name_en, cs.weekly_periods,
             (select d.staff_id from public.prefill_slot_defaults(p_section_id, cs.subject_id) d) as staff_id
        from public.class_subject cs
        join public.subject sub on sub.id = cs.subject_id
       where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id and cs.campus_id = v_version.campus_id
         and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
         and cs.weekly_periods > 0 and cs.elective_bucket is null
         and not exists (select 1 from public.class_subject cs2
                           join public.subject sub2 on sub2.id = cs2.subject_id
                          where cs2.class_level_id = cs.class_level_id and cs2.session_id = cs.session_id and cs2.campus_id = cs.campus_id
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
      -- Within the teacher's workload rules first, then the emptiest day for this subject, then the earliest free period.
      for c in
        select f.day, f.period_no from app.fn_section_free_cells(p_version_id, p_section_id) f
         order by not app.fn_teacher_fits(p_version_id, s.staff_id, f.day, f.period_no, v_max_day, v_max_run),
                  (select count(*) from public.timetable_slot t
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
          -- The moved lesson goes where its subject is thinnest that week, within its teacher's rules.
          for e in
            select f.day, f.period_no from app.fn_section_free_cells(p_version_id, p_section_id) f
             order by not app.fn_teacher_fits(p_version_id, m.staff_id, f.day, f.period_no, v_max_day, v_max_run),
                      (select count(*) from public.timetable_slot t
                        where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                          and t.weekday = f.day and t.subject_id = m.subject_id),
                      f.period_no, f.day
          loop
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
      v_short := v_short || jsonb_build_object('subject', s.name_en, 'missing', v_need, 'reason',
        case when s.staff_id is not null and not public.can_teach(s.staff_id, s.subject_id, v_section.class_level_id, v_section.stream_id) then 'not_approved'
             when not exists (select 1 from app.fn_section_free_cells(p_version_id, p_section_id)) then 'class_full'
             when s.staff_id is not null then 'teacher_busy'
             else 'no_period' end);
    end if;
  end loop;
  return jsonb_build_object('placed', v_placed, 'unplaced', v_short);
end;
$function$;

create function public.autofill_section_order(p_version_id uuid)
returns table (section_id uuid)
language sql
stable
set search_path to ''
as $$
  -- Each class scores the periods it needs from each teacher, weighted by how busy that teacher is across the school.
  select s.id
    from public.timetable_version v
    join public.class_section s on s.campus_id = v.campus_id and s.session_id = v.session_id and s.shift = v.shift and s.is_active
   where v.id = p_version_id
   order by coalesce((
     select sum(cs.weekly_periods * (
              select coalesce(sum(cs2.weekly_periods), 0)
                from public.section_subject_teacher t2
                join public.class_section s2 on s2.id = t2.section_id and s2.session_id = v.session_id
                join public.class_subject cs2 on cs2.campus_id = s2.campus_id and cs2.session_id = s2.session_id
                                             and cs2.class_level_id = s2.class_level_id and cs2.subject_id = t2.subject_id
               where t2.staff_id = sst.staff_id and t2.effective_to is null))
       from public.section_subject_teacher sst
       join public.class_subject cs on cs.campus_id = s.campus_id and cs.session_id = s.session_id
                                   and cs.class_level_id = s.class_level_id and cs.subject_id = sst.subject_id
      where sst.section_id = s.id and sst.effective_to is null), 0) desc,
     s.class_level_id, s.name;
$$;
revoke all on function public.autofill_section_order(uuid) from public, anon;
grant execute on function public.autofill_section_order(uuid) to authenticated;
