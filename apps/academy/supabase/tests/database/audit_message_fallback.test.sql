-- pgTAP tests for 20270122010000_audit_message_fallback_on_failed_send.sql
-- (the rest of audit finding COMM-03: a send that fails outright goes to the next backup channel).
begin;
select plan(24);

select public.provision_tenant('msg-fallback-co', 'Message Fallback School', 'owner@msgfallback.test');
select id as tenant_id from public.tenant where slug = 'msg-fallback-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' limit 1 \gset
select gen_random_uuid() as worker_id \gset
select gen_random_uuid() as owner_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'owner_id', 'owner-user@msgfallback.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_id', :'tenant_id', 'owner', 'Owner');

-- Quiet hours that are certainly not running now, so claiming below does not depend on the time of day.
insert into public.tenant_comm_policy (tenant_id, quiet_start, quiet_end, timezone)
values (:'tenant_id',
        (timezone('Asia/Karachi', clock_timestamp()) + interval '2 hours')::time,
        (timezone('Asia/Karachi', clock_timestamp()) + interval '3 hours')::time,
        'Asia/Karachi')
on conflict (tenant_id) do update set quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end;

-- ══ The school has set no chain: the built-in order is WhatsApp, then SMS ════════════════════════
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key, message_class)
values (:'tenant_id', :'campus_id', '+923005550101', 'whatsapp', 'Your fee slip', 'fb-slip', 'transactional')
returning id as m_slip \gset
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key, message_class)
values (:'tenant_id', :'campus_id', '+923005550102', 'whatsapp', 'Still waiting', 'fb-queued', 'transactional')
returning id as m_queued \gset

-- The worker finds no WhatsApp provider for the school and records that.
select public.record_message_attempt(:'m_slip', null, 'failed', null, 'NO_PROVIDER', 'No whatsapp provider is set up for this school');
select is((select status::text from public.message where id = :'m_slip'), 'failed', 'a send with no provider ends as failed, as before');

select is(
  public.fall_back_after_failed_send(:'m_slip', array['sms']::public.comm_channel[]) ->> 'channel', 'sms',
  'COMM-03: a WhatsApp message that could not be sent moves to SMS, the next channel of the chain');
select is(
  (select channel::text || '/' || status::text || '/' || coalesce(claimed_by::text, 'unclaimed') from public.message where id = :'m_slip'),
  'sms/queued/unclaimed',
  'it is back in the queue on the new channel');
select is(
  (select metadata ->> 'fell_back_from' from public.message where id = :'m_slip'), 'whatsapp',
  'and the message remembers the channel it came from');
select is(
  public.fall_back_after_failed_send(:'m_slip', array['sms']::public.comm_channel[]) ->> 'reason', 'not_failed',
  'asking a second time does nothing');
select is(
  (select m.channel::text from public.claim_message_batch(:'worker_id'::uuid, 50, :'tenant_id'::uuid) m where m.id = :'m_slip'), 'sms',
  'the worker is handed the message again, now as an SMS');

select is(
  public.fall_back_after_failed_send(:'m_queued', array['sms']::public.comm_channel[]) ->> 'reason', 'not_failed',
  'a message that has not failed is left alone');
select is(
  public.fall_back_after_failed_send(gen_random_uuid(), array['sms']::public.comm_channel[]) ->> 'reason', 'not_found',
  'an unknown message is reported, not invented');

-- The SMS is refused too. WhatsApp and SMS have both been tried, so nothing is left.
select public.record_message_attempt(:'m_slip', null, 'failed', null, 'REJECTED', 'The gateway refused the number');
select is(
  public.fall_back_after_failed_send(:'m_slip', array['whatsapp', 'email']::public.comm_channel[]) ->> 'reason', 'no_channel_left',
  'a channel that was already tried is not tried again');
select is((select channel::text || '/' || status::text from public.message where id = :'m_slip'), 'sms/failed',
  'the message stays failed, with the last channel and its own reason');

-- ══ The school's own chain: SMS, then email, then WhatsApp ════════════════════════════════════════
insert into public.comm_channel_chain (tenant_id, message_class, ordered_channels, wait_seconds)
values (:'tenant_id', 'default', array['sms', 'email', 'whatsapp']::public.comm_channel[], '{"sms": 600, "email": 3600, "whatsapp": 900}'::jsonb);

insert into public.message (tenant_id, campus_id, recipient_phone, recipient_email, channel, body, idempotency_key, message_class) values
  (:'tenant_id', :'campus_id', '+923005550201', 'parent@example.test', 'sms', 'Results are out', 'fb-email', 'default'),
  (:'tenant_id', :'campus_id', '+923005550202', null, 'sms', 'Results are out', 'fb-noaddr', 'default'),
  (:'tenant_id', :'campus_id', '+923005550203', 'stop@example.test', 'sms', 'Results are out', 'fb-optout', 'default'),
  (:'tenant_id', :'campus_id', '+923005550204', 'other@example.test', 'sms', 'Results are out', 'fb-noprov', 'default');
select id as m_email from public.message where tenant_id = :'tenant_id' and idempotency_key = 'fb-email' \gset
select id as m_noaddr from public.message where tenant_id = :'tenant_id' and idempotency_key = 'fb-noaddr' \gset
select id as m_optout from public.message where tenant_id = :'tenant_id' and idempotency_key = 'fb-optout' \gset
select id as m_noprov from public.message where tenant_id = :'tenant_id' and idempotency_key = 'fb-noprov' \gset
select public.record_message_attempt(m.id, null, 'failed', null, 'REJECTED', 'The gateway refused the number')
  from public.message m where m.id in (:'m_email', :'m_noaddr', :'m_optout', :'m_noprov');

select is(
  public.fall_back_after_failed_send(:'m_email', array['email', 'whatsapp']::public.comm_channel[]) ->> 'channel', 'email',
  'COMM-03: the school''s own order is followed: after SMS comes email');
select is(
  (select metadata ->> 'fell_back_after_attempt' from public.message where id = :'m_email'),
  (select id::text from public.message_attempt where message_id = :'m_email' and status = 'failed'),
  'the message points at the attempt that failed');

select is(
  public.fall_back_after_failed_send(:'m_noaddr', array['email']::public.comm_channel[]) ->> 'reason', 'no_channel_left',
  'a recipient with no email address is not moved to email');
select is((select channel::text || '/' || status::text from public.message where id = :'m_noaddr'), 'sms/failed', 'that message stays failed on SMS');

select is(
  public.fall_back_after_failed_send(:'m_noprov', array[]::public.comm_channel[]) ->> 'reason', 'no_channel_left',
  'a school that can send on no other channel keeps the message as failed');
select is(
  public.fall_back_after_failed_send(:'m_noprov', array['whatsapp']::public.comm_channel[]) ->> 'channel', 'whatsapp',
  'a channel the school cannot send on (email here) is passed over for the next one it can');

-- The parent has opted out of email. Email is written down as skipped, and the next channel is used.
insert into public.comm_opt_out (tenant_id, recipient_email, channel, reason, source)
values (:'tenant_id', 'stop@example.test', 'email', 'asked at the office', 'staff');
select is(
  public.fall_back_after_failed_send(:'m_optout', array['email', 'whatsapp']::public.comm_channel[]) ->> 'channel', 'whatsapp',
  'COMM-03: a channel the recipient opted out of is passed over');
select is(
  (select channel::text || '/' || status::text || '/' || skip_reason from public.message_attempt where message_id = :'m_optout' and status = 'skipped'),
  'email/skipped/opted_out',
  'and the attempt list says so');
select is(
  (select count(*)::int from public.message_attempt where message_id = :'m_optout'), 2,
  'no attempt is recorded for the new channel until it is really sent');

-- ══ Who may call it ═══════════════════════════════════════════════════════════════════════════════
select is(has_function_privilege('service_role', 'public.fall_back_after_failed_send(uuid, public.comm_channel[])', 'execute'), true, 'the worker may call it');
select is(has_function_privilege('authenticated', 'public.fall_back_after_failed_send(uuid, public.comm_channel[])', 'execute'), false, 'a signed-in user may not');
select is(has_function_privilege('anon', 'public.fall_back_after_failed_send(uuid, public.comm_channel[])', 'execute'), false, 'a visitor may not');

select public.record_message_attempt(:'m_email', null, 'failed', null, 'BOUNCED', 'Mailbox does not exist');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_id', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select throws_ok(
  format($$ select public.fall_back_after_failed_send(%L, array['whatsapp']::public.comm_channel[]) $$, :'m_email'),
  '42501', null, 'even the school owner cannot move a message by calling the function directly');
reset role;
select is((select channel::text || '/' || status::text from public.message where id = :'m_email'), 'email/failed', 'and the message was not moved');

select * from finish();
rollback;
