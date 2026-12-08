-- Auto-fill used the default timing's periods on every school day, so a shorter Friday still got
-- periods 7 and 8. Each day now uses its own timing, resolved like resolve_bell_template() but by
-- weekday: the highest-precedence weekday rule, else the shift's default. Date-range overrides such as
-- Ramadan are left out on purpose: a timetable is for the whole term, not for particular dates.

create or replace function public.autofill_section_timetable(p_version_id uuid, p_section_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version public.timetable_version%rowtype;
  v_section public.class_section%rowtype;
  v_days    smallint[];
  v_default uuid;
  v_placed  int := 0;
  v_short   jsonb := '[]'::jsonb;
  s record;
  c record;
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

  select working_days into v_days from public.campus where id = v_version.campus_id;
  select id into v_default from public.bell_template
   where campus_id = v_version.campus_id and shift = v_section.shift and is_default;
  if v_default is null then
    raise exception 'NO_BELL_TEMPLATE' using errcode = '55000', hint = 'Set a default bell template for this campus and shift first.';
  end if;

  for s in
    select cs.subject_id, sub.name_en, cs.weekly_periods
      from public.class_subject cs
      join public.subject sub on sub.id = cs.subject_id
     where cs.class_level_id = v_section.class_level_id and cs.session_id = v_version.session_id
       and (cs.stream_id is null or cs.stream_id = v_section.stream_id)
       and cs.weekly_periods > 0 and cs.elective_bucket is null
     order by cs.weekly_periods desc, sub.name_en
  loop
    select count(*) into v_have from public.timetable_slot
     where timetable_version_id = p_version_id and section_id = p_section_id and subject_id = s.subject_id;
    v_need := s.weekly_periods - v_have;
    while v_need > 0 loop
      v_ok := false;
      -- The emptiest day for this subject first, then the earliest free period.
      for c in
        select d.day, bp.period_no
          from unnest(v_days) as d(day)
          -- Each day's own timing: its highest-precedence weekday rule (a shorter Friday), else the default.
          -- Weekday rules count Sunday as 0; campus working days count it as 7.
          join public.bell_period bp on bp.kind = 'TEACHING' and bp.bell_template_id = coalesce(
            (select r.bell_template_id from public.bell_calendar_rule r
              where r.campus_id = v_version.campus_id and r.shift = v_section.shift
                and r.date_from is null and r.weekday = d.day % 7
              order by r.precedence desc
              limit 1),
            v_default)
         where not exists (select 1 from public.timetable_slot t
                            where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                              and t.weekday = d.day and t.period_no = bp.period_no)
         order by (select count(*) from public.timetable_slot t
                    where t.timetable_version_id = p_version_id and t.section_id = p_section_id
                      and t.weekday = d.day and t.subject_id = s.subject_id),
                  bp.period_no, d.day
      loop
        if app.fn_try_slot(p_version_id, p_section_id, c.day::smallint, c.period_no::smallint, s.subject_id,
                           (select staff_id from public.prefill_slot_defaults(p_section_id, s.subject_id)), v_section.home_room_id) then
          v_ok := true;
          exit;
        end if;
      end loop;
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
