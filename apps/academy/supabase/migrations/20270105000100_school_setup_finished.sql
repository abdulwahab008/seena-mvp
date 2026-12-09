-- When the school first finished every required step of the setup guide. Until then Setup leads the
-- menu; after it, Setup moves to the bottom and stays there even if a step later comes undone.
alter table public.tenant add column setup_finished_at timestamptz;

create or replace function public.finish_school_setup()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.tenant set setup_finished_at = now()
   where id = app.auth_tenant_id() and setup_finished_at is null;
end;
$$;
revoke all on function public.finish_school_setup() from public, anon;
grant execute on function public.finish_school_setup() to authenticated;
