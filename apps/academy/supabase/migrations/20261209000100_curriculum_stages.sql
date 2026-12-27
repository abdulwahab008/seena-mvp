-- A school's own stages ("Junior School", "O-Level", …), which of its classes each one holds, and the
-- subjects and weekly periods each stage usually has. Everything here is the school's to name and change;
-- the app only offers the national scheme as one optional starting point.

create table public.curriculum_stage (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenant(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  created_at timestamptz not null default now()
);
create unique index uq_curriculum_stage_name on public.curriculum_stage (tenant_id, lower(btrim(name)));

create table public.curriculum_stage_subject (
  stage_id       uuid not null references public.curriculum_stage(id) on delete cascade,
  subject_id     uuid not null references public.subject(id) on delete cascade,
  tenant_id      uuid not null references public.tenant(id) on delete cascade,
  weekly_periods smallint not null check (weekly_periods between 1 and 12),
  primary key (stage_id, subject_id)
);
create index idx_curriculum_stage_subject_tenant on public.curriculum_stage_subject (tenant_id);
create index idx_curriculum_stage_subject_subject on public.curriculum_stage_subject (subject_id);

alter table public.class_level add column curriculum_stage_id uuid references public.curriculum_stage(id) on delete set null;
create index idx_class_level_curriculum_stage on public.class_level (curriculum_stage_id);

create trigger curriculum_stage_audit after insert or update or delete on public.curriculum_stage
  for each row execute function app.tg_audit_row();
create trigger curriculum_stage_subject_audit after insert or update or delete on public.curriculum_stage_subject
  for each row execute function app.tg_audit_row();

alter table public.curriculum_stage enable row level security;
create policy curriculum_stage_read on public.curriculum_stage for select to authenticated
  using (tenant_id = app.auth_tenant_id());
select app.fn_block_portal_roles('public.curriculum_stage');

alter table public.curriculum_stage_subject enable row level security;
create policy curriculum_stage_subject_read on public.curriculum_stage_subject for select to authenticated
  using (tenant_id = app.auth_tenant_id());
select app.fn_block_portal_roles('public.curriculum_stage_subject');

-- Creates a stage (p_id null) or renames one.
create or replace function public.save_curriculum_stage(p_name text, p_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_id   uuid := p_id;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_name = '' or char_length(v_name) > 60 then
    raise exception 'NAME_INVALID' using errcode = '22023';
  end if;
  begin
    if v_id is null then
      insert into public.curriculum_stage (tenant_id, name) values (app.auth_tenant_id(), v_name) returning id into v_id;
    else
      update public.curriculum_stage set name = v_name where id = v_id and tenant_id = app.auth_tenant_id();
      if not found then
        raise exception 'STAGE_NOT_FOUND' using errcode = 'P0002';
      end if;
    end if;
  exception
    when unique_violation then
      raise exception 'STAGE_NAME_TAKEN' using errcode = '23505';
  end;
  return v_id;
end;
$$;

-- Its classes are left without a stage; their own subjects and periods are untouched.
create or replace function public.delete_curriculum_stage(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.curriculum_stage where id = p_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'STAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

-- Puts a class in a stage, or in none (p_stage_id null).
create or replace function public.set_class_level_stage(p_class_level_id uuid, p_stage_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_stage_id is not null and not exists (select 1 from public.curriculum_stage where id = p_stage_id and tenant_id = app.auth_tenant_id()) then
    raise exception 'STAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  update public.class_level set curriculum_stage_id = p_stage_id where id = p_class_level_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'CLASS_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

-- Replaces a stage's subject list with p_items: [{"subject_id": uuid, "weekly_periods": 1..12}, …].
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
    insert into public.curriculum_stage_subject (stage_id, subject_id, tenant_id, weekly_periods)
    select p_stage_id, (i->>'subject_id')::uuid, v_tenant_id, (i->>'weekly_periods')::smallint
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i;
  exception
    when check_violation then
      raise exception 'PERIODS_INVALID' using errcode = '23514';
    when unique_violation then
      raise exception 'SUBJECT_REPEATED' using errcode = '23505';
  end;
end;
$$;

revoke execute on function public.save_curriculum_stage(text, uuid) from public, anon;
revoke execute on function public.delete_curriculum_stage(uuid) from public, anon;
revoke execute on function public.set_class_level_stage(uuid, uuid) from public, anon;
revoke execute on function public.set_curriculum_stage_subjects(uuid, jsonb) from public, anon;
grant execute on function public.save_curriculum_stage(text, uuid) to authenticated;
grant execute on function public.delete_curriculum_stage(uuid) to authenticated;
grant execute on function public.set_class_level_stage(uuid, uuid) to authenticated;
grant execute on function public.set_curriculum_stage_subjects(uuid, jsonb) to authenticated;
