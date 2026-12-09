-- Double periods and rooms for elective groups.
-- * subject.double_periods: how many of its weekly lessons come as two periods in a row (practicals).
--   Autofill places those pairs first.
-- * Elective and alternate groups each get a room: a free lab for a lab subject, the class's own room
--   for one group, a free classroom for the rest.
-- * Autofill only books a lab no other class has that period (the slot save allows the same subject in
--   two classes to share a room as a joint lesson, which autofill should not assume).

alter table public.subject add column double_periods smallint not null default 0 check (double_periods between 0 and 3);

create function public.set_subject_double_periods(p_id uuid, p_doubles smallint)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.subject set double_periods = p_doubles where id = p_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.set_subject_double_periods(uuid, smallint) from public, anon;
grant execute on function public.set_subject_double_periods(uuid, smallint) to authenticated;

create function app.fn_room_is_free(p_version_id uuid, p_day smallint, p_period smallint, p_room_id uuid)
returns boolean
language sql
stable
set search_path to ''
as $$
  select not exists (select 1 from public.timetable_slot t
                      where t.timetable_version_id = p_version_id and t.room_id = p_room_id
                        and t.weekday = p_day and t.period_no = p_period);
$$;

create function app.fn_free_room(p_version_id uuid, p_section_id uuid, p_day smallint, p_period smallint, p_type public.room_type_enum)
returns uuid
language sql
stable
set search_path to ''
as $$
  select rm.id from public.room rm
    join public.class_section cs on cs.id = p_section_id and cs.campus_id = rm.campus_id
   where rm.room_type = p_type and rm.is_active
     and app.fn_room_is_free(p_version_id, p_day, p_period, rm.id)
   order by rm.code
   limit 1;
$$;

create or replace function app.fn_try_slot(p_version_id uuid, p_section_id uuid, p_weekday smallint, p_period_no smallint, p_subject_id uuid, p_staff_id uuid, p_room_id uuid)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_type public.room_type_enum;
  v_room uuid := p_room_id;
begin
  if p_staff_id is not null and exists (
    select 1 from public.staff st
     where st.user_id = p_staff_id and st.teaching_days is not null and not (p_weekday = any(st.teaching_days))
  ) then
    return false;
  end if;

  select needs_room_type into v_type from public.subject where id = p_subject_id;
  if v_type is not null then
    v_room := app.fn_free_room(p_version_id, p_section_id, p_weekday, p_period_no, v_type);
    if v_room is null then
      return false;
    end if;
  end if;
  perform public.upsert_timetable_slot(p_version_id, p_section_id, p_weekday, p_period_no, p_subject_id, p_staff_id, v_room);
  return true;
exception
  when others then
    if sqlstate = '42501' then
      raise;
    end if;
    return false;
end;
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
  v_room uuid;
  v_home_used boolean;
  v_doubles int;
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
          v_home_used := false;
          for s in
            select cs.subject_id, sub.needs_room_type,
                   (select d.staff_id from public.prefill_slot_defaults(p_section_id, cs.subject_id) d) as staff_id
              from public.class_subject cs
              join public.subject sub on sub.id = cs.subject_id
             where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id and cs.campus_id = v_version.campus_id
               and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
               and cs.elective_bucket = b.bucket
               and cs.weekly_periods > (select count(*) from public.timetable_slot t
                                         where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                                           and t.subject_id = cs.subject_id)
          loop
            -- Each group gets a room: a free lab for a lab subject (the block moves on if none is free),
            -- the class's own room for the first other group, then any free classroom.
            if s.needs_room_type is not null then
              v_room := app.fn_free_room(p_version_id, p_section_id, c.day, c.period_no, s.needs_room_type);
              if v_room is null then
                raise exception 'NO_LAB' using errcode = '23514';
              end if;
            elsif not v_home_used and v_section.home_room_id is not null
                  and app.fn_room_is_free(p_version_id, c.day, c.period_no, v_section.home_room_id) then
              v_room := v_section.home_room_id;
              v_home_used := true;
            else
              v_room := app.fn_free_room(p_version_id, p_section_id, c.day, c.period_no, 'CLASSROOM');
            end if;
            perform public.upsert_timetable_slot(p_version_id, p_section_id, c.day, c.period_no, s.subject_id, s.staff_id, v_room, b.bucket, v_group);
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
          v_home_used := false;
          for s in
            select cs.subject_id, sub.needs_room_type,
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
            -- Each group gets a room: a free lab for a lab subject (the block moves on if none is free),
            -- the class's own room for the first other group, then any free classroom.
            if s.needs_room_type is not null then
              v_room := app.fn_free_room(p_version_id, p_section_id, c.day, c.period_no, s.needs_room_type);
              if v_room is null then
                raise exception 'NO_LAB' using errcode = '23514';
              end if;
            elsif not v_home_used and v_section.home_room_id is not null
                  and app.fn_room_is_free(p_version_id, c.day, c.period_no, v_section.home_room_id) then
              v_room := v_section.home_room_id;
              v_home_used := true;
            else
              v_room := app.fn_free_room(p_version_id, p_section_id, c.day, c.period_no, 'CLASSROOM');
            end if;
            perform public.upsert_timetable_slot(p_version_id, p_section_id, c.day, c.period_no, s.subject_id, s.staff_id, v_room, null, v_group);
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
      select cs.subject_id, sub.name_en, cs.weekly_periods, sub.double_periods,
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

    -- Double periods (practicals) first: two free periods in a row on a day without this subject.
    -- ponytail: only while none of the subject is placed; topping up doubles after hand edits is left to the user.
    v_doubles := case when v_have = 0 then least(s.double_periods, v_need / 2) else 0 end;
    while v_doubles > 0 loop
      v_ok := false;
      for c in
        select f.day, f.period_no from app.fn_section_free_cells(p_version_id, p_section_id) f
          join app.fn_section_free_cells(p_version_id, p_section_id) g on g.day = f.day and g.period_no = f.period_no + 1
         where not exists (select 1 from public.timetable_slot t
                            where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                              and t.weekday = f.day and t.subject_id = s.subject_id)
         order by not app.fn_teacher_fits(p_version_id, s.staff_id, f.day, f.period_no, v_max_day - 1, v_max_run - 1),
                  f.period_no, f.day
      loop
        begin
          if not app.fn_try_slot(p_version_id, p_section_id, c.day, c.period_no, s.subject_id, s.staff_id, v_section.home_room_id)
             or not app.fn_try_slot(p_version_id, p_section_id, c.day, (c.period_no + 1)::smallint, s.subject_id, s.staff_id, v_section.home_room_id) then
            raise exception 'NO_PAIR';
          end if;
          v_ok := true; -- not added to v_mine: making room must not split a pair
        exception
          when raise_exception then null; -- undoes the first half
        end;
        exit when v_ok;
      end loop;
      exit when not v_ok;
      v_placed := v_placed + 2;
      v_need := v_need - 2;
      v_doubles := v_doubles - 1;
    end loop;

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
