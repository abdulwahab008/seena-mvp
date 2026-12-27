-- Audit step 1.12: messaging does what its screens say (COMM-03, COMM-02).
--
--  COMM-03  Opt-outs, quiet hours and the prepaid balance were written but never used when a
--           message was actually sent: a parent who replied STOP still got every SMS, a reminder
--           that fell due at 2 a.m. went out at 2 a.m., and the balance on the Credit screen
--           never moved. They are now applied where every message passes: the claim that hands
--           messages to the sender, and the record of what the provider answered.
--  COMM-02  Every member of staff could read the whole outbox (every parent's number and every
--           message, portal invitation links included), add a message to any number and edit
--           queued ones. The outbox is now for the people who run communication.
--
-- What decides how a message is treated is its class (message.message_class):
--   transactional, emergency, fee, attendance   always sent: never held, never skipped for an opt-out
--   reminder, marketing                         held during quiet hours; skipped for an opt-out
--   default (not labelled)                      sent when a person asks, day or night; skipped for an opt-out
-- The exempt list is the one is_suppressed() has always had. Holding only reminder and marketing
-- during quiet hours is deliberate: an unlabelled message is one a member of staff chose to send
-- now (a quick SMS that school is closed tomorrow), and holding it silently until morning would
-- be the worse mistake.

-- ── 1. label the messages that were queued without a class ─────────────────────────────
-- Several functions queue a message without saying what kind it is, so it would be treated as
-- "default". The ones that are clearly something else are labelled here, in one place, from the
-- template name each of them already records.
create or replace function app.tg_message_class_from_template()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.message_class is null or new.message_class = 'default' then
    new.message_class := case
      -- sent because this person asked for it or must act on it
      when new.metadata ->> 'template' in ('guardian_portal_invite', 'certificate_ready') then 'transactional'
      when new.metadata ->> 'template' = 'fee_slip' then 'fee'
      -- automatic nudges
      when new.metadata ->> 'template' = 'library_overdue' then 'reminder'
      when new.metadata ->> 'kind' = 'staff_document_expiry' then 'reminder'
      else 'default'
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_message_class_from_template on public.message;
create trigger trg_message_class_from_template
  before insert on public.message
  for each row execute function app.tg_message_class_from_template();

-- ── 2. quiet hours ──────────────────────────────────────────────────────────────────────
create or replace function app.fn_class_waits_for_quiet_hours(p_message_class text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(coalesce(p_message_class, '')) in ('reminder', 'marketing');
$$;

-- The end of the quiet window that is running at p_at. The earlier version answered "tomorrow"
-- for a window that starts and ends on the same day (13:00 to 15:00, asked at 14:00), which
-- would have held a message a whole day too long.
create or replace function public.get_next_quiet_window_end(p_tenant_id uuid, p_at timestamp with time zone default clock_timestamp())
returns timestamp with time zone
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_tz          text := 'Asia/Karachi';
  v_local_ts    timestamp;
  v_local_date  date;
  v_local_time  time;
  v_quiet_start time := '21:00:00'::time;
  v_quiet_end   time := '08:00:00'::time;
  v_resume_date date;
  v_override    record;
begin
  select timezone, quiet_start, quiet_end
  into v_tz, v_quiet_start, v_quiet_end
  from public.tenant_comm_policy
  where tenant_id = p_tenant_id;

  if v_tz is null then
    v_tz := 'Asia/Karachi';
    v_quiet_start := '21:00:00'::time;
    v_quiet_end := '08:00:00'::time;
  end if;

  v_local_ts := timezone(v_tz, p_at);
  v_local_date := v_local_ts::date;
  v_local_time := v_local_ts::time;

  select quiet_start, quiet_end
  into v_override
  from public.comm_quiet_hours_override
  where tenant_id = p_tenant_id
    and date_range @> v_local_date
  order by created_at desc
  limit 1;

  if v_override.quiet_start is not null then
    v_quiet_start := v_override.quiet_start;
    v_quiet_end := v_override.quiet_end;
  end if;

  if v_quiet_start > v_quiet_end and v_local_time >= v_quiet_start then
    -- a window that runs past midnight, asked before midnight: it ends tomorrow
    v_resume_date := v_local_date + 1;
  else
    v_resume_date := v_local_date;
  end if;

  return timezone(v_tz, (v_resume_date || ' ' || v_quiet_end)::timestamp);
end;
$function$;

-- ── 3. opt-outs ─────────────────────────────────────────────────────────────────────────
-- Same rule as before; the numbers are now compared in one spelling. A STOP reply arrives as the
-- gateway writes the number (923001234567, 03001234567), the message holds it as +923001234567,
-- and compared letter for letter the two never matched.
create or replace function public.is_suppressed(p_tenant_id uuid, p_phone text, p_channel public.comm_channel, p_message_class text default 'marketing')
returns boolean
language plpgsql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_phone text;
begin
  -- AC 2: Transactional & Emergency messages are strictly exempt from marketing suppression
  if lower(coalesce(p_message_class, '')) in ('transactional', 'emergency', 'fee', 'attendance') then
    return false;
  end if;

  if p_phone is null or trim(p_phone) = '' then
    return false;
  end if;

  v_phone := coalesce(public.normalize_pk_phone(p_phone), trim(p_phone));

  return exists (
    select 1
    from public.comm_opt_out o
    where o.tenant_id = p_tenant_id
      and o.channel = p_channel
      and o.recipient_phone is not null
      and coalesce(public.normalize_pk_phone(o.recipient_phone), trim(o.recipient_phone)) = v_phone
  );
end;
$function$;

-- A message as a whole: by phone for SMS and WhatsApp, by address for email.
create or replace function app.fn_message_opted_out(p_tenant_id uuid, p_channel public.comm_channel, p_phone text, p_email text, p_message_class text)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select public.is_suppressed(p_tenant_id, p_phone, p_channel, coalesce(p_message_class, 'default'))
      or (
        p_channel = 'email'
        and nullif(trim(p_email), '') is not null
        and lower(coalesce(p_message_class, '')) not in ('transactional', 'emergency', 'fee', 'attendance')
        and exists (
          select 1 from public.comm_opt_out o
           where o.tenant_id = p_tenant_id and o.channel = 'email'
             and lower(trim(o.recipient_email)) = lower(trim(p_email))
        )
      );
$$;
revoke all on function app.fn_message_opted_out(uuid, public.comm_channel, text, text, text) from public, anon, authenticated;

-- ── 4. the claim ────────────────────────────────────────────────────────────────────────
-- Before handing out messages, settle the ones at the head of the queue that must not go now:
-- an opted-out recipient's message is cancelled with the reason, a reminder that fell due inside
-- quiet hours is moved to the end of the window. What is handed out is then checked against the
-- same two rules again, so a message that became due in between cannot slip through.
create or replace function public.claim_message_batch(p_worker_id uuid, p_limit integer default 50, p_tenant_id uuid default null::uuid, p_channel public.comm_channel default null::public.comm_channel)
returns setof public.message
language plpgsql
security definer
set search_path to 'public'
as $function$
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

-- ── 5. what a sent message cost ─────────────────────────────────────────────────────────
-- One cost row per message the provider accepted, priced from the rate card in force that day,
-- and taken from the school's prepaid balance when there is a balance to take it from. Sending
-- never waits on the balance: a school that has not bought credit still gets its absence alerts,
-- and the cost is recorded as "pending" instead of "billed". Whether an empty balance should
-- stop non-urgent messages is a business decision that has not been made (see the tracker).
create or replace function app.fn_bill_message_attempt(p_attempt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m       record;
  v_rate    record;
  v_units   int;
  v_cost    bigint;
  v_balance bigint;
  v_status  text;
begin
  select m.id, m.tenant_id, m.campus_id, m.channel, m.body, m.segment_count, a.provider_id
    into v_m
    from public.message_attempt a
    join public.message m on m.id = a.message_id
   where a.id = p_attempt_id;

  if v_m.id is null or v_m.channel not in ('sms', 'whatsapp') then
    return;
  end if;
  if exists (select 1 from public.message_cost_ledger l where l.attempt_id = p_attempt_id) then
    return;
  end if;

  select r.id, r.rate_paisa
    into v_rate
    from public.provider_rate_card r
   where r.channel = v_m.channel
     and r.encoding = case when v_m.body ~ '[؀-ۿ]' then 'ucs2' else 'gsm7' end
     and r.network = 'all'
     and r.effective_from <= current_date
     and (r.effective_to is null or r.effective_to >= current_date)
   order by r.effective_from desc
   limit 1;

  if v_rate.id is null then
    return; -- no price list in force: nothing to charge
  end if;

  v_units := case when v_m.channel = 'sms' then greatest(coalesce(v_m.segment_count, 1), 1) else 1 end;
  v_cost := v_rate.rate_paisa::bigint * v_units;

  select w.balance_paisa into v_balance
    from public.tenant_comm_wallet w
   where w.tenant_id = v_m.tenant_id
     for update;

  v_status := case when v_balance is not null and v_balance >= v_cost then 'billed' else 'pending' end;

  insert into public.message_cost_ledger (
    tenant_id, campus_id, message_id, attempt_id, channel, provider_id,
    currency, cost_paisa, rate_per_unit, rate_card_id, units, status
  ) values (
    v_m.tenant_id, v_m.campus_id, v_m.id, p_attempt_id, v_m.channel, v_m.provider_id,
    'PKR', v_cost, v_rate.rate_paisa::numeric / 100, v_rate.id, v_units, v_status
  );

  if v_status = 'billed' and v_cost > 0 then
    perform public.debit_comm_wallet(
      v_m.tenant_id,
      v_cost,
      'Message ' || v_m.id::text,
      jsonb_build_object('attempt_id', p_attempt_id, 'rate_card_id', v_rate.id, 'units', v_units)
    );
  end if;
end;
$$;
revoke all on function app.fn_bill_message_attempt(uuid) from public, anon, authenticated;

-- The attempt now carries the channel the message went out on (every attempt used to say "sms"),
-- and an accepted message is costed. A costing problem is reported and never loses the attempt.
create or replace function public.record_message_attempt(p_message_id uuid, p_provider_id uuid, p_status public.attempt_status, p_provider_ref text default null::text, p_error_code text default null::text, p_error_message text default null::text, p_raw_response jsonb default null::jsonb)
returns public.message_attempt
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_next_attempt int;
  v_attempt public.message_attempt;
  v_msg_status public.message_status;
  v_channel public.comm_channel;
begin
  select channel into v_channel from public.message where id = p_message_id;

  select coalesce(max(attempt_number), 0) + 1
  into v_next_attempt
  from public.message_attempt
  where message_id = p_message_id;

  insert into public.message_attempt (
    message_id,
    attempt_number,
    channel,
    provider_id,
    provider_ref,
    status,
    error_code,
    error_message,
    raw_response,
    completed_at
  ) values (
    p_message_id,
    v_next_attempt,
    coalesce(v_channel, 'sms'::public.comm_channel),
    p_provider_id,
    p_provider_ref,
    p_status,
    p_error_code,
    p_error_message,
    p_raw_response,
    case when p_status in ('sent', 'delivered', 'failed', 'timeout') then clock_timestamp() else null end
  )
  returning * into v_attempt;

  v_msg_status := case p_status
    when 'delivered' then 'delivered'::public.message_status
    when 'sent' then 'sending'::public.message_status
    when 'failed' then 'failed'::public.message_status
    when 'unknown' then 'unknown'::public.message_status
    when 'timeout' then 'unknown'::public.message_status
    else 'sending'::public.message_status
  end;

  update public.message
  set status = v_msg_status,
      updated_at = clock_timestamp()
  where id = p_message_id;

  if p_status = 'sent' then
    begin
      perform app.fn_bill_message_attempt(v_attempt.id);
    exception when others then
      raise warning 'message % was sent but its cost could not be recorded: %', p_message_id, sqlerrm;
    end;
  end if;

  return v_attempt;
end;
$function$;

-- ── 6. who may open the outbox (COMM-02) ────────────────────────────────────────────────
-- The roles that have the Communication menu: leadership, the admissions officer and the
-- receptionist (app.fn_front_desk_staff(), the same test queue_quick_sms() makes). Features that
-- queue messages for other roles (a teacher's homework reminder, the accountant's fee slips) do
-- it through their own functions, which check the role themselves and are not affected.
drop policy if exists message_read on public.message;
create policy message_read on public.message for select to authenticated using (
  tenant_id = (select app.auth_tenant_id())
  and (select app.fn_front_desk_staff())
  and ((select app.auth_role()) in ('super_admin', 'owner') or campus_id = any ((select app.auth_campus_ids())::uuid[]))
);

drop policy if exists message_insert on public.message;
create policy message_insert on public.message for insert to authenticated with check (
  tenant_id = (select app.auth_tenant_id())
  and (select app.fn_front_desk_staff())
  and ((select app.auth_role()) in ('super_admin', 'owner') or campus_id = any ((select app.auth_campus_ids())::uuid[]))
);

drop policy if exists message_update on public.message;
create policy message_update on public.message for update to authenticated using (
  tenant_id = (select app.auth_tenant_id())
  and (select app.fn_front_desk_staff())
  and ((select app.auth_role()) in ('super_admin', 'owner') or campus_id = any ((select app.auth_campus_ids())::uuid[]))
) with check (
  tenant_id = (select app.auth_tenant_id())
  and (select app.fn_front_desk_staff())
  and ((select app.auth_role()) in ('super_admin', 'owner') or campus_id = any ((select app.auth_campus_ids())::uuid[]))
);

-- Batches name the audience and the campaign; the same people.
drop policy if exists message_batch_read on public.message_batch;
create policy message_batch_read on public.message_batch for select to authenticated using (
  tenant_id = (select app.auth_tenant_id())
  and (select app.fn_front_desk_staff())
  and ((select app.auth_role()) in ('super_admin', 'owner') or campus_id = any ((select app.auth_campus_ids())::uuid[]))
);

drop policy if exists message_batch_write on public.message_batch;
create policy message_batch_write on public.message_batch for all to authenticated using (
  tenant_id = (select app.auth_tenant_id())
  and (select app.fn_front_desk_staff())
  and ((select app.auth_role()) in ('super_admin', 'owner') or campus_id = any ((select app.auth_campus_ids())::uuid[]))
) with check (
  tenant_id = (select app.auth_tenant_id())
  and (select app.fn_front_desk_staff())
  and ((select app.auth_role()) in ('super_admin', 'owner') or campus_id = any ((select app.auth_campus_ids())::uuid[]))
);
