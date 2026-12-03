-- Registering staff with an email linked the new record to any account with that address, even a parent,
-- a student or someone at another school, giving them this school's staff record. The email is now handled
-- here instead of by register_staff_member_base: an active staff login of this school with that address,
-- not on another record, is linked; anyone else gets an invitation, which links the record when accepted.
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
  v_result := public.register_staff_member_base(
    p_campus_id, p_full_name, p_gender, p_id_document_type, p_cnic, p_passport_no, p_full_name_ur, p_contract_type,
    p_dob, p_doj, p_mobile, p_alt_mobile, p_address, p_emergency_contact, p_role, null, p_department_id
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
