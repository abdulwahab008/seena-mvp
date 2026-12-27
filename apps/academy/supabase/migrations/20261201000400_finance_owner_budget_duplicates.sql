-- Smoke-test fixes (2026-12-01):
-- owners can set expense budgets for any campus of their school; recurring journal and donor duplicates are refused;
-- a withdrawal can't be dated before the student joined; a security deposit can't be dated in the future.

CREATE OR REPLACE FUNCTION public.set_expense_budget(p_head_id uuid, p_campus_id uuid, p_session_id uuid, p_budget_month date, p_amount_paisa bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_id        uuid;
begin
  -- Role guard
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- Campus membership
  if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = v_tenant_id)
     or (app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids()))) then
    raise exception 'CAMPUS_ACCESS_DENIED' using errcode = '42501';
  end if;

  -- Validate head belongs to tenant
  if not exists (
    select 1 from public.expense_head
    where id = p_head_id and tenant_id = v_tenant_id
  ) then
    raise exception 'EXPENSE_HEAD_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- Validate amount
  if p_amount_paisa < 0 then
    raise exception 'BUDGET_AMOUNT_NEGATIVE' using errcode = '23514';
  end if;

  -- Normalise budget_month to the 1st of the month
  insert into public.expense_budget (
    tenant_id, campus_id, session_id, head_id,
    budget_month, amount_paisa, created_by, updated_by
  )
  values (
    v_tenant_id, p_campus_id, p_session_id, p_head_id,
    date_trunc('month', p_budget_month)::date,
    p_amount_paisa,
    auth.uid(), auth.uid()
  )
  on conflict (campus_id, session_id, head_id, budget_month)
  do update set
    amount_paisa = excluded.amount_paisa,
    updated_by   = auth.uid(),
    updated_at   = now()
  returning id into v_id;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_recurring_journal(p_name text, p_narration text, p_frequency text, p_next_run date, p_lines jsonb, p_is_active boolean DEFAULT true, p_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_id     uuid;
  v_dr     bigint;
  v_cr     bigint;
begin
  perform app.fn_assert_accountant();
  if p_frequency is null or p_frequency not in ('monthly', 'quarterly', 'yearly') then
    raise exception 'FREQUENCY_INVALID' using errcode = '22023';
  end if;
  if p_next_run is null then
    raise exception 'DATE_INVALID' using errcode = '22023';
  end if;
  if exists (select 1 from public.gl_recurring_journal
              where tenant_id = v_tenant and lower(btrim(name)) = lower(btrim(p_name)) and id is distinct from p_id) then
    raise exception 'RECURRING_NAME_DUPLICATE' using errcode = '23505';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then
    raise exception 'LINES_REQUIRED' using errcode = '22023', hint = 'A voucher needs at least two lines.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
              where not exists (select 1 from public.gl_account a
                                 where a.id = (l ->> 'account_id')::uuid and a.tenant_id = v_tenant and a.is_active)) then
    raise exception 'ACCOUNT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
              where nullif(l ->> 'cost_center_id', '') is not null
                and not exists (select 1 from public.gl_cost_center c
                                 where c.id = (l ->> 'cost_center_id')::uuid and c.tenant_id = v_tenant and c.is_active)) then
    raise exception 'COST_CENTER_NOT_FOUND' using errcode = 'P0002';
  end if;
  select coalesce(sum(coalesce((l ->> 'debit')::bigint, 0)), 0), coalesce(sum(coalesce((l ->> 'credit')::bigint, 0)), 0)
    into v_dr, v_cr from jsonb_array_elements(p_lines) l;
  if v_dr <> v_cr or v_dr = 0 then
    raise exception 'NOT_BALANCED' using errcode = '22023', detail = format('debits %s, credits %s', v_dr, v_cr);
  end if;

  if p_id is null then
    insert into public.gl_recurring_journal (tenant_id, name, narration, frequency, anchor_date, next_run, is_active)
    values (v_tenant, btrim(p_name), btrim(p_narration), p_frequency, p_next_run, p_next_run, coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.gl_recurring_journal
       set name = btrim(p_name), narration = btrim(p_narration), frequency = p_frequency,
           anchor_date = case when next_run = p_next_run and frequency = p_frequency then anchor_date else p_next_run end,
           next_run = p_next_run, is_active = coalesce(p_is_active, true)
     where id = p_id and tenant_id = v_tenant
    returning id into v_id;
    if v_id is null then
      raise exception 'TEMPLATE_NOT_FOUND' using errcode = 'P0002';
    end if;
    delete from public.gl_recurring_journal_line where template_id = v_id;
  end if;

  insert into public.gl_recurring_journal_line (tenant_id, template_id, account_id, cost_center_id, debit, credit, memo)
  select v_tenant, v_id, (l ->> 'account_id')::uuid, nullif(l ->> 'cost_center_id', '')::uuid,
         coalesce((l ->> 'debit')::bigint, 0), coalesce((l ->> 'credit')::bigint, 0), nullif(btrim(l ->> 'memo'), '')
    from jsonb_array_elements(p_lines) l;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.compute_withdrawal_settlement(p_enrolment_id uuid, p_leaving_date date, p_basis text DEFAULT 'half_month'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_e       public.enrolment%rowtype;
  v_credit  bigint := 0;
  v_balance bigint;
  v_month   date := date_trunc('month', p_leaving_date)::date;
  v_dim     int := extract(day from (date_trunc('month', p_leaving_date) + interval '1 month - 1 day'))::int;
  v_lines   jsonb;
begin
  if app.auth_role() not in ('owner', 'super_admin', 'accountant', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_basis not in ('full_month', 'half_month', 'daily') then
    raise exception 'BASIS_INVALID' using errcode = '22023';
  end if;
  select * into v_e from public.enrolment where id = p_enrolment_id and tenant_id = app.auth_tenant_id() and deleted_at is null;
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('owner', 'super_admin') and not (v_e.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_leaving_date is null or p_leaving_date < v_e.joined_on then
    raise exception 'LEAVING_BEFORE_JOINING' using errcode = '22023';
  end if;

  with l as (
    select c.billing_period, c.challan_no, h.code as head_code, fcl.net_paisa,
           case
             when c.billing_period > v_month then 1.0
             when c.billing_period = v_month and p_basis = 'half_month' then (case when extract(day from p_leaving_date) <= 15 then 0.5 else 0 end)
             when c.billing_period = v_month and p_basis = 'daily' then (v_dim - extract(day from p_leaving_date))::numeric / v_dim
             else 0 end as factor
      from public.fee_challan c
      join public.fee_challan_line fcl on fcl.challan_id = c.id and fcl.line_type = 'charge'
      join public.fee_head h on h.id = fcl.fee_head_id
     where c.enrolment_id = p_enrolment_id and c.deleted_at is null and c.status <> 'cancelled'
       and c.billing_period >= v_month and app.fn_head_prorates(fcl.fee_head_id)
  )
  select coalesce(sum(round(net_paisa * factor)), 0)::bigint,
         coalesce(jsonb_agg(jsonb_build_object('challan_no', challan_no, 'billing_period', billing_period, 'head', head_code, 'net_paisa', net_paisa, 'factor', factor,
                                               'unearned_paisa', round(net_paisa * factor)::bigint) order by billing_period) filter (where factor > 0), '[]'::jsonb)
    into v_credit, v_lines from l;

  select coalesce(sum(case when direction = 'debit' then amount_paisa else -amount_paisa end), 0)::bigint into v_balance
    from public.fee_ledger fl
   where fl.enrolment_id = p_enrolment_id
     and not exists (select 1 from public.fee_challan c2 where c2.id = coalesce(fl.challan_id, case when fl.source_type = 'fee_challan' then fl.source_id end) and c2.deleted_at is not null);

  return jsonb_build_object(
    'ledger_balance_paisa', v_balance,
    'credit_adjustment_paisa', v_credit,
    'net_refund_paisa', greatest(v_credit - v_balance, 0),
    'remaining_dues_paisa', greatest(v_balance - v_credit, 0),
    'lines', v_lines
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_security_deposit(p_enrolment_id uuid, p_amount_paisa bigint, p_received_on date, p_mode text, p_receipt_ref text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_e  public.enrolment%rowtype;
  v_id uuid;
begin
  if app.auth_role() not in ('owner', 'super_admin', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_received_on > app.fn_karachi_today() then
    raise exception 'DATE_IN_FUTURE' using errcode = '22023';
  end if;
  if p_amount_paisa is null or p_amount_paisa <= 0 then
    raise exception 'AMOUNT_MUST_BE_POSITIVE' using errcode = '23514';
  end if;
  select * into v_e from public.enrolment where id = p_enrolment_id and tenant_id = app.auth_tenant_id() and deleted_at is null;
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('owner', 'super_admin') and not (v_e.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  insert into public.security_deposit (tenant_id, campus_id, enrolment_id, amount_paisa, received_on, mode, receipt_ref, created_by)
  values (v_e.tenant_id, v_e.campus_id, p_enrolment_id, p_amount_paisa, coalesce(p_received_on, app.fn_karachi_today()), p_mode, nullif(btrim(p_receipt_ref), ''), (select auth.uid()))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'DEPOSIT_ALREADY_HELD' using errcode = '23505';
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_donor(p_name text, p_phone text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_cnic text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  perform app.fn_assert_donor_writer();
  if exists (select 1 from public.donor
              where tenant_id = app.auth_tenant_id() and lower(btrim(name)) = lower(btrim(p_name))
                and phone is not distinct from nullif(btrim(coalesce(p_phone, '')), '')) then
    raise exception 'DONOR_DUPLICATE' using errcode = '23505';
  end if;
  insert into public.donor (tenant_id, name, phone, email, cnic, notes)
  values (app.auth_tenant_id(), btrim(p_name), nullif(btrim(coalesce(p_phone, '')), ''), nullif(btrim(coalesce(p_email, '')), ''),
          nullif(btrim(coalesce(p_cnic, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''))
  returning id into v_id;
  return v_id;
end;
$function$;
