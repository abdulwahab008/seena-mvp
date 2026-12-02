-- A published timetable keys its periods by number, so the main timing it runs on must keep the
-- same number of teaching periods: dropping one would leave its last period with no time, and
-- adding one would leave a period with nothing in it. Times, breaks and the name stay editable.
-- bell_template.is_locked is never set, so the lock check alone did not protect it.

create or replace function public.replace_bell_template(p_id uuid, p_name text, p_segments jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid;
  v_campus_id uuid;
  v_is_locked boolean;
  v_count     int;
  v_idx       int;
  v_seg       jsonb;
  v_kind      public.bell_segment_kind;
  v_period_no smallint := 0;
  v_shift     public.section_shift;
  v_is_default boolean;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select tenant_id, campus_id, is_locked, shift, is_default into v_tenant_id, v_campus_id, v_is_locked, v_shift, v_is_default
    from public.bell_template where id = p_id;
  if v_tenant_id is null or v_tenant_id <> app.auth_tenant_id() then
    raise exception 'BELL_TEMPLATE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_is_locked then
    raise exception 'BELL_TEMPLATE_LOCKED' using errcode = '55000';
  end if;
  if coalesce(btrim(p_name), '') = '' then
    raise exception 'BELL_TEMPLATE_NAME_REQUIRED' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(p_segments);
  if v_count is null or v_count < 1 then
    raise exception 'BELL_TEMPLATE_EMPTY' using errcode = '22023';
  end if;

  for v_idx in 0 .. v_count - 1 loop
    if (p_segments -> v_idx ->> 'end_time')::time <= (p_segments -> v_idx ->> 'start_time')::time then
      raise exception 'BELL_PERIOD_TIME_ORDER_INVALID' using errcode = '23514';
    end if;
  end loop;
  for v_idx in 0 .. v_count - 2 loop
    for j in v_idx + 1 .. v_count - 1 loop
      if (p_segments -> v_idx ->> 'start_time')::time < (p_segments -> j ->> 'end_time')::time
         and (p_segments -> j ->> 'start_time')::time < (p_segments -> v_idx ->> 'end_time')::time then
        raise exception 'BELL_PERIOD_OVERLAP: segments % and %', v_idx + 1, j + 1 using errcode = '23514';
      end if;
    end loop;
  end loop;

  if v_is_default
     and exists (select 1 from public.timetable_version tv
                  where tv.campus_id = v_campus_id and tv.shift = v_shift and tv.status = 'PUBLISHED')
     and (select count(*) from jsonb_array_elements(p_segments) s where s ->> 'kind' = 'TEACHING')
         <> (select count(*) from public.bell_period where bell_template_id = p_id and kind = 'TEACHING') then
    raise exception 'BELL_TEMPLATE_IN_USE' using errcode = '55000';
  end if;

  update public.bell_template set name = btrim(p_name) where id = p_id;
  delete from public.bell_period where bell_template_id = p_id;

  for v_idx in 0 .. v_count - 1 loop
    v_seg := p_segments -> v_idx;
    v_kind := (v_seg ->> 'kind')::public.bell_segment_kind;
    if v_kind = 'TEACHING' then
      v_period_no := v_period_no + 1;
    end if;
    insert into public.bell_period (bell_template_id, segment_ordinal, period_no, kind, start_time, end_time)
    values (
      p_id,
      v_idx + 1,
      case when v_kind = 'TEACHING' then v_period_no else null end,
      v_kind,
      (v_seg ->> 'start_time')::time,
      (v_seg ->> 'end_time')::time
    );
  end loop;
end;
$$;
revoke execute on function public.replace_bell_template(uuid, text, jsonb) from public, anon;
grant execute on function public.replace_bell_template(uuid, text, jsonb) to authenticated;
