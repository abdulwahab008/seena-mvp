-- Giving an existing staff member a login. A staff member registered with an email is invited at
-- registration, and accepting links the login to their record (20261130000800). One registered
-- without an email had no way to get a linked login later short of inviting by email and linking
-- by hand. invite_staff_login invites for a named staff record (same role ceiling as invite_user),
-- and the existing acceptance links it.

create or replace function public.invite_staff_login(p_staff_id uuid, p_email public.citext, p_role public.app_role)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff     record;
  v_invite_id uuid;
begin
  if app.auth_role() not in ('owner', 'principal', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select id, campus_id, user_id into v_staff from public.staff where id = p_staff_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_staff.user_id is not null then
    raise exception 'STAFF_ALREADY_HAS_LOGIN' using errcode = '23505';
  end if;
  -- invite_user checks who may invite and which roles they may grant.
  v_invite_id := public.invite_user(p_email, p_role, array[v_staff.campus_id]);
  update public.tenant_invitation set staff_id = p_staff_id where id = v_invite_id;
  return v_invite_id;
end;
$$;
revoke execute on function public.invite_staff_login(uuid, public.citext, public.app_role) from public, anon;
grant execute on function public.invite_staff_login(uuid, public.citext, public.app_role) to authenticated;

-- Setting (or clearing) one subject's teacher in a section from the class-by-class grid. Changing it
-- twice in a day used to fail: assign_subject_teacher closes the previous teacher only from an earlier
-- day. A same-day choice is replaced instead; an earlier one is closed as before.
create or replace function public.set_section_subject_teacher(p_section_id uuid, p_subject_id uuid, p_staff_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := app.fn_karachi_today();
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.class_section where id = p_section_id and tenant_id = app.auth_tenant_id()) then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_staff_id is not null and exists (
    select 1 from public.section_subject_teacher
     where section_id = p_section_id and subject_id = p_subject_id and role = 'primary' and effective_to is null and staff_id = p_staff_id
  ) then
    return jsonb_build_object('unchanged', true);
  end if;

  delete from public.section_subject_teacher
   where section_id = p_section_id and subject_id = p_subject_id and role = 'primary' and effective_to is null and effective_from >= v_today;
  update public.section_subject_teacher
     set effective_to = v_today - 1
   where section_id = p_section_id and subject_id = p_subject_id and role = 'primary' and effective_to is null;

  if p_staff_id is null then
    return jsonb_build_object('cleared', true);
  end if;
  return public.assign_subject_teacher(p_section_id, p_subject_id, p_staff_id, v_today, 'primary');
end;
$$;
revoke execute on function public.set_section_subject_teacher(uuid, uuid, uuid) from public, anon;
grant execute on function public.set_section_subject_teacher(uuid, uuid, uuid) to authenticated;
