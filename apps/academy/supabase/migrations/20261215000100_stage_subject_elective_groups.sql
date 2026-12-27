-- A stage's subject can be one of an elective group ("Biology or Computer"), so "Fill from stages"
-- can write a class's electives too. Null means every student takes it.
alter table public.curriculum_stage_subject
  add column elective_bucket smallint check (elective_bucket between 1 and 9);

-- Replaces a stage's subject list with p_items:
-- [{"subject_id": uuid, "weekly_periods": 1..12, "elective_bucket": 1..9 | null}, …].
create or replace function public.set_curriculum_stage_subjects(p_stage_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.curriculum_stage where id = p_stage_id and tenant_id = v_tenant_id) then
    raise exception 'STAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i
     where not exists (select 1 from public.subject s where s.id = (i->>'subject_id')::uuid and s.tenant_id = v_tenant_id)
  ) then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  delete from public.curriculum_stage_subject where stage_id = p_stage_id;
  begin
    insert into public.curriculum_stage_subject (stage_id, subject_id, tenant_id, weekly_periods, elective_bucket)
    select p_stage_id, (i->>'subject_id')::uuid, v_tenant_id, (i->>'weekly_periods')::smallint, (i->>'elective_bucket')::smallint
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i;
  exception
    when check_violation then
      raise exception 'PERIODS_INVALID' using errcode = '23514';
    when unique_violation then
      raise exception 'SUBJECT_REPEATED' using errcode = '23505';
  end;
end;
$$;
