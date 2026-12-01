-- Owner decides their own break-glass requests (decided 2026-12-01). A school run by its owner alone could never
-- clear a pending mark-unlock request, and a pending request keeps the whole term provisional (no report cards).
-- The owner (and super_admin) may now approve or reject a request they raised; anyone else still needs a second person.
-- The table constraint can't see roles, so the rule now lives in the two decision functions only.

alter table public.mark_unlock_request drop constraint if exists chk_unlock_no_self_approve;

CREATE OR REPLACE FUNCTION public.fn_break_glass_unlock(p_request_id uuid, p_window_minutes integer DEFAULT 60)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_role      text := app.auth_role();
  v_uid       uuid := (select auth.uid());
  v_req       public.mark_unlock_request%rowtype;
  v_expires   timestamptz;
  v_now       timestamptz := clock_timestamp();
begin
  if v_tenant_id is null or v_role not in ('super_admin', 'owner', 'principal') then
    raise exception 'UNLOCK_APPROVER_ONLY' using errcode = '42501',
      detail = 'Only a Principal, Owner or Super Admin can grant a break-glass unlock.',
      hint = 'The person who wants the marks open is not the person who opens them.';
  end if;

  if p_window_minutes is null or p_window_minutes < 1 or p_window_minutes > 240 then
    raise exception 'UNLOCK_WINDOW_OUT_OF_RANGE' using errcode = '23514',
      detail = 'A break-glass window is between 1 and 240 minutes.';
  end if;

  select * into v_req from public.mark_unlock_request
   where id = p_request_id and tenant_id = v_tenant_id
   for update;
  if not found then
    raise exception 'UNLOCK_REQUEST_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_role not in ('super_admin', 'owner')
     and not (v_req.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'UNLOCK_NOT_PENDING' using errcode = '23514',
      detail = format('status=%s', v_req.status),
      hint = 'A break-glass request is decided once.';
  end if;

  -- AC1. Raised ahead of chk_unlock_no_self_approve so the caller gets a named
  -- refusal rather than a constraint violation — the constraint is still what
  -- makes it true for service_role and the table owner.
  if v_req.requested_by is not null and v_req.requested_by = v_uid and v_role not in ('owner', 'super_admin') then
    raise exception 'UNLOCK_SELF_APPROVAL' using errcode = '42501',
      detail = 'A break-glass request cannot be approved by the person who raised it.';
  end if;

  v_expires := v_now + make_interval(mins => p_window_minutes);

  update public.mark_unlock_request
     set status = 'approved',
         approved_by = v_uid,
         approved_at = v_now,
         expires_at = v_expires
   where id = p_request_id;

  update public.mark_lock
     set unlock_state = 'unlocked'
   where exam_subject_id = v_req.exam_subject_id
     and section_id = v_req.section_id;

  -- See the header for why this ALSO goes to security_event and not only to
  -- audit_log: audit_log is the evidence, security_event is the alarm.
  insert into public.security_event (
    tenant_id, campus_id, event_type, severity, subject_table, subject_id, actor_user_id, detail
  ) values (
    v_req.tenant_id, v_req.campus_id, 'mark_break_glass_unlock', 'alert',
    'mark_unlock_request', v_req.id, v_uid,
    jsonb_build_object(
      'exam_term_id',    v_req.exam_term_id,
      'exam_subject_id', v_req.exam_subject_id,
      'section_id',      v_req.section_id,
      'requested_by',    v_req.requested_by,
      'reason',          v_req.reason,
      'window_minutes',  p_window_minutes,
      'expires_at',      v_expires
    )
  );

  return jsonb_build_object(
    'request_id',      p_request_id,
    'exam_subject_id', v_req.exam_subject_id,
    'section_id',      v_req.section_id,
    'approved_at',     v_now,
    'expires_at',      v_expires,
    'window_minutes',  p_window_minutes
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.reject_mark_unlock(p_request_id uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_role      text := app.auth_role();
  v_uid       uuid := (select auth.uid());
  v_req       public.mark_unlock_request%rowtype;
begin
  if v_tenant_id is null or v_role not in ('super_admin', 'owner', 'principal') then
    raise exception 'UNLOCK_APPROVER_ONLY' using errcode = '42501';
  end if;

  select * into v_req from public.mark_unlock_request
   where id = p_request_id and tenant_id = v_tenant_id
   for update;
  if not found then
    raise exception 'UNLOCK_REQUEST_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_role not in ('super_admin', 'owner')
     and not (v_req.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'UNLOCK_NOT_PENDING' using errcode = '23514',
      detail = format('status=%s', v_req.status);
  end if;
  -- Same rule as the approval, and for the same reason: the decision is
  -- somebody else's whichever way it goes.
  if v_req.requested_by is not null and v_req.requested_by = v_uid and v_role not in ('owner', 'super_admin') then
    raise exception 'UNLOCK_SELF_APPROVAL' using errcode = '42501',
      detail = 'A break-glass request cannot be decided by the person who raised it.';
  end if;

  update public.mark_unlock_request
     set status = 'rejected',
         approved_by = v_uid,
         approved_at = clock_timestamp(),
         decision_note = p_note
   where id = p_request_id;

  return jsonb_build_object('request_id', p_request_id, 'status', 'rejected');
end;
$function$;
