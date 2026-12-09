-- A teacher can belong to several departments. staff.department_id stays as their main one
-- (payroll, approvals); staff_department holds every department they are in, the main one included.

create table public.staff_department (
  tenant_id     uuid not null references public.tenant(id),
  staff_id      uuid not null references public.staff(id) on delete cascade,
  department_id uuid not null references public.department(id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (staff_id, department_id)
);
create index staff_department_department_idx on public.staff_department (department_id);
create index staff_department_tenant_idx on public.staff_department (tenant_id);

alter table public.staff_department enable row level security;
create policy staff_department_tenant_read on public.staff_department
  for select to authenticated
  using (tenant_id = app.auth_tenant_id());
grant select on public.staff_department to authenticated;

insert into public.staff_department (tenant_id, staff_id, department_id)
select tenant_id, id, department_id from public.staff where department_id is not null;

-- Whatever sets the main department (new staff, the directory) also makes them a member.
create or replace function app.tg_staff_main_department()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.department_id is not null then
    insert into public.staff_department (tenant_id, staff_id, department_id)
    values (new.tenant_id, new.id, new.department_id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger staff_main_department
  after insert or update of department_id on public.staff
  for each row execute function app.tg_staff_main_department();

create or replace function public.add_staff_department(p_staff_id uuid, p_department_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
begin
  if v_tenant_id is null or app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.staff where id = p_staff_id and tenant_id = v_tenant_id) then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.department where id = p_department_id and tenant_id = v_tenant_id) then
    raise exception 'DEPARTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into public.staff_department (tenant_id, staff_id, department_id)
  values (v_tenant_id, p_staff_id, p_department_id)
  on conflict do nothing;

  update public.staff set department_id = p_department_id
   where id = p_staff_id and department_id is null;
end;
$$;
revoke all on function public.add_staff_department(uuid, uuid) from public, anon;
grant execute on function public.add_staff_department(uuid, uuid) to authenticated;

create or replace function public.remove_staff_department(p_staff_id uuid, p_department_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
begin
  if v_tenant_id is null or app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  delete from public.staff_department
   where staff_id = p_staff_id and department_id = p_department_id and tenant_id = v_tenant_id;

  -- Leaving their main department: another of theirs becomes the main one.
  update public.staff s
     set department_id = (select sd.department_id from public.staff_department sd where sd.staff_id = s.id order by sd.created_at limit 1)
   where s.id = p_staff_id and s.tenant_id = v_tenant_id and s.department_id = p_department_id;
end;
$$;
revoke all on function public.remove_staff_department(uuid, uuid) from public, anon;
grant execute on function public.remove_staff_department(uuid, uuid) to authenticated;

-- A department is in use while any active member is in it, not only those whose main department it is.
create or replace function public.delete_department(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_staff_count int;
begin
  if v_tenant_id is null or app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select count(*) into v_staff_count
    from public.staff_department sd
    join public.staff s on s.id = sd.staff_id
   where sd.department_id = p_id and sd.tenant_id = v_tenant_id and s.employment_status = 'active';

  if v_staff_count > 0 then
    raise exception 'DEPARTMENT_IN_USE' using detail = format('Cannot delete department because %s active staff members are assigned to it.', v_staff_count);
  end if;

  delete from public.department where id = p_id and tenant_id = v_tenant_id;
  return true;
end;
$$;
revoke execute on function public.delete_department(uuid) from public, anon;
grant execute on function public.delete_department(uuid) to authenticated;

-- Reassigning someone's main department (the staff directory) moves them out of the old one.
create or replace function public.assign_staff_department(
  p_staff_id uuid,
  p_department_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_dept_name text := null;
  v_old       uuid;
begin
  if v_tenant_id is null or app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select department_id into v_old from public.staff where id = p_staff_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_department_id is not null then
    select name_en into v_dept_name
      from public.department
     where id = p_department_id and tenant_id = v_tenant_id;
    if not found then
      raise exception 'DEPARTMENT_NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;

  if v_old is distinct from p_department_id then
    delete from public.staff_department where staff_id = p_staff_id and department_id = v_old;
  end if;

  update public.staff
     set department_id = p_department_id
   where id = p_staff_id and tenant_id = v_tenant_id;

  return jsonb_build_object(
    'staff_id', p_staff_id,
    'department_id', p_department_id,
    'department_name', v_dept_name,
    'success', true
  );
end;
$$;
revoke execute on function public.assign_staff_department(uuid, uuid) from public, anon;
grant execute on function public.assign_staff_department(uuid, uuid) to authenticated;
