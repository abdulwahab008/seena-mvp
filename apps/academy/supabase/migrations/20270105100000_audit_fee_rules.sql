-- Audit step 1.13: fee correctness.
--
-- What was wrong (ids are from ACADEMY_AUDIT.md):
--  FIN-04  A challan's net_paisa includes the arrears that were owed on the day it was printed.
--          The counter, the online payment and several reports used that frozen figure as "what
--          is owed now": three unpaid months of Rs 5,000 asked for 5,000 + 10,000 + 15,000, and a
--          challan went on asking for arrears that had since been paid.
--  FIN-05 / DB-10  Challan numbers restarted at 1 for every campus and every session, so two
--          challans of one school could carry the same number.
--  FIN-08  Late fees were shown to parents but never charged: the job that posts them was not
--          scheduled, and what it posted could not be paid (no challan line to pay against).
--  FIN-09  Reversing a payment only added a ledger entry. The challan stayed paid, the receipt
--          stayed valid and the accounts were not reversed.
--  FIN-13  Challans could be generated only for a whole campus.
--
-- net_paisa keeps its meaning (what was printed: own charges plus arrears on that day). Nothing
-- here rewrites history; the functions below work out what is owed today.
--
-- A reversed payment follows the rule the daily collection report and the cash book already keep
-- (FR-K29): the day the money was taken is not rewritten, and the reversal counts against the day
-- it was made. v_daily_collection and finalise_cash_book_day() are therefore not changed.

-- ── 1. late fees: a cut-over date, and a fee that does not compound (FIN-08) ──────────────────
-- Rules that exist when this migration runs only charge challans due from today on, so switching
-- the nightly job on does not post months of late fees in one night. A rule made later has no
-- such date. To charge older challans too, set the date to null on the rule.
alter table public.late_fee_rule add column if not exists applies_to_due_from date;
comment on column public.late_fee_rule.applies_to_due_from is
  'Challans due before this date are not charged a late fee under this rule. Null: no limit.';
update public.late_fee_rule set applies_to_due_from = app.fn_karachi_today() where applies_to_due_from is null;

-- ── 2. reversed payments and cancelled receipts (FIN-09) ──────────────────────────────────────
alter table public.fee_payment
  add column if not exists reversed_at timestamptz,
  add column if not exists reversed_by uuid references public.app_user(user_id),
  add column if not exists reversal_reason text,
  add column if not exists reversed_allocations jsonb;
comment on column public.fee_payment.reversed_at is
  'Set by reverse_payment(): the money was not received after all (a bounced cheque, a wrong entry). The row stays on the day it was taken; the reversal counts against the day it was made, as in the cash book.';
comment on column public.fee_payment.reversed_allocations is
  'What the payment had settled before it was reversed: challan, fee head and amount.';
alter table public.fee_receipt add column if not exists voided_at timestamptz;
comment on column public.fee_receipt.voided_at is 'Set when the payment behind the receipt is reversed. A cancelled receipt is not printed again.';
create index if not exists idx_fee_payment_reversed on public.fee_payment (tenant_id, reversed_at) where reversed_at is not null;

-- ── 3. challan numbers that are unique in a school (FIN-05 / DB-10) ───────────────────────────
-- Every campus-and-session counter gets a series number inside its school. A challan number is
-- now four digits of series, seven digits of running number and the check digit: still twelve
-- digits. A school's first counter is series 0, so its numbers look exactly as before.
create table if not exists public.challan_series (
  tenant_id  uuid not null references public.tenant(id) on delete cascade,
  campus_id  uuid not null references public.campus(id) on delete cascade,
  session_id uuid not null references public.academic_session(id) on delete cascade,
  series_no  integer not null check (series_no between 0 and 9999),
  created_at timestamptz not null default clock_timestamp(),
  primary key (tenant_id, campus_id, session_id),
  unique (tenant_id, series_no)
);
alter table public.challan_series enable row level security;
revoke all on public.challan_series from public, anon, authenticated;
-- no staff or portal role reads it; the policy states the portal rule every table follows
drop policy if exists portal_roles_blocked on public.challan_series;
create policy portal_roles_blocked on public.challan_series as restrictive for all to authenticated
  using ((select app.auth_role()) <> all (array['parent', 'student']))
  with check ((select app.auth_role()) <> all (array['parent', 'student']));
grant select, insert on public.challan_series to service_role;
comment on table public.challan_series is
  'One series number per campus and session inside a school. Written only by next_challan_no().';

-- Counters that already exist. A school with one counter keeps series 0 and its numbers go on
-- unchanged. A school with several counters has already issued overlapping numbers, so every one
-- of them moves to a series of its own (1, 2, ...): nothing issued from now on can repeat an old
-- number.
insert into public.challan_series (tenant_id, campus_id, session_id, series_no)
select cc.tenant_id, cc.campus_id, cc.session_id,
       case when count(*) over (partition by cc.tenant_id) = 1 then 0
            else row_number() over (partition by cc.tenant_id order by cc.campus_id, cc.session_id) end
  from public.challan_counter cc
on conflict do nothing;

create or replace function public.next_challan_no(p_tenant_id uuid, p_campus_id uuid, p_session_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    public.challan_counter%rowtype;
  v_next   bigint;
  v_series integer;
  v_base   text;
begin
  insert into public.challan_counter (tenant_id, campus_id, session_id, last_no)
  values (p_tenant_id, p_campus_id, p_session_id, 0)
  on conflict (tenant_id, campus_id, session_id) do nothing;

  select * into v_row from public.challan_counter
   where tenant_id = p_tenant_id and campus_id = p_campus_id and session_id = p_session_id
   for update;

  v_next := v_row.last_no + 1;
  update public.challan_counter set last_no = v_next
   where tenant_id = p_tenant_id and campus_id = p_campus_id and session_id = p_session_id;

  select s.series_no into v_series from public.challan_series s
   where s.tenant_id = p_tenant_id and s.campus_id = p_campus_id and s.session_id = p_session_id;
  if v_series is null then
    -- one new series at a time per school
    perform pg_advisory_xact_lock(hashtextextended('challan-series:' || p_tenant_id::text, 0));
    select s.series_no into v_series from public.challan_series s
     where s.tenant_id = p_tenant_id and s.campus_id = p_campus_id and s.session_id = p_session_id;
    if v_series is null then
      select coalesce(max(s.series_no) + 1, 0) into v_series from public.challan_series s where s.tenant_id = p_tenant_id;
      insert into public.challan_series (tenant_id, campus_id, session_id, series_no)
      values (p_tenant_id, p_campus_id, p_session_id, v_series);
    end if;
  end if;

  if v_series > 9999 or v_next > 9999999 then
    raise exception 'CHALLAN_NUMBERS_EXHAUSTED' using errcode = '54000',
      detail = format('series %s, number %s', v_series, v_next);
  end if;

  v_base := lpad(v_series::text, 4, '0') || lpad(v_next::text, 7, '0');
  return v_base || public.challan_check_digit(v_base)::text;
end;
$$;
revoke all on function public.next_challan_no(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.next_challan_no(uuid, uuid, uuid) to service_role;

-- Numbers that were issued twice before today cannot be made unique without reprinting paper the
-- families already hold. They are marked, and every other number is unique from now on.
alter table public.fee_challan add column if not exists number_is_shared boolean not null default false;
comment on column public.fee_challan.number_is_shared is
  'True for the few challans whose number was also given to another challan of the same school before numbers were made unique.';
update public.fee_challan c set number_is_shared = true
 where not c.number_is_shared
   and exists (select 1 from public.fee_challan o
                where o.tenant_id = c.tenant_id and o.challan_no = c.challan_no and o.id <> c.id);
create unique index if not exists fee_challan_no_uq on public.fee_challan (tenant_id, challan_no) where not number_is_shared;

-- ── 4. what is owed now (FIN-04) ──────────────────────────────────────────────────────────────
-- The functions ending in _raw do no permission check. They are for the security-definer
-- functions of this file, which check the caller first; nobody else may run them.

-- What this challan itself still asks for: its own lines (charges and posted late fee) less what
-- has been paid against it. The arrears printed on it belong to other challans.
create or replace function app.fn_challan_own_due_raw(p_challan_id uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select greatest(c.net_paisa - c.arrears_paisa
                  - coalesce((select sum(a.amount_paisa) from public.fee_payment_allocation a where a.challan_id = c.id), 0), 0)::bigint
    from public.fee_challan c
   where c.id = p_challan_id and c.status <> 'cancelled' and c.deleted_at is null;
$$;

-- Late fee that is owed on a challan today and not yet on the ledger (the nightly job has not run
-- yet, or is switched off).
create or replace function app.fn_late_fee_unposted_raw(p_challan_id uuid, p_as_of date)
returns bigint
language sql
stable
set search_path = ''
as $$
  select case when c.status in ('unpaid', 'part_paid') and c.deleted_at is null
              then greatest(app.fn_compute_late_fee(c, p_as_of)
                            - coalesce((select sum(l.amount_paisa) from public.fee_ledger l
                                         where l.challan_id = c.id and l.entry_type = 'late_fee'), 0), 0)
              else 0 end::bigint
    from public.fee_challan c
   where c.id = p_challan_id;
$$;

-- What a family has to pay to clear a challan today:
--   everything the student owes on the ledger (this enrolment and the ones it was promoted from),
--   less the challans issued after this one, plus late fee not yet posted.
-- own_due is this challan's part, arrears_due is what is still unpaid from before it.
create or replace function app.fn_challan_due_now_raw(p_challan_id uuid, p_as_of date default null)
returns table (own_due_paisa bigint, late_unposted_paisa bigint, arrears_due_paisa bigint, due_now_paisa bigint)
language plpgsql
stable
set search_path = ''
as $$
declare
  c            public.fee_challan%rowtype;
  v_as_of      date := coalesce(p_as_of, app.fn_karachi_today());
  v_owed       bigint;
  v_later      bigint;
  v_late_all   bigint;
begin
  select * into c from public.fee_challan where id = p_challan_id;
  if not found or c.status = 'cancelled' or c.deleted_at is not null then
    return;
  end if;

  own_due_paisa := app.fn_challan_own_due_raw(c.id);
  late_unposted_paisa := app.fn_late_fee_unposted_raw(c.id, v_as_of);

  -- the ledger of this enrolment and of every enrolment it was promoted from, as one account
  with recursive chain as (
    select e.id, e.previous_enrolment_id from public.enrolment e where e.id = c.enrolment_id
    union all
    select e.id, e.previous_enrolment_id
      from public.enrolment e join chain ch on e.id = ch.previous_enrolment_id
     where e.deleted_at is null
  )
  select coalesce(sum(app.fn_enrolment_ledger_balance(ch.id)), 0) into v_owed from chain ch;

  select coalesce(sum(app.fn_challan_own_due_raw(o.id)), 0) into v_later
    from public.fee_challan o
   where o.enrolment_id = c.enrolment_id and o.id <> c.id
     and o.status <> 'cancelled' and o.deleted_at is null
     and o.billing_period > c.billing_period;

  select coalesce(sum(app.fn_late_fee_unposted_raw(o.id, v_as_of)), 0) into v_late_all
    from public.fee_challan o
   where o.enrolment_id = c.enrolment_id
     and o.status in ('unpaid', 'part_paid') and o.deleted_at is null
     and o.billing_period <= c.billing_period;

  due_now_paisa := greatest(v_owed - v_later, 0) + v_late_all;
  arrears_due_paisa := greatest(due_now_paisa - own_due_paisa - late_unposted_paisa, 0);
  return next;
end;
$$;

-- ── 5. late fees that can be paid (FIN-08) ────────────────────────────────────────────────────
create or replace function app.fn_late_fee_head(p_tenant_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select id into v_id from public.fee_head where tenant_id = p_tenant_id and upper(code) = 'LATE_FEE';
  if v_id is null then
    insert into public.fee_head (tenant_id, code, name_en, name_ur, default_frequency)
    values (p_tenant_id, 'LATE_FEE', 'Late Fee', 'لیٹ فیس', 'one_time')
    on conflict do nothing;
    select id into v_id from public.fee_head where tenant_id = p_tenant_id and upper(code) = 'LATE_FEE';
  end if;
  return v_id;
end;
$$;

-- A challan's status follows what has been paid against its lines.
create or replace function app.fn_refresh_challan_status(p_challan_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_net   bigint;
  v_alloc bigint;
begin
  select coalesce(sum(net_paisa), 0) into v_net
    from public.fee_challan_line where challan_id = p_challan_id and line_type in ('charge', 'late_fee');
  select coalesce(sum(amount_paisa), 0) into v_alloc from public.fee_payment_allocation where challan_id = p_challan_id;
  update public.fee_challan c
     set status = (case when v_alloc > 0 and v_alloc >= v_net then 'paid'
                        when v_alloc > 0 then 'part_paid'
                        else 'unpaid' end)::public.fee_challan_status
   where c.id = p_challan_id and c.status <> 'cancelled'
     and c.status is distinct from (case when v_alloc > 0 and v_alloc >= v_net then 'paid'
                                         when v_alloc > 0 then 'part_paid'
                                         else 'unpaid' end)::public.fee_challan_status;
end;
$$;

-- The late fee on the ledger for a challan (less any the owner reversed) is kept as one line on
-- the challan, so a payment can settle it and the challan is not "paid" while it is owed.
create or replace function app.fn_sync_late_fee_line(p_challan_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_want   bigint;
  v_have   bigint;
begin
  select tenant_id into v_tenant from public.fee_challan where id = p_challan_id for update;
  if not found then
    return;
  end if;
  select coalesce(sum(l.amount_paisa - coalesce((select sum(r.amount_paisa) from public.fee_ledger r where r.reversal_of_id = l.id), 0)), 0)
    into v_want
    from public.fee_ledger l
   where l.challan_id = p_challan_id and l.entry_type = 'late_fee' and l.direction = 'debit';
  v_want := greatest(v_want, 0);
  select coalesce(sum(net_paisa), 0) into v_have
    from public.fee_challan_line where challan_id = p_challan_id and line_type = 'late_fee';
  if v_want = v_have then
    return;
  end if;

  delete from public.fee_challan_line where challan_id = p_challan_id and line_type = 'late_fee';
  if v_want > 0 then
    insert into public.fee_challan_line (challan_id, fee_head_id, amount_paisa, concession_paisa, net_paisa, line_type)
    values (p_challan_id, app.fn_late_fee_head(v_tenant), v_want, 0, v_want, 'late_fee');
  end if;
  update public.fee_challan
     set gross_paisa = gross_paisa + (v_want - v_have),
         net_paisa = net_paisa + (v_want - v_have)
   where id = p_challan_id;
  perform app.fn_refresh_challan_status(p_challan_id);
end;
$$;

-- Posts what a challan owes in late fee up to a date and has not been charged yet. Safe to call
-- any number of times: one ledger row per challan per day at most.
create or replace function app.fn_post_late_fee(p_challan_id uuid, p_as_of date, p_run_id uuid default null)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  c        public.fee_challan%rowtype;
  v_owed   bigint;
  v_posted bigint;
  v_delta  bigint;
  v_row    uuid;
begin
  select * into c from public.fee_challan where id = p_challan_id for update;
  if not found or c.deleted_at is not null or c.status not in ('unpaid', 'part_paid') then
    return 0;
  end if;
  v_owed := app.fn_compute_late_fee(c, p_as_of);
  select coalesce(sum(amount_paisa), 0) into v_posted
    from public.fee_ledger where challan_id = c.id and entry_type = 'late_fee';
  v_delta := v_owed - v_posted;
  if v_delta > 0 then
    insert into public.fee_ledger (
      tenant_id, campus_id, enrolment_id, session_id, challan_id, entry_type, amount_paisa, direction,
      value_date, source_type, source_id
    ) values (
      c.tenant_id, c.campus_id, c.enrolment_id, c.session_id, c.id,
      'late_fee', v_delta, 'debit', p_as_of, 'apply_late_fees', p_run_id
    )
    on conflict (challan_id, entry_type, value_date) where entry_type = 'late_fee' do nothing
    returning id into v_row;
  end if;
  perform app.fn_sync_late_fee_line(c.id);
  return case when v_row is null then 0 else v_delta end;
end;
$$;

-- Every open challan of one student, just before money is taken: the amount asked for and the
-- amount that can be settled are then the same.
create or replace function app.fn_post_late_fees(p_enrolment_id uuid, p_as_of date)
returns void
language plpgsql
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select id from public.fee_challan
     where enrolment_id = p_enrolment_id and status in ('unpaid', 'part_paid') and deleted_at is null
     order by billing_period
  loop
    perform app.fn_post_late_fee(r.id, p_as_of, null);
  end loop;
end;
$$;

create or replace function public.apply_late_fees(p_run_date date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run_id       uuid;
  v_started      timestamptz := clock_timestamp();
  v_rows_written int;
  r              record;
begin
  insert into public.fee_job_run (job_name, run_date, status)
  values ('fees_apply_late_fee', p_run_date, 'running')
  returning id into v_run_id;

  for r in
    select id from public.fee_challan where status in ('unpaid', 'part_paid') and deleted_at is null
  loop
    perform app.fn_post_late_fee(r.id, p_run_date, v_run_id);
  end loop;

  select count(*)::int into v_rows_written
    from public.fee_ledger
   where entry_type = 'late_fee' and source_type = 'apply_late_fees' and source_id = v_run_id;

  update public.fee_job_run
     set status = 'completed', completed_at = clock_timestamp(),
         duration_ms = extract(milliseconds from clock_timestamp() - v_started)::int,
         rows_written = v_rows_written
   where id = v_run_id;

  return jsonb_build_object('run_id', v_run_id, 'run_date', p_run_date, 'rows_written', v_rows_written);
end;
$$;
revoke all on function public.apply_late_fees(date) from public, anon, authenticated;
grant execute on function public.apply_late_fees(date) to service_role;

-- Late fee that an earlier run put on the ledger without a challan line. Only challans that are
-- still open get the line, so the fee can be paid with them. A challan already marked paid is
-- left exactly as it is: this migration does not reopen anything.
do $$
declare
  r record;
begin
  for r in select distinct l.challan_id
             from public.fee_ledger l
             join public.fee_challan c on c.id = l.challan_id
            where l.entry_type = 'late_fee' and c.status in ('unpaid', 'part_paid') and c.deleted_at is null loop
    perform app.fn_sync_late_fee_line(r.challan_id);
  end loop;
end;
$$;

-- ── 6. the counter (FIN-04, FIN-05) ───────────────────────────────────────────────────────────
create or replace function public.lookup_challan_for_counter(p_challan_no text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_challan public.fee_challan%rowtype;
  v_student record;
  v_due     record;
  v_open    int;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- A number issued twice before numbers were made unique: never guess between two open challans.
  select count(*) filter (where c.status in ('unpaid', 'part_paid')) into v_open
    from public.fee_challan c
   where c.challan_no = p_challan_no and c.tenant_id = app.auth_tenant_id() and c.deleted_at is null
     and (app.auth_role() in ('super_admin', 'owner') or c.campus_id = any (app.auth_campus_ids()));
  if v_open > 1 then
    raise exception 'CHALLAN_NUMBER_SHARED' using errcode = '21000',
      hint = 'More than one unpaid challan carries this number. Find the student by name instead.';
  end if;

  select c.* into v_challan from public.fee_challan c
   where c.challan_no = p_challan_no and c.tenant_id = app.auth_tenant_id()
     and (app.auth_role() in ('super_admin', 'owner') or c.campus_id = any (app.auth_campus_ids()))
   order by (c.deleted_at is null) desc, (c.status in ('unpaid', 'part_paid')) desc, c.created_at desc
   limit 1;
  if not found then
    raise exception 'CHALLAN_NOT_FOUND' using errcode = 'P0002';
  end if;

  select s.name_en, s.gr_number into v_student
    from public.enrolment e join public.student s on s.id = e.student_id
   where e.id = v_challan.enrolment_id;

  select * into v_due from app.fn_challan_due_now_raw(v_challan.id);

  return jsonb_build_object(
    'challan_id', v_challan.id,
    'enrolment_id', v_challan.enrolment_id,
    'student_name', v_student.name_en,
    'gr_number', v_student.gr_number,
    'net_paisa', v_challan.net_paisa,
    'outstanding_paisa', coalesce(v_due.due_now_paisa, 0),
    'own_due_paisa', coalesce(v_due.own_due_paisa, 0),
    'late_fee_paisa', coalesce(v_due.late_unposted_paisa, 0)
                      + coalesce((select sum(l.net_paisa) from public.fee_challan_line l
                                   where l.challan_id = v_challan.id and l.line_type = 'late_fee'), 0),
    'arrears_due_paisa', coalesce(v_due.arrears_due_paisa, 0),
    'status', v_challan.status
  );
end;
$$;

-- ── 7. the parent portal (FIN-04, FIN-08) ─────────────────────────────────────────────────────
-- principal_due and late_fee_due are this challan's own; arrears_due is what is still unpaid from
-- before it; pay_now is what the counter and the online payment ask for.
create or replace function app.fn_portal_challan_dues(p_challan_id uuid)
returns table (principal_due_paisa bigint, late_fee_due_paisa bigint, arrears_due_paisa bigint, pay_now_paisa bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c           public.fee_challan%rowtype;
  d           record;
  v_posted    bigint;
  v_paid_late bigint;
  v_computed  bigint;
  v_own       bigint;
begin
  if not app.fn_can_view_challan(p_challan_id) then
    return;
  end if;
  select * into c from public.fee_challan where id = p_challan_id;
  if not found or c.status = 'cancelled' or c.deleted_at is not null then
    return;
  end if;

  select coalesce(sum(l.net_paisa), 0) into v_posted
    from public.fee_challan_line l where l.challan_id = c.id and l.line_type = 'late_fee';
  select least(coalesce(sum(a.amount_paisa), 0), v_posted) into v_paid_late
    from public.fee_payment_allocation a
   where a.challan_id = c.id
     and a.fee_head_id in (select l.fee_head_id from public.fee_challan_line l where l.challan_id = c.id and l.line_type = 'late_fee');
  v_computed := case when c.status in ('unpaid', 'part_paid') then app.fn_compute_late_fee(c, app.fn_karachi_today()) else 0 end;
  v_own := app.fn_challan_own_due_raw(c.id);
  select * into d from app.fn_challan_due_now_raw(c.id);

  late_fee_due_paisa := greatest(greatest(v_computed, v_posted) - v_paid_late, 0);
  principal_due_paisa := greatest(v_own - greatest(v_posted - v_paid_late, 0), 0);
  arrears_due_paisa := coalesce(d.arrears_due_paisa, 0);
  pay_now_paisa := coalesce(d.due_now_paisa, 0);
  return next;
end;
$$;

create or replace view public.v_portal_dues with (security_invoker = true) as
 select c.id as challan_id,
        c.tenant_id,
        c.campus_id,
        c.enrolment_id,
        e.student_id,
        c.challan_no,
        c.billing_period,
        c.due_date,
        c.status,
        c.net_paisa,
        app.fn_portal_allocated(c.id) as allocated_paisa,
        coalesce(d.principal_due_paisa, 0::bigint) as balance_paisa,
        coalesce(d.late_fee_due_paisa, 0::bigint) as late_fee_paisa,
        coalesce(d.principal_due_paisa, 0::bigint) + coalesce(d.late_fee_due_paisa, 0::bigint) as total_due_paisa,
        app.fn_challan_under_reconciliation(c.id) as under_reconciliation,
        greatest(current_date - c.due_date, 0) as days_overdue,
        app.fn_enabled_gateways(c.tenant_id) as gateways,
        coalesce(d.arrears_due_paisa, 0::bigint) as arrears_due_paisa,
        coalesce(d.pay_now_paisa, 0::bigint) as pay_now_paisa
   from public.fee_challan c
   join public.enrolment e on e.id = c.enrolment_id
   left join lateral app.fn_portal_challan_dues(c.id) d on true
  where c.deleted_at is null and c.status <> 'cancelled';

-- ── 8. a payment that is taken back (FIN-09) ──────────────────────────────────────────────────
-- Everything the payment did is undone in one step: the ledger, what it settled on the challans,
-- the receipt and the accounts. The rows stay, marked, so the history can be read.
create or replace function public.reverse_payment(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment  public.fee_payment%rowtype;
  v_entry    public.fee_ledger%rowtype;
  v_ledger   uuid;
  v_allocs   jsonb;
  v_challans uuid[];
  v_challan  uuid;
  v_journal  public.journal_entry%rowtype;
  v_reversal uuid;
  v_receipts int;
begin
  if app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 15 then
    raise exception 'REASON_TOO_SHORT' using errcode = '23514';
  end if;

  select * into v_payment from public.fee_payment
   where id = p_payment_id and tenant_id = app.auth_tenant_id()
   for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_campus_access(v_payment.campus_id);
  if v_payment.reversed_at is not null then
    raise exception 'PAYMENT_ALREADY_REVERSED' using errcode = '55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('payment-alloc:' || v_payment.enrolment_id::text, 0));

  -- 1. the ledger: one reversal entry against the payment's credit
  select * into v_entry from public.fee_ledger
   where source_type = 'fee_payment' and source_id = p_payment_id and entry_type = 'payment'
   order by posted_at limit 1;
  if found then
    select id into v_ledger from public.fee_ledger where reversal_of_id = v_entry.id;
    if v_ledger is null then
      insert into public.fee_ledger (
        tenant_id, campus_id, enrolment_id, session_id, entry_type, fee_head_id, amount_paisa, direction,
        value_date, source_type, source_id, reason, created_by, reversal_of_id
      ) values (
        v_entry.tenant_id, v_entry.campus_id, v_entry.enrolment_id, v_entry.session_id, 'reversal', v_entry.fee_head_id, v_entry.amount_paisa, 'debit',
        app.fn_karachi_today(), 'reversal', v_entry.id, btrim(p_reason), auth.uid(), v_entry.id
      )
      returning id into v_ledger;
    end if;
  end if;

  -- 2. what the payment had settled
  select coalesce(jsonb_agg(jsonb_build_object('challan_id', a.challan_id, 'fee_head_id', a.fee_head_id, 'amount_paisa', a.amount_paisa)
                            order by a.created_at), '[]'::jsonb),
         coalesce(array_agg(distinct a.challan_id), '{}'::uuid[])
    into v_allocs, v_challans
    from public.fee_payment_allocation a where a.payment_id = p_payment_id;
  delete from public.fee_payment_allocation where payment_id = p_payment_id;
  foreach v_challan in array v_challans loop
    perform app.fn_refresh_challan_status(v_challan);
  end loop;

  -- 3. the payment and its receipt
  update public.fee_payment
     set reversed_at = clock_timestamp(), reversed_by = auth.uid(), reversal_reason = btrim(p_reason),
         reversed_allocations = v_allocs
   where id = p_payment_id;
  update public.fee_receipt set voided_at = clock_timestamp() where payment_id = p_payment_id and voided_at is null;
  get diagnostics v_receipts = row_count;

  -- 4. the accounts: the voucher the payment posted is reversed line for line
  select * into v_journal from public.journal_entry
   where tenant_id = v_payment.tenant_id and source_kind = 'fee_payment' and source_id = p_payment_id
   for update;
  if found and v_journal.reversed_by is null then
    insert into public.journal_entry (tenant_id, entry_no, entry_date, narration, reversal_of)
    values (v_journal.tenant_id, app.fn_next_journal_no(v_journal.tenant_id, app.fn_karachi_today()), app.fn_karachi_today(),
            left('Reversal of ' || v_journal.entry_no || ': ' || btrim(p_reason), 500), v_journal.id)
    returning id into v_reversal;
    insert into public.journal_line (tenant_id, entry_id, account_id, debit, credit, memo, cost_center_id)
    select tenant_id, v_reversal, account_id, credit, debit, memo, cost_center_id
      from public.journal_line where entry_id = v_journal.id;
    update public.journal_entry set reversed_by = v_reversal where id = v_journal.id;
  end if;

  return jsonb_build_object(
    'payment_id', p_payment_id,
    'ledger_reversal_id', v_ledger,
    'challans_reopened', coalesce(array_length(v_challans, 1), 0),
    'receipts_cancelled', v_receipts,
    'journal_reversal_id', v_reversal
  );
end;
$$;
revoke all on function public.reverse_payment(uuid, text) from public, anon;
grant execute on function public.reverse_payment(uuid, text) to authenticated, service_role;

-- The ledger screen's Reverse button: reversing a payment's entry now reverses the payment, and
-- reversing a late fee takes it off the challan as well.
create or replace function public.reverse_ledger_entry(p_ledger_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry         public.fee_ledger%rowtype;
  v_new_direction public.fee_ledger_direction;
  v_id            uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 15 then
    raise exception 'REASON_TOO_SHORT' using errcode = '23514';
  end if;

  select * into v_entry from public.fee_ledger where id = p_ledger_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'LEDGER_ENTRY_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_entry.reversal_of_id is not null then
    raise exception 'CANNOT_REVERSE_A_REVERSAL' using errcode = '55000';
  end if;

  if v_entry.entry_type = 'payment' and v_entry.source_type = 'fee_payment' and v_entry.source_id is not null
     and exists (select 1 from public.fee_payment p where p.id = v_entry.source_id and p.reversed_at is null) then
    return (public.reverse_payment(v_entry.source_id, p_reason) ->> 'ledger_reversal_id')::uuid;
  end if;

  v_new_direction := case v_entry.direction when 'debit' then 'credit'::public.fee_ledger_direction else 'debit'::public.fee_ledger_direction end;

  insert into public.fee_ledger (
    tenant_id, campus_id, enrolment_id, session_id, entry_type, fee_head_id, amount_paisa, direction,
    value_date, source_type, source_id, reason, created_by, reversal_of_id
  ) values (
    v_entry.tenant_id, v_entry.campus_id, v_entry.enrolment_id, v_entry.session_id, 'reversal', v_entry.fee_head_id, v_entry.amount_paisa, v_new_direction,
    app.fn_karachi_today(), 'reversal', p_ledger_id, p_reason, auth.uid(), p_ledger_id
  )
  returning id into v_id;

  if v_entry.entry_type = 'late_fee' and v_entry.challan_id is not null then
    perform app.fn_sync_late_fee_line(v_entry.challan_id);
  end if;

  return v_id;
end;
$$;

-- ── 9. challans for one class or section (FIN-13) ─────────────────────────────────────────────
alter table public.fee_challan_batch
  add column if not exists class_level_id uuid references public.class_level(id),
  add column if not exists section_id uuid references public.class_section(id);
comment on column public.fee_challan_batch.class_level_id is 'Set when the batch was run for one class only.';
comment on column public.fee_challan_batch.section_id is 'Set when the batch was run for one section only.';

drop function if exists public.generate_challans(uuid, uuid, date, boolean);

-- generate_challans(): optionally for one class or one section.
CREATE OR REPLACE FUNCTION public.generate_challans(p_campus_id uuid, p_session_id uuid, p_period date, p_dry_run boolean DEFAULT false, p_class_level_id uuid DEFAULT NULL::uuid, p_section_id uuid DEFAULT NULL::uuid)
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
    insert into public.fee_challan_batch (tenant_id, campus_id, session_id, billing_period, requested_by, class_level_id, section_id)
    values (v_tenant_id, p_campus_id, p_session_id, v_period_start, auth.uid(), p_class_level_id, p_section_id)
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
       and (p_class_level_id is null or e.class_level_id = p_class_level_id)
       and (p_section_id is null or e.section_id = p_section_id)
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
revoke all on function public.generate_challans(uuid, uuid, date, boolean, uuid, uuid) from public, anon;
grant execute on function public.generate_challans(uuid, uuid, date, boolean, uuid, uuid) to authenticated, service_role;

-- ── 10. the rest: the same rules wherever money is counted ───────────────────────────────────

-- Late fee: honours the cut-over date; a percentage fee is worked out on the charges only, never on late fee already added.
CREATE OR REPLACE FUNCTION app.fn_compute_late_fee(p_challan fee_challan, p_as_of date)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_rule            public.late_fee_rule%rowtype;
  v_shifted_due     date;
  v_days_late       int;
  v_chargeable_days int;
  v_exempt          boolean;
  v_base_amount     bigint;
  v_raw             bigint;
  v_guard           int := 0;
begin
  select * into v_rule from public.late_fee_rule
   where campus_id = p_challan.campus_id and session_id = p_challan.session_id and effective_from <= p_as_of
   order by effective_from desc, created_at desc
   limit 1;
  if not found then
    return 0::bigint;
  end if;
  if v_rule.applies_to_due_from is not null and p_challan.due_date < v_rule.applies_to_due_from then
    return 0::bigint;
  end if;

  select exists (
    select 1 from public.concession_award ca
    join public.concession_scheme cs on cs.id = ca.scheme_id
    where ca.enrolment_id = p_challan.enrolment_id and ca.status = 'approved'
      and ca.effective_from <= p_as_of and ca.effective_to >= p_as_of
      and cs.category = any(v_rule.exempt_concession_categories)
  ) into v_exempt;
  if v_exempt then
    return 0::bigint;
  end if;

  v_shifted_due := p_challan.due_date;
  while v_guard < 14 and (
    extract(dow from v_shifted_due) = 0
    or exists (
      select 1 from public.holiday_calendar
       where tenant_id = p_challan.tenant_id and (campus_id = p_challan.campus_id or campus_id is null)
         and holiday_date = v_shifted_due
    )
  ) loop
    v_shifted_due := v_shifted_due + 1;
    v_guard := v_guard + 1;
  end loop;

  v_days_late := p_as_of - v_shifted_due;
  v_chargeable_days := greatest(0, v_days_late - v_rule.grace_days);
  if v_chargeable_days = 0 then
    return 0::bigint;
  end if;

  if v_rule.basis = 'flat' then
    v_raw := v_rule.amount_paisa;
  elsif v_rule.basis = 'per_day' then
    if v_rule.max_days is not null then
      v_chargeable_days := least(v_chargeable_days, v_rule.max_days);
    end if;
    v_raw := v_chargeable_days::bigint * v_rule.amount_paisa;
  else
    select coalesce(sum(net_paisa), 0) into v_base_amount
      from public.fee_challan_line
     where challan_id = p_challan.id and line_type = 'charge'
       and (v_rule.applicable_head_ids is null or fee_head_id = any(v_rule.applicable_head_ids));
    v_raw := round(v_base_amount * v_rule.percentage / 100.0)::bigint;
  end if;

  if v_rule.cap_paisa is not null then
    v_raw := least(v_raw, v_rule.cap_paisa);
  end if;

  return greatest(v_raw, 0::bigint);
end;
$function$;

-- A payment settles the fee heads first and the late fee last, unless the school set its own order.
CREATE OR REPLACE FUNCTION app.fn_allocate_to_challan(p_payment_id uuid, p_challan_id uuid, p_max_amount bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_remaining   bigint := p_max_amount;
  v_allocated   bigint := 0;
  v_head        record;
  v_line_alloc  bigint;
  v_total_net   bigint;
  v_total_alloc bigint;
begin
  if v_remaining <= 0 then
    return 0;
  end if;

  for v_head in
    with head_totals as (
      select fcl.fee_head_id,
             sum(fcl.net_paisa) as head_net,
             bool_and(fcl.line_type = 'late_fee') as late_only,
             coalesce((
               select sum(fpa.amount_paisa) from public.fee_payment_allocation fpa
                where fpa.challan_id = p_challan_id and fpa.fee_head_id = fcl.fee_head_id
             ), 0) as head_allocated
        from public.fee_challan_line fcl
       where fcl.challan_id = p_challan_id and fcl.line_type in ('charge', 'late_fee')
       group by fcl.fee_head_id
    )
    select ht.fee_head_id, ht.head_net, ht.head_allocated
      from head_totals ht
      left join public.fee_head_priority fhp on fhp.fee_head_id = ht.fee_head_id and fhp.tenant_id = app.auth_tenant_id()
     order by coalesce(fhp.priority, case when ht.late_only then 1000 else 999 end) asc, ht.fee_head_id asc
  loop
    exit when v_remaining <= 0;
    if v_head.head_net - v_head.head_allocated <= 0 then
      continue;
    end if;
    v_line_alloc := least(v_head.head_net - v_head.head_allocated, v_remaining);
    insert into public.fee_payment_allocation (payment_id, challan_id, fee_head_id, amount_paisa)
    values (p_payment_id, p_challan_id, v_head.fee_head_id, v_line_alloc);
    v_remaining := v_remaining - v_line_alloc;
    v_allocated := v_allocated + v_line_alloc;
  end loop;

  if v_allocated > 0 then
    select coalesce(sum(net_paisa), 0) into v_total_net
      from public.fee_challan_line where challan_id = p_challan_id and line_type in ('charge', 'late_fee');
    select coalesce(sum(amount_paisa), 0) into v_total_alloc from public.fee_payment_allocation where challan_id = p_challan_id;
    update public.fee_challan
       set status = case when v_total_alloc >= v_total_net then 'paid' else 'part_paid' end::public.fee_challan_status
     where id = p_challan_id;
  end if;

  return v_allocated;
end;
$function$;

-- Taking a payment first brings the late fee up to the payment date, so what is asked for can be settled.
CREATE OR REPLACE FUNCTION public.record_payment(p_enrolment_id uuid, p_amount_paisa bigint, p_mode fee_payment_mode, p_reference_no text DEFAULT NULL::text, p_value_date date DEFAULT CURRENT_DATE)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  perform app.fn_post_late_fees(p_enrolment_id, least(p_value_date, app.fn_karachi_today()));

  insert into public.fee_payment (tenant_id, campus_id, enrolment_id, amount_paisa, mode, value_date, reference_no, collected_by)
  values (v_enrolment.tenant_id, v_enrolment.campus_id, p_enrolment_id, p_amount_paisa, p_mode, p_value_date, p_reference_no, auth.uid())
  returning id into v_id;

  perform app.fn_post_ledger_entry(p_enrolment_id, 'payment', p_amount_paisa, 'credit', null, p_value_date, 'fee_payment', v_id);
  perform public.allocate_payment(v_id);

  return v_id;
end;
$function$;

-- The online payment asks for what is owed now, late fee included.
CREATE OR REPLACE FUNCTION public.create_payment_intent(p_challan_id uuid, p_gateway text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_challan   record;
  v_intent    public.payment_intent%rowtype;
  v_balance   bigint;
  v_ref       text;
begin
  if app.auth_role() not in ('parent', 'accountant', 'owner', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select c.id, c.campus_id, c.enrolment_id, c.challan_no, c.status, e.student_id
    into v_challan
    from public.fee_challan c
    join public.enrolment e on e.id = c.enrolment_id
   where c.id = p_challan_id and c.tenant_id = v_tenant_id and c.deleted_at is null;
  if not found then
    raise exception 'CHALLAN_NOT_FOUND' using errcode = 'P0002';
  end if;

  if app.auth_role() <> 'parent' then
    perform app.fn_assert_campus_access(v_challan.campus_id);
  end if;

  if app.auth_role() = 'parent' and not exists (
    select 1 from public.student_guardian sg
      join public.guardian g on g.id = sg.guardian_id
     where g.auth_user_id = (select auth.uid()) and sg.student_id = v_challan.student_id
       and sg.to_date is null and sg.portal_access and sg.receives_billing
  ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_challan.status in ('paid', 'cancelled') then
    raise exception 'CHALLAN_ALREADY_SETTLED' using errcode = '55000';
  end if;
  perform app.fn_post_late_fees(v_challan.enrolment_id, app.fn_karachi_today());
  select d.due_now_paisa into v_balance from app.fn_challan_due_now_raw(p_challan_id) d;
  if v_balance is null or v_balance <= 0 then
    raise exception 'CHALLAN_ALREADY_SETTLED' using errcode = '55000';
  end if;

  if not exists (select 1 from public.payment_gateway_config where tenant_id = v_tenant_id and gateway = p_gateway and is_enabled) then
    raise exception 'GATEWAY_NOT_CONFIGURED' using errcode = '22023';
  end if;

  -- Idempotent: an unexpired live intent for this challan+gateway is returned as-is.
  update public.payment_intent set status = 'expired', updated_at = now()
   where challan_id = p_challan_id and gateway = p_gateway and status in ('initiated', 'pending') and expires_at <= now();

  select * into v_intent from public.payment_intent
   where challan_id = p_challan_id and gateway = p_gateway and status in ('initiated', 'pending');

  if not found then
    -- 1LINK vouchers must carry the challan number so the settlement file matches.
    v_ref := case when p_gateway = 'onelink' then v_challan.challan_no
                  else upper(left(p_gateway, 2)) || '-' || encode(extensions.gen_random_bytes(9), 'hex') end;
    insert into public.payment_intent (tenant_id, campus_id, enrolment_id, challan_id, gateway, gateway_ref, amount_paisa, expires_at, created_by)
    values (v_tenant_id, v_challan.campus_id, v_challan.enrolment_id, p_challan_id, p_gateway, v_ref, v_balance, now() + interval '30 minutes', (select auth.uid()))
    returning * into v_intent;
  end if;

  return jsonb_build_object(
    'intent_id', v_intent.id, 'gateway', v_intent.gateway, 'gateway_ref', v_intent.gateway_ref,
    'amount_paisa', v_intent.amount_paisa, 'expires_at', v_intent.expires_at
  );
end;
$function$;

-- Fee slip messages quote what is owed now.
CREATE OR REPLACE FUNCTION public.queue_fee_slip_messages(p_campus_id uuid, p_billing_period date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_queued   int := 0;
  v_no_phone int := 0;
  r record;
  v_msg uuid;
begin
  perform app.fn_assert_fee_staff(p_campus_id);
  for r in
    select c.id, c.challan_no, c.net_paisa, c.due_date, s.name_en,
           (select d.due_now_paisa from app.fn_challan_due_now_raw(c.id) d) as due,
           (select g.phone_e164 from public.student_guardian sg join public.guardian g on g.id = sg.guardian_id
             where sg.student_id = s.id and sg.receives_billing and (sg.to_date is null or sg.to_date >= current_date) and g.phone_e164 is not null
             order by sg.is_primary desc, sg.priority limit 1) as phone
      from public.fee_challan c
      join public.enrolment e on e.id = c.enrolment_id
      join public.student s on s.id = e.student_id
     where c.tenant_id = app.auth_tenant_id() and c.campus_id = p_campus_id
       and date_trunc('month', c.billing_period) = date_trunc('month', p_billing_period)
       and c.status in ('unpaid', 'part_paid') and c.deleted_at is null
  loop
    if r.due <= 0 then
      continue;
    end if;
    if r.phone is null then
      v_no_phone := v_no_phone + 1;
      continue;
    end if;
    insert into public.message (tenant_id, campus_id, recipient_type, recipient_phone, channel, subject, body, status, idempotency_key, metadata)
    values (app.auth_tenant_id(), p_campus_id, 'guardian', r.phone, 'whatsapp', 'Fee due',
            format('Assalam o Alaikum. %s''s fee of PKR %s (challan %s) is due on %s. Please pay at the school counter or the bank. JazakAllah.',
                   r.name_en, to_char(r.due / 100.0, 'FM999,999,990'), r.challan_no, to_char(r.due_date, 'DD Mon YYYY')),
            'queued', 'fee-slip:' || r.id || ':' || current_date,
            jsonb_build_object('template', 'fee_slip', 'challan_id', r.id))
    on conflict (tenant_id, idempotency_key) where idempotency_key is not null do nothing
    returning id into v_msg;
    if v_msg is not null then
      v_queued := v_queued + 1;
    end if;
  end loop;
  return jsonb_build_object('queued', v_queued, 'no_phone', v_no_phone);
end;
$function$;

-- Fee reminders quote what is owed now.
CREATE OR REPLACE FUNCTION public.fees_reminder_escalation(p_run_date date DEFAULT NULL::date, p_tenant_id uuid DEFAULT NULL::uuid, p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_run     date := coalesce(p_run_date, app.fn_karachi_today());
  v_rule    record;
  v_group   record;
  v_ver     uuid;
  v_lang    text;
  v_body    text;
  v_msg     uuid;
  v_sched   timestamptz;
  v_queued  int := 0;
  v_tasks   int := 0;
  v_halted  int := 0;
  v_skipped int := 0;
begin
  for v_rule in
    select * from public.fee_reminder_rule where is_active and (p_tenant_id is null or tenant_id = p_tenant_id) order by tenant_id, offset_days
  loop
    -- ladder halted: the challan was paid (or cancelled) after earlier rungs went out
    insert into public.fee_reminder_log (tenant_id, campus_id, challan_id, rung_code, channel, status)
    select c.tenant_id, c.campus_id, c.id, v_rule.rung_code, v_rule.channel, 'halted'
      from public.fee_challan c
     where c.tenant_id = v_rule.tenant_id and (v_rule.campus_id is null or c.campus_id = v_rule.campus_id)
       and c.due_date = v_run - v_rule.offset_days and c.status in ('paid', 'cancelled')
       and exists (select 1 from public.fee_reminder_log l where l.challan_id = c.id)
    on conflict (challan_id, rung_code) do nothing;
    get diagnostics v_skipped = row_count;
    v_halted := v_halted + v_skipped;

    -- one group per guardian: every overdue challan of every child on this rung
    for v_group in
      with due as (
        select c.id as challan_id, c.tenant_id, c.campus_id, c.challan_no, st.name_en as student_name,
               (select d.due_now_paisa from app.fn_challan_due_now_raw(c.id) d) as bal,
               (select sg.guardian_id from public.student_guardian sg join public.guardian g on g.id = sg.guardian_id
                 where sg.student_id = e.student_id and sg.to_date is null and sg.receives_billing
                 order by sg.is_primary desc, sg.priority asc limit 1) as guardian_id
          from public.fee_challan c
          join public.enrolment e on e.id = c.enrolment_id
          join public.student st on st.id = e.student_id
         where c.tenant_id = v_rule.tenant_id and (v_rule.campus_id is null or c.campus_id = v_rule.campus_id)
           and c.due_date = v_run - v_rule.offset_days and c.status in ('unpaid', 'part_paid') and c.deleted_at is null
           and not exists (select 1 from public.fee_reminder_log l where l.challan_id = c.id and l.rung_code = v_rule.rung_code)
      )
      select d.guardian_id, d.tenant_id, min(d.campus_id::text)::uuid as campus_id,
             array_agg(d.challan_id order by d.challan_no) as challan_ids,
             string_agg(d.student_name || ' (challan ' || d.challan_no || ')', '; ' order by d.challan_no) as children,
             sum(d.bal)::bigint as total_due,
             g.name_en as guardian_name, g.phone_e164, g.preferred_language, g.auth_user_id
        from due d left join public.guardian g on g.id = d.guardian_id
       where d.bal > 0
       group by d.guardian_id, d.tenant_id, g.name_en, g.phone_e164, g.preferred_language, g.auth_user_id
    loop
      v_msg := null;

      if v_group.guardian_id is null or (v_rule.channel in ('sms', 'whatsapp') and v_group.phone_e164 is null) then
        insert into public.fee_reminder_log (tenant_id, campus_id, challan_id, rung_code, guardian_id, channel, status)
        select v_group.tenant_id, v_group.campus_id, cid, v_rule.rung_code, v_group.guardian_id, v_rule.channel, 'skipped_no_guardian_phone'
          from unnest(v_group.challan_ids) cid on conflict (challan_id, rung_code) do nothing;
        v_skipped := v_skipped + 1;
        continue;
      end if;

      if v_rule.channel in ('sms', 'whatsapp') then
        select v.id into v_ver from public.message_template t join public.message_template_version v on v.template_id = t.id
         where t.tenant_id = v_rule.tenant_id and t.code = v_rule.template_code and v.is_published order by v.version_no desc limit 1;
        if v_ver is null then
          continue;
        end if;
        v_lang := coalesce(v_group.preferred_language, 'en');
        v_body := public.render_template(v_ver, jsonb_build_object('guardian_name', v_group.guardian_name, 'children', v_group.children, 'total_due', to_char(v_group.total_due / 100.0, 'FM999,999,990')), v_lang);
        v_sched := case when public.is_quiet_now(v_rule.tenant_id, p_now) then public.get_next_quiet_window_end(v_rule.tenant_id, p_now) else p_now end;

        insert into public.message (tenant_id, campus_id, recipient_type, recipient_id, recipient_phone, channel, body, status, scheduled_at, idempotency_key, template_version_id, message_class, metadata)
        values (v_rule.tenant_id, v_group.campus_id, 'guardian', v_group.guardian_id, v_group.phone_e164, v_rule.channel::public.comm_channel, v_body, 'queued', v_sched,
                'fee_reminder:' || v_group.guardian_id || ':' || v_rule.rung_code || ':' || v_run, v_ver, 'reminder',
                jsonb_build_object('rung', v_rule.rung_code, 'challan_ids', v_group.challan_ids))
        on conflict do nothing
        returning id into v_msg;
        v_queued := v_queued + 1;
      elsif v_rule.channel = 'task' then
        insert into public.fee_follow_up_task (tenant_id, campus_id, guardian_id, rung_code, summary, total_due_paisa)
        values (v_group.tenant_id, v_group.campus_id, v_group.guardian_id, v_rule.rung_code, v_group.children, v_group.total_due);
        v_tasks := v_tasks + 1;
      elsif v_rule.channel = 'notification' then
        if v_group.auth_user_id is null then
          insert into public.fee_reminder_log (tenant_id, campus_id, challan_id, rung_code, guardian_id, channel, status)
          select v_group.tenant_id, v_group.campus_id, cid, v_rule.rung_code, v_group.guardian_id, 'notification', 'skipped_no_account' from unnest(v_group.challan_ids) cid on conflict (challan_id, rung_code) do nothing;
          continue;
        end if;
        insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
        values (v_group.tenant_id, v_group.auth_user_id, 'fee_reminder', 'Fee reminder', v_group.children || ' — total due PKR ' || to_char(v_group.total_due / 100.0, 'FM999,999,990'), '/portal/fees');
      end if;

      insert into public.fee_reminder_log (tenant_id, campus_id, challan_id, rung_code, guardian_id, channel, message_id, status)
      select v_group.tenant_id, v_group.campus_id, cid, v_rule.rung_code, v_group.guardian_id, v_rule.channel, v_msg,
             case v_rule.channel when 'task' then 'task' when 'notification' then 'notified' else 'queued' end
        from unnest(v_group.challan_ids) cid on conflict (challan_id, rung_code) do nothing;
    end loop;
  end loop;

  return jsonb_build_object('run_date', v_run, 'queued', v_queued, 'tasks', v_tasks, 'halted', v_halted, 'skipped', v_skipped);
end;
$function$;

-- Ageing: each challan counts its own unpaid amount once.
CREATE OR REPLACE FUNCTION public.fee_outstanding_ageing(p_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(bucket text, challans bigint, outstanding_paisa bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with open as (
    select c.due_date,
           c.net_paisa - c.arrears_paisa - coalesce((select sum(a.amount_paisa) from public.fee_payment_allocation a where a.challan_id = c.id), 0) as due
      from public.fee_challan c
     where c.status in ('unpaid', 'part_paid') and c.deleted_at is null and c.due_date < p_as_of
  ), bucketed as (
    select case when p_as_of - due_date <= 30 then '1-30 days'
                when p_as_of - due_date <= 60 then '31-60 days'
                when p_as_of - due_date <= 90 then '61-90 days'
                else 'Over 90 days' end as bucket, due
      from open where due > 0
  )
  select b.bucket, count(*)::bigint, sum(b.due)::bigint
    from bucketed b
   group by b.bucket
   order by min(case b.bucket when '1-30 days' then 1 when '31-60 days' then 2 when '61-90 days' then 3 else 4 end);
$function$;

-- Class report: own unpaid amount per challan; a reversed payment is not collection.
CREATE OR REPLACE FUNCTION public.fee_class_report(p_from date, p_to date)
 RETURNS TABLE(class_level_id uuid, class_name text, ordinal integer, students bigint, billed_paisa bigint, concession_paisa bigint, collected_paisa bigint, written_off_paisa bigint, balance_paisa bigint, due_0_30_paisa bigint, due_31_60_paisa bigint, due_61_90_paisa bigint, due_90_plus_paisa bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with lg as (
    select e.class_level_id,
           sum(l.amount_paisa) filter (where l.value_date between p_from and p_to and l.direction = 'debit' and l.entry_type in ('charge', 'late_fee')) as billed,
           sum(l.amount_paisa) filter (where l.value_date between p_from and p_to and l.direction = 'credit' and l.entry_type = 'concession') as concession,
           sum(case when l.entry_type = 'payment' and l.direction = 'credit' then l.amount_paisa
                    when l.entry_type = 'refund' and l.direction = 'debit' and l.source_type is distinct from 'security_deposit' then -l.amount_paisa
                    when l.entry_type = 'reversal' and l.direction = 'debit'
                         and exists (select 1 from public.fee_ledger o where o.id = l.reversal_of_id and o.entry_type = 'payment') then -l.amount_paisa end)
             filter (where l.value_date between p_from and p_to) as collected,
           sum(l.amount_paisa) filter (where l.value_date between p_from and p_to and l.direction = 'credit' and l.entry_type = 'write_off') as written_off,
           sum(case when l.direction = 'debit' then l.amount_paisa else -l.amount_paisa end) filter (where l.value_date <= p_to) as balance
      from public.fee_ledger l
      join public.enrolment e on e.id = l.enrolment_id
     group by e.class_level_id
  ),
  open_challan as (
    select e.class_level_id, (p_to - c.due_date) as age,
           greatest(c.net_paisa - c.arrears_paisa - coalesce((select sum(a.amount_paisa) from public.fee_payment_allocation a where a.challan_id = c.id), 0), 0) as remaining
      from public.fee_challan c
      join public.enrolment e on e.id = c.enrolment_id
     where c.deleted_at is null and c.status in ('unpaid', 'part_paid') and c.due_date <= p_to
  ),
  aging as (
    select class_level_id,
           sum(remaining) filter (where age <= 30) as d0,
           sum(remaining) filter (where age between 31 and 60) as d31,
           sum(remaining) filter (where age between 61 and 90) as d61,
           sum(remaining) filter (where age > 90) as d90
      from open_challan group by class_level_id
  ),
  kids as (
    select e.class_level_id, count(*) as n from public.enrolment e
     where e.status = 'active' and e.deleted_at is null and e.id = app.fn_current_enrolment_id(e.student_id)
     group by e.class_level_id
  )
  select cl.id, cl.name_en, cl.ordinal, coalesce(k.n, 0),
         coalesce(lg.billed, 0), coalesce(lg.concession, 0), coalesce(lg.collected, 0), coalesce(lg.written_off, 0), coalesce(lg.balance, 0),
         coalesce(a.d0, 0), coalesce(a.d31, 0), coalesce(a.d61, 0), coalesce(a.d90, 0)
    from public.class_level cl
    left join lg on lg.class_level_id = cl.id
    left join aging a on a.class_level_id = cl.id
    left join kids k on k.class_level_id = cl.id
   where cl.tenant_id = app.auth_tenant_id()
     and (k.n is not null or lg.class_level_id is not null)
   order by cl.ordinal;
$function$;

-- Sponsorships pay what the challans themselves still ask for.
CREATE OR REPLACE FUNCTION public.apply_sponsorships(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_paid  int := 0;
  v_total bigint := 0;
  v_amt   bigint;
  v_pay   uuid;
  r record;
begin
  perform app.fn_assert_donor_writer();
  for r in
    select s.id, s.monthly_paisa, d.name as donor, e.id as enrolment_id,
           (select coalesce(sum(c.net_paisa - c.arrears_paisa), 0) - coalesce(sum((select coalesce(sum(a.amount_paisa), 0) from public.fee_payment_allocation a where a.challan_id = c.id)), 0)
              from public.fee_challan c where c.enrolment_id = e.id and c.status in ('unpaid', 'part_paid') and c.deleted_at is null) as owed
      from public.sponsorship s
      join public.donor d on d.id = s.donor_id
      join public.enrolment e on e.id = app.fn_current_enrolment_id(s.student_id)
     where s.tenant_id = app.auth_tenant_id() and s.is_active
       and not exists (select 1 from public.sponsorship_payment p where p.sponsorship_id = s.id and p.month = v_month)
  loop
    v_amt := least(r.monthly_paisa, r.owed);
    if v_amt <= 0 then
      continue;
    end if;
    v_pay := public.record_payment(r.enrolment_id, v_amt, 'bank_challan', left('Sponsored by ' || r.donor, 100));
    insert into public.sponsorship_payment (sponsorship_id, month, tenant_id, fee_payment_id, amount_paisa)
    values (r.id, v_month, app.auth_tenant_id(), v_pay, v_amt);
    v_paid := v_paid + 1;
    v_total := v_total + v_amt;
  end loop;
  return jsonb_build_object('paid', v_paid, 'total_paisa', v_total);
end;
$function$;

-- Dashboard check figure: own unpaid amount per challan.
CREATE OR REPLACE FUNCTION public.fn_metric_reconcile(metric_key text, campus_id uuid, on_day date)
 RETURNS TABLE(agg_value numeric, live_value numeric, delta_pct numeric, agg_refreshed_at timestamp with time zone, tolerance_pct numeric, exceeds_tolerance boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_def     public.metric_definition%rowtype;
  v_agg     numeric;
  v_live    numeric;
  v_at      timestamptz;
  v_month   date := date_trunc('month', on_day)::date;
  v_dim     int := extract(day from (date_trunc('month', on_day) + interval '1 month - 1 day'))::int;
  v_delta   numeric;
begin
  select * into v_def from public.metric_definition m where m.metric_key = fn_metric_reconcile.metric_key and m.drilldown_view is not null;
  if not found then
    raise exception 'METRIC_NOT_DRILLABLE' using errcode = '22023';
  end if;
  if not app.fn_drilldown_role_ok(metric_key) then
    return;
  end if;

  if metric_key = 'outstanding' then
    select coalesce(sum(a.outstanding_paisa), 0), max(a.last_refreshed_at) into v_agg, v_at
      from public.agg_campus_day a where a.day = on_day and (fn_metric_reconcile.campus_id is null or a.campus_id = fn_metric_reconcile.campus_id);
    select coalesce(sum(q.bal), 0) into v_live from (
      select c.net_paisa - c.arrears_paisa - coalesce((select sum(al.amount_paisa) from public.fee_payment_allocation al join public.fee_payment p on p.id = al.payment_id
                                      where al.challan_id = c.id and p.value_date <= on_day), 0) as bal
        from public.fee_challan c
       where c.deleted_at is null and c.status <> 'cancelled' and c.issue_date <= on_day
         and (fn_metric_reconcile.campus_id is null or c.campus_id = fn_metric_reconcile.campus_id)
    ) q where q.bal > 0;
  elsif metric_key = 'attendance_rate' then
    -- the drilled-down figure is the number of absentees: enrolled minus present
    select coalesce(sum(a.enrolled_count - a.present_count), 0), max(a.last_refreshed_at) into v_agg, v_at
      from public.agg_campus_day a where a.day = on_day and (fn_metric_reconcile.campus_id is null or a.campus_id = fn_metric_reconcile.campus_id);
    select coalesce(sum(x.enrolled - x.present), 0) into v_live from (
      select (select count(*) from public.enrolment e
               where e.campus_id = ca.id and e.deleted_at is null
                 and coalesce(e.joined_on, (e.created_at at time zone 'Asia/Karachi')::date) <= on_day and (e.left_on is null or e.left_on > on_day)) as enrolled,
             (select count(distinct d.enrolment_id) from public.attendance_day d
               where d.campus_id = ca.id and d.attendance_date = on_day and d.status in ('present', 'late', 'half_day')) as present
        from public.campus ca where fn_metric_reconcile.campus_id is null or ca.id = fn_metric_reconcile.campus_id
    ) x;
  else
    select coalesce(sum(a.staff_cost_paisa), 0), max(a.last_refreshed_at) into v_agg, v_at
      from public.agg_campus_day a where a.day = on_day and (fn_metric_reconcile.campus_id is null or a.campus_id = fn_metric_reconcile.campus_id);
    select coalesce(sum(r.total_gross_paisa / v_dim + case when extract(day from on_day)::int = v_dim then r.total_gross_paisa % v_dim else 0 end), 0) into v_live
      from (select distinct on (pr.campus_id) pr.campus_id, pr.total_gross_paisa
              from public.payroll_run pr
             where pr.period_month = v_month and pr.status <> 'cancelled'
               and (fn_metric_reconcile.campus_id is null or pr.campus_id = fn_metric_reconcile.campus_id)
             order by pr.campus_id, pr.generated_at desc) r;
  end if;

  v_delta := coalesce(round(abs(v_live - v_agg) * 100.0 / nullif(case when v_agg <> 0 then abs(v_agg) else abs(v_live) end, 0), 2), 0);
  return query select v_agg, v_live, v_delta, v_at, v_def.tolerance_pct, v_delta > v_def.tolerance_pct;
end;
$function$;

-- Nightly figures: a paid challan that once carried arrears is not an unpaid one.
CREATE OR REPLACE FUNCTION app.fn_agg_compute(p_tenant_id uuid, p_campus_id uuid, p_day date)
 RETURNS agg_campus_day
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.agg_campus_day;
  v_month date := date_trunc('month', p_day)::date;
  v_dim int := extract(day from (v_month + interval '1 month - 1 day'))::int;
  v_payroll record;
begin
  r.tenant_id := p_tenant_id;
  r.campus_id := p_campus_id;
  r.day := p_day;

  select count(*)::int into r.enrolled_count
    from public.enrolment e
   where e.tenant_id = p_tenant_id and e.campus_id = p_campus_id and e.deleted_at is null
     and coalesce(e.joined_on, (e.created_at at time zone 'Asia/Karachi')::date) <= p_day
     and (e.left_on is null or e.left_on > p_day);

  select count(distinct a.enrolment_id) filter (where a.status in ('present', 'late', 'half_day'))::int,
         count(distinct a.section_id)::int
    into r.present_count, r.marked_sections
    from public.attendance_day a
   where a.tenant_id = p_tenant_id and a.campus_id = p_campus_id and a.attendance_date = p_day;

  select coalesce(sum(case when entry_type = 'payment' and direction = 'credit' then amount_paisa else 0 end), 0)
         - coalesce(sum(case when entry_type = 'reversal' and exists (select 1 from public.fee_ledger o where o.id = fl.reversal_of_id and o.entry_type = 'payment') then amount_paisa else 0 end), 0),
         coalesce(sum(case when entry_type in ('charge', 'late_fee') and direction = 'debit' then amount_paisa else 0 end), 0)
         - coalesce(sum(case when entry_type = 'concession' and direction = 'credit' then amount_paisa else 0 end), 0)
    into r.collected_paisa, r.billed_paisa
    from public.fee_ledger fl
   where fl.tenant_id = p_tenant_id and fl.campus_id = p_campus_id and fl.value_date = p_day;

  -- Receivable = each student's LEDGER balance as of the day's close (debits
  -- minus credits). Per-challan balances would double count: a later challan
  -- carries earlier arrears inside its own net. Each student lands in exactly
  -- one age bucket, by their oldest unpaid challan, so the buckets sum to the total.
  with bal as (
    select fl.enrolment_id, sum(case when fl.direction = 'debit' then fl.amount_paisa else -fl.amount_paisa end) as b
      from public.fee_ledger fl
     where fl.tenant_id = p_tenant_id and fl.campus_id = p_campus_id and fl.value_date <= p_day
       and not exists (select 1 from public.fee_challan c
                        where c.id = coalesce(fl.challan_id, case when fl.source_type = 'fee_challan' then fl.source_id end) and c.deleted_at is not null)
     group by fl.enrolment_id
    having sum(case when fl.direction = 'debit' then fl.amount_paisa else -fl.amount_paisa end) > 0
  ), age as (
    select c.enrolment_id, p_day - min(c.due_date) as days
      from public.fee_challan c
     where c.tenant_id = p_tenant_id and c.campus_id = p_campus_id and c.deleted_at is null and c.status <> 'cancelled'
       and c.issue_date <= p_day and c.due_date <= p_day
       and c.net_paisa - c.arrears_paisa - coalesce((select sum(al.amount_paisa) from public.fee_payment_allocation al
                                    join public.fee_payment p on p.id = al.payment_id
                                   where al.challan_id = c.id and p.value_date <= p_day), 0) > 0
     group by c.enrolment_id
  )
  select coalesce(sum(bal.b) filter (where coalesce(age.days, 0) <= 30), 0),
         coalesce(sum(bal.b) filter (where age.days between 31 and 60), 0),
         coalesce(sum(bal.b) filter (where age.days > 60), 0)
    into r.outstanding_0_30_paisa, r.outstanding_31_60_paisa, r.outstanding_60plus_paisa
    from bal left join age on age.enrolment_id = bal.enrolment_id;
  r.outstanding_paisa := r.outstanding_0_30_paisa + r.outstanding_31_60_paisa + r.outstanding_60plus_paisa;

  select status::text as status, total_gross_paisa into v_payroll
    from public.payroll_run
   where tenant_id = p_tenant_id and campus_id = p_campus_id and period_month = v_month and status <> 'cancelled'
   order by generated_at desc limit 1;
  if v_payroll.status is null then
    r.staff_cost_paisa := 0;
    r.payroll_status := 'none';
  else
    r.staff_cost_paisa := v_payroll.total_gross_paisa / v_dim
      + case when extract(day from p_day)::int = v_dim then v_payroll.total_gross_paisa % v_dim else 0 end;
    r.payroll_status := v_payroll.status;
  end if;

  r.last_refreshed_at := now();
  return r;
end;
$function$;

-- Clearance: each unpaid challan with what it still asks for.
CREATE OR REPLACE FUNCTION public.get_clearance_summary(p_student_id uuid)
 RETURNS TABLE(source text, description text, amount numeric, days_outstanding integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_role text := app.auth_role();
  v_has_access boolean;
begin
  -- Campus scope security check
  select exists (
    select 1
      from public.enrolment e
     where e.student_id = p_student_id
       and e.tenant_id = v_tenant_id
       and (
         v_role in ('super_admin', 'owner')
         or e.campus_id = any(app.auth_campus_ids())
       )
  ) into v_has_access;

  if not v_has_access then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- 1. Unpaid & Part-paid fee challans
  return query
  select
    'fee_challan'::text as source,
    format('Challan #%s (%s)', fc.challan_no, to_char(fc.billing_period, 'Mon YYYY'))::text as description,
    round(greatest(fc.net_paisa - fc.arrears_paisa - coalesce((select sum(a.amount_paisa) from public.fee_payment_allocation a where a.challan_id = fc.id), 0), 0) / 100.0, 2)::numeric as amount,
    greatest(0, (current_date - fc.due_date))::int as days_outstanding
  from public.fee_challan fc
  join public.enrolment e on e.id = fc.enrolment_id
  where (fc.student_id = p_student_id or e.student_id = p_student_id)
    and fc.tenant_id = v_tenant_id
    and fc.status in ('unpaid', 'part_paid')
    and fc.deleted_at is null
  order by fc.due_date asc;

  -- 2. Library loans guard
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'library_loan'
  ) then
    null;
  end if;

  -- 3. Transport ledger guard
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'transport_ledger'
  ) then
    null;
  end if;

  return;
end;
$function$;

-- Leaving certificate: the dues that block it are counted once.
CREATE OR REPLACE FUNCTION public.issue_transfer_certificate(p_enrolment_id uuid, p_leaving_date date, p_reason text DEFAULT NULL::text, p_conduct text DEFAULT NULL::text, p_board_code text DEFAULT NULL::text, p_language certificate_language DEFAULT 'en'::certificate_language, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_role        text := app.auth_role();
  v_uid         uuid := (select auth.uid());
  v_e           record;
  v_existing    record;
  v_template    public.certificate_template%rowtype;
  v_template_id uuid;
  v_signatory   text;
  v_identity    jsonb;
  v_identity_id uuid;
  v_seal        jsonb;
  v_issued_on   date := current_date;
  v_values      jsonb;
  v_snapshot    jsonb;
  v_serial      text;
  v_pdf_path    text;
  v_issue_id    uuid;
  v_unpaid_count int := 0;
  v_unpaid_paisa bigint := 0;
  v_dues_cleared boolean := true;
  v_override_by uuid := null;
  v_override_at timestamptz := null;
  v_clean_override text := null;
begin
  if v_role not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select e.tenant_id, e.campus_id, e.session_id, e.student_id,
         e.status::text as enrolment_status, e.joined_on, e.deleted_at,
         s.name_en, s.name_ur, s.father_name_en, s.father_name_ur, s.gr_number,
         s.dob, s.gender::text as gender, s.religion, s.b_form_no,
         s.deleted_at as student_deleted_at,
         cl.name_en as class_name,
         cs.name as section_name,
         sess.name as session_name,
         c.name as campus_name, c.name_ur as campus_name_ur, c.code as campus_code, c.city as campus_city,
         t.name as tenant_name, t.name_ur as tenant_name_ur
    into v_e
    from public.enrolment e
    join public.student s on s.id = e.student_id
    join public.class_level cl on cl.id = e.class_level_id
    join public.class_section cs on cs.id = e.section_id
    join public.academic_session sess on sess.id = e.session_id
    join public.campus c on c.id = e.campus_id
    join public.tenant t on t.id = e.tenant_id
   where e.id = p_enrolment_id
     and e.tenant_id = v_tenant_id
   for update of e;

  if not found or v_e.deleted_at is not null or v_e.student_deleted_at is not null then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_role not in ('super_admin', 'owner') and not (v_e.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select ci.id, ci.serial_no, ci.issued_at
    into v_existing
    from public.certificate_issue ci
   where ci.enrolment_id = p_enrolment_id
     and ci.certificate_type = 'transfer'
     and ci.status = 'issued'
   limit 1;
  if found then
    raise exception 'TC_ALREADY_ISSUED: %', v_existing.serial_no
      using errcode = '23505',
            detail = format('issue_id=%s serial_no=%s issued_at=%s',
                            v_existing.id, v_existing.serial_no, v_existing.issued_at),
            hint = 'Use Duplicate instead of issuing a second original.';
  end if;

  if v_e.enrolment_status <> 'active' then
    raise exception 'ENROLMENT_NOT_ACTIVE'
      using errcode = '55000',
            detail = format('enrolment_status=%s', v_e.enrolment_status),
            hint = 'A Transfer Certificate can only be issued for a student who is actually enrolled.';
  end if;

  if p_leaving_date is null or p_leaving_date < v_e.joined_on then
    raise exception 'LEAVING_DATE_BEFORE_ADMISSION'
      using errcode = '23514',
            detail = format('leaving_date=%s joined_on=%s', p_leaving_date, v_e.joined_on),
            hint = 'The leaving date cannot precede the date of admission.';
  end if;

  -- FR-T04: Dues clearance gate
  select count(*), coalesce(sum(greatest(fc.net_paisa - fc.arrears_paisa - coalesce((select sum(a.amount_paisa) from public.fee_payment_allocation a where a.challan_id = fc.id), 0), 0)), 0)
    into v_unpaid_count, v_unpaid_paisa
    from public.fee_challan fc
    join public.enrolment e on e.id = fc.enrolment_id
   where e.student_id = v_e.student_id
     and fc.tenant_id = v_tenant_id
     and fc.status in ('unpaid', 'part_paid')
     and fc.deleted_at is null;

  if v_unpaid_count > 0 then
    if p_override_reason is null or length(btrim(p_override_reason)) < 20 then
      raise exception 'UNPAID_DUES_OUTSTANDING'
        using errcode = '55000',
              detail = format('unpaid_challans=%s outstanding_amount=%s', v_unpaid_count, (v_unpaid_paisa / 100.0)),
              hint = 'Outstanding dues must be cleared before issuing a Transfer Certificate, or an override reason of at least 20 characters must be provided.';
    else
      v_override_by := v_uid;
      v_override_at := clock_timestamp();
      v_clean_override := btrim(p_override_reason);
      v_dues_cleared := false;
    end if;
  else
    v_dues_cleared := true;
  end if;

  v_template_id := public.resolve_certificate_template(
    v_e.campus_id, 'transfer'::public.certificate_type, p_board_code, p_language);
  if v_template_id is null then
    raise exception 'TEMPLATE_NOT_FOUND'
      using errcode = 'P0002',
            detail = format('campus_id=%s board_code=%s language=%s', v_e.campus_id, p_board_code, p_language),
            hint = 'Activate a Transfer Certificate template for this campus, board and language first.';
  end if;
  select * into v_template from public.certificate_template where id = v_template_id;

  select au.full_name into v_signatory
    from public.app_user au where au.user_id = v_uid;

  v_identity := public.resolve_signing_identity(v_e.campus_id);
  v_identity_id := (v_identity ->> 'signing_identity_id')::uuid;

  v_values := jsonb_build_object(
    'school.name_en',              v_e.tenant_name,
    'school.name_ur',              v_e.tenant_name_ur,
    'campus.name',                 v_e.campus_name,
    'campus.code',                 v_e.campus_code,
    'issue.date',                  to_char(v_issued_on, 'DD-MM-YYYY'),
    'issue.place',                 v_e.campus_city,
    'student.name_en',             v_e.name_en,
    'student.name_ur',             v_e.name_ur,
    'student.father_name_en',      v_e.father_name_en,
    'student.father_name_ur',      v_e.father_name_ur,
    'student.gr_number',           v_e.gr_number,
    'student.dob',                 to_char(v_e.dob, 'DD-MM-YYYY'),
    'student.dob_words',           public.dob_to_words(v_e.dob, v_template.language::text),
    'student.gender',              initcap(v_e.gender),
    'student.religion',            v_e.religion,
    'student.b_form_no',           v_e.b_form_no,
    'enrolment.class_name',        v_e.class_name,
    'enrolment.section_name',      v_e.section_name,
    'enrolment.session_name',      v_e.session_name,
    'enrolment.joined_on',         to_char(v_e.joined_on, 'DD-MM-YYYY'),
    'enrolment.left_on',           to_char(p_leaving_date, 'DD-MM-YYYY'),
    'transfer.reason',             p_reason,
    'transfer.last_class_studied', v_e.class_name,
    'transfer.conduct',            p_conduct,
    'transfer.dues_cleared',       case when v_dues_cleared then 'Yes' when v_clean_override is not null then 'Overridden' else 'No' end,
    'transfer.override_reason',    v_clean_override,
    'transfer.remarks',            null,
    'signatory.name',              coalesce(v_identity ->> 'holder_name', nullif(v_signatory, '')),
    'signatory.designation',       coalesce(v_identity ->> 'designation', initcap(replace(v_role, '_', ' ')))
  );

  v_serial := public.allocate_certificate_serial(
    v_e.campus_id, 'transfer'::public.certificate_type, v_e.session_id);
  v_values := v_values || jsonb_build_object('issue.serial_no', v_serial);

  v_pdf_path := v_e.tenant_id::text || '/' || v_e.campus_id::text || '/transfer/'
                || replace(v_serial, '/', '-') || '.pdf';

  v_seal := case when v_identity is null then null else
    v_identity || jsonb_build_object(
      'signature_anchor_x_mm', v_template.signature_anchor_x_mm::float8,
      'signature_anchor_y_mm', v_template.signature_anchor_y_mm::float8,
      'signature_width_mm',    v_template.signature_width_mm::float8,
      'stamp_anchor_x_mm',     v_template.stamp_anchor_x_mm::float8,
      'stamp_anchor_y_mm',     v_template.stamp_anchor_y_mm::float8,
      'stamp_width_mm',        v_template.stamp_width_mm::float8,
      'stamp_opacity',         v_template.stamp_opacity::float8
    )
  end;

  v_snapshot := jsonb_build_object(
    'template', jsonb_build_object(
      'id',               v_template.id,
      'certificate_type', v_template.certificate_type,
      'board_code',       v_template.board_code,
      'language',         v_template.language,
      'version',          v_template.version,
      'status',           'issued',
      'title',            v_template.title,
      'body_html',        v_template.body_html,
      'page_size',        v_template.page_size
    ),
    'tenant', jsonb_build_object('name', v_e.tenant_name, 'name_ur', v_e.tenant_name_ur),
    'campus', jsonb_build_object('name', v_e.campus_name, 'name_ur', v_e.campus_name_ur,
                                 'code', v_e.campus_code, 'city', v_e.campus_city),
    'letterhead_storage_path',
      (public.resolve_branding(v_e.campus_id, 'letterhead'::public.branding_asset_type)) ->> 'storage_path',
    'logo_storage_path',
      (public.resolve_branding(v_e.campus_id, 'logo'::public.branding_asset_type)) ->> 'storage_path',
    'seal', v_seal,
    'values', v_values
  );

  insert into public.certificate_issue (
    tenant_id, campus_id, student_id, enrolment_id, session_id, certificate_type,
    serial_no, template_id, template_version, language, pdf_path, payload_snapshot, issued_by,
    signing_identity_id, override_reason, override_by, override_at
  ) values (
    v_e.tenant_id, v_e.campus_id, v_e.student_id, p_enrolment_id, v_e.session_id, 'transfer',
    v_serial, v_template.id, v_template.version, v_template.language, v_pdf_path, v_snapshot, v_uid,
    v_identity_id, v_clean_override, v_override_by, v_override_at
  )
  returning id into v_issue_id;

  update public.enrolment
     set status = 'transferred',
         left_on = p_leaving_date,
         tc_issued_at = clock_timestamp(),
         tc_certificate_issue_id = v_issue_id
   where id = p_enrolment_id;

  return jsonb_build_object(
    'issue_id',            v_issue_id,
    'serial_no',           v_serial,
    'pdf_path',            v_pdf_path,
    'certificate_type',    'transfer',
    'status',              'issued',
    'template_id',         v_template.id,
    'template_version',    v_template.version,
    'language',            v_template.language,
    'signing_identity_id', v_identity_id,
    'payload_snapshot',    v_snapshot,
    'override_reason',     v_clean_override,
    'dues_cleared',        v_dues_cleared
  );
end;
$function$;

-- Owner dashboard: billed is the month's own charges; received is net of payments reversed in the same period; receivable is what is still unpaid.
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
    'bad_debt_month_paisa', (select coalesce(sum(amount_paisa), 0) from public.fee_bad_debt b, d where b.written_off_on >= d.month_start and b.written_off_on < d.next_month),
    'bad_debt_total_paisa', (select coalesce(sum(amount_paisa), 0) from public.fee_bad_debt),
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

-- Billed and collected by month. A payment taken back counts against the month it was taken back in.
CREATE OR REPLACE FUNCTION public.fee_collection_by_month(p_from date, p_to date)
 RETURNS TABLE(month date, billed_paisa bigint, collected_paisa bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with months as (
    select generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')::date as month
  )
  select m.month,
         coalesce((select sum(c.net_paisa - c.arrears_paisa) from public.fee_challan c
                    where date_trunc('month', c.billing_period) = m.month and c.status <> 'cancelled' and c.deleted_at is null), 0)::bigint,
         coalesce((select sum(p.amount_paisa) from public.fee_payment p
                    where date_trunc('month', p.value_date) = m.month and p.mode <> 'adjustment'), 0)::bigint
         - coalesce((select sum(l.amount_paisa) from public.fee_ledger l
                      join public.fee_ledger o on o.id = l.reversal_of_id and o.entry_type = 'payment'
                      left join public.fee_payment rp on o.source_type = 'fee_payment' and rp.id = o.source_id
                     where l.entry_type = 'reversal' and date_trunc('month', l.value_date) = m.month
                       and coalesce(rp.mode::text, '') <> 'adjustment'), 0)::bigint
    from months m
   order by m.month;
$function$;

-- A reversed payment has nothing left to allocate.
CREATE OR REPLACE FUNCTION public.allocate_payment(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_payment         public.fee_payment%rowtype;
  v_available       bigint;
  v_challan         record;
  v_this_alloc      bigint;
  v_total_allocated bigint := 0;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_payment from public.fee_payment where id = p_payment_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform app.fn_assert_campus_access(v_payment.campus_id);
  if v_payment.reversed_at is not null then
    raise exception 'PAYMENT_REVERSED' using errcode = '55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('payment-alloc:' || v_payment.enrolment_id::text, 0));

  select v_payment.amount_paisa - coalesce(sum(amount_paisa), 0) into v_available
    from public.fee_payment_allocation where payment_id = p_payment_id;

  for v_challan in
    select id from public.fee_challan
     where enrolment_id = v_payment.enrolment_id and status in ('unpaid', 'part_paid')
     order by billing_period asc
  loop
    exit when v_available <= 0;
    v_this_alloc := app.fn_allocate_to_challan(p_payment_id, v_challan.id, v_available);
    v_available := v_available - v_this_alloc;
    v_total_allocated := v_total_allocated + v_this_alloc;
  end loop;

  return jsonb_build_object('payment_id', p_payment_id, 'allocated', v_total_allocated, 'unallocated', v_available);
end;
$function$;

-- Money from a reversed payment is not an advance.
CREATE OR REPLACE FUNCTION public.apply_advance_credit(p_enrolment_id uuid, p_challan_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id      uuid;
  v_challan_tenant uuid;
  v_net_paisa      bigint;
  v_credit_pay     record;
  v_this_alloc     bigint;
  v_total_applied  bigint := 0;
  v_remaining_need bigint;
  v_campus_id      uuid;
  v_challan_enrol  uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select tenant_id, campus_id into v_tenant_id, v_campus_id from public.enrolment where id = p_enrolment_id;
  if v_tenant_id is null or v_tenant_id <> app.auth_tenant_id() then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  select tenant_id, enrolment_id into v_challan_tenant, v_challan_enrol from public.fee_challan where id = p_challan_id;
  if v_challan_tenant is null or v_challan_tenant <> app.auth_tenant_id() or v_challan_enrol <> p_enrolment_id then
    raise exception 'CHALLAN_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_campus_access(v_campus_id);
  select coalesce(sum(net_paisa), 0) into v_net_paisa
    from public.fee_challan_line where challan_id = p_challan_id and line_type in ('charge', 'late_fee');

  perform pg_advisory_xact_lock(hashtextextended('payment-alloc:' || p_enrolment_id::text, 0));

  for v_credit_pay in
    select fp.id, fp.amount_paisa - coalesce(sum(fpa.amount_paisa), 0) as unallocated
      from public.fee_payment fp
      left join public.fee_payment_allocation fpa on fpa.payment_id = fp.id
     where fp.enrolment_id = p_enrolment_id and fp.reversed_at is null
     group by fp.id, fp.amount_paisa, fp.received_at
    having fp.amount_paisa - coalesce(sum(fpa.amount_paisa), 0) > 0
     order by fp.received_at asc
  loop
    select coalesce(sum(amount_paisa), 0) into v_remaining_need from public.fee_payment_allocation where challan_id = p_challan_id;
    v_remaining_need := v_net_paisa - v_remaining_need;
    exit when v_remaining_need <= 0;

    v_this_alloc := app.fn_allocate_to_challan(v_credit_pay.id, p_challan_id, least(v_credit_pay.unallocated, v_remaining_need)::bigint);
    v_total_applied := v_total_applied + v_this_alloc;
  end loop;

  return v_total_applied;
end;
$function$;

-- A cancelled receipt is not printed again.
CREATE OR REPLACE FUNCTION public.print_receipt(p_receipt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_receipt  public.fee_receipt%rowtype;
  v_payment  public.fee_payment%rowtype;
  v_student  record;
  v_balance  bigint;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_receipt from public.fee_receipt where id = p_receipt_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'RECEIPT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_campus_access(v_receipt.campus_id);
  if v_receipt.voided_at is not null then
    raise exception 'RECEIPT_CANCELLED' using errcode = '55000',
      hint = 'The payment behind this receipt was reversed.';
  end if;

  update public.fee_receipt set printed_count = printed_count + 1 where id = p_receipt_id
  returning * into v_receipt;

  insert into public.fee_receipt_print_log (receipt_id, printed_by) values (p_receipt_id, auth.uid());

  select * into v_payment from public.fee_payment where id = v_receipt.payment_id;
  select s.name_en, s.gr_number into v_student
    from public.enrolment e join public.student s on s.id = e.student_id
   where e.id = v_payment.enrolment_id;
  v_balance := public.student_balance(v_payment.enrolment_id);

  return jsonb_build_object(
    'receipt_no', v_receipt.receipt_no,
    'student_name', v_student.name_en,
    'gr_number', v_student.gr_number,
    'amount_paisa', v_payment.amount_paisa,
    'amount_words', public.amount_in_words(v_payment.amount_paisa),
    'value_date', v_payment.value_date,
    'post_payment_outstanding_paisa', greatest(v_balance, 0),
    'printed_count', v_receipt.printed_count,
    'is_duplicate', v_receipt.printed_count > 1
  );
end;
$function$;

-- Shift totals leave out a payment that was reversed before the shift was closed. A shift that is already closed and counted keeps its figures.
CREATE OR REPLACE FUNCTION public.counter_session_totals(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.cash_counter_session%rowtype;
  v_fee_count int;
  v_fee_cash bigint;
  v_adm_count int;
  v_adm_cash bigint;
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

  return jsonb_build_object(
    'receipt_count', v_fee_count + v_adm_count,
    'cash_total_paisa', v_fee_cash + v_adm_cash,
    'admission_cash_paisa', v_adm_cash
  );
end;
$function$;

-- Outstanding drill-down: own unpaid amount per challan (a paid challan that carried arrears no longer appears).
create or replace view public.v_drilldown_outstanding with (security_invoker = true) as
 SELECT c.tenant_id,
    c.campus_id,
    ca.name AS campus_name,
    c.id AS challan_id,
    c.challan_no,
    e.student_id,
    st.gr_number,
    st.name_en AS student_name,
    cl.name_en AS class_name,
    sec.name AS section_name,
    c.issue_date,
    c.due_date,
    ((c.net_paisa - c.arrears_paisa)::numeric - COALESCE(a.paid, 0::numeric))::bigint AS balance_paisa,
    app.fn_karachi_today() - c.due_date AS age_days,
        CASE
            WHEN (app.fn_karachi_today() - c.due_date) <= 30 THEN '0_30'::text
            WHEN (app.fn_karachi_today() - c.due_date) <= 60 THEN '31_60'::text
            ELSE '60_plus'::text
        END AS bucket
   FROM fee_challan c
     JOIN enrolment e ON e.id = c.enrolment_id
     JOIN student st ON st.id = e.student_id
     JOIN class_level cl ON cl.id = e.class_level_id
     JOIN class_section sec ON sec.id = e.section_id
     JOIN campus ca ON ca.id = c.campus_id
     LEFT JOIN LATERAL ( SELECT sum(al.amount_paisa) AS paid
           FROM fee_payment_allocation al
          WHERE al.challan_id = c.id) a ON true
  WHERE c.deleted_at IS NULL AND c.status <> 'cancelled'::fee_challan_status AND ((c.net_paisa - c.arrears_paisa)::numeric - COALESCE(a.paid, 0::numeric)) > 0::numeric AND app.fn_drilldown_role_ok('outstanding'::text);

-- ── 10b. how many challans each class and section has for a month (FIN-13) ────────────────────
-- The Challans screen uses this to offer one file per class or section when a month has more
-- challans than one PDF takes. It reads through the caller's own access.
create or replace function public.challan_print_groups(p_campus_id uuid, p_period date)
returns table (class_level_id uuid, class_name text, class_ordinal integer, section_id uuid, section_name text, challans bigint)
language sql
stable
set search_path = ''
as $$
  select cl.id, cl.name_en, cl.ordinal, cs.id, cs.name, count(*)::bigint
    from public.fee_challan c
    join public.enrolment e on e.id = c.enrolment_id
    join public.class_level cl on cl.id = e.class_level_id
    join public.class_section cs on cs.id = e.section_id
   where c.campus_id = p_campus_id and c.billing_period = date_trunc('month', p_period)::date
     and c.deleted_at is null and c.status <> 'cancelled'
   group by cl.id, cl.name_en, cl.ordinal, cs.id, cs.name
   order by cl.ordinal, cs.name;
$$;
revoke all on function public.challan_print_groups(uuid, date) from public, anon;
grant execute on function public.challan_print_groups(uuid, date) to authenticated, service_role;

-- ── 10c. collection export: a payment taken back is its own row (FIN-09) ───────────────────────
-- The day a payment was taken keeps its row, as the daily collection report and the cash book
-- do. The reversal is a second row on the day it happened, with the amount negative, so the
-- file adds up to the money actually kept.
create or replace function app.fn_export_fee_collection(p_params jsonb, p_offset integer, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('owner', 'super_admin', 'accountant', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) - 'payment_id' - 'part' order by x.value_date, x.payment_id, x.part)
      from (
        select u.*
          from (
            select p.value_date, st.gr_number, st.name_en as student_name, p.amount_paisa, p.mode::text as mode, p.reference_no,
                   p.id as payment_id, 0 as part
              from public.fee_payment p
              join public.enrolment e on e.id = p.enrolment_id
              join public.student st on st.id = e.student_id
             where p.tenant_id = (select app.auth_tenant_id()) and p.campus_id = any(app.auth_campus_ids())
            union all
            select (p.reversed_at at time zone 'Asia/Karachi')::date, st.gr_number, st.name_en, -p.amount_paisa, p.mode::text,
                   'Reversed: ' || coalesce(p.reversal_reason, ''), p.id, 1
              from public.fee_payment p
              join public.enrolment e on e.id = p.enrolment_id
              join public.student st on st.id = e.student_id
             where p.tenant_id = (select app.auth_tenant_id()) and p.campus_id = any(app.auth_campus_ids())
               and p.reversed_at is not null
          ) u
         where (p_params ->> 'from' is null or u.value_date >= (p_params ->> 'from')::date)
           and (p_params ->> 'to' is null or u.value_date <= (p_params ->> 'to')::date)
         order by u.value_date, u.payment_id, u.part
         offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 10000)
      ) x
  ), '[]'::jsonb);
end;
$$;

-- ── 11. who may run what ──────────────────────────────────────────────────────────────────────
revoke all on function app.fn_challan_own_due_raw(uuid) from public, anon, authenticated;
revoke all on function app.fn_late_fee_unposted_raw(uuid, date) from public, anon, authenticated;
revoke all on function app.fn_challan_due_now_raw(uuid, date) from public, anon, authenticated;
revoke all on function app.fn_late_fee_head(uuid) from public, anon, authenticated;
revoke all on function app.fn_refresh_challan_status(uuid) from public, anon, authenticated;
revoke all on function app.fn_sync_late_fee_line(uuid) from public, anon, authenticated;
revoke all on function app.fn_post_late_fee(uuid, date, uuid) from public, anon, authenticated;
revoke all on function app.fn_post_late_fees(uuid, date) from public, anon, authenticated;
grant execute on function app.fn_challan_own_due_raw(uuid), app.fn_late_fee_unposted_raw(uuid, date),
  app.fn_challan_due_now_raw(uuid, date), app.fn_late_fee_head(uuid), app.fn_refresh_challan_status(uuid),
  app.fn_sync_late_fee_line(uuid), app.fn_post_late_fee(uuid, date, uuid), app.fn_post_late_fees(uuid, date) to service_role;

revoke all on function app.fn_portal_challan_dues(uuid) from public, anon;
grant execute on function app.fn_portal_challan_dues(uuid) to authenticated, service_role;

-- ── 12. the nightly late-fee job (FIN-08) ─────────────────────────────────────────────────────
-- 00:10 in Pakistan. Posts, for every unpaid challan past its due date, the late fee its campus
-- rule sets and that is not on the ledger yet. Campuses without a rule are not touched.
insert into app.scheduled_job (jobname, schedule, command, purpose, effect) values
  ('fees_apply_late_fee', '10 19 * * *', 'select public.apply_late_fees((now() at time zone ''Asia/Karachi'')::date);',
   'Adds the late fee to unpaid challans that are past their due date, by each campus''s late-fee rule', 'charge')
on conflict (jobname) do update
  set schedule = excluded.schedule,
      command = excluded.command,
      purpose = excluded.purpose,
      effect = excluded.effect,
      updated_at = clock_timestamp();

select * from app.ensure_schedules();
