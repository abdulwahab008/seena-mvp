-- Smoke-test fixes (2026-12-01):
-- saving a vaccination's due date no longer erases the date it was given, and a dose can't predate the child's birth;
-- ending a transport allocation that hasn't started yet cancels it instead of failing.

CREATE OR REPLACE FUNCTION public.save_student_vaccination(p_student_id uuid, p_vaccine text, p_dose_no integer, p_due_on date DEFAULT NULL::date, p_given_on date DEFAULT NULL::date, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_campus uuid;
  v_id     uuid;
begin
  select campus_id into v_campus from public.student where id = p_student_id and tenant_id = app.auth_tenant_id() and deleted_at is null;
  if v_campus is null then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'vice_principal', 'nurse')
     or (app.auth_role() not in ('super_admin', 'owner') and not (v_campus = any (app.auth_campus_ids()))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_given_on is not null and p_given_on > current_date then
    raise exception 'DATE_INVALID' using errcode = '22023', hint = 'A dose cannot be given in the future.';
  end if;
  if p_given_on is not null and p_given_on < (select dob from public.student where id = p_student_id) then
    raise exception 'GIVEN_BEFORE_BIRTH' using errcode = '22023';
  end if;
  insert into public.student_vaccination (tenant_id, campus_id, student_id, vaccine, dose_no, due_on, given_on, notes)
  values (app.auth_tenant_id(), v_campus, p_student_id, btrim(p_vaccine), coalesce(p_dose_no, 1), p_due_on, p_given_on, nullif(btrim(coalesce(p_notes, '')), ''))
  on conflict (student_id, lower(vaccine), dose_no) do update
     -- Saving only a due date must not wipe a dose already recorded as given.
     set due_on = coalesce(excluded.due_on, public.student_vaccination.due_on),
         given_on = coalesce(excluded.given_on, public.student_vaccination.given_on),
         notes = coalesce(excluded.notes, public.student_vaccination.notes)
  returning id into v_id;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.end_transport_allocation(p_allocation_id uuid, p_last_day date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a public.transport_allocation%rowtype;
begin
  perform app.fn_transport_allocator_check();
  select * into v_a from public.transport_allocation where id = p_allocation_id and tenant_id = app.auth_tenant_id();
  if not found or (app.auth_role() not in ('owner', 'super_admin') and not (v_a.campus_id = any (app.auth_campus_ids()))) then
    raise exception 'ALLOCATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_a.ends_on is not null then
    raise exception 'ALLOCATION_NOT_OPEN' using errcode = '22023';
  end if;
  -- An allocation that hasn't started yet is cancelled outright.
  if p_last_day < v_a.starts_on then
    delete from public.transport_allocation where id = v_a.id;
    return;
  end if;
  perform app.fn_transport_close(v_a.id, p_last_day);
end;
$function$;
