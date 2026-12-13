-- Audit step 3.32a: a second person, and honest dates, on money (FIN-10, FIN-14, FIN-17, FIN-18).
--
-- What was wrong (audit of 9 December 2026):
--   * FIN-10  A principal could write off any family's dues, in any campus, alone; the ledger was
--             credited at once.
--   * FIN-14  The accountant or HR manager who entered a staff loan was recorded as its approver,
--             also for a loan to themselves, and the money left the books at once. A lump-sum
--             payoff was checked in the web server and then inserted, so two at the same moment
--             could take more than was owed.
--   * FIN-17  A payment could be given any date: a day whose cash book was already signed off, a
--             year that was closed, or a day that has not come.
--   * FIN-18  The person who asked for a fee concession could approve it.
--
-- What changes:
--   * A write-off by a principal is a request; the owner approves or rejects it, and only then is
--     the ledger credited. A principal can only ask for a student of their own campus. The owner's
--     own write-off is applied at once, as before: nobody sits above the owner.
--   * A staff loan entered by the accountant or HR manager waits for the owner. Nothing is posted
--     to the accounts and payroll recovers nothing until it is approved. Loans and repayments are
--     written only by the functions here; the tables no longer accept them directly.
--   * A lump-sum repayment locks the loan, so two cannot overlap, and can never exceed what is owed.
--   * A payment (and a hand-written ledger entry) cannot be dated in a closed cash-book day, in a
--     closed year, or in the future. A payment taken after today's cash book was closed is booked
--     on the next open day, as shop sales and library fines already are.
--   * A concession cannot be approved by the person who asked for it or last changed its value.

set lock_timeout = '5s';

-- ══ The date money is booked on (FIN-17) ═════════════════════════════════════════════════════

-- The date an entry is booked on, or a refusal.
--   * No date, or today's, is the ordinary case: today, or the next open day when today's cash
--     book is already closed.
--   * Any other date is deliberate. With p_strict it must be an open day: not after the open day,
--     not in a closed cash-book day, not in a closed year. Without p_strict (a bank statement line,
--     which carries the bank's own date) it is moved forward to the first day that is open.
create or replace function app.fn_money_date(p_tenant_id uuid, p_campus_id uuid, p_date date, p_strict boolean default true)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today  date := app.fn_karachi_today();
  v_closed date;
  v_locked date;
  v_open   date;
begin
  select max(book_date) into v_closed from public.cash_book_day where tenant_id = p_tenant_id and campus_id = p_campus_id;
  select locked_through into v_locked from public.gl_setting where tenant_id = p_tenant_id;
  v_open := greatest(v_today, coalesce(v_closed + 1, v_today), coalesce(v_locked + 1, v_today));

  -- current_date is the server's date (UTC), which is still "yesterday" in Pakistan until 5 a.m.:
  -- an older caller that sends it means now.
  if p_date is null or p_date = v_today or p_date = current_date then
    return v_open;
  end if;

  if p_date > v_open then
    if p_strict then
      raise exception 'VALUE_DATE_IN_FUTURE' using errcode = '22008', detail = format('the open day is %s', v_open);
    end if;
    return v_open;
  end if;
  if v_closed is not null and p_date <= v_closed then
    if p_strict then
      raise exception 'DAY_CLOSED' using errcode = '55000', detail = format('the cash book is closed through %s', v_closed);
    end if;
  end if;
  if v_locked is not null and p_date <= v_locked then
    if p_strict then
      raise exception 'PERIOD_LOCKED' using errcode = '55000', detail = format('the books are closed through %s', v_locked);
    end if;
  end if;
  return least(greatest(p_date, coalesce(v_closed + 1, p_date), coalesce(v_locked + 1, p_date)), v_open);
end;
$$;
revoke execute on function app.fn_money_date(uuid, uuid, date, boolean) from public, anon, authenticated;
grant execute on function app.fn_money_date(uuid, uuid, date, boolean) to service_role;

create or replace function public.record_payment(p_enrolment_id uuid, p_amount_paisa bigint, p_mode public.fee_payment_mode, p_reference_no text default null::text, p_value_date date default current_date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_enrolment public.enrolment%rowtype;
  v_id        uuid;
  v_date      date;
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

  -- The same lock the day close takes, so a payment racing the close lands wholly in the day or
  -- wholly on the next one. The student's allocation lock is taken first, the order a reversal
  -- takes the two in, so a payment and a reversal for one student can never wait on each other.
  perform pg_advisory_xact_lock(hashtextextended('payment-alloc:' || p_enrolment_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('cash-book:' || v_enrolment.campus_id::text, 0));
  v_date := app.fn_money_date(v_enrolment.tenant_id, v_enrolment.campus_id, p_value_date, true);

  perform app.fn_post_late_fees(p_enrolment_id, least(v_date, app.fn_karachi_today()));

  insert into public.fee_payment (tenant_id, campus_id, enrolment_id, amount_paisa, mode, value_date, reference_no, collected_by)
  values (v_enrolment.tenant_id, v_enrolment.campus_id, p_enrolment_id, p_amount_paisa, p_mode, v_date, p_reference_no, auth.uid())
  returning id into v_id;

  perform app.fn_post_ledger_entry(p_enrolment_id, 'payment', p_amount_paisa, 'credit', null, v_date, 'fee_payment', v_id);
  perform public.allocate_payment(v_id);

  return v_id;
end;
$function$;
revoke execute on function public.record_payment(uuid, bigint, public.fee_payment_mode, text, date) from public, anon;
grant execute on function public.record_payment(uuid, bigint, public.fee_payment_mode, text, date) to authenticated, service_role;

-- A payment the system books for a family (bank statement line, payment gateway): the bank's date
-- is kept when that day is still open, and moved to the first open day when it is not.
create or replace function app.fn_post_system_payment(p_tenant_id uuid, p_enrolment_id uuid, p_amount bigint, p_mode public.fee_payment_mode, p_reference text, p_value_date date, p_bank_account_id uuid default null::uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_prev   text := current_setting('request.jwt.claims', true);
  v_campus uuid;
  v_id     uuid;
begin
  select e.campus_id into v_campus from public.enrolment e where e.id = p_enrolment_id and e.tenant_id = p_tenant_id;
  perform set_config(
    'request.jwt.claims',
    json_build_object(
      'tenant_id', p_tenant_id,
      'app_role', 'accountant',
      'campus_ids', (select coalesce(json_agg(e.campus_id), '[]'::json) from public.enrolment e where e.id = p_enrolment_id and e.tenant_id = p_tenant_id)
    )::text,
    true
  );
  if v_campus is not null then
    perform pg_advisory_xact_lock(hashtextextended('payment-alloc:' || p_enrolment_id::text, 0));
    perform pg_advisory_xact_lock(hashtextextended('cash-book:' || v_campus::text, 0));
  end if;
  v_id := public.record_payment(p_enrolment_id, p_amount, p_mode, p_reference,
                                case when v_campus is null then p_value_date else app.fn_money_date(p_tenant_id, v_campus, p_value_date, false) end);
  if p_bank_account_id is not null then
    update public.fee_payment set bank_account_id = p_bank_account_id where id = v_id;
  end if;
  perform set_config('request.jwt.claims', coalesce(v_prev, ''), true);
  return v_id;
exception when others then
  perform set_config('request.jwt.claims', coalesce(v_prev, ''), true);
  raise;
end;
$function$;
revoke execute on function app.fn_post_system_payment(uuid, uuid, bigint, public.fee_payment_mode, text, date, uuid) from public, anon, authenticated;

create or replace function public.post_ledger_entry(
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
  v_enrol  record;
  v_date   date := p_value_date;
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

  -- A hand-written entry follows the same date rule as a payment. An enrolment that does not
  -- exist is refused by the posting function below, as before.
  select e.tenant_id, e.campus_id into v_enrol from public.enrolment e where e.id = p_enrolment_id and e.tenant_id = app.auth_tenant_id();
  if found then
    v_date := app.fn_money_date(v_enrol.tenant_id, v_enrol.campus_id, p_value_date, true);
  end if;

  return app.fn_post_ledger_entry(
    p_enrolment_id, p_entry_type, p_amount_paisa, p_direction, p_fee_head_id, v_date,
    coalesce(p_source_type, 'manual'), p_source_id, v_reason
  );
end;
$$;
revoke execute on function public.post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid, text) from public, anon;
grant execute on function public.post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid, text) to authenticated, service_role;

-- A reversal is booked on the open day too. Reversing a payment after today's cash book was closed
-- used to date the reversal today, in a day that was already signed off, so no day ever showed
-- the money going back out. One rule on the table covers every function that writes a reversal.
create or replace function app.tg_fee_ledger_reversal_date()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('cash-book:' || new.campus_id::text, 0));
  new.value_date := app.fn_money_date(new.tenant_id, new.campus_id, new.value_date, false);
  return new;
end;
$$;
revoke execute on function app.tg_fee_ledger_reversal_date() from public, anon, authenticated;

drop trigger if exists fee_ledger_reversal_date on public.fee_ledger;
create trigger fee_ledger_reversal_date before insert on public.fee_ledger
  for each row when (new.entry_type = 'reversal') execute function app.tg_fee_ledger_reversal_date();

-- ══ Bad-debt write-off: a request, then the owner (FIN-10) ═══════════════════════════════════

create type public.fee_write_off_status as enum ('pending', 'approved', 'rejected');

alter table public.fee_bad_debt
  add column status public.fee_write_off_status not null default 'approved',
  add column requested_by uuid references auth.users(id),
  add column decided_by uuid references auth.users(id),
  add column decided_at timestamptz,
  add column decision_note text;
-- A request has no ledger entry until it is approved.
alter table public.fee_bad_debt alter column fee_ledger_id drop not null;

comment on column public.fee_bad_debt.status is
  'pending: asked for by a principal, nothing posted. approved: the ledger is credited (fee_ledger_id). rejected: nothing was posted.';

-- Credits the ledger for one write-off and marks it approved. Internal.
create or replace function app.fn_apply_bad_debt(p_write_off_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row       public.fee_bad_debt%rowtype;
  v_enrolment public.enrolment%rowtype;
  v_balance   bigint;
  v_ledger_id uuid;
  v_date      date;
begin
  select * into v_row from public.fee_bad_debt where id = p_write_off_id for update;
  if not found or v_row.status <> 'pending' then
    raise exception 'WRITE_OFF_NOT_PENDING' using errcode = '55000';
  end if;
  select * into v_enrolment from public.enrolment where id = v_row.enrolment_id for update;

  -- The family may have paid since the request was made.
  select coalesce(sum(case when direction = 'debit' then amount_paisa else -amount_paisa end), 0)
    into v_balance from public.fee_ledger where enrolment_id = v_row.enrolment_id;
  if v_row.amount_paisa > v_balance then
    raise exception 'MORE_THAN_OWED' using errcode = '23514', detail = format('owed now: %s paisa', v_balance);
  end if;

  v_date := app.fn_money_date(v_row.tenant_id, v_row.campus_id, null, true);
  insert into public.fee_ledger (
    tenant_id, campus_id, enrolment_id, session_id, entry_type, amount_paisa, direction,
    value_date, source_type, source_id, created_by
  ) values (
    v_row.tenant_id, v_row.campus_id, v_row.enrolment_id, v_enrolment.session_id, 'write_off', v_row.amount_paisa, 'credit',
    v_date, 'bad_debt', v_row.id, auth.uid()
  )
  returning id into v_ledger_id;

  update public.fee_bad_debt
     set status = 'approved', fee_ledger_id = v_ledger_id, written_off_on = v_date,
         decided_by = auth.uid(), decided_at = clock_timestamp(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = v_row.id;

  update public.fee_commitment set status = 'cancelled'
   where enrolment_id = v_row.enrolment_id and status = 'open';
end;
$$;
revoke execute on function app.fn_apply_bad_debt(uuid, text) from public, anon, authenticated;

create or replace function public.write_off_bad_debt(p_enrolment_id uuid, p_amount_paisa bigint, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enrolment public.enrolment%rowtype;
  v_balance   bigint;
  v_id        uuid := gen_random_uuid();
  v_direct    boolean := app.auth_role() in ('super_admin', 'owner');
begin
  if app.auth_tenant_id() is null or app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_amount_paisa is null or p_amount_paisa <= 0 then
    raise exception 'AMOUNT_MUST_BE_POSITIVE' using errcode = '23514';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'REASON_REQUIRED' using errcode = '22023';
  end if;

  select * into v_enrolment from public.enrolment where id = p_enrolment_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- A principal asks only for students of their own campus.
  if not v_direct and not (v_enrolment.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'this student is in another campus';
  end if;

  select coalesce(sum(case when direction = 'debit' then amount_paisa else -amount_paisa end), 0)
    into v_balance from public.fee_ledger where enrolment_id = p_enrolment_id;
  if p_amount_paisa > v_balance then
    raise exception 'MORE_THAN_OWED' using errcode = '23514';
  end if;
  if exists (select 1 from public.fee_bad_debt where enrolment_id = p_enrolment_id and status = 'pending') then
    raise exception 'WRITE_OFF_ALREADY_PENDING' using errcode = '55000';
  end if;

  insert into public.fee_bad_debt (id, tenant_id, campus_id, enrolment_id, amount_paisa, reason, status, requested_by, written_off_on)
  values (v_id, v_enrolment.tenant_id, v_enrolment.campus_id, p_enrolment_id, p_amount_paisa, btrim(p_reason), 'pending', auth.uid(), app.fn_karachi_today());

  -- Nobody sits above the owner, so the owner's own write-off is applied at once.
  if v_direct then
    perform app.fn_apply_bad_debt(v_id, null);
  end if;
  return v_id;
end;
$$;
revoke execute on function public.write_off_bad_debt(uuid, bigint, text) from public, anon;
grant execute on function public.write_off_bad_debt(uuid, bigint, text) to authenticated, service_role;

create or replace function public.decide_bad_debt_write_off(p_write_off_id uuid, p_approve boolean, p_note text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.fee_bad_debt%rowtype;
begin
  if app.auth_tenant_id() is null or app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_row from public.fee_bad_debt where id = p_write_off_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'WRITE_OFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'WRITE_OFF_NOT_PENDING' using errcode = '55000';
  end if;
  if v_row.requested_by = auth.uid() then
    raise exception 'WRITE_OFF_SELF_APPROVAL' using errcode = '42501';
  end if;

  if p_approve then
    perform app.fn_apply_bad_debt(p_write_off_id, p_note);
    return 'approved';
  end if;

  if length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception 'DECISION_NOTE_REQUIRED' using errcode = '22023';
  end if;
  update public.fee_bad_debt
     set status = 'rejected', decided_by = auth.uid(), decided_at = clock_timestamp(), decision_note = btrim(p_note)
   where id = p_write_off_id;
  return 'rejected';
end;
$$;
revoke execute on function public.decide_bad_debt_write_off(uuid, boolean, text) from public, anon;
grant execute on function public.decide_bad_debt_write_off(uuid, boolean, text) to authenticated, service_role;

-- ══ Staff loans: asked for, then approved by the owner (FIN-14) ══════════════════════════════

alter table public.staff_loan
  add column decided_at timestamptz,
  add column decision_note text;
-- Two more states. The wider rule is checked for new rows now and for the old rows in the next
-- migration, so this one never holds the table while it reads every row.
alter table public.staff_loan drop constraint staff_loan_status_check;
alter table public.staff_loan add constraint staff_loan_status_check
  check (status in ('pending', 'active', 'paused', 'closed', 'written_off', 'rejected')) not valid;

comment on column public.staff_loan.status is
  'pending: waiting for the owner, nothing posted and nothing recovered. active, paused, closed, written_off: as before. rejected: the owner said no.';

-- A loan reaches the accounts when it is approved, not when it is asked for.
create or replace function app.fn_gl_post_staff_loan(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.staff_loan%rowtype;
  v_name text;
begin
  select * into l from public.staff_loan where id = p_id;
  if not found or l.loan_type = 'security_deposit' or l.status in ('pending', 'rejected') then
    return null;
  end if;
  select full_name into v_name from public.staff where id = l.staff_id;
  return app.fn_gl_post_system(l.tenant_id, l.disbursed_at,
    case l.loan_type when 'salary_advance' then 'Salary advance to ' else 'Staff loan to ' end || coalesce(v_name, 'staff'), 'staff_loan', l.id,
    jsonb_build_array(jsonb_build_object('code', '1300', 'debit', l.principal_paisa), jsonb_build_object('code', '1000', 'credit', l.principal_paisa)));
end;
$$;
revoke execute on function app.fn_gl_post_staff_loan(uuid) from public, anon, authenticated;

drop trigger if exists staff_loan_gl_post_on_approval on public.staff_loan;
create trigger staff_loan_gl_post_on_approval after update of status on public.staff_loan
  for each row when (old.status = 'pending' and new.status = 'active') execute function app.tg_gl_post();

-- The amount repaid is kept by this trigger. It now takes the loan's row lock before it adds up,
-- so two repayments at the same moment are added one after the other, and it refuses a repayment
-- that would take more than was lent.
create or replace function public.fn_tg_update_loan_repayment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loan_id      uuid := coalesce(new.loan_id, old.loan_id);
  v_total_repaid bigint;
  v_principal    bigint;
begin
  select principal_paisa into v_principal from public.staff_loan where id = v_loan_id for update;

  select coalesce(sum(amount_paisa), 0) into v_total_repaid
    from public.staff_loan_recovery where loan_id = v_loan_id;

  if tg_op in ('INSERT', 'UPDATE') and v_total_repaid > v_principal then
    raise exception 'LOAN_OVERPAID' using errcode = '23514',
      detail = format('repaid would be %s paisa of %s lent', v_total_repaid, v_principal);
  end if;

  update public.staff_loan
     set total_repaid_paisa = v_total_repaid,
         status = case
           when v_total_repaid >= v_principal and status = 'active' then 'closed'
           when v_total_repaid < v_principal and status = 'closed' then 'active'
           else status
         end
   where id = v_loan_id;

  return coalesce(new, old);
end;
$$;
revoke execute on function public.fn_tg_update_loan_repayment() from public, anon, authenticated;

create or replace function public.request_staff_loan(
  p_staff_id uuid,
  p_loan_type text,
  p_principal_paisa bigint,
  p_installment_paisa bigint,
  p_disbursed_at date default null,
  p_repayment_start_month date default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff     public.staff%rowtype;
  v_today     date := app.fn_karachi_today();
  v_disbursed date := coalesce(p_disbursed_at, app.fn_karachi_today());
  v_start     date;
  v_direct    boolean := app.auth_role() in ('super_admin', 'owner');
  v_id        uuid;
begin
  if app.auth_tenant_id() is null or app.auth_role() not in ('super_admin', 'owner', 'hr_manager', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_staff from public.staff where id = p_staff_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not v_direct and not (v_staff.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'this member of staff is in another campus';
  end if;
  if p_loan_type is null or p_loan_type not in ('loan', 'salary_advance') then
    raise exception 'LOAN_TYPE_INVALID' using errcode = '22023';
  end if;
  if p_principal_paisa is null or p_principal_paisa <= 0 or p_installment_paisa is null or p_installment_paisa <= 0 then
    raise exception 'AMOUNT_MUST_BE_POSITIVE' using errcode = '23514';
  end if;
  if p_installment_paisa > p_principal_paisa then
    raise exception 'INSTALLMENT_TOO_LARGE' using errcode = '23514';
  end if;
  if v_disbursed > v_today + 31 then
    raise exception 'DISBURSAL_DATE_INVALID' using errcode = '22008';
  end if;
  v_start := date_trunc('month', coalesce(p_repayment_start_month, v_disbursed))::date;
  if v_start < date_trunc('month', v_disbursed)::date then
    raise exception 'REPAYMENT_BEFORE_DISBURSAL' using errcode = '22008';
  end if;

  insert into public.staff_loan (
    tenant_id, campus_id, staff_id, loan_type, principal_paisa, installment_paisa, disbursed_at, repayment_start_month,
    status, approved_by, decided_at, notes, created_by
  ) values (
    v_staff.tenant_id, v_staff.campus_id, p_staff_id, p_loan_type, p_principal_paisa, p_installment_paisa, v_disbursed, v_start,
    case when v_direct then 'active' else 'pending' end,
    case when v_direct then auth.uid() end,
    case when v_direct then clock_timestamp() end,
    nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()
  )
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.request_staff_loan(uuid, text, bigint, bigint, date, date, text) from public, anon;
grant execute on function public.request_staff_loan(uuid, text, bigint, bigint, date, date, text) to authenticated, service_role;

create or replace function public.decide_staff_loan(p_loan_id uuid, p_approve boolean, p_note text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  l       public.staff_loan%rowtype;
  v_today date := app.fn_karachi_today();
  v_paid  date;
begin
  if app.auth_tenant_id() is null or app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into l from public.staff_loan where id = p_loan_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'LOAN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if l.status <> 'pending' then
    raise exception 'LOAN_NOT_PENDING' using errcode = '55000';
  end if;
  if l.created_by = auth.uid() then
    raise exception 'LOAN_SELF_APPROVAL' using errcode = '42501';
  end if;

  if not p_approve then
    if length(btrim(coalesce(p_note, ''))) < 5 then
      raise exception 'DECISION_NOTE_REQUIRED' using errcode = '22023';
    end if;
    update public.staff_loan
       set status = 'rejected', decided_at = clock_timestamp(), decision_note = btrim(p_note)
     where id = p_loan_id;
    return 'rejected';
  end if;

  -- The money cannot have left before the loan was approved.
  v_paid := greatest(l.disbursed_at, v_today);
  update public.staff_loan
     set status = 'active', approved_by = auth.uid(), decided_at = clock_timestamp(),
         decision_note = nullif(btrim(coalesce(p_note, '')), ''),
         disbursed_at = v_paid,
         repayment_start_month = greatest(repayment_start_month, date_trunc('month', v_paid)::date)
   where id = p_loan_id;
  return 'approved';
end;
$$;
revoke execute on function public.decide_staff_loan(uuid, boolean, text) from public, anon;
grant execute on function public.decide_staff_loan(uuid, boolean, text) to authenticated, service_role;

create or replace function public.record_loan_payoff(p_loan_id uuid, p_amount_paisa bigint, p_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  l             public.staff_loan%rowtype;
  v_outstanding bigint;
  v_id          uuid;
begin
  if app.auth_tenant_id() is null or app.auth_role() not in ('super_admin', 'owner', 'hr_manager', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- The row lock is what makes two repayments at the same moment wait for each other.
  select * into l from public.staff_loan where id = p_loan_id and tenant_id = app.auth_tenant_id() for update;
  if not found or l.loan_type = 'security_deposit' then
    raise exception 'LOAN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (l.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if l.status not in ('active', 'paused') then
    raise exception 'LOAN_NOT_OPEN' using errcode = '55000', detail = format('the loan is %s', l.status);
  end if;
  if p_amount_paisa is null or p_amount_paisa <= 0 then
    raise exception 'AMOUNT_MUST_BE_POSITIVE' using errcode = '23514';
  end if;
  select l.principal_paisa - coalesce(sum(r.amount_paisa), 0) into v_outstanding
    from public.staff_loan_recovery r where r.loan_id = l.id;
  if p_amount_paisa > v_outstanding then
    raise exception 'LOAN_OVERPAID' using errcode = '23514', detail = format('outstanding: %s paisa', v_outstanding);
  end if;

  insert into public.staff_loan_recovery (loan_id, amount_paisa, notes)
  values (l.id, p_amount_paisa, coalesce(nullif(btrim(coalesce(p_notes, '')), ''), 'Lump-sum repayment'))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.record_loan_payoff(uuid, bigint, text) from public, anon;
grant execute on function public.record_loan_payoff(uuid, bigint, text) to authenticated, service_role;

-- Loans and repayments are written by the functions above (and by payroll and the settlement,
-- which are functions too). The tables no longer take them from the screen directly.
drop policy if exists staff_loan_insert on public.staff_loan;
drop policy if exists staff_loan_recovery_insert on public.staff_loan_recovery;
revoke insert on public.staff_loan from authenticated;
revoke insert on public.staff_loan_recovery from authenticated;

create or replace view public.v_staff_loan_summary
with (security_invoker = true)
as
select
  l.id,
  l.tenant_id,
  l.campus_id,
  l.staff_id,
  s.full_name as staff_name,
  s.employee_code,
  l.loan_type,
  l.principal_paisa,
  l.installment_paisa,
  l.disbursed_at,
  l.repayment_start_month,
  l.total_repaid_paisa,
  greatest(0, l.principal_paisa - l.total_repaid_paisa) as outstanding_paisa,
  l.status,
  l.approved_by,
  l.notes,
  l.created_at,
  l.created_by,
  l.decided_at,
  l.decision_note
from public.staff_loan l
join public.staff s on s.id = l.staff_id;

-- ══ Concessions: not approved by the person who asked (FIN-18) ═══════════════════════════════

create or replace function public.decide_concession_award(p_award_id uuid, p_approve boolean, p_rejection_reason text default null::text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_award  public.concession_award%rowtype;
  v_scheme public.concession_scheme%rowtype;
begin
  select * into v_award from public.concession_award where id = p_award_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'CONCESSION_AWARD_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_campus_access(v_award.campus_id);

  if v_award.status <> 'pending' then
    raise exception 'AWARD_NOT_PENDING' using errcode = '55000';
  end if;

  select * into v_scheme from public.concession_scheme where id = v_award.scheme_id;
  if app.auth_role() not in ('super_admin', 'owner') and app.auth_role() <> v_scheme.approver_role::text then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Whoever asked for it (or last changed its value) cannot be the one who approves it. The owner
  -- is the exception: a small school may have nobody else. Saying no is always allowed.
  if p_approve and app.auth_role() not in ('super_admin', 'owner') and v_award.requested_by = auth.uid() then
    raise exception 'CONCESSION_SELF_APPROVAL' using errcode = '42501';
  end if;

  if p_approve then
    update public.concession_award
       set status = 'approved', approved_by = auth.uid(), approved_at = now(), rejection_reason = null
     where id = p_award_id;
  else
    if p_rejection_reason is null or length(btrim(p_rejection_reason)) < 10 then
      raise exception 'REJECTION_REASON_TOO_SHORT' using errcode = '23514';
    end if;
    update public.concession_award
       set status = 'rejected', approved_by = auth.uid(), approved_at = now(), rejection_reason = p_rejection_reason
     where id = p_award_id;
  end if;
end;
$function$;
revoke execute on function public.decide_concession_award(uuid, boolean, text) from public, anon;
grant execute on function public.decide_concession_award(uuid, boolean, text) to authenticated, service_role;

-- Changing the value of an approved concession sends it back for approval (an existing rule).
-- The person who changed it is now the one asking, so they cannot approve their own change.
create or replace function public.edit_concession_award(p_award_id uuid, p_new_value numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_award  public.concession_award%rowtype;
  v_scheme public.concession_scheme%rowtype;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_new_value < 0 then
    raise exception 'VALUE_MUST_BE_NONNEGATIVE' using errcode = '23514';
  end if;

  select * into v_award from public.concession_award where id = p_award_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'CONCESSION_AWARD_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform app.fn_assert_campus_access(v_award.campus_id);

  select * into v_scheme from public.concession_scheme where id = v_award.scheme_id;
  if v_award.calc_type = 'percentage' and p_new_value > 100 then
    raise exception 'VALUE_EXCEEDS_MAXIMUM' using errcode = '23514';
  end if;
  if v_scheme.max_value is not null and p_new_value > v_scheme.max_value then
    raise exception 'VALUE_EXCEEDS_MAXIMUM' using errcode = '23514';
  end if;

  update public.concession_award
     set value = p_new_value,
         requested_by = case when value is distinct from p_new_value then auth.uid() else requested_by end
   where id = p_award_id;
end;
$function$;
revoke execute on function public.edit_concession_award(uuid, numeric) from public, anon;
grant execute on function public.edit_concession_award(uuid, numeric) to authenticated, service_role;

-- ══ Figures and the approvals inbox follow the new states ════════════════════════════════════

-- The dashboard's bad-debt figures count what was written off, not what was only asked for.
-- (Unchanged apart from the two bad-debt lines.)
CREATE OR REPLACE FUNCTION public.dashboard_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with d as (
    select app.fn_karachi_today() as today,
           date_trunc('month', app.fn_karachi_today())::date as month_start,
           (date_trunc('month', app.fn_karachi_today()) + interval '1 month')::date as next_month
  )
  select jsonb_build_object(
    'students_active', (select count(*) from public.student where status = 'active' and deleted_at is null),
    'students_total', (select count(*) from public.student where deleted_at is null),
    'staff_active', (select count(*) from public.staff where employment_status = 'active'),
    'staff_total', (select count(*) from public.staff),
    'families', (select count(*) from public.family_group),
    'classes', (select count(*) from public.class_level where is_active),
    'library_copies', (select count(*) from public.library_copy),
    'transportees', (select count(*) from public.transport_allocation, d where starts_on <= d.today and (ends_on is null or ends_on >= d.today)),
    'birthdays_today', (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name_en, 'gr', s.gr_number) order by s.name_en), '[]'::jsonb)
        from public.student s, d
       where s.status = 'active' and s.deleted_at is null
         and extract(month from s.dob) = extract(month from d.today) and extract(day from s.dob) = extract(day from d.today)
    ),
    'fee_month_paisa', (select coalesce(sum(net_paisa - arrears_paisa), 0) from public.fee_challan c, d
                         where c.deleted_at is null and c.status <> 'cancelled' and c.billing_period >= d.month_start and c.billing_period < d.next_month),
    'fee_received_month_paisa', (select coalesce(sum(amount_paisa), 0) from public.fee_payment p, d where p.value_date >= d.month_start and p.value_date < d.next_month)
      - (select coalesce(sum(l.amount_paisa), 0) from public.fee_ledger l, d where l.entry_type = 'reversal' and l.value_date >= d.month_start and l.value_date < d.next_month and exists (select 1 from public.fee_ledger o where o.id = l.reversal_of_id and o.entry_type = 'payment')),
    'fee_received_today_paisa', (select coalesce(sum(amount_paisa), 0) from public.fee_payment p, d where p.value_date = d.today)
      - (select coalesce(sum(l.amount_paisa), 0) from public.fee_ledger l, d where l.entry_type = 'reversal' and l.value_date = d.today and exists (select 1 from public.fee_ledger o where o.id = l.reversal_of_id and o.entry_type = 'payment')),
    'fee_postings_today', (select count(*) from public.fee_payment p, d where p.value_date = d.today),
    'receivable_paisa', (select coalesce(sum(case when direction = 'debit' then amount_paisa else -amount_paisa end), 0) from public.fee_ledger),
    'bad_debt_month_paisa', (select coalesce(sum(amount_paisa), 0) from public.fee_bad_debt b, d where b.status = 'approved' and b.written_off_on >= d.month_start and b.written_off_on < d.next_month),
    'bad_debt_total_paisa', (select coalesce(sum(amount_paisa), 0) from public.fee_bad_debt where status = 'approved'),
    'salary_month_paisa', (select coalesce(sum(total_net_paisa), 0) from public.payroll_run r, d where r.period_month = d.month_start and r.status <> 'cancelled'),
    'salary_last_month_paisa', (select coalesce(sum(total_net_paisa), 0) from public.payroll_run r, d where r.period_month = (d.month_start - interval '1 month')::date and r.status <> 'cancelled'),
    'salary_paid_month_paisa', (select coalesce(sum(total_net_paisa), 0) from public.payroll_run r, d where r.period_month = d.month_start and r.status = 'paid'),
    'salary_payable_paisa', (select coalesce(sum(total_net_paisa), 0) from public.payroll_run where status = 'locked'),
    'expenses_today_paisa', (select coalesce(sum(amount_paisa), 0) from public.expense_voucher v, d where v.voucher_date = d.today and v.status in ('approved', 'paid')),
    'expenses_month_paisa', (select coalesce(sum(amount_paisa), 0) from public.expense_voucher v, d where v.voucher_date >= d.month_start and v.voucher_date < d.next_month and v.status in ('approved', 'paid')),
    'shop_sales_month_paisa', (select coalesce(sum(case when s.doc_type = 'sale' then s.total else -s.total end), 0) from public.inv_sale s, d
                                where (s.sold_at at time zone 'Asia/Karachi')::date >= d.month_start and (s.sold_at at time zone 'Asia/Karachi')::date < d.next_month),
    'messages_month', (
      select coalesce(jsonb_object_agg(channel, n), '{}'::jsonb) from (
        select m.channel::text as channel, count(*) as n from public.message m, d
         where m.created_at >= d.month_start and m.status in ('delivered', 'submitted', 'sending')
         group by m.channel) x
    ),
    'commitments_today', (
      select coalesce(jsonb_agg(jsonb_build_object('name', st.name_en, 'gr', st.gr_number, 'class', cl.name_en, 'amount_paisa', fc.amount_paisa) order by fc.amount_paisa desc), '[]'::jsonb)
        from public.fee_commitment fc
        join public.enrolment e on e.id = fc.enrolment_id
        join public.student st on st.id = e.student_id
        left join public.class_section cs on cs.id = e.section_id
        left join public.class_level cl on cl.id = cs.class_level_id, d
       where fc.status = 'open' and fc.promised_date = d.today
    ),
    'receivable_by_month', (
      select coalesce(jsonb_agg(jsonb_build_object('month', m, 'paisa', paisa) order by m), '[]'::jsonb) from (
        select greatest(c.billing_period, (date_trunc('year', d.today))::date - 1) as m, sum(greatest(c.net_paisa - c.arrears_paisa - coalesce((select sum(a.amount_paisa) from public.fee_payment_allocation a where a.challan_id = c.id), 0), 0)) as paisa
          from public.fee_challan c, d
         where c.deleted_at is null and c.status in ('unpaid', 'part_paid')
         group by 1) x
    )
  );
$function$;
revoke execute on function public.dashboard_summary() from public, anon;
grant execute on function public.dashboard_summary() to authenticated;

-- The approvals inbox (audit UX-04) gains the two new queues, and no longer counts a concession
-- for the person who asked for it. (Otherwise unchanged.)
create or replace function public.approvals_inbox()
returns table (queue text, waiting integer, oldest_at timestamptz)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_role     text   := app.auth_role();
  v_uid      uuid   := (select auth.uid());
  v_campuses uuid[] := coalesce(app.auth_campus_ids(), '{}'::uuid[]);
  -- The owner and the super admin decide at every campus and are exempt from most "not your own" rules.
  v_all      boolean;
  v_today    date   := (now() at time zone 'Asia/Karachi')::date;
  v_n        integer;
  v_oldest   timestamptz;
begin
  if v_uid is null or v_role is null or v_role in ('parent', 'student') then
    return;
  end if;
  v_all := v_role in ('super_admin', 'owner');

  -- Staff leave: fn_decide_leave_application, and advance_leave_approval where the leave type has
  -- an approval chain. With a chain the application waits for the role of its current step only;
  -- an escalated step waits for the owner. Nobody decides their own application.
  if v_role in ('super_admin', 'owner', 'principal', 'hr_manager') then
    return query
    select 'staff_leave'::text, count(*)::integer, min(a.submitted_at)::timestamptz
      from public.leave_application a
      left join lateral (
        select st.decision, st.effective_approver_role::text as waits_for
          from public.leave_approval_step st
         where st.application_id = a.id and st.decision in ('pending', 'escalated')
         order by st.step_no
         limit 1
      ) step on true
     where a.status = 'pending'
       and not exists (select 1 from public.staff s where s.id = a.staff_id and s.user_id = v_uid)
       and (step.decision is null
            or (step.decision = 'pending' and (v_all or step.waits_for = v_role))
            or (step.decision = 'escalated' and v_all and step.waits_for <> v_role));
  end if;

  -- Student leave requests from parents: decide_student_leave.
  if v_role in ('owner', 'super_admin', 'principal', 'vice_principal', 'admissions_officer', 'receptionist', 'class_teacher', 'head_of_department') then
    return query
    select 'student_leave'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.student_leave_application a
     where a.status = 'pending' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Attendance corrections: approve_attendance_correction / reject_attendance_correction.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'attendance_correction'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.attendance_correction_request a
     where a.status = 'pending';
  end if;

  -- Bonafide certificate requests: approve_certificate_request / reject_certificate_request.
  if v_role in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    return query
    select 'bonafide_request'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.certificate_request a
     where a.status = 'pending' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Transport requests: decide_transport_request (app.fn_transport_assert_manager).
  if v_role in ('owner', 'super_admin', 'principal', 'vice_principal', 'transport_manager') then
    return query
    select 'transport_request'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.transport_request a
     where a.status = 'pending' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Hostel mess-off: decide_mess_off (app.fn_hostel_staff: leadership on the campus, or a warden of
  -- one of its blocks, whatever their role). Past requests are left out, as on the mess screen.
  select count(*)::integer, min(a.created_at)::timestamptz into v_n, v_oldest
    from public.hostel_mess_off a
   where a.status = 'pending' and a.ends_on >= v_today and app.fn_hostel_staff(a.tenant_id, a.campus_id);
  if v_n > 0 or v_role in ('owner', 'super_admin', 'principal', 'vice_principal') then
    queue := 'mess_off'; waiting := v_n; oldest_at := v_oldest;
    return next;
  end if;

  -- Result re-checks: decide_result_recheck (app.fn_assert_exam_admin).
  if v_role in ('super_admin', 'owner', 'principal', 'vice_principal', 'exam_controller') then
    return query
    select 'result_recheck'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.result_recheck a
     where a.status = 'requested' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Parent portal claims that need a person to look: resolve_guardian_claim.
  if v_role in ('admissions_officer', 'principal', 'vice_principal', 'owner', 'super_admin') then
    return query
    select 'guardian_claim'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.guardian_claim a
     where a.status = 'manual_review' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Campus transfers: decide_campus_transfer. The receiving campus decides.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'campus_transfer'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.campus_transfer a
     where a.status = 'requested' and (v_all or a.to_campus_id = any (v_campuses));
  end if;

  -- Withdrawal settlements: decide_fee_settlement. Two steps. The principal's step is open until a
  -- principal or the owner has approved, and never for the person who proposed it; the owner may
  -- decide at any point and their approval is final. The super admin has no part in it.
  if v_role = 'owner' then
    return query
    select 'fee_settlement'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.fee_settlement a
     where a.status = 'pending';
  elsif v_role = 'principal' then
    return query
    select 'fee_settlement'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.fee_settlement a
     where a.status = 'pending'
       and a.campus_id = any (v_campuses)
       and a.proposed_by is distinct from v_uid
       and not exists (
             select 1 from public.fee_settlement_approval d
              where d.settlement_id = a.id and d.role in ('principal', 'owner') and d.decision = 'approved');
  end if;

  -- Security deposit refunds: approve_deposit_refund. There is no request row: a deposit is waiting
  -- when it is still held, not yet approved, and the student's no-dues clearance is complete.
  if v_role in ('owner', 'super_admin', 'principal') then
    return query
    select 'deposit_refund'::text, count(*)::integer, min(c.requested_at)::timestamptz
      from public.security_deposit d
      join public.no_dues_clearance c on c.enrolment_id = d.enrolment_id and c.status = 'cleared'
     where d.status = 'held' and d.approved_at is null
       and (v_all or (d.campus_id = any (v_campuses) and c.requested_by is distinct from v_uid));
  end if;

  -- Expense vouchers: decide_expense_voucher. A voucher above the approver's limit is not theirs.
  if v_role in ('super_admin', 'owner', 'principal', 'vice_principal') then
    return query
    select 'expense_voucher'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.expense_voucher a
     where a.status = 'pending_approval'
       and (v_all or (a.campus_id = any (v_campuses) and a.created_by is distinct from v_uid))
       and app.fn_expense_role_rank(v_role::public.app_role) >= app.fn_expense_role_rank(a.required_approver_role);
  end if;

  -- Petty cash replenishment: decide_petty_cash_replenishment.
  if v_role in ('principal', 'owner', 'super_admin') then
    return query
    select 'petty_cash'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.petty_cash_reconciliation a
     where a.status = 'pending'
       and (v_all or (a.campus_id = any (v_campuses) and a.requested_by is distinct from v_uid));
  end if;

  -- Break-glass unlocks of signed-off marks: fn_break_glass_unlock / reject_mark_unlock.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'mark_unlock'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.mark_unlock_request a
     where a.status = 'pending'
       and (v_all or (a.campus_id = any (v_campuses) and a.requested_by is distinct from v_uid));
  end if;

  -- Purchase requisitions: the view already keeps each requisition to the role of its current level
  -- (app.fn_requisition_actor_check). The levels are set per school, so any role may have some.
  select count(*)::integer, min(q.submitted_at)::timestamptz into v_n, v_oldest
    from public.v_requisition_approval_queue q
   where v_all or q.campus_id = any (v_campuses);
  if v_n > 0 or v_role in ('owner', 'super_admin', 'principal') then
    queue := 'purchase_requisition'; waiting := v_n; oldest_at := v_oldest;
    return next;
  end if;

  -- Payroll runs: fn_approve_payroll_run. Approval leaves the status as it is, so an approved run
  -- that has not been locked yet is told apart by approved_at.
  if v_all then
    return query
    select 'payroll_run'::text, count(*)::integer, min(a.generated_at)::timestamptz
      from public.payroll_run a
     where a.status = 'pending_approval' and a.approved_at is null;
  end if;

  -- Concession awards: decide_concession_award. Each scheme names the role that approves it.
  -- Outside the owner, nobody approves a concession they asked for themselves.
  select count(*)::integer, min(a.created_at)::timestamptz into v_n, v_oldest
    from public.concession_award a
    join public.concession_scheme s on s.id = a.scheme_id
   where a.status = 'pending'
     and (v_all or (s.approver_role::text = v_role and a.campus_id = any (v_campuses) and a.requested_by is distinct from v_uid));
  if v_n > 0 or v_role in ('owner', 'super_admin', 'principal') then
    queue := 'concession_award'; waiting := v_n; oldest_at := v_oldest;
    return next;
  end if;

  -- Bad-debt write-offs a principal asked for: decide_bad_debt_write_off. The owner decides.
  -- Staff loans and advances entered by the accountant or HR manager: decide_staff_loan. Likewise.
  -- Never your own request.
  if v_all then
    return query
    select 'fee_write_off'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.fee_bad_debt a
     where a.status = 'pending' and a.requested_by is distinct from v_uid;

    return query
    select 'staff_loan'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.staff_loan a
     where a.status = 'pending' and a.created_by is distinct from v_uid;
  end if;

  -- Changes to one student's fee amounts: decide_fee_plan_override. The line does not record when
  -- the change was proposed, so no "oldest" is given.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'fee_plan_override'::text, count(*)::integer, null::timestamptz
      from public.fee_plan_line l
      join public.fee_plan p on p.id = l.plan_id
     where l.override_status = 'pending_approval' and (v_all or p.campus_id = any (v_campuses));
  end if;

  -- Teachers' notes for parents, where the campus asks for the principal's approval: moderate_student_remark.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'parent_note'::text, count(*)::integer, min(v.created_at)::timestamptz
      from public.student_remark_version v
      join public.student_remark r on r.id = v.remark_id
     where v.status = 'pending' and (v_all or r.campus_id = any (v_campuses));
  end if;

  -- Qualifications staff added to their own record: verify_staff_qualification. Never your own.
  if v_role in ('super_admin', 'owner', 'principal', 'hr_manager') then
    return query
    select 'staff_qualification'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.staff_qualification a
     where a.verification_status = 'pending'
       and a.staff_id is distinct from v_uid
       and not exists (select 1 from public.staff s where s.id = a.staff_record_id and s.user_id = v_uid);
  end if;

  -- Cover arrangements left over after a leave was cancelled: set_substitution_outcome.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'substitution_review'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.timetable_substitution a
     where a.status = 'review' and (v_all or a.campus_id = any (v_campuses));
  end if;
end;
$$;
revoke all on function public.approvals_inbox() from public, anon;
grant execute on function public.approvals_inbox() to authenticated;
