-- Bulk staff import, for a school moving its records in:
--   * a row without a role is still registered, with login_role left empty for the owner to set later;
--   * the preview can say which CNICs and mobile numbers are already on staff, before anything is saved.

-- register_staff_member as in 20261204000200, except that p_role may be null ("Role not set"). The base
-- function needs a role, but only uses it for an invitation, which this wrapper sends itself.
create or replace function public.register_staff_member(
  p_campus_id uuid, p_full_name text, p_gender public.gender, p_id_document_type public.id_document_type default 'cnic',
  p_cnic text default null, p_passport_no text default null, p_full_name_ur text default null, p_contract_type text default 'permanent',
  p_dob date default null, p_doj date default current_date, p_mobile text default null, p_alt_mobile text default null,
  p_address text default null, p_emergency_contact text default null, p_role public.app_role default 'subject_teacher',
  p_email public.citext default null, p_department_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result    jsonb;
  v_staff_id  uuid;
  v_email     public.citext := nullif(trim(coalesce(p_email::text, '')), '')::public.citext;
  v_user      record;
  v_invite_id uuid;
begin
  if v_email is not null and p_role is null then
    raise exception 'ROLE_NOT_SET' using errcode = '22023';
  end if;
  v_result := public.register_staff_member_base(
    p_campus_id, p_full_name, p_gender, p_id_document_type, p_cnic, p_passport_no, p_full_name_ur, p_contract_type,
    p_dob, p_doj, p_mobile, p_alt_mobile, p_address, p_emergency_contact, coalesce(p_role, 'subject_teacher'), null, p_department_id
  );
  v_staff_id := (v_result ->> 'staff_id')::uuid;
  update public.staff set login_role = p_role where id = v_staff_id;

  if v_email is not null then
    select au.user_id, au.app_role into v_user
      from auth.users u
      join public.app_user au on au.user_id = u.id
     where lower(u.email) = lower(v_email::text)
       and au.tenant_id = app.auth_tenant_id() and au.status = 'active'
       and au.app_role::text not in ('parent', 'student')
       and not exists (select 1 from public.staff s where s.user_id = u.id);
    if found then
      update public.staff set user_id = v_user.user_id, login_role = v_user.app_role where id = v_staff_id;
    else
      v_invite_id := public.invite_user(v_email, p_role, array[p_campus_id]);
      update public.tenant_invitation set staff_id = v_staff_id where id = v_invite_id;
    end if;
  end if;

  return v_result || jsonb_build_object('invitation_id', v_invite_id);
end;
$$;

-- Which of the given CNICs and mobiles already belong to active staff of this school. Only the matching
-- values come back, not who they belong to: CNICs and mobiles stay private to HR.
create or replace function public.staff_import_conflicts(p_cnics text[], p_mobiles text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'cnics', coalesce((
      select jsonb_agg(c) from unnest(coalesce(p_cnics, '{}')) c
       where exists (select 1 from public.staff s
                      where s.tenant_id = app.auth_tenant_id() and s.employment_status = 'active'
                        and s.cnic = app.fn_normalize_pk_id(c))
    ), '[]'::jsonb),
    'mobiles', coalesce((
      select jsonb_agg(m) from unnest(coalesce(p_mobiles, '{}')) m
       where length(regexp_replace(m, '\D', '', 'g')) >= 10
         and exists (select 1 from public.staff s join public.staff_private_contact pc on pc.staff_id = s.id
                      where s.tenant_id = app.auth_tenant_id() and s.employment_status = 'active'
                        and right(regexp_replace(pc.mobile, '\D', '', 'g'), 10) = right(regexp_replace(m, '\D', '', 'g'), 10))
    ), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.staff_import_conflicts(text[], text[]) from public, anon;
grant execute on function public.staff_import_conflicts(text[], text[]) to authenticated;
