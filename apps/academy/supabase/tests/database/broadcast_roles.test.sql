begin;
select plan(9);

select public.provision_tenant('test-broadcast-co', 'Broadcast Co', 'owner@broadcastco.test');
select id as tenant_id from public.tenant where slug = 'test-broadcast-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset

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

select * from finish();
rollback;
