-- pgTAP tests for audit step 0.5 (ACADEMY_AUDIT.md: PLAT-01, DB-03, API-02, API-03, REL-03, DB-02).
--
-- pg_cron is off on a developer machine and in CI. The tests that need it create the extension
-- inside this file's transaction, which is rolled back at the end: nothing is ever scheduled for
-- real, and pg_net never sends the request these tests queue.
begin;
select plan(50);

-- ── the list ─────────────────────────────────────────────────────────────────
select ok((select count(*) >= 46 from app.scheduled_job), 'the job list holds every job the earlier migrations defined, plus the new ones');
select is(
  (select array_agg(s.jobname order by s.jobname)
     from app.scheduled_job s
    where s.command ~ 'select (public|app)\.[a-z_0-9]+\('
      and not exists (
        select 1
          from regexp_matches(s.command, 'select ((?:public|app)\.[a-z_0-9]+)\(', 'g') m
          join pg_proc p on p.proname = split_part(m[1], '.', 2)
          join pg_namespace n on n.oid = p.pronamespace and n.nspname = split_part(m[1], '.', 1)
      )),
  null,
  'every job on the list calls a function that exists'
);
select is(
  (select array_agg(jobname order by jobname) from app.scheduled_job where not enabled),
  (select array_agg(jobname order by jobname) from app.scheduled_job where app.fn_job_starts_off(jobname, effect)),
  'a job that charges, sends notices, creates records or deletes starts switched off, and no other job does'
);
select is(
  (select array_agg(jobname || ':' || enabled::text order by jobname) from app.scheduled_job
    where jobname in ('fees_apply_late_fee', 'fees_reminder_escalation', 'library_fine_accrual', 'retention-purge', 'hostel_visitor_retention_purge', 'contract-expiry-exit')),
  array['contract-expiry-exit:false', 'fees_apply_late_fee:false', 'fees_reminder_escalation:false', 'hostel_visitor_retention_purge:false', 'library_fine_accrual:false', 'retention-purge:false'],
  'late fees, fee reminders, library fines, purges and staff exits wait for a person to switch them on'
);
select is(
  (select array_agg(jobname || ':' || enabled::text order by jobname) from app.scheduled_job
    where jobname in ('agg_campus_day_nightly', 'worker_messages', 'relock-expired-unlocks', 'audit_partition_create_ahead')),
  array['agg_campus_day_nightly:true', 'audit_partition_create_ahead:true', 'relock-expired-unlocks:true', 'worker_messages:true'],
  'figure refreshes, re-locks, partitions and the workers start on'
);
-- The rest of this file is about running jobs: switch them all on, as a school that is ready would.
update app.scheduled_job set enabled = true;
select ok(
  (select bool_and(s.jobname in (select jobname from app.scheduled_job))
     from (values ('fees_reminder_escalation'), ('fees_refresh_defaulters'), ('fees-expire-payment-intents'), ('relock-expired-unlocks'),
                  ('escalate-tickets'), ('transport_partition_create_ahead'), ('worker_messages'), ('worker_exports'),
                  ('worker_exam_papers'), ('release_stale_message_claims'), ('audit_partition_create_ahead')) as s(jobname)),
  'PLAT-01: reminders, defaulter refresh, payment expiry, mark re-lock, ticket escalation, partitions and the three workers are all on it'
);
select is((select schedule from app.scheduled_job where jobname = 'worker_messages'), '* * * * *', 'API-02: the message worker is asked to run every minute');

-- ── nothing here is open to a signed-out or signed-in caller ─────────────────
select ok(not has_table_privilege('authenticated', 'app.scheduled_job', 'select'), 'the job list is not readable by signed-in users');
select ok(not has_function_privilege('authenticated', 'public.ensure_schedules()'::regprocedure, 'execute'), 'ensure_schedules is for the service key only');
select ok(not has_function_privilege('anon', 'public.schedule_health()'::regprocedure, 'execute'), 'schedule_health cannot be run signed out');
select ok(not has_function_privilege('authenticated', 'public.schedule_health()'::regprocedure, 'execute'), 'nor by a signed-in user');
select ok(not has_function_privilege('authenticated', 'public.configure_worker_endpoint(text, text)'::regprocedure, 'execute'), 'the worker address and secret are set with the service key only');
select ok(not has_function_privilege('authenticated', 'app.call_worker(text)'::regprocedure, 'execute'), 'a signed-in user cannot make the database call the app');
select ok(not has_function_privilege('authenticated', 'public.release_stale_message_claims(interval)'::regprocedure, 'execute'), 'nor release message claims');
select ok(has_function_privilege('service_role', 'public.schedule_health()'::regprocedure, 'execute'), 'the health endpoint (service key) can read the health of the jobs');

-- ── without pg_cron: nothing breaks, and it says so ──────────────────────────
select is((select count(*)::int from pg_extension where extname = 'pg_cron'), 0, 'pg_cron is off in the test database');
select is(
  (select count(*)::int from app.ensure_schedules() where action <> 'skipped: pg_cron is not installed'),
  0,
  'DB-03: without pg_cron, ensure_schedules does nothing and says why'
);
select is(
  (select count(*)::int from app.schedule_health() where problem is null),
  0,
  'and the health check reports every job as not running'
);

-- ── with pg_cron: the list is registered, and running it again changes nothing ─
create extension pg_cron;

-- A job that the database already runs keeps running when it is added to the list; a new one
-- that people would notice does not start by itself.
select cron.schedule('zz_already_running', '0 0 * * *', 'select 1');
insert into app.scheduled_job (jobname, schedule, command, purpose, effect)
values ('zz_already_running', '0 0 * * *', 'select 1', 'test', 'charge'),
       ('zz_new_charge', '0 0 * * *', 'select 1', 'test', 'charge');
select is((select enabled from app.scheduled_job where jobname = 'zz_already_running'), true, 'a charging job that is already running stays on');
select is((select enabled from app.scheduled_job where jobname = 'zz_new_charge'), false, 'a new charging job starts off');
delete from app.scheduled_job where jobname like 'zz\_%';
select cron.unschedule('zz_already_running');

select is(
  (select count(*)::int from app.ensure_schedules() where action = 'scheduled'),
  (select count(*)::int from app.scheduled_job),
  'DB-03: with pg_cron on, ensure_schedules registers every job on the list'
);
select is(
  (select count(*)::int from cron.job j join app.scheduled_job s on s.jobname = j.jobname and s.schedule = j.schedule and s.command = j.command where j.active),
  (select count(*)::int from app.scheduled_job),
  'each with the schedule and command from the list'
);
select is(
  (select count(*)::int from app.ensure_schedules() where action <> 'unchanged'),
  0,
  'running it a second time changes nothing'
);
select is((select count(*)::int from cron.job), (select count(*)::int from app.scheduled_job), 'and creates no duplicates');
select is((select count(*)::int from app.schedule_health() where problem is not null), 0, 'the health check is clean');

-- a job changed on the list
update app.scheduled_job set schedule = '*/10 * * * *' where jobname = 'relock-expired-unlocks';
select is(
  (select problem from app.schedule_health() where jobname = 'relock-expired-unlocks'),
  'registered with a different schedule or command: run select * from app.ensure_schedules()',
  'the health check notices a job that differs from the list'
);
select is(
  (select array_agg(jobname || ':' || action order by jobname) from app.ensure_schedules() where action <> 'unchanged'),
  array['relock-expired-unlocks:updated'],
  'and ensure_schedules updates that job only'
);
select is((select schedule from cron.job where jobname = 'relock-expired-unlocks'), '*/10 * * * *', 'the registered schedule now matches');

-- a job someone removed by hand
select cron.unschedule('escalate-tickets');
select is(
  (select problem from app.schedule_health() where jobname = 'escalate-tickets'),
  'not registered: run select * from app.ensure_schedules()',
  'PLAT-01: a job that is on the list but not registered is reported'
);
select is(
  (select array_agg(jobname || ':' || action order by jobname) from app.ensure_schedules() where action <> 'unchanged'),
  array['escalate-tickets:scheduled'],
  'and ensure_schedules puts it back'
);

-- a job the school switched off
update app.scheduled_job set enabled = false where jobname = 'library_fine_accrual';
select is(
  (select action from app.ensure_schedules() where jobname = 'library_fine_accrual'),
  'removed (switched off on the list)',
  'a job switched off on the list is unregistered'
);
select is((select count(*)::int from cron.job where jobname = 'library_fine_accrual'), 0, 'and is gone from cron');
select is((select problem from app.schedule_health() where jobname = 'library_fine_accrual'), null, 'a switched-off job is not reported as a problem');

-- a job that is not on the list is left alone
select cron.schedule('someone-elses-job', '0 0 * * *', 'select 1');
select is((select count(*)::int from app.ensure_schedules() where jobname = 'someone-elses-job'), 0, 'a job that is not on the list is not touched');
select is((select count(*)::int from cron.job where jobname = 'someone-elses-job'), 1, 'and stays registered');

-- ── the database asks the app to work (API-02, REL-03) ───────────────────────
select throws_ok($$ select app.call_worker('https://evil.example/steal') $$, '22023', null, 'the worker call accepts only an internal worker path');
select is(app.call_worker('/api/internal/messages'), 'skipped: the app address and worker secret are not stored yet', 'before the address and secret are stored, a worker job does nothing and says so');
select throws_ok($$ select public.configure_worker_endpoint('school.example.com', 'a-long-enough-worker-secret') $$, '22023', null, 'the app address must be a full address');
select throws_ok($$ select public.configure_worker_endpoint('https://school.example.com', 'short') $$, '22023', null, 'the worker secret must be at least 16 characters');
select is(public.configure_worker_endpoint('https://school.example.com/', 'a-long-enough-worker-secret'), 'stored', 'the address and secret are stored in Vault');
select is(public.configure_worker_endpoint('https://school.example.com', 'another-long-worker-secret'), 'stored', 'and can be replaced');
select is((select count(*)::int from vault.secrets where name in ('app_base_url', 'app_worker_secret')), 2, 'as exactly two secrets');
select is(app.call_worker('/api/internal/messages'), 'requested', 'after that, a worker job queues a call to the app');
select is(
  (select q.url || ' ' || (q.headers ->> 'x-worker-secret') from net.http_request_queue q order by q.id desc limit 1),
  'https://school.example.com/api/internal/messages another-long-worker-secret',
  'to the stored address, with the stored secret in the worker header'
);

-- ── messages a worker claimed and never sent (API-03) ────────────────────────
select public.provision_tenant('test-audit05', 'Audit Five', 'owner@audit05.test');
select id as tenant_id from public.tenant where slug = 'test-audit05' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' limit 1 \gset
insert into public.message (tenant_id, campus_id, body, status, recipient_phone, channel, claimed_at, claimed_by, metadata) values
  (:'tenant_id', :'campus_id', 'stuck', 'claimed', '03005550501', 'sms', clock_timestamp() - interval '20 minutes', gen_random_uuid(), '{}'),
  (:'tenant_id', :'campus_id', 'in flight', 'claimed', '03005550502', 'sms', clock_timestamp() - interval '1 minute', gen_random_uuid(), '{}'),
  (:'tenant_id', :'campus_id', 'poison', 'claimed', '03005550503', 'sms', clock_timestamp() - interval '20 minutes', gen_random_uuid(), '{"reclaim_count": 5}');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_id', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus_id'), 'sub', gen_random_uuid())::text, true);
select throws_ok($$ select public.release_stale_message_claims() $$, '42501', null, 'API-03: a school login cannot release message claims');
reset role;
select set_config('request.jwt.claims', '', true);

select is(public.release_stale_message_claims(), 2, 'API-03: claims older than the lease are given up');
select is(
  (select status::text || ' ' || (claimed_at is null)::text || ' ' || (metadata ->> 'reclaim_count') from public.message where body = 'stuck'),
  'queued true 1',
  'a stuck message goes back to the queue, and the give-up is counted'
);
select is((select status::text from public.message where body = 'in flight'), 'claimed', 'a message claimed a minute ago is left to its worker');
select is((select status::text from public.message where body = 'poison'), 'failed', 'after five give-ups a message is marked failed instead of going round again');

-- ── partitions (DB-02) ───────────────────────────────────────────────────────
select ok(
  to_regclass('public.audit_log_' || to_char(date_trunc('month', now()) + interval '1 month', 'YYYY_MM')) is not null
  and to_regclass('public.audit_log_' || to_char(date_trunc('month', now()) + interval '2 months', 'YYYY_MM')) is not null,
  'DB-02: the audit log has its partitions for the next two months'
);

select * from finish();
rollback;
