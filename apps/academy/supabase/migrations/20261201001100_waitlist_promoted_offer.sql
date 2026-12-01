-- A waitlisted applicant promoted to offer_pending could never be given an offer: the seat count subtracted their own
-- hold, so fn_issue_offer said NO_SEATS_AVAILABLE and the freed seat stayed locked. Their hold now counts toward their
-- own offer, and issuing the offer releases the hold so the seat isn't counted twice.

CREATE OR REPLACE FUNCTION public.fn_issue_offer(p_application_id uuid, p_admission_fee_amount numeric, p_valid_days integer DEFAULT 7)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_app      public.admission_application%rowtype;
  v_available int;
  v_offer_id uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_app from public.admission_application where id = p_application_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not public.fn_application_docs_complete(p_application_id) then
    raise exception 'DOCUMENTS_INCOMPLETE' using errcode = '55000';
  end if;

  v_available := app.fn_available_seats(v_app.class_applied_id, v_app.session_id, v_app.campus_id);
  -- A waitlisted applicant promoted to offer_pending already holds a seat; that hold is theirs to use.
  if exists (select 1 from public.admission_waitlist where application_id = p_application_id and status = 'offer_pending') then
    v_available := v_available + 1;
  end if;
  if v_available <= 0 then
    raise exception 'NO_SEATS_AVAILABLE'
      using errcode = '23514', detail = format('class_level_id=%s session_id=%s', v_app.class_applied_id, v_app.session_id);
  end if;

  insert into public.admission_offer (tenant_id, application_id, class_level_id, admission_fee_amount, issued_by, expires_at)
  values (
    app.auth_tenant_id(), p_application_id, v_app.class_applied_id, p_admission_fee_amount, auth.uid(),
    ((((now() at time zone 'Asia/Karachi')::date + p_valid_days) + time '23:59:59') at time zone 'Asia/Karachi')
  )
  returning id into v_offer_id;

  -- The seat is now held by the offer, so the waitlist hold is released rather than counted twice.
  update public.admission_waitlist
     set status = 'withdrawn', removed_at = now(), removal_reason = 'Offer issued', removed_by = auth.uid()
   where application_id = p_application_id and status = 'offer_pending';

  update public.admission_application set status = 'offered' where id = p_application_id;

  return v_offer_id;
end;
$function$;
