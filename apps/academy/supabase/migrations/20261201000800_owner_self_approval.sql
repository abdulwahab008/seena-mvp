-- Owner self-approval (decided 2026-12-01): a school run by its owner alone could never close a petty-cash count,
-- refund a deposit, settle a withdrawal or approve a requisition below the owner tier, because each needed a second person.
-- The owner (and super_admin) may now approve their own items, and an owner's approval is final at any tier.
-- Other roles still need someone else to approve.

CREATE OR REPLACE FUNCTION public.decide_fee_settlement(p_settlement_id uuid, p_approve boolean, p_note text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_s      public.fee_settlement%rowtype;
  v_role   text;
  v_uid    uuid := (select auth.uid());
  v_need_p boolean;
  v_need_o boolean;
begin
  select * into v_s from public.fee_settlement where id = p_settlement_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'SETTLEMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_s.status <> 'pending' then
    raise exception 'SETTLEMENT_NOT_PENDING' using errcode = '55000';
  end if;
  v_role := case app.auth_role() when 'principal' then 'principal' when 'owner' then 'owner' else null end;
  if v_role is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_role = 'principal' and not (v_s.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_uid = v_s.proposed_by and v_role <> 'owner' then
    raise exception 'CANNOT_APPROVE_OWN_PROPOSAL' using errcode = '42501';
  end if;

  insert into public.fee_settlement_approval (settlement_id, tenant_id, role, decision, decided_by, note)
  values (p_settlement_id, v_s.tenant_id, v_role, case when p_approve then 'approved' else 'rejected' end, v_uid, p_note);

  if not p_approve then
    update public.fee_settlement set status = 'rejected' where id = p_settlement_id;
    return 'rejected';
  end if;

  -- The owner's approval is final: it stands in for the principal's step too.
  select exists (select 1 from public.fee_settlement_approval where settlement_id = p_settlement_id and role in ('principal', 'owner') and decision = 'approved') into v_need_p;
  select (not v_s.requires_owner) or exists (select 1 from public.fee_settlement_approval where settlement_id = p_settlement_id and role = 'owner' and decision = 'approved') into v_need_o;
  if v_need_p and v_need_o then
    update public.fee_settlement set status = 'approved' where id = p_settlement_id;
    return 'approved';
  end if;
  return 'pending';
exception when unique_violation then
  raise exception 'ALREADY_DECIDED' using errcode = '23505';
end;
$function$;

CREATE OR REPLACE FUNCTION public.approve_deposit_refund(p_enrolment_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_d public.security_deposit%rowtype;
  v_c public.no_dues_clearance%rowtype;
  v_uid uuid := (select auth.uid());
begin
  if app.auth_role() not in ('owner', 'super_admin', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_d from public.security_deposit where enrolment_id = p_enrolment_id and tenant_id = app.auth_tenant_id() and status = 'held' for update;
  if not found then
    raise exception 'NO_DEPOSIT_HELD' using errcode = 'P0002';
  end if;
  if app.auth_role() = 'principal' and not (v_d.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_c from public.no_dues_clearance where enrolment_id = p_enrolment_id and status in ('open', 'cleared', 'overridden');
  if not found or v_c.status <> 'cleared' then
    raise exception 'NO_DUES_NOT_CLEARED' using errcode = '55000', hint = 'Every checklist item must be cleared or waived first';
  end if;
  if v_uid = v_c.requested_by and app.auth_role() not in ('owner', 'super_admin') then
    raise exception 'CANNOT_APPROVE_OWN_REQUEST' using errcode = '42501';
  end if;
  update public.security_deposit
     set approved_by = v_uid, approved_at = now(), refund_paisa = amount_paisa - netted_paisa
   where id = v_d.id;
  return v_d.amount_paisa - v_d.netted_paisa;
end;
$function$;

CREATE OR REPLACE FUNCTION public.decide_petty_cash_replenishment(p_reconciliation_id uuid, p_approve boolean, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_r     public.petty_cash_reconciliation%rowtype;
  v_a     public.petty_cash_account%rowtype;
  v_uid   uuid := (select auth.uid());
  v_topup bigint;
begin
  if app.auth_role() not in ('principal', 'owner', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_r from public.petty_cash_reconciliation where id = p_reconciliation_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'RECONCILIATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_a := app.fn_petty_cash_lock(v_r.account_id);
  select * into v_r from public.petty_cash_reconciliation where id = p_reconciliation_id for update;
  if v_r.status <> 'pending' then
    raise exception 'RECONCILIATION_NOT_PENDING' using errcode = '55000';
  end if;
  if v_uid = v_r.requested_by and app.auth_role() not in ('owner', 'super_admin') then
    raise exception 'CANNOT_APPROVE_OWN_COUNT' using errcode = '42501';
  end if;

  if not p_approve then
    update public.petty_cash_reconciliation set status = 'rejected', decided_by = v_uid, decided_at = clock_timestamp(), decision_note = nullif(btrim(p_note), '') where id = p_reconciliation_id;
    return jsonb_build_object('status', 'rejected');
  end if;

  if v_a.current_balance_paisa <> v_r.system_balance_paisa then
    raise exception 'COUNT_STALE' using errcode = '55000', hint = 'The balance moved after the count; count again';
  end if;
  v_topup := greatest(v_a.float_paisa - v_a.current_balance_paisa, 0);
  if v_topup > 0 then
    insert into public.petty_cash_txn (tenant_id, campus_id, account_id, direction, amount_paisa, narrative, balance_after_paisa, reconciliation_id, created_by)
    values (v_a.tenant_id, v_a.campus_id, v_a.id, 'in', v_topup, 'Replenishment to float', v_a.float_paisa, p_reconciliation_id, v_uid);
    update public.petty_cash_account set current_balance_paisa = v_a.float_paisa where id = v_a.id;
  end if;
  update public.petty_cash_reconciliation
     set status = 'closed', topup_paisa = v_topup, decided_by = v_uid, decided_at = clock_timestamp(), decision_note = nullif(btrim(p_note), '')
   where id = p_reconciliation_id;
  return jsonb_build_object('status', 'closed', 'topup_paisa', v_topup, 'balance_paisa', greatest(v_a.float_paisa, v_a.current_balance_paisa));
end;
$function$;

CREATE OR REPLACE FUNCTION app.fn_requisition_actor_check(p_r purchase_requisition)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role  text := app.auth_role();
  v_need  text;
  v_later boolean;
begin
  if p_r.status <> 'pending' then
    raise exception 'REQUISITION_NOT_PENDING' using errcode = '55000';
  end if;
  if v_role not in ('owner', 'super_admin') and not (p_r.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  v_need := p_r.approval_chain -> (p_r.current_level - 1) ->> 'approver_role';
  -- The owner (and super_admin) may decide at any tier; their approval is final.
  if v_role = v_need or v_role in ('owner', 'super_admin') then
    return;
  end if;
  select exists (
    select 1 from jsonb_array_elements(p_r.approval_chain) e
     where (e ->> 'level')::int > p_r.current_level and (e ->> 'approver_role' = v_role or (v_role = 'super_admin' and e ->> 'approver_role' = 'owner'))
  ) into v_later;
  if v_later then
    raise exception 'OUT_OF_ORDER' using errcode = '55000', detail = format('awaiting=%s', v_need);
  end if;
  raise exception 'FORBIDDEN' using errcode = '42501';
end;
$function$;

CREATE OR REPLACE FUNCTION public.approve_requisition(p_req_id uuid, p_remarks text DEFAULT NULL::text)
 RETURNS purchase_req_status
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_r      public.purchase_requisition%rowtype;
  v_levels int;
  v_status public.purchase_req_status;
begin
  select * into v_r from public.purchase_requisition where id = p_req_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'REQUISITION_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_requisition_actor_check(v_r);
  v_levels := jsonb_array_length(v_r.approval_chain);
  insert into public.purchase_approval (tenant_id, req_id, level, approver_role, approved_by, decision, remarks, req_version)
  values (v_r.tenant_id, p_req_id, v_r.current_level, v_r.approval_chain -> (v_r.current_level - 1) ->> 'approver_role', (select auth.uid()), 'approve', nullif(btrim(p_remarks), ''), v_r.version);
  if v_r.current_level >= v_levels or app.auth_role() in ('owner', 'super_admin') then
    v_status := 'approved';
    update public.purchase_requisition set status = 'approved', decided_at = clock_timestamp() where id = p_req_id;
  else
    v_status := 'pending';
    update public.purchase_requisition set current_level = current_level + 1 where id = p_req_id;
  end if;
  return v_status;
end;
$function$;

-- The owner's queue shows every pending requisition, since the owner may decide at any tier.
create or replace view public.v_requisition_approval_queue with (security_invoker = true) as
select r.id as req_id, r.tenant_id, r.campus_id, r.req_no, r.est_total, r.justification, r.raised_by, r.submitted_at, r.current_level,
       (r.approval_chain -> (r.current_level - 1)) ->> 'approver_role' as awaiting_role
  from public.purchase_requisition r
 where r.status = 'pending'
   and ((r.approval_chain -> (r.current_level - 1)) ->> 'approver_role' = app.auth_role()
        or app.auth_role() in ('owner', 'super_admin'));
