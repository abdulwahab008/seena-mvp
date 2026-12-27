-- Audit step 3.32b: records that agree with each other (FIN-11, HR-14, HR-19).
--
-- What was wrong (audit of 9 December 2026):
--   * FIN-11  Nothing compared the accounts with the fee, payroll and expense records they are
--             posted from. A posting is skipped without a word when an account is missing or
--             the chart did not exist yet, so the two could drift apart unseen, and the
--             accountant alone could then close the year on top of it.
--   * HR-14   Library fines taken in cash were counted in the day's cash book but nowhere else:
--             not in the accounts and not in the cashier's shift, so the drawer never matched.
--   * HR-19   The cost of stock was the average of everything ever bought, so the profit on
--             this month's sales changed whenever an old or a new purchase price did.
--
-- What changes:
--   * ledger_reconciliation() lists, per kind of record, how many are in the accounts and how
--     many are not. The year is closed by the owner, after the missing records were posted; with
--     records still missing the close is refused unless the owner accepts that in so many words.
--   * A settlement of library fines is one event with its own id: it is posted to the accounts
--     (cash against other income) and counted in the shift of the cashier who took the money.
--   * Each item carries a moving average cost, updated at every purchase. Every movement out of
--     the store is stamped with the cost at that moment, and profit is worked out from that.

set lock_timeout = '5s';

-- ══ Library fines: one settlement, in the accounts and in the shift (HR-14) ══════════════════

-- The accounts accept a new kind of source. The rule is checked for existing rows in the next
-- migration (20270116060000), so this one does not hold the table while it reads all of it.
alter table public.journal_entry drop constraint journal_entry_source_kind_check;
alter table public.journal_entry add constraint journal_entry_source_kind_check
  check (source_kind in ('fee_payment', 'expense_voucher', 'payroll_accrual', 'payroll_payment', 'inv_sale', 'petty_cash', 'opening', 'year_close',
                         'staff_loan', 'staff_loan_recovery', 'asset_purchase', 'asset_improvement', 'asset_depreciation', 'asset_disposal',
                         'admission_fee', 'library_fine')) not valid;

alter table public.library_fine
  add column settlement_id uuid,
  add column counter_session_id uuid references public.cash_counter_session(id);

comment on column public.library_fine.settlement_id is
  'One id per time fines were paid at the counter: the unit that is posted to the accounts.';
comment on column public.library_fine.counter_session_id is
  'The open shift of the cashier who took the money, when they had one.';

-- Fines settled before this migration: one settlement per borrower, cash-book day and receipt.
-- Only those the cash book already counts (they carry a book date).
update public.library_fine f
   set settlement_id = md5(f.borrower_id::text || ':' || f.settled_book_date::text || ':' || coalesce(f.settled_receipt_id::text, f.loan_id::text))::uuid
 where f.status = 'settled' and f.write_off_id is null and f.settled_book_date is not null and f.settlement_id is null;

create or replace function app.fn_gl_post_library_fines(p_settlement_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_date   date;
  v_amount bigint;
begin
  select f.tenant_id, min(f.settled_book_date), sum(f.amount)::bigint into v_tenant, v_date, v_amount
    from public.library_fine f
   where f.settlement_id = p_settlement_id and f.status = 'settled' and f.write_off_id is null and f.settled_book_date is not null
   group by f.tenant_id;
  if v_tenant is null or coalesce(v_amount, 0) <= 0 then
    return null;
  end if;
  return app.fn_gl_post_system(v_tenant, v_date, 'Library fines received', 'library_fine', p_settlement_id,
    jsonb_build_array(jsonb_build_object('code', '1000', 'debit', v_amount),
                      jsonb_build_object('code', '4900', 'credit', v_amount, 'memo', 'Library fines')));
end;
$$;
revoke execute on function app.fn_gl_post_library_fines(uuid) from public, anon, authenticated;

create or replace function public.settle_library_fines(p_borrower_id uuid, p_loan_id uuid default null, p_receipt_id uuid default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_amount     bigint;
  v_settlement uuid := gen_random_uuid();
  v_now        timestamptz := clock_timestamp();
begin
  if app.auth_role() not in ('accountant', 'principal', 'owner', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  with s as (
    update public.library_fine f
       set status = 'settled', settled_by = (select auth.uid()), settled_at = v_now, settled_receipt_id = p_receipt_id,
           settlement_id = v_settlement,
           counter_session_id = (select cs.id from public.cash_counter_session cs
                                  where cs.opened_by = (select auth.uid()) and cs.campus_id = f.campus_id and cs.status = 'open'
                                  limit 1)
     where f.tenant_id = app.auth_tenant_id() and f.borrower_id = p_borrower_id and f.status = 'outstanding'
       and (p_loan_id is null or f.loan_id = p_loan_id) and app.fn_library_campus_ok(f.campus_id)
     returning f.amount
  )
  select coalesce(sum(amount), 0) into v_amount from s;
  if v_amount > 0 then
    perform app.fn_gl_post_library_fines(v_settlement);
  end if;
  return v_amount;
end;
$$;
revoke execute on function public.settle_library_fines(uuid, uuid, uuid) from public, anon;
grant execute on function public.settle_library_fines(uuid, uuid, uuid) to authenticated, service_role;

-- What a shift should hold: fee receipts, admission fees, and now the library fines its cashier took.
create or replace function public.counter_session_totals(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_session public.cash_counter_session%rowtype;
  v_fee_count int;
  v_fee_cash bigint;
  v_adm_count int;
  v_adm_cash bigint;
  v_lib_count int;
  v_lib_cash bigint;
begin
  select * into v_session from public.cash_counter_session where id = p_session_id;
  if not found or (app.auth_tenant_id() is not null and (v_session.tenant_id <> app.auth_tenant_id() or not app.fn_counter_staff())) then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select count(fr.id), coalesce(sum(fp.amount_paisa), 0) into v_fee_count, v_fee_cash
    from public.fee_receipt fr join public.fee_payment fp on fp.id = fr.payment_id
   where fr.counter_session_id = p_session_id and fp.mode = 'cash'
     and (fp.reversed_at is null or (v_session.closed_at is not null and fp.reversed_at > v_session.closed_at));
  select count(*), coalesce(sum(amount_paisa), 0) into v_adm_count, v_adm_cash
    from public.admission_fee_payment
   where counter_session_id = p_session_id and mode = 'cash';
  select count(distinct settlement_id), coalesce(sum(amount), 0) into v_lib_count, v_lib_cash
    from public.library_fine
   where counter_session_id = p_session_id and status = 'settled' and write_off_id is null;

  return jsonb_build_object(
    'receipt_count', v_fee_count + v_adm_count + v_lib_count,
    'cash_total_paisa', v_fee_cash + v_adm_cash + v_lib_cash,
    'admission_cash_paisa', v_adm_cash,
    'library_fine_cash_paisa', v_lib_cash
  );
end;
$function$;
revoke execute on function public.counter_session_totals(uuid) from public, anon;
grant execute on function public.counter_session_totals(uuid) to authenticated;

-- "Post past records" also posts library fine settlements. (Otherwise unchanged.)
CREATE OR REPLACE FUNCTION public.post_ledger_backfill()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_before int;
  v_after  int;
  r record;
begin
  perform app.fn_assert_accountant();
  select count(*) into v_before from public.journal_entry where tenant_id = v_tenant and source_kind is not null;
  for r in select id from public.fee_payment where tenant_id = v_tenant order by value_date, received_at loop
    perform app.fn_gl_post_fee_payment(r.id);
  end loop;
  for r in select id from public.expense_voucher where tenant_id = v_tenant and status = 'paid' order by paid_at loop
    perform app.fn_gl_post_expense_voucher(r.id);
  end loop;
  for r in select id from public.payroll_run where tenant_id = v_tenant and status in ('locked', 'paid') order by period_month loop
    perform app.fn_gl_post_payroll(r.id);
  end loop;
  for r in select id from public.inv_sale where tenant_id = v_tenant order by sold_at loop
    perform app.fn_gl_post_inv_sale(r.id);
  end loop;
  for r in select id from public.petty_cash_txn where tenant_id = v_tenant order by created_at loop
    perform app.fn_gl_post_petty_cash(r.id);
  end loop;
  for r in select id from public.staff_loan where tenant_id = v_tenant order by disbursed_at, created_at loop
    perform app.fn_gl_post_staff_loan(r.id);
  end loop;
  for r in select x.id from public.staff_loan_recovery x join public.staff_loan l on l.id = x.loan_id
            where l.tenant_id = v_tenant and x.payroll_run_id is null order by x.recovered_at loop
    perform app.fn_gl_post_staff_loan_recovery(r.id);
  end loop;
  for r in select id from public.asset where tenant_id = v_tenant order by purchased_on, created_at loop
    perform app.fn_gl_post_asset_purchase(r.id);
  end loop;
  for r in select id from public.asset_maintenance where tenant_id = v_tenant and is_capitalised order by reported_on, created_at loop
    perform app.fn_gl_post_asset_improvement(r.id);
  end loop;
  for r in select id from public.asset_depreciation_entry where tenant_id = v_tenant order by period, posted_at loop
    perform app.fn_gl_post_asset_depreciation(r.id);
  end loop;
  for r in select id from public.asset_disposal where tenant_id = v_tenant order by disposed_on loop
    perform app.fn_gl_post_asset_disposal(r.id);
  end loop;
  for r in select id from public.admission_fee_payment where tenant_id = v_tenant and status = 'reconciled' order by recorded_at loop
    perform app.fn_gl_post_admission_fee(r.id);
  end loop;
  for r in select f.settlement_id as id from public.library_fine f
            where f.tenant_id = v_tenant and f.status = 'settled' and f.write_off_id is null
              and f.settlement_id is not null and f.settled_book_date is not null
            group by f.settlement_id order by min(f.settled_book_date) loop
    perform app.fn_gl_post_library_fines(r.id);
  end loop;
  select count(*) into v_after from public.journal_entry where tenant_id = v_tenant and source_kind is not null;
  return v_after - v_before;
end;
$function$;
revoke execute on function public.post_ledger_backfill() from public, anon;
grant execute on function public.post_ledger_backfill() to authenticated;

-- ══ The accounts against the records they are posted from (FIN-11) ═══════════════════════════

-- A payment that was taken back before it ever reached the accounts (the school opened its
-- accounts later, or an account was switched off that day) must not be posted afterwards:
-- "post past records" used to post it as money received, with nothing to take it back. A payment
-- that did reach the accounts is unaffected: taking it back reverses its entry line for line.
create or replace function app.fn_gl_post_fee_payment(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  p       public.fee_payment%rowtype;
  v_lines jsonb;
  v_alloc bigint;
begin
  select * into p from public.fee_payment where id = p_id;
  if not found or p.mode = 'adjustment' or p.reversed_at is not null then
    return null;
  end if;
  select coalesce(sum(amount_paisa), 0) into v_alloc from public.fee_payment_allocation where payment_id = p_id;
  select jsonb_build_array(jsonb_build_object('code', case p.mode when 'cash' then '1000' else '1010' end, 'debit', p.amount_paisa))
         || coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'credit', x.amount, 'memo', x.name)), '[]'::jsonb)
         || jsonb_build_array(jsonb_build_object('code', '2200', 'credit', greatest(p.amount_paisa - v_alloc, 0), 'memo', 'Paid in advance'))
    into v_lines
    from (select case when h.is_refundable then '2300' else app.fn_gl_code(p.tenant_id, h.gl_code, '4000') end as code,
                 string_agg(distinct h.name_en, ', ') as name, sum(fa.amount_paisa) as amount
            from public.fee_payment_allocation fa
            join public.fee_head h on h.id = fa.fee_head_id
           where fa.payment_id = p_id
           group by 1) x;
  return app.fn_gl_post_system(p.tenant_id, p.value_date,
    'Fee received' || coalesce(' · ' || p.reference_no, ''), 'fee_payment', p.id, v_lines);
end;
$$;
revoke execute on function app.fn_gl_post_fee_payment(uuid) from public, anon, authenticated;

-- One row per kind of record: how many there are up to a date, and how many of them have no
-- entry in the accounts. Kinds follow the posting functions (app.fn_gl_post_*), with the same
-- exclusions: an "adjustment" is not money, a pending loan is not paid out, payroll recovers
-- loans inside the payroll entry. The last row counts payments that were taken back while their
-- entry in the accounts was not.
create or replace function public.ledger_reconciliation(p_through date default null)
returns table (source text, items integer, amount_paisa bigint, missing integer, missing_paisa bigint, oldest_missing date)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tenant  uuid := app.auth_tenant_id();
  v_through date := coalesce(p_through, app.fn_karachi_today());
begin
  if v_tenant is null or not app.fn_ledger_reader() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- A school that does not keep its accounts here has nothing to compare.
  if not exists (select 1 from public.gl_account where tenant_id = v_tenant) then
    return;
  end if;

  return query
  with src as (
    select 'fee_payment'::text as kind, 'fee_payment'::text as posted_as, p.id, p.value_date as on_date, p.amount_paisa as amount
      from public.fee_payment p
     where p.tenant_id = v_tenant and p.mode <> 'adjustment' and p.reversed_at is null
    union all
    select 'admission_fee', 'admission_fee', a.id, (a.recorded_at at time zone 'Asia/Karachi')::date, a.amount_paisa
      from public.admission_fee_payment a
     where a.tenant_id = v_tenant and a.status = 'reconciled' and a.mode <> 'adjustment'
    union all
    select 'library_fine', 'library_fine', f.settlement_id, min(f.settled_book_date), sum(f.amount)::bigint
      from public.library_fine f
     where f.tenant_id = v_tenant and f.status = 'settled' and f.write_off_id is null
       and f.settlement_id is not null and f.settled_book_date is not null
     group by f.settlement_id
    union all
    select 'shop_sale', 'inv_sale', s.id, (s.sold_at at time zone 'Asia/Karachi')::date, s.total
      from public.inv_sale s
     where s.tenant_id = v_tenant and s.settlement = 'cash' and s.total > 0
    union all
    select 'expense_voucher', 'expense_voucher', v.id, (v.paid_at at time zone 'Asia/Karachi')::date, v.amount_paisa
      from public.expense_voucher v
     where v.tenant_id = v_tenant and v.status = 'paid'
    union all
    select 'petty_cash', 'petty_cash', t.id, (t.created_at at time zone 'Asia/Karachi')::date, t.amount_paisa
      from public.petty_cash_txn t
     where t.tenant_id = v_tenant
    union all
    select 'payroll', 'payroll_accrual', r.id, (coalesce(r.locked_at, now()) at time zone 'Asia/Karachi')::date, r.total_net_paisa
      from public.payroll_run r
     where r.tenant_id = v_tenant and r.status in ('locked', 'paid') and r.total_gross_paisa > 0
    union all
    select 'payroll_payment', 'payroll_payment', r.id, coalesce(r.paid_on, app.fn_karachi_today()), r.total_net_paisa
      from public.payroll_run r
     where r.tenant_id = v_tenant and r.status = 'paid' and r.total_net_paisa > 0
    union all
    select 'staff_loan', 'staff_loan', l.id, l.disbursed_at, l.principal_paisa
      from public.staff_loan l
     where l.tenant_id = v_tenant and l.loan_type <> 'security_deposit' and l.status not in ('pending', 'rejected')
    union all
    select 'loan_repayment', 'staff_loan_recovery', x.id, (x.recovered_at at time zone 'Asia/Karachi')::date, x.amount_paisa
      from public.staff_loan_recovery x
      join public.staff_loan l on l.id = x.loan_id
     where l.tenant_id = v_tenant and x.payroll_run_id is null
  )
  select s.kind,
         count(*)::integer,
         coalesce(sum(s.amount), 0)::bigint,
         (count(*) filter (where e.id is null))::integer,
         coalesce(sum(s.amount) filter (where e.id is null), 0)::bigint,
         min(s.on_date) filter (where e.id is null)
    from src s
    left join public.journal_entry e on e.tenant_id = v_tenant and e.source_kind = s.posted_as and e.source_id = s.id
   where s.on_date <= v_through
   group by s.kind;

  return query
  select 'fee_payment_reversal'::text,
         count(*)::integer,
         coalesce(sum(p.amount_paisa), 0)::bigint,
         (count(*) filter (where e.reversed_by is null))::integer,
         coalesce(sum(p.amount_paisa) filter (where e.reversed_by is null), 0)::bigint,
         min((p.reversed_at at time zone 'Asia/Karachi')::date) filter (where e.reversed_by is null)
    from public.fee_payment p
    join public.journal_entry e on e.tenant_id = v_tenant and e.source_kind = 'fee_payment' and e.source_id = p.id
   where p.tenant_id = v_tenant and p.reversed_at is not null
     and (p.reversed_at at time zone 'Asia/Karachi')::date <= v_through
  having count(*) > 0;
end;
$$;
comment on function public.ledger_reconciliation(date) is
  'Audit FIN-11. Per kind of record up to a date: how many there are and how many have no entry in the accounts. Read-only.';
revoke execute on function public.ledger_reconciliation(date) from public, anon;
grant execute on function public.ledger_reconciliation(date) to authenticated, service_role;

-- The year is closed by the owner. What can be posted is posted first; if records are still
-- missing from the accounts, the close is refused unless the owner accepts closing without them.
drop function if exists public.close_financial_year(date);
create or replace function public.close_financial_year(p_year_end date, p_accept_unposted boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant        uuid := app.auth_tenant_id();
  v_locked        date;
  v_retained      uuid;
  v_id            uuid;
  v_net           bigint;
  v_missing       integer;
  v_missing_paisa bigint;
begin
  if v_tenant is null or app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'the owner closes the financial year';
  end if;
  if p_year_end is null or p_year_end >= app.fn_karachi_today() then
    raise exception 'DATE_INVALID' using errcode = '22023', hint = 'Close a year only after it has ended.';
  end if;
  select locked_through into v_locked from public.gl_setting where tenant_id = v_tenant for update;
  if v_locked is not null and p_year_end <= v_locked then
    raise exception 'PERIOD_LOCKED' using errcode = '22023', detail = format('locked through %s', v_locked);
  end if;
  select id into v_retained from public.gl_account where tenant_id = v_tenant and code = '3100' and is_active;
  if v_retained is null then
    raise exception 'ACCOUNT_NOT_FOUND' using errcode = 'P0002', hint = 'The surplus closes to Retained earnings (3100).';
  end if;

  perform public.post_ledger_backfill();
  select coalesce(sum(r.missing), 0)::integer, coalesce(sum(r.missing_paisa), 0)::bigint into v_missing, v_missing_paisa
    from public.ledger_reconciliation(p_year_end) r;
  if v_missing > 0 and not coalesce(p_accept_unposted, false) then
    raise exception 'UNPOSTED_ITEMS' using errcode = '55000',
      detail = format('%s records worth %s paisa are not in the accounts', v_missing, v_missing_paisa);
  end if;

  drop table if exists pg_temp._close;
  create temp table _close on commit drop as
    select l.account_id, sum(l.debit - l.credit)::bigint as dr
      from public.journal_line l
      join public.journal_entry e on e.id = l.entry_id and e.entry_date <= p_year_end
      join public.gl_account a on a.id = l.account_id and a.type in ('income', 'expense')
     where l.tenant_id = v_tenant
     group by l.account_id
    having sum(l.debit - l.credit) <> 0;

  if exists (select 1 from _close) then
    select sum(dr) into v_net from _close;
    insert into public.journal_entry (tenant_id, entry_no, entry_date, narration, source_kind, source_id)
    values (v_tenant, app.fn_next_journal_no(v_tenant, p_year_end), p_year_end,
            'Year-end close to retained earnings, year ending ' || to_char(p_year_end, 'DD Mon YYYY')
              || case when v_missing > 0 then format(' (closed with %s records not in the accounts)', v_missing) else '' end,
            'year_close', gen_random_uuid())
    returning id into v_id;
    insert into public.journal_line (tenant_id, entry_id, account_id, debit, credit)
    select v_tenant, v_id, account_id, greatest(-dr, 0), greatest(dr, 0) from _close;
    -- dr is expenses less income: a surplus (negative) credits retained earnings.
    insert into public.journal_line (tenant_id, entry_id, account_id, debit, credit)
    select v_tenant, v_id, v_retained, greatest(v_net, 0), greatest(-v_net, 0) where v_net <> 0;
  end if;

  insert into public.gl_setting (tenant_id, locked_through) values (v_tenant, p_year_end)
  on conflict (tenant_id) do update set locked_through = excluded.locked_through, updated_at = now();
  return v_id;
end;
$$;
revoke execute on function public.close_financial_year(date, boolean) from public, anon;
grant execute on function public.close_financial_year(date, boolean) to authenticated, service_role;

-- ══ Stock: a moving average cost, and cost at the time of sale (HR-19) ═══════════════════════

alter table public.inv_item add column avg_cost_paisa bigint;
comment on column public.inv_item.avg_cost_paisa is
  'Moving average purchase cost per unit, in paisa. Updated at every purchase receipt; null until the item is first bought with a cost.';

-- Where each item stands today: the average of its purchases so far (transfers between stores
-- are the same goods and do not count).
update public.inv_item i
   set avg_cost_paisa = x.cost
  from (select m.item_id, round(sum(m.qty * m.unit_cost) / nullif(sum(m.qty), 0))::bigint as cost
          from public.inv_stock_movement m
         where m.movement_type = 'receipt' and m.unit_cost is not null and m.qty > 0
           and m.ref_table is distinct from 'stock_transfer'
         group by m.item_id) x
 where x.item_id = i.id and x.cost is not null;

-- Every movement passes here before it is written.
--   * A purchase receipt with a cost moves the item's average: what is on hand at the old average
--     plus what arrives at its own cost, over the two quantities together.
--   * Any other movement that names no cost is stamped with the average at that moment, so a sale
--     keeps what the goods cost on the day they were sold.
create or replace function app.tg_inv_movement_cost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_avg     bigint;
  v_on_hand numeric;
begin
  select avg_cost_paisa into v_avg from public.inv_item where id = new.item_id for update;
  if new.movement_type = 'receipt' and new.unit_cost is not null and new.ref_table is distinct from 'stock_transfer' then
    select greatest(coalesce(sum(qty), 0), 0) into v_on_hand from public.inv_stock_movement where item_id = new.item_id;
    v_avg := case
               when v_avg is null or v_on_hand = 0 then new.unit_cost
               else round((v_on_hand * v_avg + new.qty * new.unit_cost) / (v_on_hand + new.qty))::bigint
             end;
    update public.inv_item set avg_cost_paisa = v_avg where id = new.item_id;
  elsif new.unit_cost is null then
    new.unit_cost := v_avg;
  end if;
  return new;
end;
$$;
revoke execute on function app.tg_inv_movement_cost() from public, anon, authenticated;

drop trigger if exists trg_inv_movement_cost on public.inv_stock_movement;
create trigger trg_inv_movement_cost before insert on public.inv_stock_movement
  for each row execute function app.tg_inv_movement_cost();

-- The cost of an item now: its moving average. (For an item never bought with a cost: 0.)
create or replace function app.fn_item_average_cost(p_item_id uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce((select avg_cost_paisa from public.inv_item where id = p_item_id), 0);
$$;
revoke execute on function app.fn_item_average_cost(uuid) from public, anon, authenticated;

-- Per item between two dates: quantity sold net of returns, revenue, what those goods cost at
-- the time they were sold, and profit. A sale made before costs were stamped falls back to the
-- item's present average.
create or replace function public.inventory_profit(p_from date, p_to date)
returns table (item_id uuid, item_code text, name text, qty_sold numeric, revenue_paisa bigint, cost_paisa bigint, profit_paisa bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('owner', 'super_admin', 'principal', 'vice_principal', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return query
    with docs as (
      select s.id, s.doc_type
        from public.inv_sale s
       where s.tenant_id = app.auth_tenant_id()
         and (s.sold_at at time zone 'Asia/Karachi')::date between p_from and p_to
         and (app.auth_role() in ('super_admin', 'owner') or s.campus_id = any (app.auth_campus_ids()))
    ),
    sold as (
      select l.item_id,
             sum(case when d.doc_type = 'sale' then l.qty else -l.qty end) as qty,
             sum(case when d.doc_type = 'sale' then l.amount else -l.amount end) as revenue
        from public.inv_sale_line l
        join docs d on d.id = l.sale_id
       group by l.item_id
    ),
    cost as (
      -- A sale's movement is negative (goods out), a return's is positive (goods back).
      select m.item_id, sum(-m.qty * coalesce(m.unit_cost, i.avg_cost_paisa, 0)) as cost
        from public.inv_stock_movement m
        join docs d on d.id = m.ref_id
        join public.inv_item i on i.id = m.item_id
       where m.ref_table = 'inv_sale'
       group by m.item_id
    )
    -- A sale with no stock movement behind it (entered before the stock ledger was kept) is
    -- costed at the item's present average.
    select i.id, i.item_code, i.name, x.qty, x.revenue::bigint,
           round(coalesce(c.cost, x.qty * i.avg_cost_paisa, 0))::bigint,
           (x.revenue - round(coalesce(c.cost, x.qty * i.avg_cost_paisa, 0)))::bigint
      from sold x
      join public.inv_item i on i.id = x.item_id
      left join cost c on c.item_id = x.item_id
     order by x.revenue desc;
end;
$$;
revoke execute on function public.inventory_profit(date, date) from public, anon;
grant execute on function public.inventory_profit(date, date) to authenticated;
