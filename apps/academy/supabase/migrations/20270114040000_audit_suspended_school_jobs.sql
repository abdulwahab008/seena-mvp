-- Audit step 3.30 (HR-17): a school that is suspended or closed is left alone.
--
-- What was wrong
--   Suspending a school stopped its people signing in (the token hook checks the status) and
--   nothing else. Every background job went on working on it: library fines were added each
--   night to loans nobody could mark as returned, monthly hostel and transport fees were
--   posted, fee reminders and digests were queued and sent, complaints and show-cause notices
--   were marked late while nobody could answer them, staff exits were started, old records
--   were purged, and its attendance devices and vehicle trackers went on writing rows.
--
-- What this does
--   Each function below is its definition as it stood, with one condition added: the school
--   is not suspended and not closed (app.fn_tenant_is_served, below).
--     charges     asset_depreciation_cron, fn_post_hostel_month, fn_post_transport_month,
--                 accrue_library_fines
--     messages    claim_message_batch (nothing is sent), fees_reminder_escalation and
--                 dispatch_due_digests (nothing is queued)
--     devices     verify_gps_credential, ingest_vehicle_pings, ingest_biometric_punches
--     purges      hostel_visitor_retention_purge, purge_soft_deleted_records
--                 (retention_purge_nightly was done in 20270114010000)
--     records     initiate_contract_expiry_exits
--     deadlines   escalate_tickets, flag_overdue_showcause
--   The periods a school was not served are recorded (tenant_inactive_period), so that
--   library fines, which are worked out per day overdue, leave those days out when the school
--   comes back. The outbox is cleared on every change of status.
--
-- Left as they are, on purpose
--   * Payment notices from a gateway are still accepted: a parent's money has moved, and the
--     record of it must not be lost because the school is suspended.
--   * Delivery receipts, and jobs that only recompute figures, re-lock marks, expire links or
--     payment attempts, or switch off the logins of students who left: they charge nobody and
--     send nothing.
--   * Jobs that raise an in-app alert (gate pass overdue, document expiring, stock low): the
--     alert is true, nobody is sent anything, and it is there when the school returns.

set lock_timeout = '5s';

-- ── the periods a school was not being served ─────────────────────────────────────────────
create table public.tenant_inactive_period (
  id        uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenant(id) on delete cascade,
  from_at   timestamptz not null,
  to_at     timestamptz,
  constraint ck_tenant_inactive_period_order check (to_at is null or to_at >= from_at)
);
comment on table public.tenant_inactive_period is
  'When a school was suspended or closed, and when it became active again. Written by platform_set_tenant_status only. A log: the change of status itself is in the audit log.';
create unique index uq_tenant_inactive_period_open on public.tenant_inactive_period (tenant_id) where to_at is null;
create index idx_tenant_inactive_period_tenant on public.tenant_inactive_period (tenant_id, from_at);
alter table public.tenant_inactive_period enable row level security;
revoke all on public.tenant_inactive_period from public, anon, authenticated;
grant select on public.tenant_inactive_period to authenticated, service_role;
create policy tenant_inactive_period_platform_read on public.tenant_inactive_period for select to authenticated
  using ((select app.is_platform_admin()));
create policy portal_roles_blocked on public.tenant_inactive_period as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

-- A school that is suspended or closed today: the period starts now, the earliest moment this
-- can vouch for.
insert into public.tenant_inactive_period (tenant_id, from_at)
select t.id, now() from public.tenant t where t.status in ('suspended', 'closed')
on conflict do nothing;

-- Whether a calendar day (Pakistan time) fell in such a period. Both end days count.
create or replace function app.fn_tenant_inactive_on(p_tenant uuid, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.tenant_inactive_period p
     where p.tenant_id = p_tenant
       and (p.from_at at time zone 'Asia/Karachi')::date <= p_day
       and (p.to_at is null or (p.to_at at time zone 'Asia/Karachi')::date >= p_day));
$$;
revoke execute on function app.fn_tenant_inactive_on(uuid, date) from public, anon, authenticated;
grant execute on function app.fn_tenant_inactive_on(uuid, date) to service_role;

-- Whether background work is done for a school: it exists, and is neither suspended nor closed.
-- (A purge needs more than this: an active school. See app.fn_tenant_is_active.)
create or replace function app.fn_tenant_is_served(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tenant t where t.id = p_tenant and t.status not in ('suspended', 'closed') and t.deleted_at is null);
$$;
revoke execute on function app.fn_tenant_is_served(uuid) from public, anon, authenticated;
grant execute on function app.fn_tenant_is_served(uuid) to service_role;

-- ── the functions ─────────────────────────────────────────────────────────────────────────
-- charge: monthly depreciation
CREATE OR REPLACE FUNCTION public.asset_depreciation_cron()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant record;
  v_total  int := 0;
  v_res    jsonb;
begin
  for v_tenant in select distinct a.tenant_id from public.asset a where a.status in ('active', 'in_repair') and app.fn_tenant_is_served(a.tenant_id) loop
    v_res := app.fn_run_depreciation(v_tenant.tenant_id, null, (date_trunc('month', now() at time zone 'Asia/Karachi') - interval '1 month')::date);
    v_total := v_total + (v_res ->> 'posted')::int;
  end loop;
  return v_total;
end;
$function$;

-- charge: monthly hostel fee
CREATE OR REPLACE FUNCTION app.fn_post_hostel_month(p_tenant uuid, p_month date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ms date := date_trunc('month', p_month)::date;
  v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  r    record;
  v_n  int := 0;
begin
  for r in
    select distinct a.student_id from public.hostel_allocation a
     where (p_tenant is null or a.tenant_id = p_tenant) and a.starts_on <= v_me and coalesce(a.ends_on, v_me) >= v_ms
       and app.fn_tenant_is_served(a.tenant_id)
  loop
    v_n := v_n + app.fn_hostel_post_student(r.student_id, v_ms);
  end loop;
  return v_n;
end;
$function$;

-- charge: monthly transport fee
CREATE OR REPLACE FUNCTION app.fn_post_transport_month(p_tenant uuid, p_month date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ms date := date_trunc('month', p_month)::date;
  v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  r    record;
  v_n  int := 0;
begin
  for r in
    select a.id from public.transport_allocation a
     where (p_tenant is null or a.tenant_id = p_tenant) and a.starts_on <= v_me and coalesce(a.ends_on, v_me) >= v_ms
       and a.tenant_id in (select t.id from public.tenant t where t.status not in ('suspended', 'closed') and t.deleted_at is null and app.feature_enabled_for(t.id, 'module.transport'))
     order by a.starts_on, a.created_at
  loop
    v_n := v_n + app.fn_transport_post_allocation(r.id, v_ms);
  end loop;
  return v_n;
end;
$function$;

-- charge: daily library fines
CREATE OR REPLACE FUNCTION public.accrue_library_fines(p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_date     date := coalesce(p_date, (now() at time zone 'Asia/Karachi')::date);
  v_loan     record;
  v_before   bigint;
  v_after    bigint;
  v_loans    int := 0;
  v_blocked  int := 0;
  b          record;
  v_pol      public.library_borrower_policy%rowtype;
  v_title    text;
begin
  create temp table if not exists pg_temp.lib_fine_before (tenant_id uuid, borrower_id uuid, campus_id uuid, amount bigint) on commit drop;
  truncate pg_temp.lib_fine_before;
  insert into pg_temp.lib_fine_before
  select f.tenant_id, f.borrower_id, f.campus_id, sum(f.amount) from public.library_fine f where f.status = 'outstanding' group by f.tenant_id, f.borrower_id, f.campus_id;
  select count(*) into v_before from public.library_fine;

  for v_loan in
    select l.id from public.library_loan l
     where l.returned_at is null and l.due_on < v_date and app.fn_tenant_is_served(l.tenant_id)
     order by l.due_on, l.id for update skip locked
  loop
    perform app.fn_library_accrue_loan(v_loan.id, v_date);
    v_loans := v_loans + 1;
  end loop;
  select count(*) into v_after from public.library_fine;

  -- borrowers pushed over their block threshold by this run
  for b in
    select a.tenant_id, a.borrower_id, a.campus_id, a.amount as after_amount, coalesce(bf.amount, 0) as before_amount
      from (select f.tenant_id, f.borrower_id, f.campus_id, sum(f.amount) as amount from public.library_fine f where f.status = 'outstanding' group by f.tenant_id, f.borrower_id, f.campus_id) a
      left join pg_temp.lib_fine_before bf on bf.tenant_id = a.tenant_id and bf.borrower_id = a.borrower_id and bf.campus_id = a.campus_id
     where a.amount > coalesce(bf.amount, 0)
  loop
    v_pol := app.fn_library_resolve_policy(b.tenant_id, b.borrower_id, v_date::timestamp at time zone 'Asia/Karachi' + interval '12 hours', null);
    if v_pol.block_threshold is not null and b.after_amount >= v_pol.block_threshold and b.before_amount < v_pol.block_threshold then
      v_blocked := v_blocked + 1;
      perform app.fn_library_notify(b.tenant_id, b.campus_id, b.borrower_id, 'library_blocked', 'Library borrowing suspended',
                                    'Unpaid library fines of PKR ' || to_char(b.after_amount / 100.0, 'FM999,999,990') || ' have reached the limit. Please clear them at the library to borrow again.',
                                    'library_block:' || b.borrower_id || ':' || v_date);
    end if;
  end loop;

  return jsonb_build_object('date', v_date, 'loans_processed', v_loans, 'rows_added', v_after - v_before, 'newly_blocked', v_blocked);
end;
$function$;

-- charge: the days a school was suspended are left out when fines catch up
CREATE OR REPLACE FUNCTION app.fn_library_accrue_loan(p_loan_id uuid, p_thru date)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_l            public.library_loan%rowtype;
  v_rate         bigint;
  v_cap          bigint;
  v_working_only boolean;
begin
  select * into v_l from public.library_loan where id = p_loan_id;
  if not found then
    return 0;
  end if;
  v_rate := coalesce((v_l.policy_snapshot ->> 'fine_per_day')::bigint, 0);
  v_cap := (v_l.policy_snapshot ->> 'fine_cap')::bigint;
  v_working_only := coalesce((v_l.policy_snapshot ->> 'count_working_days_only')::boolean, false);

  if v_rate > 0 and p_thru > v_l.due_on then
    insert into public.library_fine (tenant_id, campus_id, loan_id, borrower_id, accrual_date, days_overdue, amount)
    select v_l.tenant_id, v_l.campus_id, v_l.id, v_l.borrower_id, y.d, y.idx::int,
           case when v_cap is null then v_rate else least(v_rate, greatest(v_cap - v_rate * (y.idx - 1), 0)) end
      from (
        select x.d, x.flag, sum(case when x.flag then 1 else 0 end) over (order by x.d) as idx
          from (
            select g::date as d, (not v_working_only or app.fn_library_is_open_day(v_l.campus_id, g::date))
                   -- a day the school was not being served is not a day overdue: nobody could record a return
                   and not app.fn_tenant_inactive_on(v_l.tenant_id, g::date) as flag
              from generate_series((v_l.due_on + 1)::timestamp, p_thru::timestamp, interval '1 day') g
          ) x
      ) y
     where y.flag and case when v_cap is null then v_rate else least(v_rate, greatest(v_cap - v_rate * (y.idx - 1), 0)) end > 0
    on conflict (loan_id, accrual_date) do nothing;
  end if;
  return coalesce((select sum(amount) from public.library_fine where loan_id = p_loan_id), 0)::bigint;
end;
$function$;

-- messages: nothing is sent in the name of a school that is not being served
CREATE OR REPLACE FUNCTION public.claim_message_batch(p_worker_id uuid, p_limit integer DEFAULT 50, p_tenant_id uuid DEFAULT NULL::uuid, p_channel comm_channel DEFAULT NULL::comm_channel)
 RETURNS SETOF message
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_limit int := coalesce(p_limit, 50);
begin
  p_tenant_id := app.fn_comm_scope_tenant(p_tenant_id);
  -- This function returns whole messages. From a school's own session it is therefore only for
  -- the people who may read the outbox (section 6); the worker and the scheduler have no school
  -- session and are not affected.
  if app.auth_tenant_id() is not null and not app.fn_front_desk_staff() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_limit < 1 then
    v_limit := 1;
  elsif v_limit > 500 then
    v_limit := 500;
  end if;

  with due as (
    select m.id, m.tenant_id, m.channel, m.message_class, m.recipient_phone, m.recipient_email
    from public.message m
    where m.status = 'queued'
      and m.scheduled_at <= clock_timestamp()
      and (p_tenant_id is null or m.tenant_id = p_tenant_id)
      and (p_channel is null or m.channel = p_channel)
      and m.tenant_id in (select tn.id from public.tenant tn where tn.status not in ('suspended', 'closed') and tn.deleted_at is null)
    order by m.scheduled_at asc, m.id asc
    limit v_limit * 2
    for update skip locked
  ),
  quiet as (
    select t.tenant_id, public.get_next_quiet_window_end(t.tenant_id) as until
    from (select distinct tenant_id from due) t
    where public.is_quiet_now(t.tenant_id)
  ),
  judged as (
    select d.id,
           app.fn_message_opted_out(d.tenant_id, d.channel, d.recipient_phone, d.recipient_email, d.message_class) as opted_out,
           case when app.fn_class_waits_for_quiet_hours(d.message_class) then q.until end as hold_until
    from due d
    left join quiet q on q.tenant_id = d.tenant_id
  )
  update public.message m
  set status = case when j.opted_out then 'cancelled'::public.message_status else m.status end,
      final_status = case when j.opted_out then 'cancelled'::public.message_status else m.final_status end,
      scheduled_at = case when j.opted_out then m.scheduled_at else greatest(j.hold_until, clock_timestamp() + interval '1 minute') end,
      metadata = coalesce(m.metadata, '{}'::jsonb) || case
        when j.opted_out then jsonb_build_object('skip_reason', 'opted_out', 'skipped_at', clock_timestamp())
        else jsonb_build_object('held_for', 'quiet_hours', 'held_at', clock_timestamp())
      end,
      updated_at = clock_timestamp()
  from judged j
  where m.id = j.id
    and (j.opted_out or j.hold_until is not null);

  return query
  with quiet_tenants as materialized (
    select t.tenant_id
    from (
      select distinct m.tenant_id
      from public.message m
      where m.status = 'queued'
        and m.scheduled_at <= clock_timestamp()
        and (p_tenant_id is null or m.tenant_id = p_tenant_id)
        and (p_channel is null or m.channel = p_channel)
      and m.tenant_id in (select tn.id from public.tenant tn where tn.status not in ('suspended', 'closed') and tn.deleted_at is null)
    ) t
    where public.is_quiet_now(t.tenant_id)
  ),
  locked_messages as (
    select m.id
    from public.message m
    where m.status = 'queued'
      and m.scheduled_at <= clock_timestamp()
      and (p_tenant_id is null or m.tenant_id = p_tenant_id)
      and (p_channel is null or m.channel = p_channel)
      and m.tenant_id in (select tn.id from public.tenant tn where tn.status not in ('suspended', 'closed') and tn.deleted_at is null)
      and not app.fn_message_opted_out(m.tenant_id, m.channel, m.recipient_phone, m.recipient_email, m.message_class)
      and not (app.fn_class_waits_for_quiet_hours(m.message_class) and m.tenant_id in (select qt.tenant_id from quiet_tenants qt))
    order by m.scheduled_at asc, m.id asc
    limit v_limit
    for update skip locked
  )
  update public.message m
  set status = 'claimed',
      claimed_at = clock_timestamp(),
      claimed_by = p_worker_id,
      updated_at = clock_timestamp()
  from locked_messages lm
  where m.id = lm.id
  returning m.*;
end;
$function$;

-- messages: fee reminders are not queued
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
    select * from public.fee_reminder_rule where is_active and (p_tenant_id is null or tenant_id = p_tenant_id) and app.fn_tenant_is_served(tenant_id) order by tenant_id, offset_days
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

-- messages: digests are not queued
CREATE OR REPLACE FUNCTION public.dispatch_due_digests(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s        record;
  v_local  timestamp;
  v_slot   timestamptz;
  v_id     uuid;
  v_pay    jsonb;
  v_tmpl   public.wa_template;
  v_chan   text;
  v_tname  text;
  v_empty  boolean;
  v_n      int := 0;
begin
  for s in
    select sub.* from public.report_subscription sub
      join public.app_user u on u.user_id = sub.user_id and u.status = 'active'
     where sub.is_active and app.fn_tenant_is_served(sub.tenant_id)
  loop
    v_local := p_now at time zone s.timezone;
    v_slot := (v_local::date + s.run_at_local) at time zone s.timezone;
    if not (v_slot <= p_now and p_now < v_slot + interval '30 minutes') then
      continue;
    end if;
    if s.cadence = 'weekly' and extract(isodow from v_local)::int <> coalesce((s.params_json ->> 'weekday')::int, 1) then continue; end if;
    if s.cadence = 'monthly' and extract(day from v_local)::int <> coalesce((s.params_json ->> 'day_of_month')::int, 1) then continue; end if;

    v_pay := app.fn_digest_build(s.tenant_id, s.user_id, s.report_key, s.params_json);
    v_empty := coalesce((v_pay ->> 'row_count')::int, 0) = 0;
    v_chan := s.channel;
    v_tname := null;
    if v_chan = 'whatsapp' then
      v_tmpl := app.fn_digest_wa_template(s.tenant_id, s.report_key, s.language_code);
      if v_tmpl.id is null then
        -- the template was withdrawn since the subscription was saved: never free-form, go straight to SMS
        v_chan := 'sms';
      else
        v_tname := v_tmpl.meta_template_name;
      end if;
    end if;

    insert into public.report_delivery (tenant_id, subscription_id, scheduled_for, attempt_no, status, next_attempt_at, payload, channel_used, template_name, variables)
    values (s.tenant_id, s.id, v_slot, 1,
            case when v_empty then 'skipped_empty' else 'pending' end,
            case when v_empty then null else v_slot end,
            v_pay, v_chan, v_tname, case when v_chan = 'whatsapp' then v_pay -> 'variables' else null end)
    on conflict (subscription_id, scheduled_for, attempt_no) do nothing
    returning id into v_id;
    if v_id is null then continue; end if;
    v_n := v_n + 1;

    if v_chan = 'in_app' and not v_empty then
      insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
      values (s.tenant_id, s.user_id, 'report_digest', 'Group daily summary', v_pay ->> 'text', '/dashboard/owner');
      update public.report_delivery set status = 'sent', delivered_at = p_now, next_attempt_at = null, provider_msg_id = 'in_app:' || v_id where id = v_id;
    end if;
  end loop;
  return v_n;
end;
$function$;

-- device data: a GPS key of a school that is not active opens nothing
CREATE OR REPLACE FUNCTION public.verify_gps_credential(p_key text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.tenant_id
    from public.transport_gps_credential c
   where c.active
     and app.fn_tenant_is_served(c.tenant_id)
     and p_key ~ '^[0-9a-f-]{36}\.[0-9a-f]{48}$'
     and c.id = split_part(p_key, '.', 1)::uuid
     and c.secret_hash = encode(extensions.digest(split_part(p_key, '.', 2), 'sha256'), 'hex');
$function$;

-- device data: GPS pings
CREATE OR REPLACE FUNCTION public.ingest_vehicle_pings(p_tenant_id uuid, p_pings jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ev        jsonb;
  v_veh     public.transport_vehicle%rowtype;
  v_ts      timestamptz;
  v_lat     numeric;
  v_lng     numeric;
  v_speed   numeric;
  v_head    numeric;
  v_acc int := 0; v_dup int := 0; v_rej int := 0;
  v_rows int;
begin
  if not app.fn_tenant_is_served(p_tenant_id) then
    raise exception 'TENANT_NOT_ACTIVE' using errcode = '55000';
  end if;
  if not app.feature_enabled_for(p_tenant_id, 'transport_gps') then
    raise exception 'FEATURE_OFF' using errcode = '42501';
  end if;
  if jsonb_typeof(p_pings) <> 'array' then
    raise exception 'PINGS_INVALID' using errcode = '22023';
  end if;
  if jsonb_array_length(p_pings) > 100 then
    raise exception 'BATCH_TOO_LARGE' using errcode = '22023';
  end if;
  for ev in select * from jsonb_array_elements(p_pings) loop
    begin
      v_ts := (ev ->> 'device_ts')::timestamptz;
      v_lat := (ev ->> 'lat')::numeric;
      v_lng := (ev ->> 'lng')::numeric;
      v_speed := nullif(ev ->> 'speed_kmh', '')::numeric;
      v_head := nullif(ev ->> 'heading', '')::numeric;
      if v_lat not between -90 and 90 or v_lng not between -180 and 180 or v_ts > now() + interval '5 minutes' or v_ts < now() - interval '3 days'
         or coalesce(v_speed, 0) not between 0 and 300 or coalesce(v_head, 0) not between 0 and 360 then
        v_rej := v_rej + 1;
        continue;
      end if;
    exception when others then
      v_rej := v_rej + 1;
      continue;
    end;
    select * into v_veh from public.transport_vehicle
     where tenant_id = p_tenant_id
       and ((ev ->> 'vehicle_id') is not null and id = (ev ->> 'vehicle_id')::uuid or (ev ->> 'vehicle_id') is null and reg_no = upper(btrim(ev ->> 'reg_no')));
    if not found then
      v_rej := v_rej + 1;
      continue;
    end if;
    perform app.fn_ensure_ping_partition((v_ts at time zone 'UTC')::date);
    insert into public.transport_vehicle_ping (tenant_id, vehicle_id, lat, lng, speed_kmh, heading, pinged_at)
    values (p_tenant_id, v_veh.id, v_lat, v_lng, v_speed, v_head::smallint, v_ts)
    on conflict (vehicle_id, pinged_at) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      v_dup := v_dup + 1;
      continue;
    end if;
    v_acc := v_acc + 1;
    insert into public.transport_vehicle_position_latest (vehicle_id, tenant_id, campus_id, lat, lng, speed_kmh, heading, pinged_at, updated_at)
    values (v_veh.id, p_tenant_id, v_veh.campus_id, v_lat, v_lng, v_speed, v_head::smallint, v_ts, now())
    on conflict (vehicle_id) do update
      set lat = excluded.lat, lng = excluded.lng, speed_kmh = excluded.speed_kmh, heading = excluded.heading, pinged_at = excluded.pinged_at, updated_at = now()
      where public.transport_vehicle_position_latest.pinged_at < excluded.pinged_at;
  end loop;
  return jsonb_build_object('accepted', v_acc, 'duplicates', v_dup, 'rejected', v_rej);
end;
$function$;

-- device data: biometric punches
CREATE OR REPLACE FUNCTION public.ingest_biometric_punches(p_device_id uuid, p_punches jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dev      public.biometric_device%rowtype;
  e          jsonb;
  v_code     text;
  v_time     timestamptz;
  v_dir      text;
  v_rows     integer;
  v_inserted integer := 0;
  v_dups     integer := 0;
  v_unmatched integer := 0;
  v_rejected integer := 0;
  v_dates    date[] := '{}';
  v_date     date;
begin
  if p_punches is null or jsonb_typeof(p_punches) <> 'array' then
    raise exception 'PUNCHES_NOT_ARRAY' using errcode = '22023';
  end if;
  if jsonb_array_length(p_punches) > 1000 then
    raise exception 'BATCH_TOO_LARGE' using errcode = '54000';
  end if;
  select * into v_dev from public.biometric_device where id = p_device_id and is_active;
  if not found then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not app.fn_tenant_is_served(v_dev.tenant_id) then
    raise exception 'TENANT_NOT_ACTIVE' using errcode = '55000';
  end if;

  for e in select * from jsonb_array_elements(p_punches) loop
    begin
      v_code := nullif(btrim(e ->> 'code'), '');
      v_time := app.fn_biometric_parse_ts(e ->> 'time');
      v_dir := lower(coalesce(nullif(btrim(e ->> 'direction'), ''), 'unknown'));
      if v_dir not in ('in', 'out', 'unknown') then
        v_dir := 'unknown';
      end if;
      if v_code is null or v_time is null then
        v_rejected := v_rejected + 1;
        continue;
      end if;
    exception when others then
      v_rejected := v_rejected + 1;
      continue;
    end;

    if exists (select 1 from public.staff_device_map m where m.device_id = p_device_id and m.staff_device_code = v_code) then
      insert into public.staff_biometric_punch (tenant_id, campus_id, device_id, staff_device_code, punch_time, direction, raw)
      values (v_dev.tenant_id, v_dev.campus_id, p_device_id, v_code, v_time, v_dir, e)
      on conflict (device_id, staff_device_code, punch_time) do nothing;
      get diagnostics v_rows = row_count;
      if v_rows = 1 then
        v_inserted := v_inserted + 1;
        v_date := ((v_time - make_interval(secs => v_dev.clock_offset_seconds)) at time zone 'Asia/Karachi')::date;
        if not (v_date = any (v_dates)) then
          v_dates := v_dates || v_date;
        end if;
      else
        v_dups := v_dups + 1;
      end if;
    else
      insert into public.biometric_unmatched_punch (tenant_id, campus_id, device_id, staff_device_code, punch_time, direction, raw)
      values (v_dev.tenant_id, v_dev.campus_id, p_device_id, v_code, v_time, v_dir, e)
      on conflict (device_id, staff_device_code, punch_time) do nothing;
      get diagnostics v_rows = row_count;
      if v_rows = 1 then
        v_unmatched := v_unmatched + 1;
      else
        v_dups := v_dups + 1;
      end if;
    end if;
  end loop;

  update public.biometric_device set last_seen_at = clock_timestamp() where id = p_device_id;

  foreach v_date in array v_dates loop
    perform public.derive_staff_attendance_from_punches(v_dev.campus_id, v_date);
  end loop;

  return jsonb_build_object(
    'received', jsonb_array_length(p_punches), 'inserted', v_inserted, 'duplicates', v_dups,
    'unmatched', v_unmatched, 'rejected', v_rejected, 'derived_dates', to_jsonb(v_dates));
end;
$function$;

-- purge: hostel visitor records
CREATE OR REPLACE FUNCTION public.hostel_visitor_retention_purge(p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_n   int;
begin
  insert into public.storage_delete_queue (bucket, path)
  select 'hostel-visitor-photos', v.photo_path
    from public.hostel_visitor_log v
   where v.photo_path is not null
     and v.entered_at < v_now - make_interval(days => coalesce((app.fn_transport_setting(v.tenant_id, 'hostel.visitor_retention_days', '180'::jsonb))::text::int, 180))
     and app.fn_tenant_is_served(v.tenant_id)
  on conflict do nothing;
  delete from public.hostel_visitor_log v
   where v.entered_at < v_now - make_interval(days => coalesce((app.fn_transport_setting(v.tenant_id, 'hostel.visitor_retention_days', '180'::jsonb))::text::int, 180))
     and app.fn_tenant_is_served(v.tenant_id);
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

-- purge: soft-deleted students and enrolments
CREATE OR REPLACE FUNCTION public.purge_soft_deleted_records(p_older_than_days integer DEFAULT 91)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cutoff            timestamptz := now() - make_interval(days => p_older_than_days);
  v_enrolment         record;
  v_student           record;
  v_has_financial_ref boolean;
  v_purged_enrolments int := 0;
  v_held_enrolments   int := 0;
  v_purged_students   int := 0;
  v_held_students     int := 0;
begin
  if app.auth_tenant_id() is not null and app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- ── enrolments ──────────────────────────────────────────────────────
  for v_enrolment in
    select id, tenant_id from public.enrolment
     where deleted_at is not null and deleted_at < v_cutoff
       and (app.auth_tenant_id() is null or tenant_id = app.auth_tenant_id())
       and app.fn_tenant_is_served(tenant_id)
  loop
    v_has_financial_ref :=
      exists (select 1 from public.fee_plan where enrolment_id = v_enrolment.id)
      or exists (select 1 from public.fee_challan where enrolment_id = v_enrolment.id)
      or exists (select 1 from public.fee_ledger where enrolment_id = v_enrolment.id)
      or exists (select 1 from public.fee_payment where enrolment_id = v_enrolment.id)
      or exists (select 1 from public.concession_award where enrolment_id = v_enrolment.id);

    if v_has_financial_ref then
      insert into public.purge_hold (tenant_id, table_name, row_id, reason)
      values (v_enrolment.tenant_id, 'enrolment', v_enrolment.id, 'financial records reference this enrolment')
      on conflict (table_name, row_id) do update set reason = excluded.reason, flagged_at = now();
      v_held_enrolments := v_held_enrolments + 1;
    else
      begin
        delete from public.enrolment where id = v_enrolment.id;
        delete from public.purge_hold where table_name = 'enrolment' and row_id = v_enrolment.id;
        v_purged_enrolments := v_purged_enrolments + 1;
      exception
        when foreign_key_violation then
          insert into public.purge_hold (tenant_id, table_name, row_id, reason)
          values (v_enrolment.tenant_id, 'enrolment', v_enrolment.id, 'referenced by other records (foreign_key_violation)')
          on conflict (table_name, row_id) do update set reason = excluded.reason, flagged_at = now();
          v_held_enrolments := v_held_enrolments + 1;
      end;
    end if;
  end loop;

  -- ── students (only once every enrolment they had is actually gone —
  --    enrolment.student_id has no ON DELETE clause, so a remaining row,
  --    held or simply not old enough yet, blocks this by design) ────────
  for v_student in
    select id, tenant_id from public.student
     where deleted_at is not null and deleted_at < v_cutoff
       and (app.auth_tenant_id() is null or tenant_id = app.auth_tenant_id())
       and app.fn_tenant_is_served(tenant_id)
  loop
    if exists (select 1 from public.enrolment where student_id = v_student.id) then
      insert into public.purge_hold (tenant_id, table_name, row_id, reason)
      values (v_student.tenant_id, 'student', v_student.id, 'has remaining enrolment record(s)')
      on conflict (table_name, row_id) do update set reason = excluded.reason, flagged_at = now();
      v_held_students := v_held_students + 1;
    else
      begin
        -- gr_ledger is the permanent GR register — detached, not deleted,
        -- so the number stays legible in board correspondence forever.
        update public.gr_ledger set student_id = null where student_id = v_student.id;
        delete from public.student where id = v_student.id;
        delete from public.purge_hold where table_name = 'student' and row_id = v_student.id;
        v_purged_students := v_purged_students + 1;
      exception
        when foreign_key_violation then
          insert into public.purge_hold (tenant_id, table_name, row_id, reason)
          values (v_student.tenant_id, 'student', v_student.id, 'referenced by other records (foreign_key_violation)')
          on conflict (table_name, row_id) do update set reason = excluded.reason, flagged_at = now();
          v_held_students := v_held_students + 1;
      end;
    end if;
  end loop;

  return jsonb_build_object(
    'enrolments_purged', v_purged_enrolments, 'enrolments_held', v_held_enrolments,
    'students_purged', v_purged_students, 'students_held', v_held_students
  );
end;
$function$;

-- records: staff exits are not started
CREATE OR REPLACE FUNCTION public.initiate_contract_expiry_exits(p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_today date := coalesce(p_today, app.fn_karachi_today());
  r record;
  v_n integer := 0;
begin
  for r in
    select s.id as staff_id, last_c.end_date
      from public.staff s
      join lateral (select c.end_date from public.staff_contract c where c.staff_id = s.id order by c.start_date desc limit 1) last_c on true
     where s.employment_status in ('active', 'on_leave', 'suspended')
       and app.fn_tenant_is_served(s.tenant_id)
       and last_c.end_date is not null and last_c.end_date < v_today
       and not exists (select 1 from public.staff_exit e where e.staff_id = s.id)
  loop
    perform app.fn_create_staff_exit(r.staff_id, 'contract_expiry', null, r.end_date, 'Fixed-term contract ended', null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$;

-- deadlines: a complaint is not marked late while nobody at the school can answer it
CREATE OR REPLACE FUNCTION public.escalate_tickets()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count int := 0;
  v_ticket record;
  v_principal_user_id uuid;
begin
  for v_ticket in
    select t.id, t.tenant_id, t.campus_id, t.ticket_no, t.subject, t.category
    from public.support_ticket t
    where t.status in ('open', 'in_progress')
      and t.first_staff_reply_at is null
      and t.breached_at is null
      and t.sla_due_at < clock_timestamp()
      and app.fn_tenant_is_served(t.tenant_id)
    for update skip locked
  loop
    update public.support_ticket
    set breached_at = clock_timestamp(),
        updated_at = clock_timestamp()
    where id = v_ticket.id;

    v_count := v_count + 1;

    -- Lookup campus principal
    select au.user_id into v_principal_user_id
    from public.app_user au
    join public.user_campus uc on uc.user_id = au.user_id
    where au.tenant_id = v_ticket.tenant_id
      and uc.campus_id = v_ticket.campus_id
      and au.app_role = 'principal'
      and au.status = 'active'
    limit 1;

    if v_principal_user_id is not null then
      insert into public.ticket_escalation_notification (
        tenant_id,
        campus_id,
        ticket_id,
        recipient_id,
        ticket_no,
        subject,
        category,
        is_read
      ) values (
        v_ticket.tenant_id,
        v_ticket.campus_id,
        v_ticket.id,
        v_principal_user_id,
        v_ticket.ticket_no,
        v_ticket.subject,
        v_ticket.category,
        false
      );
    end if;
  end loop;

  return v_count;
end;
$function$;

-- deadlines: a show-cause notice is not flagged while the member of staff cannot sign in to answer
CREATE OR REPLACE FUNCTION public.flag_overdue_showcause(p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_today date := coalesce(p_today, app.fn_karachi_today());
  v_n integer;
begin
  insert into public.staff_showcause_overdue_flag (disciplinary_id, tenant_id, flagged_on)
  select d.id, d.tenant_id, v_today
    from public.staff_disciplinary d
   where d.action_type = 'show_cause' and d.staff_response is null and d.response_due_on <= v_today
     and app.fn_tenant_is_served(d.tenant_id)
     and not exists (select 1 from public.staff_disciplinary succ where succ.supersedes_id = d.id)
  on conflict (disciplinary_id) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

-- the status change itself: records the period, clears the outbox
CREATE OR REPLACE FUNCTION public.platform_set_tenant_status(p_tenant_id uuid, p_status tenant_status, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old public.tenant_status;
begin
  perform app.assert_platform_admin();

  if p_status not in ('active', 'suspended', 'closed') then
    raise exception 'STATUS_INVALID' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'REASON_REQUIRED' using errcode = '22023', hint = 'Say why the school''s status is changing.';
  end if;

  select status into v_old from public.tenant where id = p_tenant_id and deleted_at is null for update;
  if not found then
    raise exception 'TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_old = 'closed' then
    raise exception 'TENANT_CLOSED' using errcode = '22023', hint = 'A closed school cannot be reopened.';
  end if;
  if v_old = p_status then
    return;
  end if;

  update public.tenant set status = p_status where id = p_tenant_id;

  -- When the school stopped being served, and when it came back (HR-17).
  if p_status in ('suspended', 'closed') and v_old not in ('suspended', 'closed') then
    insert into public.tenant_inactive_period (tenant_id, from_at) values (p_tenant_id, clock_timestamp())
    on conflict do nothing;
  elsif p_status not in ('suspended', 'closed') and v_old in ('suspended', 'closed') then
    update public.tenant_inactive_period set to_at = clock_timestamp() where tenant_id = p_tenant_id and to_at is null;
  end if;

  -- Nothing waits in the outbox across a change of status: what was queued when the school was
  -- suspended is not sent in its name, and what gathered during a suspension does not go out,
  -- weeks stale, when it ends.
  update public.message
     set status = 'cancelled', final_status = 'cancelled',
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('skip_reason', 'school_not_active', 'skipped_at', clock_timestamp()),
         updated_at = clock_timestamp()
   where tenant_id = p_tenant_id and status = 'queued';

  -- Live staff tokens go stale now, whichever way the status moved: a
  -- reactivated school must re-mint too, or its users keep a tenant-less token.
  update public.app_user set claims_version = claims_version + 1 where tenant_id = p_tenant_id;

  insert into public.audit_log (tenant_id, actor_user_id, action, table_name, row_id, before, after, changed_columns)
  values (p_tenant_id, (select auth.uid()), 'update', 'tenant', p_tenant_id,
          jsonb_build_object('status', v_old),
          jsonb_build_object('status', p_status, 'reason', trim(p_reason), 'by', 'platform_admin'),
          array['status']);
end;
$function$;
