-- Audit step 0.2: money controls (ACADEMY_AUDIT.md: SEC-04, SEC-05, FIN-02).
--
--  SEC-04  Any staff role could add unlimited credit to the school's messaging wallet.
--  SEC-05  An accountant alone could clear a family's dues with no money, reason or approver:
--          post_ledger_entry accepted any type in any direction, and a payment in mode
--          "adjustment" marked challans paid with no money and no receipt.
--  FIN-02  payroll_run, payroll_run_line and their children were directly writable by the HR
--          manager and the accountant, so the owner's approval and the lock could be bypassed
--          by writing the rows instead of calling the functions.

-- ── SEC-04: only the owner tops up the messaging wallet ───────────────────────────────────────
create or replace function public.top_up_comm_wallet(p_tenant_id uuid, p_paisa bigint, p_reference text default 'Prepaid credit top-up'::text, p_metadata jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_new_balance bigint;
begin
  p_tenant_id := app.fn_comm_scope_tenant(p_tenant_id);
  -- A school session: the owner (or the school's super admin) only. The service role and direct
  -- database sessions pass fn_comm_scope_tenant with no school session and are unaffected.
  if app.auth_tenant_id() is not null and app.auth_role() not in ('owner', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_paisa <= 0 then
    raise exception 'TOPUP_AMOUNT_MUST_BE_POSITIVE';
  end if;

  insert into public.tenant_comm_wallet (tenant_id, balance_paisa, updated_at)
  values (p_tenant_id, p_paisa, clock_timestamp())
  on conflict (tenant_id) do update
  set balance_paisa = public.tenant_comm_wallet.balance_paisa + excluded.balance_paisa,
      updated_at = clock_timestamp()
  returning balance_paisa into v_new_balance;

  insert into public.tenant_comm_wallet_txn (
    tenant_id, txn_type, amount_paisa, balance_after_paisa, reference, metadata
  ) values (
    p_tenant_id, 'top_up', p_paisa, v_new_balance, p_reference,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('recorded_by', auth.uid())
  );

  return v_new_balance;
end;
$function$;

-- ── SEC-05 (a): hand-written ledger entries ───────────────────────────────────────────────────
-- Until now one function served two very different callers: the money flows (challan generation,
-- payments, settlements, deposit refunds, opening balances) and the "Post entry" form on a
-- student's Ledger tab. Whatever the flows needed, the form could do too.
--
-- The engine moves to app.fn_post_ledger_entry, which only other functions can call. The public
-- post_ledger_entry is now the form's door and has rules of its own.

create or replace function app.fn_post_ledger_entry(
  p_enrolment_id uuid,
  p_entry_type public.fee_ledger_entry_type,
  p_amount_paisa bigint,
  p_direction public.fee_ledger_direction,
  p_fee_head_id uuid default null,
  p_value_date date default current_date,
  p_source_type text default null,
  p_source_id uuid default null,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enrolment public.enrolment%rowtype;
  v_id        uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_amount_paisa <= 0 then
    raise exception 'AMOUNT_MUST_BE_POSITIVE' using errcode = '23514';
  end if;

  select * into v_enrolment from public.enrolment where id = p_enrolment_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform app.fn_assert_campus_access(v_enrolment.campus_id);

  insert into public.fee_ledger (
    tenant_id, campus_id, enrolment_id, session_id, entry_type, fee_head_id, amount_paisa, direction,
    value_date, source_type, source_id, reason, created_by
  ) values (
    v_enrolment.tenant_id, v_enrolment.campus_id, p_enrolment_id, v_enrolment.session_id, p_entry_type, p_fee_head_id, p_amount_paisa, p_direction,
    p_value_date, p_source_type, p_source_id, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid()
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function app.fn_post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid, text)
  from public, anon, authenticated;

-- The form's door. The same name and arguments as before, plus a reason.
--  * The accountant may add to what a family owes: a debit of type charge, late_fee or adjustment.
--  * Anything else (every credit, and any payment, refund, concession or write-off entry) lowers
--    what a family owes or stands for money: it needs the owner or super admin, and a written
--    reason of at least 15 characters, which is kept on the ledger line.
--  * A reversal has its own function, and the source names the money flows use are reserved.
drop function if exists public.post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid);

create function public.post_ledger_entry(
  p_enrolment_id uuid,
  p_entry_type public.fee_ledger_entry_type,
  p_amount_paisa bigint,
  p_direction public.fee_ledger_direction,
  p_fee_head_id uuid default null,
  p_value_date date default current_date,
  p_source_type text default null,
  p_source_id uuid default null,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_entry_type = 'reversal' then
    raise exception 'USE_REVERSE_LEDGER_ENTRY' using errcode = '55000';
  end if;
  if p_source_type in ('fee_payment', 'fee_challan', 'security_deposit', 'fee_settlement') then
    raise exception 'LEDGER_SOURCE_RESERVED' using errcode = '55000';
  end if;

  if not (p_direction = 'debit' and p_entry_type in ('charge', 'late_fee', 'adjustment')) then
    if app.auth_role() not in ('super_admin', 'owner') then
      raise exception 'FORBIDDEN' using errcode = '42501',
        detail = 'only the owner can post an entry that lowers what a family owes';
    end if;
    if v_reason is null or length(v_reason) < 15 then
      raise exception 'REASON_TOO_SHORT' using errcode = '23514';
    end if;
  end if;

  return app.fn_post_ledger_entry(
    p_enrolment_id, p_entry_type, p_amount_paisa, p_direction, p_fee_head_id, p_value_date,
    coalesce(p_source_type, 'manual'), p_source_id, v_reason
  );
end;
$$;

revoke all on function public.post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid, text) from public, anon;
grant execute on function public.post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid, text) to authenticated, service_role;

-- The money flows post through the engine. Each function below is its current definition with
-- the one call renamed; nothing else changes.

create or replace function public.record_payment(p_enrolment_id uuid, p_amount_paisa bigint, p_mode public.fee_payment_mode, p_reference_no text default null::text, p_value_date date default current_date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_enrolment public.enrolment%rowtype;
  v_id        uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_amount_paisa <= 0 then
    raise exception 'AMOUNT_MUST_BE_POSITIVE' using errcode = '23514';
  end if;

  select * into v_enrolment from public.enrolment where id = p_enrolment_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform app.fn_assert_campus_access(v_enrolment.campus_id);

  insert into public.fee_payment (tenant_id, campus_id, enrolment_id, amount_paisa, mode, value_date, reference_no, collected_by)
  values (v_enrolment.tenant_id, v_enrolment.campus_id, p_enrolment_id, p_amount_paisa, p_mode, p_value_date, p_reference_no, auth.uid())
  returning id into v_id;

  perform app.fn_post_ledger_entry(p_enrolment_id, 'payment', p_amount_paisa, 'credit', null, p_value_date, 'fee_payment', v_id);
  perform public.allocate_payment(v_id);

  return v_id;
end;
$function$;

-- public.generate_challans: unchanged except that it posts through the internal engine (2 calls).
CREATE OR REPLACE FUNCTION public.generate_challans(p_campus_id uuid, p_session_id uuid, p_period date, p_dry_run boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id      uuid := app.auth_tenant_id();
  v_batch_id       uuid;
  v_month          int := extract(month from p_period)::int;
  v_period_start   date := date_trunc('month', p_period)::date;
  v_period_end     date := (date_trunc('month', p_period) + interval '1 month - 1 day')::date;
  v_generated      int := 0;
  v_skipped        int := 0;
  v_failed         int := 0;
  v_enrol          record;
  v_gross          bigint;
  v_concession     bigint;
  v_anc_gross      bigint;
  v_anc_conc       bigint;
  v_arrears        bigint;
  v_arrears_source jsonb;
  v_gap_head       text;
  v_challan_id     uuid;
  v_challan_no     text;
  v_preview        jsonb := '{}'::jsonb;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = v_tenant_id) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.academic_session where id = p_session_id and tenant_id = v_tenant_id) then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not p_dry_run then
    insert into public.fee_challan_batch (tenant_id, campus_id, session_id, billing_period, requested_by)
    values (v_tenant_id, p_campus_id, p_session_id, v_period_start, auth.uid())
    returning id into v_batch_id;
  end if;

  for v_enrol in
    select e.id as enrolment_id, e.class_level_id, fp.id as plan_id, cl.name_en as class_name
      from public.enrolment e
      join public.student s on s.id = e.student_id
      join public.class_level cl on cl.id = e.class_level_id
      left join public.fee_plan fp on fp.enrolment_id = e.id
     where e.tenant_id = v_tenant_id and e.campus_id = p_campus_id and e.session_id = p_session_id
       and e.status = 'active' and s.status = 'active'
       and e.deleted_at is null and s.deleted_at is null
     order by cl.ordinal, s.gr_number, e.id
  loop
    if exists (
      select 1 from public.fee_challan
       where enrolment_id = v_enrol.enrolment_id and session_id = p_session_id
         and billing_period = v_period_start and status <> 'cancelled'
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    if v_enrol.plan_id is null then
      v_failed := v_failed + 1;
      if not p_dry_run then
        insert into public.fee_challan_batch_error (batch_id, enrolment_id, reason)
        values (v_batch_id, v_enrol.enrolment_id, 'NO_FEE_PLAN');
      end if;
      continue;
    end if;

    select fh.code into v_gap_head
      from public.fee_head fh
     where fh.tenant_id = v_tenant_id and fh.is_mandatory
       and not exists (
         select 1 from public.fee_plan_line fpl where fpl.plan_id = v_enrol.plan_id and fpl.fee_head_id = fh.id
       )
     limit 1;
    if v_gap_head is not null then
      v_failed := v_failed + 1;
      if not p_dry_run then
        insert into public.fee_challan_batch_error (batch_id, enrolment_id, reason)
        values (v_batch_id, v_enrol.enrolment_id, 'MANDATORY_HEAD_COVERAGE_GAP: ' || v_gap_head);
      end if;
      continue;
    end if;

    select coalesce(sum(amount_paisa), 0), coalesce(sum(concession_paisa), 0)
      into v_gross, v_concession
      from app.fn_plan_line_period_charges(v_enrol.plan_id, v_enrol.enrolment_id, v_tenant_id, v_period_start, v_period_end, v_month);

    -- Transport / hostel / mess / library recovery already on the ledger and not yet on a challan.
    if not p_dry_run then
      perform pg_advisory_xact_lock(hashtextextended('challan-ancillary:' || v_enrol.enrolment_id::text, 0));
    end if;
    select coalesce(sum(a.gross_paisa), 0), coalesce(sum(a.concession_paisa), 0)
      into v_anc_gross, v_anc_conc
      from app.fn_ancillary_challan_lines(v_enrol.enrolment_id, v_period_end) a;

    if v_gross + v_anc_gross = 0 then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    if p_dry_run then
      v_preview := jsonb_set(
        v_preview, array[v_enrol.class_name],
        to_jsonb(coalesce((v_preview ->> v_enrol.class_name)::bigint, 0) + (v_gross + v_anc_gross - v_concession - v_anc_conc))
      );
      v_generated := v_generated + 1;
      continue;
    end if;

    -- Read before any of this period's own charge/concession entries are posted below. What this
    -- challan bills on its own ancillary lines is excluded: it is not "carried forward".
    select coalesce(sum(b.amount_paisa), 0)::bigint,
           coalesce(jsonb_agg(jsonb_build_object(
             'enrolment_id', b.source_enrolment_id,
             'session_id', b.source_session_id,
             'amount_paisa', b.amount_paisa
           ) order by b.amount_paisa desc), '[]'::jsonb)
      into v_arrears, v_arrears_source
      from app.fn_arrears_breakdown_excl(v_enrol.enrolment_id, v_anc_gross - v_anc_conc) b;

    v_challan_no := public.next_challan_no(v_tenant_id, p_campus_id, p_session_id);

    begin
      insert into public.fee_challan (
        tenant_id, campus_id, enrolment_id, session_id, billing_period, challan_no,
        due_date, gross_paisa, concession_paisa, arrears_paisa, arrears_source, net_paisa, batch_id
      ) values (
        v_tenant_id, p_campus_id, v_enrol.enrolment_id, p_session_id, v_period_start, v_challan_no,
        v_period_end + 10, v_gross + v_anc_gross, v_concession + v_anc_conc, v_arrears, v_arrears_source,
        v_gross + v_anc_gross - v_concession - v_anc_conc + v_arrears, v_batch_id
      ) returning id into v_challan_id;

      insert into public.fee_challan_line (challan_id, fee_head_id, amount_paisa, concession_paisa, net_paisa, line_type, applied_award_ids)
      select v_challan_id, fee_head_id, amount_paisa, concession_paisa, amount_paisa - concession_paisa, 'charge', applied_award_ids
        from app.fn_plan_line_period_charges(v_enrol.plan_id, v_enrol.enrolment_id, v_tenant_id, v_period_start, v_period_end, v_month);

      insert into public.fee_challan_line (challan_id, fee_head_id, amount_paisa, concession_paisa, net_paisa, line_type)
      select v_challan_id, a.fee_head_id, a.gross_paisa, a.concession_paisa, a.gross_paisa - a.concession_paisa, 'charge'
        from app.fn_ancillary_challan_lines(v_enrol.enrolment_id, v_period_end) a
       where a.gross_paisa > 0;

      insert into public.fee_challan_ledger_link (ledger_id, challan_id, tenant_id, fee_head_id, amount_paisa, direction)
      select l.id, v_challan_id, v_tenant_id, l.fee_head_id, l.amount_paisa, l.direction
        from app.fn_ancillary_challan_lines(v_enrol.enrolment_id, v_period_end) a
        join public.fee_ledger l on l.id = any (a.ledger_ids);

      -- Only the plan charge is posted: the ancillary debits are already on the ledger.
      if v_gross > 0 then
        perform app.fn_post_ledger_entry(
          v_enrol.enrolment_id, 'charge', v_gross, 'debit', null, v_period_start, 'fee_challan', v_challan_id
        );
      end if;
      if v_concession > 0 then
        perform app.fn_post_ledger_entry(
          v_enrol.enrolment_id, 'concession', v_concession, 'credit', null, v_period_start, 'fee_challan', v_challan_id
        );
      end if;

      perform public.apply_advance_credit(v_enrol.enrolment_id, v_challan_id);

      v_generated := v_generated + 1;
    exception
      when unique_violation then
        v_skipped := v_skipped + 1;
    end;
  end loop;

  if not p_dry_run then
    update public.fee_challan_batch
       set generated_count = v_generated, skipped_count = v_skipped, failed_count = v_failed, completed_at = now()
     where id = v_batch_id;
  end if;

  return jsonb_build_object(
    'batch_id', v_batch_id, 'generated', v_generated, 'skipped', v_skipped, 'failed', v_failed,
    'dry_run', p_dry_run, 'preview_by_class', v_preview
  );
end;
$function$;

-- public.import_opening_balances: unchanged except that it posts through the internal engine (1 call).
CREATE OR REPLACE FUNCTION public.import_opening_balances(p_campus_id uuid, p_session_id uuid, p_as_of date, p_rows jsonb, p_commit boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_period     date := (date_trunc('month', p_as_of) - interval '1 month')::date;
  v_head_id    uuid;
  v_row        jsonb;
  v_amount     bigint;
  v_enrolment  record;
  v_challan_id uuid;
  v_ready      int := 0;
  v_total      bigint := 0;
  v_failed     jsonb := '[]'::jsonb;
  v_problem    text;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = v_tenant_id) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_as_of is null then
    raise exception 'AS_OF_REQUIRED' using errcode = '22023';
  end if;

  if p_commit then
    select id into v_head_id from public.fee_head where tenant_id = v_tenant_id and code = 'PREV_DUES';
    if v_head_id is null then
      insert into public.fee_head (tenant_id, code, name_en, name_ur, is_refundable, carry_forward_on_arrears, default_frequency, is_mandatory, created_by)
      values (v_tenant_id, 'PREV_DUES', 'Previous dues', 'سابقہ واجبات', false, true, 'one_time', false, auth.uid())
      returning id into v_head_id;
    end if;
  end if;

  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_problem := null;
    v_amount := nullif(v_row ->> 'amount_paisa', '')::bigint;
    select e.id as enrolment_id, s.id as student_id into v_enrolment
      from public.student s
      join public.enrolment e on e.student_id = s.id and e.session_id = p_session_id and e.campus_id = p_campus_id
                              and e.status = 'active' and e.deleted_at is null
     where s.tenant_id = v_tenant_id and s.deleted_at is null and s.gr_number = trim(v_row ->> 'gr_number')
     limit 1;

    if v_amount is null or v_amount <= 0 then
      v_problem := 'AMOUNT_INVALID';
    elsif v_enrolment.enrolment_id is null then
      v_problem := 'STUDENT_NOT_FOUND';
    elsif exists (select 1 from public.fee_challan c join public.fee_challan_line l on l.challan_id = c.id
                   join public.fee_head h on h.id = l.fee_head_id
                  where c.enrolment_id = v_enrolment.enrolment_id and c.status <> 'cancelled' and c.deleted_at is null and h.code = 'PREV_DUES') then
      v_problem := 'ALREADY_HAS_OPENING_BALANCE';
    elsif exists (select 1 from public.fee_challan where enrolment_id = v_enrolment.enrolment_id and session_id = p_session_id
                     and billing_period = v_period and status <> 'cancelled') then
      v_problem := 'PERIOD_ALREADY_BILLED';
    end if;

    if v_problem is not null then
      v_failed := v_failed || jsonb_build_array(jsonb_build_object('row', v_row -> 'row', 'gr_number', v_row ->> 'gr_number', 'code', v_problem));
      continue;
    end if;

    v_ready := v_ready + 1;
    v_total := v_total + v_amount;
    if not p_commit then
      continue;
    end if;

    insert into public.fee_challan (
      tenant_id, campus_id, enrolment_id, session_id, billing_period, challan_no, issue_date, due_date,
      gross_paisa, concession_paisa, arrears_paisa, arrears_source, net_paisa, note
    ) values (
      v_tenant_id, p_campus_id, v_enrolment.enrolment_id, p_session_id, v_period,
      public.next_challan_no(v_tenant_id, p_campus_id, p_session_id), current_date, p_as_of,
      v_amount, 0, 0, '[]'::jsonb, v_amount, 'Previous dues brought over from the old system'
    )
    returning id into v_challan_id;
    insert into public.fee_challan_line (challan_id, fee_head_id, amount_paisa, concession_paisa, net_paisa, line_type)
    values (v_challan_id, v_head_id, v_amount, 0, v_amount, 'charge');
    perform app.fn_post_ledger_entry(v_enrolment.enrolment_id, 'charge', v_amount, 'debit', v_head_id, v_period, 'fee_challan', v_challan_id);
  end loop;

  return jsonb_build_object('ready', v_ready, 'total_paisa', v_total, 'failed', v_failed, 'billing_period', v_period);
end;
$function$;

-- public.disburse_deposit_refund: unchanged except that it posts through the internal engine (2 calls).
CREATE OR REPLACE FUNCTION public.disburse_deposit_refund(p_enrolment_id uuid, p_instrument_type text, p_instrument_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_d       public.security_deposit%rowtype;
  v_n_fees  bigint;
  v_n_other bigint;
  v_balance bigint;
begin
  if app.auth_role() not in ('owner', 'super_admin', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_d from public.security_deposit where enrolment_id = p_enrolment_id and tenant_id = app.auth_tenant_id() and status = 'held' for update;
  if not found then
    raise exception 'NO_DEPOSIT_HELD' using errcode = 'P0002';
  end if;
  perform app.fn_assert_campus_access(v_d.campus_id);

  if v_d.approved_at is null then
    raise exception 'REFUND_NOT_APPROVED' using errcode = '55000';
  end if;
  if p_instrument_type not in ('cash', 'cheque', 'transfer') or (p_instrument_type <> 'cash' and length(btrim(coalesce(p_instrument_ref, ''))) = 0) then
    raise exception 'INSTRUMENT_REFERENCE_REQUIRED' using errcode = '22023';
  end if;

  select coalesce(sum(i.netted_paisa) filter (where i.domain = 'fees'), 0), coalesce(sum(i.netted_paisa) filter (where i.domain <> 'fees'), 0)
    into v_n_fees, v_n_other
    from public.no_dues_item i join public.no_dues_clearance c on c.id = i.clearance_id
   where c.enrolment_id = p_enrolment_id and c.status = 'cleared';
  if v_n_fees + v_n_other <> v_d.netted_paisa then
    raise exception 'NETTING_MISMATCH' using errcode = '55000';
  end if;
  if v_n_fees > greatest(app.fn_enrolment_ledger_balance(p_enrolment_id), 0) then
    raise exception 'LEDGER_MOVED_SINCE_APPROVAL' using errcode = '55000', hint = 'The fee dues changed after the clearance; rebuild the checklist';
  end if;

  -- fees netted settles dues on the ledger; other-domain netting leaves the account untouched, so only the rest is released to it
  if v_d.amount_paisa - v_n_other > 0 then
    perform app.fn_post_ledger_entry(p_enrolment_id, 'adjustment', v_d.amount_paisa - v_n_other, 'credit', null, app.fn_karachi_today(), 'security_deposit', v_d.id);
  end if;
  if v_d.refund_paisa > 0 then
    perform app.fn_post_ledger_entry(p_enrolment_id, 'refund', v_d.refund_paisa, 'debit', null, app.fn_karachi_today(), 'security_deposit', v_d.id);
  end if;

  update public.security_deposit
     set status = case when v_d.refund_paisa > 0 then 'refunded' else 'adjusted' end,
         disbursed_by = (select auth.uid()), disbursed_at = now(), instrument_type = p_instrument_type, instrument_ref = nullif(btrim(p_instrument_ref), '')
   where id = v_d.id;

  v_balance := app.fn_enrolment_ledger_balance(p_enrolment_id);
  return jsonb_build_object('status', case when v_d.refund_paisa > 0 then 'refunded' else 'adjusted' end, 'refund_paisa', v_d.refund_paisa, 'ledger_balance_paisa', v_balance);
end;
$function$;

-- public.disburse_fee_settlement: unchanged except that it posts through the internal engine (2 calls).
CREATE OR REPLACE FUNCTION public.disburse_fee_settlement(p_settlement_id uuid, p_instrument_type text, p_instrument_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_s       public.fee_settlement%rowtype;
  v_calc    jsonb;
  v_balance bigint;
begin
  if app.auth_role() not in ('owner', 'super_admin', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_s from public.fee_settlement where id = p_settlement_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'SETTLEMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_campus_access(v_s.campus_id);

  if v_s.status <> 'approved' then
    raise exception 'SETTLEMENT_NOT_APPROVED' using errcode = '55000';
  end if;
  if p_instrument_type not in ('cash', 'cheque', 'transfer') or (p_instrument_type <> 'cash' and length(btrim(coalesce(p_instrument_ref, ''))) = 0) then
    raise exception 'INSTRUMENT_REFERENCE_REQUIRED' using errcode = '22023';
  end if;

  -- nothing may have moved since the proposal: a payment or a new charge would make the numbers wrong
  v_calc := public.compute_withdrawal_settlement(v_s.enrolment_id, v_s.leaving_date, v_s.basis);
  if (v_calc ->> 'ledger_balance_paisa')::bigint <> v_s.ledger_balance_paisa or (v_calc ->> 'credit_adjustment_paisa')::bigint <> v_s.credit_adjustment_paisa then
    raise exception 'LEDGER_MOVED_SINCE_PROPOSAL' using errcode = '55000', hint = 'Withdraw this proposal and propose again';
  end if;

  if v_s.credit_adjustment_paisa > 0 then
    perform app.fn_post_ledger_entry(v_s.enrolment_id, 'adjustment', v_s.credit_adjustment_paisa, 'credit', null, app.fn_karachi_today(), 'fee_settlement', p_settlement_id);
  end if;
  if v_s.net_refund_paisa > 0 then
    perform app.fn_post_ledger_entry(v_s.enrolment_id, 'refund', v_s.net_refund_paisa, 'debit', null, app.fn_karachi_today(), 'fee_settlement', p_settlement_id);
  end if;

  update public.fee_settlement
     set status = 'disbursed', disbursed_by = (select auth.uid()), disbursed_at = now(), instrument_type = p_instrument_type, instrument_ref = nullif(btrim(p_instrument_ref), '')
   where id = p_settlement_id;

  select coalesce(sum(case when direction = 'debit' then amount_paisa else -amount_paisa end), 0)::bigint into v_balance from public.fee_ledger where enrolment_id = v_s.enrolment_id;
  return jsonb_build_object('status', 'disbursed', 'ledger_balance_paisa', v_balance);
end;
$function$;

-- Nothing may be left calling the form's door from inside the database: a money flow that did
-- would start failing for accountants the first time it posted a credit.
do $$
declare
  v_left text;
begin
  select string_agg(n.nspname || '.' || p.proname, ', ') into v_left
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'app')
     and p.prokind = 'f'
     and p.prosrc like '%public.post_ledger_entry(%';
  if v_left is not null then
    raise exception 'still calling public.post_ledger_entry from inside the database: %', v_left;
  end if;
end $$;

-- ── SEC-05 (b): a payment in mode "adjustment" moves no money ─────────────────────────────────
-- It is enforced on the two payment tables, so every path is covered: the student profile, the
-- cash counter, the family counter and the admission-fee desk.
create or replace function app.tg_adjustment_payment_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.mode = 'adjustment' and app.auth_tenant_id() is not null then
    if app.auth_role() not in ('owner', 'super_admin') then
      raise exception 'FORBIDDEN' using errcode = '42501',
        detail = 'only the owner can record an adjustment payment';
    end if;
    if new.reference_no is null or length(btrim(new.reference_no)) < 10 then
      raise exception 'ADJUSTMENT_NEEDS_REASON' using errcode = '23514',
        hint = 'Write the reason for the adjustment in the reference, at least 10 characters.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists fee_payment_adjustment_guard on public.fee_payment;
create trigger fee_payment_adjustment_guard
  before insert or update of mode on public.fee_payment
  for each row execute function app.tg_adjustment_payment_guard();

drop trigger if exists admission_fee_payment_adjustment_guard on public.admission_fee_payment;
create trigger admission_fee_payment_adjustment_guard
  before insert or update of mode on public.admission_fee_payment
  for each row execute function app.tg_adjustment_payment_guard();

-- ── FIN-02: payroll rows are written by the payroll functions only ────────────────────────────
-- generate_payroll_run, fn_submit_payroll_for_approval, fn_approve_payroll_run,
-- fn_lock_payroll_run and fn_accrue_loan_recovery are SECURITY DEFINER and are unaffected.
drop policy if exists payroll_run_write on public.payroll_run;
drop policy if exists payroll_run_line_write on public.payroll_run_line;
drop policy if exists payroll_line_comp_write on public.payroll_run_line_component;
drop policy if exists payroll_adj_write on public.payroll_adjustment;
revoke insert, update, delete, truncate on public.payroll_run from anon, authenticated;
revoke insert, update, delete, truncate on public.payroll_run_line from anon, authenticated;
revoke insert, update, delete, truncate on public.payroll_run_line_component from anon, authenticated;
revoke insert, update, delete, truncate on public.payroll_adjustment from anon, authenticated;

-- A loan and a manual recovery can still be recorded from the Loans screen, for the staff of a
-- campus the user is assigned to. Neither can be edited or deleted afterwards: the amount repaid
-- is maintained by the recovery trigger, and a loan is closed by renew_loan or the settlement.
drop policy if exists staff_loan_write on public.staff_loan;
create policy staff_loan_insert on public.staff_loan
  for insert to authenticated
  with check (
    tenant_id = (select app.auth_tenant_id())
    and (
      (select app.auth_role()) in ('super_admin', 'owner')
      or ((select app.auth_role()) in ('hr_manager', 'accountant') and campus_id = any ((select app.auth_campus_ids())::uuid[]))
    )
    and coalesce(total_repaid_paisa, 0) = 0
  );

drop policy if exists staff_loan_recovery_write on public.staff_loan_recovery;
create policy staff_loan_recovery_insert on public.staff_loan_recovery
  for insert to authenticated
  with check (
    exists (
      select 1
        from public.staff_loan l
       where l.id = staff_loan_recovery.loan_id
         and l.tenant_id = (select app.auth_tenant_id())
         and (
           (select app.auth_role()) in ('super_admin', 'owner')
           or ((select app.auth_role()) in ('hr_manager', 'accountant') and l.campus_id = any ((select app.auth_campus_ids())::uuid[]))
         )
    )
  );

revoke update, delete, truncate on public.staff_loan from anon, authenticated;
revoke update, delete, truncate on public.staff_loan_recovery from anon, authenticated;
revoke insert on public.staff_loan from anon;
revoke insert on public.staff_loan_recovery from anon;
