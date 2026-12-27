-- A parent or student could apply for leave for any past date, quietly rewriting attendance that
-- was already final. They may now back-date at most 7 days (a note sent after a short illness);
-- the office can still record older leave.
create or replace function public.submit_student_leave(
  p_enrolment_id uuid, p_from_date date, p_to_date date, p_reason_category public.student_leave_category, p_remarks text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e     public.enrolment%rowtype;
  v_role  text := app.auth_role();
  v_via   text;
  v_cover date;
  v_id    uuid;
begin
  if app.auth_tenant_id() is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  select * into v_e from public.enrolment where id = p_enrolment_id and tenant_id = app.auth_tenant_id() and deleted_at is null;
  if not found then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_role = 'parent' then
    if not (v_e.student_id = any (app.auth_guardian_student_ids())) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    v_via := 'parent';
  elsif v_role = 'student' then
    if v_e.student_id is distinct from public.my_student_id() then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    v_via := 'student';
  elsif v_role in ('owner', 'super_admin', 'principal', 'vice_principal', 'admissions_officer', 'receptionist') then
    if v_role not in ('owner', 'super_admin') and not (v_e.campus_id = any (app.auth_campus_ids())) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    v_via := 'office';
  else
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_e.status <> 'active' then
    raise exception 'ENROLMENT_NOT_ACTIVE' using errcode = '55000';
  end if;
  if p_from_date is null or p_to_date is null or p_to_date < p_from_date then
    raise exception 'LEAVE_END_BEFORE_START' using errcode = '23514';
  end if;
  if v_via in ('parent', 'student') and p_from_date < app.fn_karachi_today() - 7 then
    raise exception 'LEAVE_TOO_OLD' using errcode = '23514';
  end if;
  if char_length(coalesce(p_remarks, '')) > 500 then
    raise exception 'REMARKS_TOO_LONG' using errcode = '23514';
  end if;
  v_cover := app.fn_leave_covering_date(p_enrolment_id, p_from_date, p_to_date);
  if v_cover is not null then
    raise exception 'LEAVE_OVERLAP' using errcode = '23P01', detail = format('date=%s', v_cover);
  end if;

  insert into public.student_leave_application (tenant_id, campus_id, session_id, enrolment_id, applied_by_user_id, applied_via, from_date, to_date, reason_category, remarks)
  values (v_e.tenant_id, v_e.campus_id, v_e.session_id, p_enrolment_id, (select auth.uid()), v_via, p_from_date, p_to_date, p_reason_category, nullif(btrim(p_remarks), ''))
  returning id into v_id;
  return v_id;
exception when exclusion_violation then
  raise exception 'LEAVE_OVERLAP' using errcode = '23P01', detail = format('date=%s', coalesce(app.fn_leave_covering_date(p_enrolment_id, p_from_date, p_to_date), p_from_date));
end;
$$;
revoke execute on function public.submit_student_leave(uuid, date, date, public.student_leave_category, text) from public, anon;
grant execute on function public.submit_student_leave(uuid, date, date, public.student_leave_category, text) to authenticated;
