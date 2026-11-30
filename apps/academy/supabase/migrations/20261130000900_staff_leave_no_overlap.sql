-- A staff member could apply for leave twice over the same dates (pending or approved),
-- holding and later consuming balance twice for one absence. apply_for_leave() now refuses an
-- application that overlaps one still pending or approved, except two half days on one date.
create or replace function public.apply_for_leave(
  p_staff_id      uuid,
  p_leave_type_id uuid,
  p_from_date     date,
  p_to_date       date,
  p_is_half_day   boolean default false,
  p_reason        text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff        public.staff%rowtype;
  v_working_days numeric;
  v_balance      numeric;
  v_app_id       uuid;
  v_step1        public.leave_approval_chain%rowtype;
  v_role         public.app_role;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager')
     and not exists (select 1 from public.staff where id = p_staff_id and user_id = auth.uid()) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_is_half_day and p_to_date <> p_from_date then
    raise exception 'HALF_DAY_MUST_BE_SINGLE_DATE' using errcode = '23514';
  end if;

  select * into v_staff from public.staff where id = p_staff_id;
  if not found or v_staff.tenant_id <> app.auth_tenant_id() then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_staff_id::text || p_leave_type_id::text, 0));
  -- Overlaps can span leave types, so also serialise per staff member.
  perform pg_advisory_xact_lock(hashtextextended(p_staff_id::text, 0));

  if exists (
    select 1 from public.leave_application la
     where la.staff_id = p_staff_id
       and la.status in ('pending', 'approved')
       and la.from_date <= p_to_date and la.to_date >= p_from_date
       and not (p_is_half_day and la.is_half_day)
  ) then
    raise exception 'LEAVE_OVERLAP' using errcode = '23P01';
  end if;

  if p_is_half_day then
    v_working_days := 0.5;
  else
    v_working_days := app.working_days_between_unscoped(v_staff.tenant_id, v_staff.campus_id, p_from_date, p_to_date);
  end if;

  v_balance := public.fn_leave_balance(p_staff_id, p_leave_type_id);
  if v_working_days > v_balance then
    raise exception 'INSUFFICIENT_BALANCE'
      using errcode = '23514', detail = format('available=%s requested=%s', v_balance, v_working_days);
  end if;

  insert into public.leave_application (
    tenant_id, campus_id, staff_id, leave_type_id, from_date, to_date, is_half_day, working_days, reason
  ) values (
    v_staff.tenant_id, v_staff.campus_id, p_staff_id, p_leave_type_id, p_from_date, p_to_date, p_is_half_day, v_working_days, p_reason
  )
  returning id into v_app_id;

  insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, reference_id, created_by)
  values (v_staff.tenant_id, p_staff_id, p_leave_type_id, 'hold', -v_working_days, v_app_id, auth.uid());

  select * into v_step1 from public.leave_approval_chain
   where campus_id = v_staff.campus_id and leave_type_id = p_leave_type_id and step_no = 1;
  if found then
    v_role := app.fn_resolve_leave_approver_role(p_staff_id, v_step1.approver_role);
    insert into public.leave_approval_step (application_id, step_no, effective_approver_role, sla_due_at)
    values (v_app_id, 1, v_role, now() + make_interval(hours => v_step1.sla_hours));
  end if;

  return v_app_id;
end;
$$;

revoke execute on function public.apply_for_leave(uuid, uuid, date, date, boolean, text) from public, anon;
grant execute on function public.apply_for_leave(uuid, uuid, date, date, boolean, text) to authenticated;
