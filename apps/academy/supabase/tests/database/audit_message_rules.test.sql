-- pgTAP tests for audit fixes COMM-03 and COMM-02.
--
-- COMM-03: opt-outs, quiet hours and the prepaid balance are applied when a message is
--          actually handed to the sender, not only on the preview screens.
-- COMM-02: the outbox is readable and writable by the people who run communication, not by
--          every member of staff.
begin;
select plan(49);

select public.provision_tenant('msg-rules-co', 'Message Rules School', 'owner@msgrules.test');
select id as tenant_id from public.tenant where slug = 'msg-rules-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' limit 1 \gset
select gen_random_uuid() as worker_id \gset

-- Quiet hours that are certainly NOT running now: a window from two to three hours ahead.
insert into public.tenant_comm_policy (tenant_id, quiet_start, quiet_end, timezone)
values (:'tenant_id',
        (timezone('Asia/Karachi', clock_timestamp()) + interval '2 hours')::time,
        (timezone('Asia/Karachi', clock_timestamp()) + interval '3 hours')::time,
        'Asia/Karachi')
on conflict (tenant_id) do update set quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end;

-- ── 1. a message queued without a class is labelled from its template ───────────────────
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key, metadata) values
  (:'tenant_id', :'campus_id', '+923005550001', 'sms', 'Activate your account', 'cls-invite', '{"template":"guardian_portal_invite"}'),
  (:'tenant_id', :'campus_id', '+923005550001', 'whatsapp', 'Certificate ready', 'cls-cert', '{"template":"certificate_ready"}'),
  (:'tenant_id', :'campus_id', '+923005550001', 'whatsapp', 'Fee due', 'cls-fee', '{"template":"fee_slip"}'),
  (:'tenant_id', :'campus_id', '+923005550001', 'sms', 'Book overdue', 'cls-lib', '{"template":"library_overdue"}'),
  (:'tenant_id', :'campus_id', '+923005550001', 'sms', 'Document expires', 'cls-doc', '{"kind":"staff_document_expiry"}'),
  (:'tenant_id', :'campus_id', '+923005550001', 'sms', 'A quick note', 'cls-quick', '{"template":"quick_sms"}');
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key, message_class, metadata)
values (:'tenant_id', :'campus_id', '+923005550001', 'sms', 'Carnival', 'cls-explicit', 'marketing', '{"template":"guardian_portal_invite"}');

select is((select message_class from public.message where idempotency_key = 'cls-invite' and tenant_id = :'tenant_id'), 'transactional', 'a portal invitation is transactional');
select is((select message_class from public.message where idempotency_key = 'cls-cert' and tenant_id = :'tenant_id'), 'transactional', 'a certificate the parent asked for is transactional');
select is((select message_class from public.message where idempotency_key = 'cls-fee' and tenant_id = :'tenant_id'), 'fee', 'a fee slip is a fee message');
select is((select message_class from public.message where idempotency_key = 'cls-lib' and tenant_id = :'tenant_id'), 'reminder', 'a library overdue notice is a reminder');
select is((select message_class from public.message where idempotency_key = 'cls-doc' and tenant_id = :'tenant_id'), 'reminder', 'a document expiry notice is a reminder');
select is((select message_class from public.message where idempotency_key = 'cls-quick' and tenant_id = :'tenant_id'), 'default', 'anything else stays unlabelled');
select is((select message_class from public.message where idempotency_key = 'cls-explicit' and tenant_id = :'tenant_id'), 'marketing', 'a class the sender chose is left alone');
delete from public.message where tenant_id = :'tenant_id';

-- ── 2. opt-outs are applied when messages are handed to the sender ──────────────────────
-- The STOP reply arrives as the gateway writes the number; the message holds it as +92...
insert into public.comm_opt_out (tenant_id, recipient_phone, channel, reason, source)
values (:'tenant_id', '923001112233', 'sms', 'Inbound keyword: STOP', 'inbound_stop_keyword');
insert into public.comm_opt_out (tenant_id, recipient_email, channel, reason, source)
values (:'tenant_id', 'Parent@Example.test', 'email', 'asked at the office', 'staff');

select is(public.is_suppressed(:'tenant_id', '+923001112233', 'sms', 'default'), true, 'an opt-out stored as 923001112233 matches a message to +923001112233');
select is(public.is_suppressed(:'tenant_id', '0300-1112233', 'sms', 'reminder'), true, 'and one written 0300-1112233');
select is(public.is_suppressed(:'tenant_id', '+923001112233', 'sms', 'attendance'), false, 'an absence alert is never suppressed');
select is(public.is_suppressed(:'tenant_id', '+923001112233', 'whatsapp', 'default'), false, 'an SMS opt-out does not silence WhatsApp');

insert into public.message (tenant_id, campus_id, recipient_phone, recipient_email, channel, body, idempotency_key, message_class) values
  (:'tenant_id', :'campus_id', '+923001112233', null, 'sms', 'Results are out', 'oo-default', 'default'),
  (:'tenant_id', :'campus_id', '+923001112233', null, 'sms', 'Your child was absent today', 'oo-trans', 'transactional'),
  (:'tenant_id', :'campus_id', '+923009998877', null, 'sms', 'Results are out', 'oo-other', 'default'),
  (:'tenant_id', :'campus_id', null, 'parent@example.test', 'email', 'Newsletter', 'oo-email', 'default'),
  (:'tenant_id', :'campus_id', null, 'parent@example.test', 'email', 'Fee receipt', 'oo-email-fee', 'fee');

select set_eq(
  format($$ select m.idempotency_key from public.claim_message_batch(%L, 50, %L) m $$, :'worker_id', :'tenant_id'),
  array['oo-trans', 'oo-other', 'oo-email-fee'],
  'the claim hands out only what may be sent: not the opted-out number''s result SMS, not the opted-out address''s newsletter'
);
select is((select status::text from public.message where idempotency_key = 'oo-default' and tenant_id = :'tenant_id'), 'cancelled', 'the opted-out parent''s message is cancelled, not left in the queue');
select is((select final_status::text from public.message where idempotency_key = 'oo-default' and tenant_id = :'tenant_id'), 'cancelled', 'and that is its final status');
select is((select metadata ->> 'skip_reason' from public.message where idempotency_key = 'oo-default' and tenant_id = :'tenant_id'), 'opted_out', 'with the reason recorded for the outbox');
select is((select status::text from public.message where idempotency_key = 'oo-email' and tenant_id = :'tenant_id'), 'cancelled', 'an email opt-out is honoured too');
select is((select status::text from public.message where idempotency_key = 'oo-trans' and tenant_id = :'tenant_id'), 'claimed', 'the absence alert to the same parent still goes');
delete from public.message where tenant_id = :'tenant_id';

-- ── 3. quiet hours are applied when messages are handed to the sender ───────────────────
-- Quiet hours that ARE running now: from an hour ago to an hour ahead.
update public.tenant_comm_policy
   set quiet_start = (timezone('Asia/Karachi', clock_timestamp()) - interval '1 hour')::time,
       quiet_end = (timezone('Asia/Karachi', clock_timestamp()) + interval '1 hour')::time
 where tenant_id = :'tenant_id';
select is(public.is_quiet_now(:'tenant_id'), true, 'fixture: it is quiet hours for this school now');

insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key, message_class) values
  (:'tenant_id', :'campus_id', '+923009998877', 'sms', 'Homework is missing', 'qh-reminder', 'reminder'),
  (:'tenant_id', :'campus_id', '+923009998877', 'sms', 'Spring carnival', 'qh-marketing', 'marketing'),
  (:'tenant_id', :'campus_id', '+923009998877', 'sms', 'School is closed tomorrow', 'qh-default', 'default'),
  (:'tenant_id', :'campus_id', '+923009998877', 'sms', 'Gate pass overdue', 'qh-emergency', 'emergency');

select set_eq(
  format($$ select m.idempotency_key from public.claim_message_batch(%L, 50, %L) m $$, :'worker_id', :'tenant_id'),
  array['qh-default', 'qh-emergency'],
  'during quiet hours reminders and marketing wait; an emergency and a message a person chose to send now still go'
);
select is((select status::text from public.message where idempotency_key = 'qh-reminder' and tenant_id = :'tenant_id'), 'queued', 'the reminder stays queued');
select ok(
  (select scheduled_at > clock_timestamp() + interval '50 minutes' and scheduled_at < clock_timestamp() + interval '70 minutes'
     from public.message where idempotency_key = 'qh-reminder' and tenant_id = :'tenant_id'),
  'and is moved to the end of the quiet window, an hour from now'
);
select is((select metadata ->> 'held_for' from public.message where idempotency_key = 'qh-reminder' and tenant_id = :'tenant_id'), 'quiet_hours', 'with the reason recorded for the outbox');

-- Morning: the window is over and the reminder is due again.
update public.tenant_comm_policy
   set quiet_start = (timezone('Asia/Karachi', clock_timestamp()) + interval '2 hours')::time,
       quiet_end = (timezone('Asia/Karachi', clock_timestamp()) + interval '3 hours')::time
 where tenant_id = :'tenant_id';
update public.message set scheduled_at = clock_timestamp() - interval '1 second'
 where tenant_id = :'tenant_id' and idempotency_key in ('qh-reminder', 'qh-marketing');
select set_eq(
  format($$ select m.idempotency_key from public.claim_message_batch(%L, 50, %L) m $$, :'worker_id', :'tenant_id'),
  array['qh-reminder', 'qh-marketing'],
  'once the quiet window is over they are handed out'
);
delete from public.message where tenant_id = :'tenant_id';

-- The end of the window, for both shapes of window.
update public.tenant_comm_policy set quiet_start = '21:00', quiet_end = '08:00' where tenant_id = :'tenant_id';
select is(public.get_next_quiet_window_end(:'tenant_id', timezone('Asia/Karachi', timestamp '2027-01-10 22:00')),
          timezone('Asia/Karachi', timestamp '2027-01-11 08:00'), 'overnight window, asked at 22:00: it ends at 08:00 tomorrow');
select is(public.get_next_quiet_window_end(:'tenant_id', timezone('Asia/Karachi', timestamp '2027-01-10 02:00')),
          timezone('Asia/Karachi', timestamp '2027-01-10 08:00'), 'overnight window, asked at 02:00: it ends at 08:00 today');
update public.tenant_comm_policy set quiet_start = '13:00', quiet_end = '15:00' where tenant_id = :'tenant_id';
select is(public.get_next_quiet_window_end(:'tenant_id', timezone('Asia/Karachi', timestamp '2027-01-10 14:00')),
          timezone('Asia/Karachi', timestamp '2027-01-10 15:00'), 'a window inside one day, asked at 14:00: it ends at 15:00 the same day (this answered "tomorrow")');

-- ── 4. a sent message is costed and taken from the prepaid balance ──────────────────────
select (select rate_paisa from public.provider_rate_card where channel = 'sms' and encoding = 'gsm7' and network = 'all' and effective_from <= current_date and (effective_to is null or effective_to >= current_date) order by effective_from desc limit 1) as sms_rate \gset
select (select rate_paisa from public.provider_rate_card where channel = 'whatsapp' and encoding = 'gsm7' and network = 'all' and effective_from <= current_date and (effective_to is null or effective_to >= current_date) order by effective_from desc limit 1) as wa_rate \gset

insert into public.tenant_comm_wallet (tenant_id, balance_paisa) values (:'tenant_id', 1000)
on conflict (tenant_id) do update set balance_paisa = 1000;

insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key, message_class) values
  (:'tenant_id', :'campus_id', '+923009998877', 'sms', 'Fee received, thank you', 'bill-sms', 'transactional'),
  (:'tenant_id', :'campus_id', '+923009998877', 'whatsapp', 'Fee received, thank you', 'bill-wa', 'transactional'),
  (:'tenant_id', :'campus_id', '+923009998877', 'sms', 'This one fails', 'bill-fail', 'transactional'),
  (:'tenant_id', :'campus_id', '+923009998877', 'sms', 'No credit left for this one', 'bill-short', 'transactional');
select id as m_sms from public.message where idempotency_key = 'bill-sms' and tenant_id = :'tenant_id' \gset
select id as m_wa from public.message where idempotency_key = 'bill-wa' and tenant_id = :'tenant_id' \gset
select id as m_fail from public.message where idempotency_key = 'bill-fail' and tenant_id = :'tenant_id' \gset
select id as m_short from public.message where idempotency_key = 'bill-short' and tenant_id = :'tenant_id' \gset

select public.record_message_attempt(:'m_sms', null, 'sent', 'ref-1');
select is((select cost_paisa::int from public.message_cost_ledger where message_id = :'m_sms'), :sms_rate::int, 'an accepted one-part SMS is costed at the rate card''s price');
select is((select status from public.message_cost_ledger where message_id = :'m_sms'), 'billed', 'and billed');
select is((select balance_paisa::int from public.tenant_comm_wallet where tenant_id = :'tenant_id'), 1000 - :sms_rate::int, 'the prepaid balance falls by that amount (it never moved before)');
select is((select count(*)::int from public.tenant_comm_wallet_txn where tenant_id = :'tenant_id' and txn_type = 'debit'), 1, 'with one debit line in the statement');

select public.record_message_attempt(:'m_wa', null, 'sent', 'ref-2');
select is((select channel::text from public.message_attempt where message_id = :'m_wa'), 'whatsapp', 'the attempt records the channel the message went out on (every attempt used to say sms)');
select is((select cost_paisa::int from public.message_cost_ledger where message_id = :'m_wa'), :wa_rate::int, 'and a WhatsApp message is costed at the WhatsApp price');

select public.record_message_attempt(:'m_fail', null, 'failed', null, 'REJECTED', 'The gateway refused the number');
select is((select count(*)::int from public.message_cost_ledger where message_id = :'m_fail'), 0, 'a message the provider refused costs nothing');

update public.tenant_comm_wallet set balance_paisa = 5 where tenant_id = :'tenant_id';
select lives_ok(format($$ select public.record_message_attempt(%L, null, 'sent', 'ref-3') $$, :'m_short'), 'a message is still recorded as sent when the balance cannot cover it');
select is((select status from public.message_cost_ledger where message_id = :'m_short'), 'pending', 'its cost is recorded as pending, not lost');
select is((select balance_paisa::int from public.tenant_comm_wallet where tenant_id = :'tenant_id'), 5, 'and the balance is not driven below zero');
select is((select status::text from public.message where id = :'m_short'), 'sending', 'the message itself moved on as usual');

-- ── 5. who may open the outbox ──────────────────────────────────────────────────────────
delete from public.message where tenant_id = :'tenant_id';
insert into public.message_batch (tenant_id, campus_id, title, channel) values (:'tenant_id', :'campus_id', 'Notice batch', 'sms');
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key, message_class)
values (:'tenant_id', :'campus_id', '+923009998877', 'sms', 'Activate here: https://school.test/guardian/activate/secret-token', 'acl-1', 'transactional');
select id as m_acl from public.message where idempotency_key = 'acl-1' and tenant_id = :'tenant_id' \gset
select public.record_message_attempt(:'m_acl', null, 'sent', 'ref-4');

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.message), 0, 'a class teacher cannot read the outbox (it held every parent''s number and the invitation links)');
select is((select count(*)::int from public.message_attempt), 0, 'nor the send attempts');
select is((select count(*)::int from public.message_batch), 0, 'nor the batches');
select throws_ok(
  format($$ insert into public.message (tenant_id, campus_id, recipient_phone, channel, body) values (%L, %L, '+923331234567', 'sms', 'Sent from the school''s number by a teacher') $$, :'tenant_id', :'campus_id'),
  '42501', 'new row violates row-level security policy for table "message"',
  'and cannot queue an SMS to any number'
);
update public.message set body = 'changed by a teacher' where id = :'m_acl';
select throws_ok(
  format($$ select * from public.claim_message_batch(%L, 50) $$, :'worker_id'),
  '42501', 'FORBIDDEN',
  'or read the queue by claiming it, which hands back whole messages'
);
reset role;
select is((select body from public.message where id = :'m_acl'), 'Activate here: https://school.test/guardian/activate/secret-token', 'or rewrite a queued message');

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.message), 0, 'the same for an accountant');

select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'tenant_id', :'tenant_id', 'app_role', 'receptionist', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.message), 1, 'the receptionist, who runs the outbox, still reads it');
select lives_ok(
  format($$ insert into public.message (tenant_id, campus_id, recipient_phone, channel, body) values (%L, %L, '+923331234567', 'sms', 'Parents meeting on Friday') $$, :'tenant_id', :'campus_id'),
  'and can queue a message'
);
select lives_ok(format($$ select count(*) from public.claim_message_batch(%L, 50) $$, :'worker_id'), 'and may still claim the school''s queue');

select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.message), 2, 'the owner reads everything');
select is((select count(*)::int from public.message_attempt), 1, 'attempts included');
reset role;

select * from finish();
rollback;
