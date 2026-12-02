begin;
select plan(16);

select public.provision_tenant('test-broadcast-co', 'Broadcast Co', 'owner@broadcastco.test');
select id as tenant_id from public.tenant where slug = 'test-broadcast-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select public.seed_default_comm_policy(:'tenant_id');
select gen_random_uuid() as owner_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'owner_id', 'realowner@broadcastco.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_id', :'tenant_id', 'owner', 'Real Owner');
insert into public.comm_trigger_rule (tenant_id, name, event_type, condition, channel, is_enabled)
values (:'tenant_id', 'TEST absent', 'attendance_absent', '{}', 'sms', true) returning id as rule_id \gset
insert into public.comm_trigger_fire (tenant_id, rule_id, entity_id, fire_key, status, metadata)
values (:'tenant_id', :'rule_id', gen_random_uuid(), 'TEST-key', 'enqueued', '{}');

set local role authenticated;
create or replace function pg_temp.as_role(r text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('tenant_id', current_setting('t.tenant'), 'app_role', r, 'campus_ids', json_build_array(current_setting('t.campus')))::text, true) $$;
select set_config('t.tenant', :'tenant_id', true), set_config('t.campus', :'campus_id', true);

select pg_temp.as_role('subject_teacher');
select throws_ok($$ select public.schedule_campaign('TEST blast', null, null, 'sms', 'Hello', '2099-01-01 10:00+05') $$, '42501', null, 'a teacher cannot schedule a campaign to parents');
select throws_ok(format($$ insert into public.message_campaign (tenant_id, title, body, scheduled_at, status) values (%L, 'TEST', '', now(), 'draft') $$, :'tenant_id'), '42501', null, 'nor save a campaign draft directly');
select throws_ok(format($$ insert into public.circular (tenant_id, title, body_en, publish_at, status) values (%L, 'TEST circular', 'TEST body', now(), 'draft') $$, :'tenant_id'), '42501', null, 'nor write a circular');

select pg_temp.as_role('accountant');
select throws_ok($$ select public.schedule_campaign('TEST blast', null, null, 'sms', 'Hello', '2099-01-01 10:00+05') $$, '42501', null, 'an accountant cannot schedule a campaign either');

select pg_temp.as_role('receptionist');
select lives_ok($$ select public.schedule_campaign('TEST reminder', null, null, 'sms', 'Hello', '2099-01-01 10:00+05') $$, 'the front desk can schedule a campaign');
select lives_ok(format($$ insert into public.circular (tenant_id, title, body_en, publish_at, status) values (%L, 'TEST circular', 'TEST body', now(), 'draft') $$, :'tenant_id'), 'and write a circular');

select pg_temp.as_role('owner');
select lives_ok($$ select public.publish_circular((select id from public.circular where title = 'TEST circular')) $$, 'the owner can publish it');

select pg_temp.as_role('subject_teacher');
select throws_ok($$ select public.unpublish_circular((select id from public.circular where title = 'TEST circular')) $$, '42501', null, 'a teacher cannot unpublish it');
select throws_ok($$ update public.message_campaign set status = 'cancelled' where title = 'TEST reminder' $$, '42501', null, 'nor cancel a campaign');

select throws_ok(format($$ update public.tenant_comm_policy set quiet_start = '00:00' where tenant_id = %L $$, :'tenant_id'), '42501', null, 'a teacher cannot change the quiet hours');
select throws_ok(format($$ insert into public.comm_quiet_hours_override (tenant_id, name, date_range, quiet_start, quiet_end) values (%L, 'TEST', daterange(current_date, current_date + 1), '23:00', '08:00') $$, :'tenant_id'), '42501', null, 'nor add a seasonal override');
select throws_ok(format($$ delete from public.comm_trigger_fire where tenant_id = %L $$, :'tenant_id'), '42501', null, 'nor delete the record that an automatic message was sent');
select throws_ok(format($$ update public.comm_trigger_fire set status = 'pending' where tenant_id = %L $$, :'tenant_id'), '42501', null, 'nor mark it unsent');
select throws_ok(format($$ insert into public.comm_trigger_rule (tenant_id, name, event_type, condition, channel) values (%L, 'TEST rule', 'x', '{}', 'sms') $$, :'tenant_id'), '42501', null, 'nor add an automatic message rule');

select set_config('request.jwt.claims', json_build_object('sub', :'owner_id', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select lives_ok($$ select public.schedule_campaign('TEST closure', null, null, 'sms', 'Closed today', now(), 'Asia/Karachi', true, 'TEST flood closure') $$, 'the owner can make an emergency send, which is logged');
select throws_ok(format($$ delete from public.quiet_hours_bypass_log where tenant_id = %L $$, :'tenant_id'), '42501', null, 'and not even the owner can delete that log');

select * from finish();
rollback;
