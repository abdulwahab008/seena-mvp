-- Auto-fill filled a section's subjects biggest first, so a subject whose teacher also teaches other
-- sections came late and found its only free cells were the ones that teacher was already busy in.
-- Now subjects with a teacher go first, busiest teacher first, and when one still cannot be placed,
-- auto-fill moves one of the lessons it placed in this run to another free cell to make room.

-- The empty cells of a section's real week: each school day (Sunday 7 → lesson day 0) with its own
-- timing's teaching periods, from its highest-precedence weekday rule, else the shift's default.
create or replace function app.fn_section_free_cells(p_version_id uuid, p_section_id uuid)
returns table (day smallint, period_no smallint)
language sql
stable
security definer
set search_path = ''
as $$
  with ctx as (
    select v.campus_id, s.shift, c.working_days,
           (select bt.id from public.bell_template bt where bt.campus_id = v.campus_id and bt.shift = s.shift and bt.is_default) as default_id
      from public.timetable_version v
      join public.class_section s on s.id = p_section_id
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
   where not exists (select 1 from public.timetable_slot t
                      where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                        and t.weekday = d.day and t.period_no = bp.period_no);
$$;
revoke execute on function app.fn_section_free_cells(uuid, uuid) from public, anon, authenticated;

create or replace function public.autofill_section_timetable(p_version_id uuid, p_section_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  if not exists (select 1 from public.bell_template
                  where campus_id = v_version.campus_id and shift = v_section.shift and is_default) then
    raise exception 'NO_BELL_TEMPLATE' using errcode = '55000', hint = 'Set a default bell template for this campus and shift first.';
  end if;

  for s in
    select x.* from (
      select cs.subject_id, sub.name_en, cs.weekly_periods,
             (select d.staff_id from public.prefill_slot_defaults(p_section_id, cs.subject_id) d) as staff_id
        from public.class_subject cs
        join public.subject sub on sub.id = cs.subject_id
       where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id
         and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
         and cs.weekly_periods > 0 and cs.elective_bucket is null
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
$$;
revoke execute on function public.autofill_section_timetable(uuid, uuid) from public, anon;
grant execute on function public.autofill_section_timetable(uuid, uuid) to authenticated;
