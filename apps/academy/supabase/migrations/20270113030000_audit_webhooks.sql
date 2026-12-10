-- Audit step 2.29: webhooks and public endpoints (API-08, API-09, API-12, HR-21).
--
-- Four things change here. Each has its own heading below.
--   1. Payment webhook: which key signs it, whose transaction ids they are, what happens to a
--      "paid" notice with no amount.
--   2. Biometric devices: a serial number is unique within a school, not across all of them.
--   3. Delivery receipts: a school gets a receipt key of its own, and a receipt reaches only the
--      school whose key signed it.
--   4. The two public functions (admission enquiry, certificate check) are called by our server
--      only, so the address their rate limit counts is no longer supplied by the caller.
set lock_timeout = '5s';

-- ── 1. Payment webhook (API-08) ────────────────────────────────────────────────────────────────

-- 1a. The owner names the server variable that holds the gateway's signing key. Any variable name
-- was accepted, and the server read whichever was named: naming one whose value is public
-- (NEXT_PUBLIC_SUPABASE_URL) made "paid" notices forgeable for that school. Only names under the
-- prefix kept for these keys are accepted now, here and in the server code (lib/payments/secret.ts).
-- Added without checking old rows on purpose, and never validated: an old row under another name
-- must not stop this migration. Such a row simply stops working until the owner renames it.
alter table public.payment_gateway_config drop constraint if exists payment_gateway_config_secret_ref_check;
alter table public.payment_gateway_config
  add constraint payment_gateway_config_secret_ref_prefix check (secret_ref ~ '^PAY_SECRET_[A-Z0-9_]{1,52}$') not valid;

create or replace function public.upsert_payment_gateway_config(p_gateway text, p_merchant_id text, p_secret_ref text, p_is_live boolean default false, p_is_enabled boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if app.auth_role() not in ('owner', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_secret_ref is null or p_secret_ref !~ '^PAY_SECRET_[A-Z0-9_]{1,52}$' then
    raise exception 'SECRET_REF_MUST_START_WITH_PAY_SECRET' using errcode = '22023',
      hint = 'The name of the server variable that holds the signing key starts with PAY_SECRET_, for example PAY_SECRET_JAZZCASH.';
  end if;

  insert into public.payment_gateway_config (tenant_id, gateway, merchant_id, secret_ref, is_live, is_enabled)
  values (app.auth_tenant_id(), p_gateway, btrim(p_merchant_id), p_secret_ref, p_is_live, p_is_enabled)
  on conflict (tenant_id, gateway) do update
    set merchant_id = excluded.merchant_id, secret_ref = excluded.secret_ref,
        is_live = excluded.is_live, is_enabled = excluded.is_enabled, updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.upsert_payment_gateway_config(text, text, text, boolean, boolean) from public, anon;
grant execute on function public.upsert_payment_gateway_config(text, text, text, boolean, boolean) to authenticated;

-- 1b. One event per school, gateway and transaction id (the index is in 20270113010000).
drop index if exists public.payment_webhook_txn_uq;

-- 1c. A new state for an event that was signed correctly but cannot be acted on, and a new kind of
-- alert for the accountant. Both lists only grow, so every old row already satisfies them; they are
-- checked against old rows in the next file.
alter table public.payment_webhook_event drop constraint if exists payment_webhook_event_status_check;
alter table public.payment_webhook_event
  add constraint payment_webhook_event_status_allowed
  check (status in ('received', 'processed', 'duplicate', 'signature_invalid', 'orphan', 'rejected')) not valid;

alter table public.payment_alert drop constraint if exists payment_alert_kind_check;
alter table public.payment_alert
  add constraint payment_alert_kind_allowed
  check (kind in ('amount_mismatch', 'overpayment', 'late_success', 'invalid_amount')) not valid;

create or replace function public.ingest_payment_webhook(p_tenant_id uuid, p_gateway text, p_txn_id text, p_payload jsonb, p_raw text, p_signature_valid boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash  text := encode(extensions.digest(coalesce(p_raw, ''), 'sha256'), 'hex');
  v_id    uuid;
  v_state text;
begin
  if not p_signature_valid then
    -- Unauthenticated input: cap what it can write.
    if (select count(*) from public.payment_webhook_event
         where gateway = p_gateway and status = 'signature_invalid' and created_at > now() - interval '1 minute') >= 100 then
      return jsonb_build_object('result', 'rate_limited');
    end if;
    insert into public.payment_webhook_event (gateway, gateway_txn_id, raw_body, raw_body_sha256, signature_valid, status)
    values (p_gateway, null, left(p_raw, 16384), v_hash, false, 'signature_invalid');
    return jsonb_build_object('result', 'signature_invalid');
  end if;

  -- A verified event belongs to the school whose key verified it. Without the school the
  -- once-only rule below could not hold (it is per school).
  if p_tenant_id is null or coalesce(btrim(p_txn_id), '') = '' then
    raise exception 'TENANT_AND_TXN_REQUIRED' using errcode = '22023';
  end if;

  insert into public.payment_webhook_event (tenant_id, gateway, gateway_txn_id, payload, raw_body, raw_body_sha256, signature_valid)
  values (p_tenant_id, p_gateway, p_txn_id, p_payload, left(p_raw, 16384), v_hash, true)
  on conflict (tenant_id, gateway, gateway_txn_id) where signature_valid and gateway_txn_id is not null and status <> 'rejected' do nothing
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('result', 'duplicate');
  end if;

  v_state := app.fn_process_payment_event(v_id);
  return jsonb_build_object('result', v_state, 'event_id', v_id);
end;
$$;
revoke execute on function public.ingest_payment_webhook(uuid, text, text, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.ingest_payment_webhook(uuid, text, text, jsonb, text, boolean) to service_role;

create or replace function app.fn_process_payment_event(p_event_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event    public.payment_webhook_event%rowtype;
  v_intent   public.payment_intent%rowtype;
  v_ref      text;
  v_ok       boolean;
  v_amount   bigint;
  v_was_expired boolean;
  v_payment  uuid;
  v_unalloc  bigint;
begin
  select * into v_event from public.payment_webhook_event where id = p_event_id for update;
  if not found or v_event.status not in ('received', 'orphan') then
    return coalesce(v_event.status, 'missing');
  end if;

  v_ref := v_event.payload ->> 'gateway_ref';
  select * into v_intent from public.payment_intent
   where tenant_id = v_event.tenant_id and gateway = v_event.gateway and gateway_ref = v_ref
   for update;

  if not found then
    -- The callback beat the initiating transaction: keep it, retry shortly.
    update public.payment_webhook_event set status = 'orphan' where id = p_event_id;
    return 'orphan';
  end if;

  v_ok := lower(coalesce(v_event.payload ->> 'status', '')) in ('success', 'succeeded', 'paid');

  if v_intent.status = 'succeeded' then
    update public.payment_webhook_event
       set status = 'duplicate', tenant_id = v_intent.tenant_id, processed_at = now()
     where id = p_event_id;
    return 'duplicate';
  end if;

  if not v_ok then
    update public.payment_intent set status = 'failed', updated_at = now()
     where id = v_intent.id and status in ('initiated', 'pending');
    update public.payment_webhook_event
       set status = 'processed', tenant_id = v_intent.tenant_id, processed_at = now()
     where id = p_event_id;
    return 'processed';
  end if;

  begin
    v_amount := (v_event.payload ->> 'amount_paisa')::bigint;
  exception when others then
    v_amount := null;
  end;
  if v_amount is null or v_amount <= 0 then
    -- The gateway says "paid" but gives no amount that can be posted. This used to be marked
    -- "processed" and forgotten: nobody was told, and because the event kept its transaction id,
    -- the gateway's corrected notice was then dropped as a repeat. Now the event is refused (which
    -- frees the id for the corrected notice), the accountant gets an alert, and the caller is told.
    update public.payment_webhook_event
       set status = 'rejected', tenant_id = v_intent.tenant_id, processed_at = now(), error_text = 'INVALID_AMOUNT'
     where id = p_event_id;
    insert into public.payment_alert (tenant_id, campus_id, kind, intent_id, event_id, expected_paisa, received_paisa, detail)
    select v_intent.tenant_id, v_intent.campus_id, 'invalid_amount', v_intent.id, p_event_id, v_intent.amount_paisa, null,
           'The gateway reported this payment as paid without a usable amount. Nothing was posted. Check the gateway statement; if the money arrived, record the payment by hand.'
     where not exists (select 1 from public.payment_alert a
                        where a.intent_id = v_intent.id and a.kind = 'invalid_amount' and a.resolved_at is null);
    return 'rejected';
  end if;

  v_was_expired := v_intent.status = 'expired';
  v_payment := app.fn_post_online_payment(v_intent.tenant_id, v_intent.enrolment_id, v_amount, v_event.gateway_txn_id);

  update public.payment_intent set status = 'succeeded', updated_at = now() where id = v_intent.id;

  if v_amount <> v_intent.amount_paisa then
    insert into public.payment_alert (tenant_id, campus_id, kind, intent_id, event_id, expected_paisa, received_paisa, detail)
    values (v_intent.tenant_id, v_intent.campus_id, case when v_amount < v_intent.amount_paisa then 'amount_mismatch' else 'overpayment' end,
            v_intent.id, p_event_id, v_intent.amount_paisa, v_amount, 'Posted as received; challan not marked paid unless fully covered');
  end if;

  select v_amount - coalesce(sum(amount_paisa), 0) into v_unalloc from public.fee_payment_allocation where payment_id = v_payment;
  if v_was_expired or v_unalloc > 0 then
    insert into public.payment_alert (tenant_id, campus_id, kind, intent_id, event_id, expected_paisa, received_paisa, detail)
    values (v_intent.tenant_id, v_intent.campus_id, 'late_success', v_intent.id, p_event_id, v_intent.amount_paisa, v_amount,
            case when v_was_expired then 'Success callback arrived after the intent expired' else 'Part of the payment could not be allocated to an open challan' end);
  end if;

  update public.payment_webhook_event
     set status = 'processed', tenant_id = v_intent.tenant_id, processed_at = now()
   where id = p_event_id;
  return 'processed';
end;
$$;
revoke execute on function app.fn_process_payment_event(uuid) from public, anon, authenticated;

-- ── 2. Biometric devices (HR-21) ───────────────────────────────────────────────────────────────

-- Unique per school (20270113020000) instead of across all schools. The webhook finds the device
-- by trying the signature against each device that carries the serial.
alter table public.biometric_device drop constraint if exists uq_biometric_device_serial;

-- ── 3. Delivery receipts (API-12) ──────────────────────────────────────────────────────────────

-- A school's SMS company reports "delivered" or "failed" to /api/webhooks/comm/sms. Every school's
-- company signed with the same key, and the school was named in the address, outside what the
-- signature covers: whoever held the key could report for any school. Each school now has a key
-- of its own, made here, shown once, kept in the vault next to the gateway's API key.
alter table public.comm_provider_credential add column if not exists receipt_key_set_at timestamptz;

create or replace function public.rotate_sms_receipt_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_name      text;
  v_key       text := encode(extensions.gen_random_bytes(32), 'hex');
  v_secret    uuid;
begin
  if v_tenant_id is null or app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- The row is audited, so making or replacing the key leaves a trace (never the key itself).
  update public.comm_provider_credential c
     set receipt_key_set_at = clock_timestamp(), updated_at = clock_timestamp()
   where c.tenant_id = v_tenant_id
     and c.provider_id = (select id from public.comm_provider where code = 'http_sms');
  if not found then
    raise exception 'GATEWAY_NOT_SAVED' using errcode = 'P0002', hint = 'Save the SMS gateway first.';
  end if;

  v_name := 'sms_receipt_key_' || v_tenant_id;
  select id into v_secret from vault.secrets where name = v_name;
  if v_secret is null then
    perform vault.create_secret(v_key, v_name, 'Key the school''s SMS company signs delivery receipts with');
  else
    perform vault.update_secret(v_secret, v_key);
  end if;
  return v_key;
end;
$$;
revoke execute on function public.rotate_sms_receipt_key() from public, anon;
grant execute on function public.rotate_sms_receipt_key() to authenticated;

-- For the webhook only: the key to check a receipt against. Null when the school has none.
create or replace function public.sms_receipt_key_for(p_tenant_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.decrypted_secret
    from public.comm_provider_credential c
    join public.comm_provider p on p.id = c.provider_id and p.code = 'http_sms'
    join vault.decrypted_secrets s on s.name = 'sms_receipt_key_' || c.tenant_id
   where c.tenant_id = p_tenant_id and c.is_active and c.receipt_key_set_at is not null;
$$;
revoke execute on function public.sms_receipt_key_for(uuid) from public, anon, authenticated;
grant execute on function public.sms_receipt_key_for(uuid) to service_role;

-- For the owner's settings page: when the receipt key was made, or null when there is none.
-- Never the key.
create or replace function public.sms_receipt_key_status()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select c.receipt_key_set_at
    from public.comm_provider_credential c
    join public.comm_provider p on p.id = c.provider_id and p.code = 'http_sms'
   where c.tenant_id = app.auth_tenant_id() and app.auth_role() in ('super_admin', 'owner')
     and exists (select 1 from vault.secrets s where s.name = 'sms_receipt_key_' || c.tenant_id);
$$;
revoke execute on function public.sms_receipt_key_status() from public, anon;
grant execute on function public.sms_receipt_key_status() to authenticated;

create or replace function public.apply_receipt_provider_unchecked(p_provider text, p_payload jsonb, p_tenant_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_provider_ref text;
  v_raw_status text;
  v_mapped_status public.attempt_status;
  v_attempt record;
  v_current_rank int;
  v_new_rank int;
  v_tenant_id uuid;
  v_receipt_id uuid;
begin
  -- A school session acts on its own school only (an omitted tenant means its own); the service role,
  -- cron and the provider webhooks (which have no school session) keep working across tenants.
  p_tenant_id := app.fn_comm_scope_tenant(p_tenant_id);
  v_tenant_id := p_tenant_id;

  -- Extract provider reference and status from common payload shapes
  -- (msgid, msg_id and messageId are what many SMS companies call it; the sender reads the same
  -- names from the gateway's reply when a message is sent, lib/comm/http-sms.ts.)
  v_provider_ref := coalesce(
    p_payload->>'provider_ref',
    p_payload->>'message_id',
    p_payload->>'id',
    p_payload->>'sms_id',
    p_payload->>'sid',
    p_payload->>'msgid',
    p_payload->>'msg_id',
    p_payload->>'messageId'
  );

  if v_provider_ref is null or trim(v_provider_ref) = '' then
    raise exception 'MISSING_PROVIDER_REF';
  end if;

  v_raw_status := lower(coalesce(
    p_payload->>'status',
    p_payload->>'event',
    p_payload->>'delivery_status',
    'unknown'
  ));

  -- Normalize raw provider status to attempt_status
  -- The second word on each line is the code SMS networks themselves use (DELIVRD, UNDELIV, ...),
  -- which is what a school's own SMS company usually passes on unchanged.
  case v_raw_status
    when 'delivered', 'delivrd', 'dlr_delivered', 'read', 'received' then
      v_mapped_status := 'delivered'::public.attempt_status;
    when 'failed', 'undeliv', 'rejectd', 'dlr_failed', 'undelivered', 'bounced', 'rejected' then
      v_mapped_status := 'failed'::public.attempt_status;
    when 'expired', 'dlr_expired' then
      v_mapped_status := 'expired'::public.attempt_status;
    when 'sent', 'transferred' then
      v_mapped_status := 'sent'::public.attempt_status;
    when 'submitted', 'acceptd', 'accepted', 'buffered', 'queued' then
      v_mapped_status := 'submitted'::public.attempt_status;
    else
      v_mapped_status := 'unknown'::public.attempt_status;
  end case;

  -- Locate matching attempt
  select ma.id, ma.message_id, ma.status, m.tenant_id
  into v_attempt
  from public.message_attempt ma
  join public.message m on m.id = ma.message_id
  where ma.provider_ref = v_provider_ref
    -- A known school (its own session, or a receipt signed with its own key) reaches its own
    -- messages only. Before, only a school session was held to this; a webhook that named a school
    -- could still move another school's message.
    and (p_tenant_id is null or m.tenant_id = p_tenant_id)
  order by ma.dispatched_at desc
  limit 1;

  -- AC 3: If no attempt matches provider_ref, write to dead_letter_receipt
  if v_attempt.id is null then
    if v_tenant_id is null then
      -- No school is known for this receipt: it was signed with the platform's key and matches no
      -- message. It used to be filed under "the first active school", which showed one school a
      -- receipt (and the phone number in it) that was never its own. It is now answered and dropped.
      return jsonb_build_object(
        'success', true,
        'action', 'unmatched',
        'provider_ref', v_provider_ref,
        'reason', 'attempt_not_found'
      );
    end if;

    insert into public.dead_letter_receipt (
      tenant_id,
      provider,
      provider_ref,
      payload,
      reason,
      received_at,
      expires_at
    ) values (
      v_tenant_id,
      p_provider,
      v_provider_ref,
      p_payload,
      'attempt_not_found',
      clock_timestamp(),
      clock_timestamp() + interval '30 days'
    );

    return jsonb_build_object(
      'success', true,
      'action', 'dead_letter',
      'provider_ref', v_provider_ref,
      'reason', 'attempt_not_found'
    );
  end if;

  v_tenant_id := v_attempt.tenant_id;

  -- Record receipt audit row regardless of whether state advances
  insert into public.message_receipt (
    tenant_id,
    message_attempt_id,
    provider,
    provider_ref,
    status,
    raw,
    received_at
  ) values (
    v_tenant_id,
    v_attempt.id,
    p_provider,
    v_provider_ref,
    v_mapped_status,
    p_payload,
    clock_timestamp()
  ) returning id into v_receipt_id;

  -- AC 1: Monotonic state machine check
  -- Check ranks: queued/sending (1) -> submitted (2) -> sent (3) -> delivered/failed/expired (4)
  v_current_rank := public.comm_status_rank(v_attempt.status);
  v_new_rank := public.comm_status_rank(v_mapped_status);

  -- Only advance forward. If current is terminal (rank 4), or new rank <= current rank, state is unchanged
  if v_current_rank < 4 and v_new_rank > v_current_rank then
    update public.message_attempt
    set
      status = v_mapped_status,
      completed_at = case when v_new_rank = 4 then clock_timestamp() else completed_at end,
      raw_response = coalesce(raw_response, '{}'::jsonb) || jsonb_build_object('latest_dlr', p_payload)
    where id = v_attempt.id;

    -- Update parent message status
    if v_mapped_status = 'delivered' then
      update public.message
      set status = 'delivered'::public.message_status,
          final_status = 'delivered'::public.message_status,
          updated_at = clock_timestamp()
      where id = v_attempt.message_id;
    elsif v_mapped_status in ('failed', 'expired') then
      update public.message
      set status = v_mapped_status::text::public.message_status,
          final_status = v_mapped_status::text::public.message_status,
          updated_at = clock_timestamp()
      where id = v_attempt.message_id;
    elsif v_mapped_status = 'sent' then
      update public.message
      set status = 'sent'::public.message_status,
          updated_at = clock_timestamp()
      where id = v_attempt.message_id and status in ('queued', 'claimed', 'sending');
    end if;

    return jsonb_build_object(
      'success', true,
      'action', 'advanced',
      'previous_status', v_attempt.status,
      'new_status', v_mapped_status,
      'receipt_id', v_receipt_id
    );
  else
    -- State rejected backwards or already at terminal status; state unchanged, receipt audited
    return jsonb_build_object(
      'success', true,
      'action', 'preserved',
      'status', v_attempt.status,
      'ignored_status', v_mapped_status,
      'receipt_id', v_receipt_id
    );
  end if;
end;
$$;
revoke execute on function public.apply_receipt_provider_unchecked(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.apply_receipt_provider_unchecked(text, jsonb, uuid) to service_role;

-- ── 4. The two public functions (API-09) ───────────────────────────────────────────────────────

-- Both took the caller's address (as a hash) as an argument and counted their rate limit on it,
-- and both could be called straight from the internet with the public key: send a new made-up
-- value each time and the limit never applied. They are now called by our own server only, which
-- works the address out from the request itself (app/api/public-enquiry, app/verify).

create or replace function public.submit_public_enquiry(p_tenant_slug text, p_child_name text, p_dob date, p_class_code text, p_parent_name text, p_phone text, p_ip_hash text, p_child_name_ur text default null, p_whatsapp_opt_in boolean default false, p_campus_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id     uuid;
  v_campus_id     uuid;
  v_session_id    uuid;
  v_phone         text;
  v_class_id      uuid;
  v_class_ordinal smallint;
  v_ref_date      date;
  v_age_months    int;
  v_phone_count   int;
  v_ip_count      int;
  v_school_count  int;
  v_ip            text := coalesce(nullif(btrim(p_ip_hash), ''), 'unknown');
  v_id            uuid;
  v_enquiry_no    text;
begin
  select id into v_tenant_id from public.tenant where lower(slug) = lower(p_tenant_slug) and status = 'active';
  if v_tenant_id is null then
    raise exception 'TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_campus_code is not null then
    select id into v_campus_id from public.campus where tenant_id = v_tenant_id and code = p_campus_code and status = 'active';
  else
    select id into v_campus_id from public.campus where tenant_id = v_tenant_id and status = 'active' order by code limit 1;
  end if;
  if v_campus_id is null then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;

  select id into v_session_id from public.academic_session where campus_id = v_campus_id and is_current = true;
  if v_session_id is null then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_phone := public.normalize_pk_phone(p_phone);
  if v_phone is null then
    raise exception 'PHONE_INVALID' using errcode = '22023';
  end if;

  -- AC: a 6th submission from the same phone within 60 minutes is
  -- refused with no row written under any tenant.
  select count(*) into v_phone_count
    from public.public_enquiry_attempt
   where phone_e164 = v_phone and created_at > clock_timestamp() - interval '60 minutes';
  if v_phone_count >= 5 then
    raise exception 'RATE_LIMIT_PHONE' using errcode = '55006';
  end if;

  -- The address is hashed by our own server (only the server can call this function now), so it is
  -- no longer a value the caller picks. A request that arrives with no address shares one bucket.
  select count(*) into v_ip_count
    from public.public_enquiry_attempt
   where ip_hash = v_ip and created_at > clock_timestamp() - interval '60 minutes';
  if v_ip_count >= 20 then
    raise exception 'RATE_LIMIT_IP' using errcode = '55006';
  end if;

  -- A ceiling that depends on nothing the sender controls: one school takes at most 100 web
  -- enquiries an hour. A flood from many addresses and many phone numbers stops here.
  select count(*) into v_school_count
    from public.public_enquiry_attempt
   where tenant_id = v_tenant_id and created_at > clock_timestamp() - interval '60 minutes';
  if v_school_count >= 100 then
    raise exception 'RATE_LIMIT_SCHOOL' using errcode = '55006';
  end if;

  select id, ordinal into v_class_id, v_class_ordinal
    from public.class_level where tenant_id = v_tenant_id and code = p_class_code and is_active = true;
  if v_class_id is null then
    raise exception 'CLASS_LEVEL_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_class_ordinal = 0 then
    select starts_on into v_ref_date from public.academic_session where id = v_session_id;
    v_ref_date := make_date(extract(year from v_ref_date)::int, 4, 1);
    v_age_months := extract(year from age(v_ref_date, p_dob))::int * 12 + extract(month from age(v_ref_date, p_dob))::int;
    if v_age_months < 30 then
      raise exception 'AGE_BELOW_MINIMUM' using errcode = '23514';
    end if;
  end if;

  insert into public.admission_enquiry (
    tenant_id, campus_id, session_id, child_name, child_name_ur, dob, class_applied_id,
    parent_name, phone_e164, whatsapp_opt_in, source
  ) values (
    v_tenant_id, v_campus_id, v_session_id, p_child_name, p_child_name_ur, p_dob, v_class_id,
    p_parent_name, v_phone, p_whatsapp_opt_in, 'web'
  )
  returning id, enquiry_no into v_id, v_enquiry_no;

  insert into public.public_enquiry_attempt (tenant_id, phone_e164, ip_hash) values (v_tenant_id, v_phone, v_ip);

  return jsonb_build_object('enquiry_id', v_id, 'enquiry_no', v_enquiry_no);
end;
$$;
revoke execute on function public.submit_public_enquiry(text, text, date, text, text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.submit_public_enquiry(text, text, date, text, text, text, text, text, boolean, text) to service_role;

revoke execute on function public.verify_certificate(text, text, text) from public, anon, authenticated;
grant execute on function public.verify_certificate(text, text, text) to service_role;
