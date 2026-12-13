-- Audit step 0.5: background work gets one list, one "make it so" function and a health check;
-- the message worker gets a one-minute trigger; messages a worker claimed and never sent go back
-- to the queue; next month's audit partition is created ahead of time.
--
-- What was wrong (ids are from ACADEMY_AUDIT.md):
--  PLAT-01 / DB-03  41 scheduled jobs were registered with cron.schedule() inside
--          "if pg_cron is installed" blocks in 45 migrations. Where pg_cron was switched on after
--          those migrations had run (the hosted project), the jobs were never registered and
--          nothing said so: no late-fee reminders, defaulter refresh, payment-attempt expiry,
--          mark re-lock, ticket escalation, monthly fee posting or purges.
--  API-02  the message worker was only called once a day (the hosting plan's cron), 100 messages
--          per call, for all schools together.
--  API-03  a message that a worker claimed and then never sent stayed "claimed" for ever.
--  REL-03  data exports and exam-paper requests had no schedule at all, only a best-effort nudge.
--  DB-02   nothing created audit-log partitions ahead of time.
--
-- pg_cron is deliberately NOT created here: it stays off on a developer machine and in CI, so
-- that jobs do not fire in the middle of test runs. Where it is on, the last statement of this
-- file registers every job on the list that is switched on.

-- ── 1. the list ───────────────────────────────────────────────────────────────────────────────
-- One row per job. This is the source of truth; cron.job is made to match it by
-- app.ensure_schedules(). A later migration adds or changes a job by upserting a row here and
-- calling app.ensure_schedules() again. To switch a job off, set enabled = false and call it too.
-- Schedules are in UTC (Pakistan is UTC+5, no daylight saving).
create table if not exists app.scheduled_job (
  jobname    text primary key,
  schedule   text not null,
  command    text not null,
  purpose    text not null,
  -- what a run does outside its own tables: refresh (recomputes figures), cleanup (expires,
  -- purges, re-locks), notify (queues alerts or messages), charge (posts fees, fines or
  -- depreciation), record (creates HR or account records), worker (asks the app to do work)
  effect     text not null check (effect in ('refresh', 'cleanup', 'notify', 'charge', 'record', 'worker')),
  enabled    boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

revoke all on app.scheduled_job from public, anon, authenticated;
grant select on app.scheduled_job to service_role;

-- Jobs that people notice start switched off. A job that charges money (fees, fines,
-- depreciation), posts payments, sends or raises notices, creates staff, student or attendance
-- records, or deletes records is put on the list switched off the first time it is added, and a
-- person switches it on when the school is ready (docs/background-jobs.md, "Jobs that start
-- switched off"). Where the database already runs a job of that name (pg_cron had it before this
-- list existed), it stays on: nothing that is running today is stopped, and nothing new starts by
-- itself. Figure refreshes, expiries, partitions and the app workers (which do nothing until
-- configure_worker_endpoint has been run) start on.
create or replace function app.fn_cron_has_job(p_jobname text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_found boolean;
begin
  if not exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_cron') then
    return false;
  end if;
  execute 'select exists (select 1 from cron.job j where j.jobname = $1)' into v_found using p_jobname;
  return coalesce(v_found, false);
end;
$$;
revoke execute on function app.fn_cron_has_job(text) from public, anon, authenticated;

create or replace function app.fn_job_starts_off(p_jobname text, p_effect text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_effect in ('charge', 'notify', 'record')
      or p_jobname in (
           -- deletes records or files
           'hostel_visitor_retention_purge', 'orphan_attachment_sweep', 'transport_ping_purge',
           'retention-purge', 'homework_submission_sweep',
           -- tells readers their hold has lapsed
           'library_reservation_expiry',
           -- posts gateway payments that arrived before their payment link was matched
           'fees-retry-orphan-webhooks',
           -- writes staff attendance from biometric punches
           'biometric-derive');
$$;
revoke execute on function app.fn_job_starts_off(text, text) from public, anon, authenticated;

create or replace function app.tg_scheduled_job_starts_off()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if app.fn_job_starts_off(new.jobname, new.effect) and not app.fn_cron_has_job(new.jobname) then
    new.enabled := false;
  end if;
  return new;
end;
$$;
revoke execute on function app.tg_scheduled_job_starts_off() from public, anon, authenticated;

drop trigger if exists scheduled_job_starts_off on app.scheduled_job;
create trigger scheduled_job_starts_off
  before insert on app.scheduled_job
  for each row execute function app.tg_scheduled_job_starts_off();

insert into app.scheduled_job (jobname, schedule, command, purpose, effect) values
  ('agg_campus_day_nightly', '30 20 * * *', 'select public.refresh_agg_nightly();', 'Rebuilds the nightly campus figures the owner dashboard reads', 'refresh'),
  ('asset_depreciation_run', '30 20 2 * *', 'select public.asset_depreciation_cron();', 'Posts the monthly depreciation of fixed assets', 'charge'),
  ('asset_service_due_reminder', '0 2 * * *', 'select public.asset_status_refresh_run(); select public.asset_service_due_reminder_run();', 'Refreshes asset status and raises service-due reminders', 'notify'),
  ('biometric-derive', '*/30 * * * *', 'select public.derive_recent_biometric_attendance();', 'Turns recent biometric punches into staff attendance', 'refresh'),
  ('contract-expiry-exit', '0 23 * * *', 'select public.initiate_contract_expiry_exits();', 'Starts the exit process for staff whose contract has ended', 'record'),
  ('derive_day_attendance', '0 16 * * *', 'select public.derive_day_attendance_all();', 'Derives the day attendance of students from period attendance', 'refresh'),
  ('digest_dispatcher', '*/5 * * * *', 'select public.dispatch_due_digests();', 'Queues the digests that are due', 'notify'),
  ('eligibility_refresh', '0 22 * * *', 'select public.refresh_attendance_eligibility_all();', 'Refreshes exam eligibility from attendance', 'refresh'),
  ('escalate-tickets', '0 * * * *', 'select public.escalate_tickets();', 'Flags complaints that passed their reply deadline and tells the principal', 'notify'),
  ('fees-expire-payment-intents', '*/15 * * * *', 'select public.expire_payment_intents();', 'Expires online payment attempts that were never completed', 'cleanup'),
  ('fees-retry-orphan-webhooks', '*/5 * * * *', 'select public.retry_orphan_webhooks();', 'Retries payment notifications that arrived before their payment row', 'cleanup'),
  ('fees_refresh_collection_metrics', '5 * * * *', 'select public.refresh_fee_collection_metrics();', 'Refreshes the fee collection figures', 'refresh'),
  ('fees_refresh_defaulters', '0 22 * * *', 'select public.refresh_fee_defaulters();', 'Refreshes the fee defaulter list', 'refresh'),
  ('fees_reminder_escalation', '0 4 * * *', 'select public.fees_reminder_escalation();', 'Queues fee reminders to parents by the reminder rules', 'notify'),
  ('homework_submission_sweep', '30 23 * * 6', 'select public.homework_submission_sweep();', 'Closes homework submissions that are past their window', 'cleanup'),
  ('hostel_bed_status_refresh', '5 19 * * *', 'select public.hostel_bed_status_refresh();', 'Refreshes hostel bed occupancy', 'refresh'),
  ('hostel_fee_monthly_post', '20 20 1 * *', 'select public.hostel_fee_monthly_post();', 'Posts the monthly hostel fee to each boarder', 'charge'),
  ('hostel_gate_pass_overdue_check', '*/15 * * * *', 'select public.hostel_gate_pass_overdue_check();', 'Flags hostel gate passes that are overdue', 'notify'),
  ('hostel_open_visit_check', '5 16 * * *', 'select public.hostel_open_visit_check();', 'Flags hostel visits left open at the end of the day', 'notify'),
  ('hostel_visitor_retention_purge', '30 21 * * *', 'select public.hostel_visitor_retention_purge();', 'Deletes hostel visitor records past their retention period', 'cleanup'),
  ('inv_reorder_alert', '0 3 * * 1', 'select public.inv_reorder_alert_run();', 'Raises reorder alerts for stock below its minimum', 'notify'),
  ('library_fine_accrual', '0 21 * * *', 'select public.accrue_library_fines((now() at time zone ''Asia/Karachi'')::date);', 'Adds the daily fine on overdue library books', 'charge'),
  ('library_reservation_expiry', '*/30 * * * *', 'select public.expire_reservation_holds();', 'Releases library reservations that were not collected', 'cleanup'),
  ('orphan_attachment_sweep', '0 23 * * 6', 'select public.homework_orphan_sweep();', 'Removes homework attachments that belong to nothing', 'cleanup'),
  ('pii_export_alert', '0 * * * *', 'select public.check_pii_export_alerts();', 'Alerts on unusual exports of personal data', 'notify'),
  ('purge_expired_exports', '0 22 * * *', 'select public.expire_tenant_exports();', 'Expires school data exports past their link lifetime', 'cleanup'),
  ('refresh-subject-averages', '0 * * * *', 'select public.fn_refresh_subject_averages(null);', 'Refreshes subject averages', 'refresh'),
  ('refresh-teacher-load', '30 21 * * *', 'select app.fn_refresh_teacher_load();', 'Refreshes teacher workload figures', 'refresh'),
  ('refresh-topic-mastery', '0 22 * * *', 'select public.fn_refresh_topic_mastery(null);', 'Refreshes topic mastery figures', 'refresh'),
  ('relock-expired-unlocks', '*/5 * * * *', 'select public.fn_relock_expired_unlocks();', 'Locks marks again when a temporary unlock has run out', 'cleanup'),
  ('retention-purge', '30 22 * * *', 'select public.retention_purge_nightly();', 'Deletes records past the school''s retention policy', 'cleanup'),
  ('shortage_eval', '0 13 * * 6', 'select public.evaluate_attendance_shortage_all();', 'Evaluates attendance shortage for every class', 'refresh'),
  ('showcause-overdue', '0 22 * * *', 'select public.flag_overdue_showcause();', 'Flags show-cause notices that were not answered in time', 'notify'),
  ('staff-doc-expiry', '15 20 * * *', 'select public.check_staff_document_expiry();', 'Raises reminders for staff documents that are about to expire', 'notify'),
  ('student-account-sync', '0 21 * * *', 'select public.deprovision_on_tc();', 'Switches off the login of students who have left', 'record'),
  ('syllabus_variance_refresh', '0 0 * * *', 'select public.refresh_syllabus_variance();', 'Refreshes syllabus coverage against plan', 'refresh'),
  ('transport_document_expiry_digest', '30 1 * * *', 'select public.transport_document_expiry_digest();', 'Raises reminders for vehicle and driver documents about to expire', 'notify'),
  ('transport_drop_exception_check', '45 10 * * *', 'select public.transport_drop_exception_check();', 'Flags students not marked as dropped off', 'notify'),
  ('transport_fee_monthly_post', '15 20 1 * *', 'select public.transport_fee_monthly_post();', 'Posts the monthly transport fee to each rider', 'charge'),
  ('transport_partition_create_ahead', '0 21 * * 0', 'select public.transport_partition_create_ahead(14);', 'Creates the GPS ping partitions for the next two weeks', 'cleanup'),
  ('transport_ping_purge', '0 22 * * *', 'select public.transport_ping_purge();', 'Drops GPS ping partitions past their retention period', 'cleanup'),
  ('worker_messages', '* * * * *', 'select app.call_worker(''/api/internal/messages'');', 'Asks the app to send what is queued in the message outbox', 'worker'),
  ('worker_exports', '*/2 * * * *', 'select app.call_worker(''/api/internal/exports/run'');', 'Asks the app to build the data exports that are waiting', 'worker'),
  ('worker_exam_papers', '*/2 * * * *', 'select app.call_worker(''/api/internal/exam-papers/run'');', 'Asks the app to build the exam papers that are waiting', 'worker'),
  ('release_stale_message_claims', '*/5 * * * *', 'select public.release_stale_message_claims();', 'Puts messages back in the queue when a worker claimed them and never sent them', 'cleanup'),
  ('audit_partition_create_ahead', '0 20 20 * *', 'select public.create_audit_partition((date_trunc(''month'', now()) + interval ''1 month'')::date);', 'Creates next month''s audit log partition', 'cleanup')
on conflict (jobname) do update
  set schedule = excluded.schedule,
      command = excluded.command,
      purpose = excluded.purpose,
      effect = excluded.effect,
      updated_at = clock_timestamp();
-- "enabled" is left as it is on a conflict, so a job the school switched off stays off.
-- A job that people notice was put on the list switched off (above), unless it was already running.

-- ── 2. make cron.job match the list ───────────────────────────────────────────────────────────
-- Safe to run any number of times. Does nothing (and says so) where pg_cron is not installed.
-- Jobs in cron.job that are not on the list are left alone.
create or replace function app.ensure_schedules()
returns table (jobname text, action text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_jobid bigint;
  v_schedule text;
  v_command text;
  v_active boolean;
begin
  if not exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_cron') then
    return query
      select s.jobname, 'skipped: pg_cron is not installed'::text
        from app.scheduled_job s
       order by s.jobname;
    return;
  end if;

  for r in select s.* from app.scheduled_job s order by s.jobname loop
    v_jobid := null;
    execute 'select j.jobid, j.schedule, j.command, j.active from cron.job j where j.jobname = $1 limit 1'
      into v_jobid, v_schedule, v_command, v_active
      using r.jobname;

    if r.enabled then
      if v_jobid is null then
        execute 'select cron.schedule($1, $2, $3)' using r.jobname, r.schedule, r.command;
        action := 'scheduled';
      elsif v_schedule is distinct from r.schedule or v_command is distinct from r.command then
        execute 'select cron.schedule($1, $2, $3)' using r.jobname, r.schedule, r.command;
        action := 'updated';
      else
        action := 'unchanged';
      end if;
      if v_jobid is not null and not coalesce(v_active, true) then
        execute 'select cron.alter_job(job_id := $1, active := true)' using v_jobid;
        action := 'reactivated';
      end if;
    elsif v_jobid is not null then
      execute 'select cron.unschedule($1)' using v_jobid;
      action := 'removed (switched off on the list)';
    else
      action := 'off';
    end if;

    jobname := r.jobname;
    return next;
  end loop;
end;
$$;

-- ── 3. is it working? ─────────────────────────────────────────────────────────────────────────
-- One row per job on the list, with what is wrong with it, if anything. Read by
-- /api/internal/health/schedules.
create or replace function app.schedule_health()
returns table (
  jobname text,
  effect text,
  enabled boolean,
  schedule text,
  registered boolean,
  last_run_at timestamptz,
  last_status text,
  last_message text,
  problem text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_has_cron boolean := exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_cron');
begin
  if not v_has_cron then
    return query
      select s.jobname, s.effect, s.enabled, s.schedule, false, null::timestamptz, null::text, null::text,
             case when s.enabled then 'pg_cron is not installed, so nothing on this list runs' end
        from app.scheduled_job s
       order by s.jobname;
    return;
  end if;

  return query execute $q$
    select s.jobname, s.effect, s.enabled, s.schedule,
           j.jobid is not null and j.active as registered,
           d.start_time as last_run_at,
           d.status as last_status,
           left(d.return_message, 300) as last_message,
           case
             when not s.enabled then null
             when j.jobid is null then 'not registered: run select * from app.ensure_schedules()'
             when not j.active then 'registered but paused'
             when j.schedule is distinct from s.schedule or j.command is distinct from s.command
               then 'registered with a different schedule or command: run select * from app.ensure_schedules()'
             when d.status = 'failed' then 'the last run failed'
             when d.status = 'succeeded' and s.effect = 'worker' and d.return_message is not null and d.return_message like '%skipped%'
               then 'the app address or worker secret is not stored: run select public.configure_worker_endpoint(...)'
           end as problem
      from app.scheduled_job s
      left join cron.job j on j.jobname = s.jobname
      left join lateral (
        select r.start_time, r.status, r.return_message
          from cron.job_run_details r
         where r.jobid = j.jobid
         order by r.start_time desc
         limit 1
      ) d on true
     order by s.jobname
  $q$;
end;
$$;

revoke all on function app.ensure_schedules() from public, anon, authenticated;
revoke all on function app.schedule_health() from public, anon, authenticated;
grant execute on function app.ensure_schedules() to service_role;
grant execute on function app.schedule_health() to service_role;

-- The same two, reachable through the API with the service key only.
create or replace function public.ensure_schedules()
returns table (jobname text, action text)
language sql
security definer
set search_path = ''
as $$ select * from app.ensure_schedules(); $$;

create or replace function public.schedule_health()
returns table (
  jobname text, effect text, enabled boolean, schedule text, registered boolean,
  last_run_at timestamptz, last_status text, last_message text, problem text
)
language sql
security definer
set search_path = ''
as $$ select * from app.schedule_health(); $$;

revoke all on function public.ensure_schedules() from public, anon, authenticated;
revoke all on function public.schedule_health() from public, anon, authenticated;
grant execute on function public.ensure_schedules() to service_role;
grant execute on function public.schedule_health() to service_role;

-- ── 4. the database asks the app to do its queued work ────────────────────────────────────────
-- The hosting plan's own cron runs once a day. With pg_cron and pg_net the database can call
-- the app's worker endpoints every minute instead, whatever the hosting plan. It needs to know
-- where the app is and the worker secret; both are kept in Vault, never in a table or in code:
--
--   select public.configure_worker_endpoint('https://<the site address>', '<EXPORT_WORKER_SECRET>');
--
-- Until that has been run once, a worker job does nothing and says "skipped".
create or replace function public.configure_worker_endpoint(p_base_url text, p_worker_secret text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.fn_is_backend_session() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_base_url is null or p_base_url !~ '^https?://[A-Za-z0-9.:-]+/?$' then
    raise exception 'BASE_URL_INVALID: give the site address only, for example https://school.example.com' using errcode = '22023';
  end if;
  if p_worker_secret is null or length(p_worker_secret) < 16 then
    raise exception 'SECRET_TOO_SHORT: the worker secret has at least 16 characters' using errcode = '22023';
  end if;

  select s.id into v_id from vault.secrets s where s.name = 'app_base_url';
  if v_id is null then
    perform vault.create_secret(rtrim(p_base_url, '/'), 'app_base_url', 'Address of the Academy app, used by scheduled worker calls');
  else
    perform vault.update_secret(v_id, rtrim(p_base_url, '/'));
  end if;

  select s.id into v_id from vault.secrets s where s.name = 'app_worker_secret';
  if v_id is null then
    perform vault.create_secret(p_worker_secret, 'app_worker_secret', 'Value of EXPORT_WORKER_SECRET, used by scheduled worker calls');
  else
    perform vault.update_secret(v_id, p_worker_secret);
  end if;

  return 'stored';
end;
$$;

revoke all on function public.configure_worker_endpoint(text, text) from public, anon, authenticated;
grant execute on function public.configure_worker_endpoint(text, text) to service_role;

create or replace function app.call_worker(p_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if p_path is null or p_path !~ '^/api/internal/[a-z0-9/_-]+$' then
    raise exception 'WORKER_PATH_INVALID' using errcode = '22023';
  end if;
  if not exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_net') then
    return 'skipped: pg_net is not installed';
  end if;

  select d.decrypted_secret into v_url from vault.decrypted_secrets d where d.name = 'app_base_url';
  select d.decrypted_secret into v_secret from vault.decrypted_secrets d where d.name = 'app_worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return 'skipped: the app address and worker secret are not stored yet';
  end if;

  -- The call is queued and made in the background; this does not wait for the answer.
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)'
    using v_url || p_path,
          '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret),
          115000;
  return 'requested';
end;
$$;

revoke all on function app.call_worker(text) from public, anon, authenticated;

-- ── 5. messages a worker claimed and never sent (API-03) ──────────────────────────────────────
-- A worker marks a message "claimed", sends it, and records the attempt, which moves it on. If
-- the worker dies in between (a time-out, a deploy), nothing ever touched the message again.
-- A claim older than the lease is given up: the message goes back to the queue. After five
-- give-ups it is marked failed instead of going round for ever.
create or replace function public.release_stale_message_claims(p_older_than interval default interval '10 minutes')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease interval := greatest(coalesce(p_older_than, interval '10 minutes'), interval '2 minutes');
  v_count integer;
begin
  if not app.fn_is_backend_session() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  with stale as (
    select m.id, coalesce((m.metadata ->> 'reclaim_count')::integer, 0) + 1 as n
      from public.message m
     where m.status = 'claimed'
       and m.claimed_at < clock_timestamp() - v_lease
     for update skip locked
  )
  update public.message m
     set status = case when s.n > 5 then 'failed'::public.message_status else 'queued'::public.message_status end,
         final_status = case when s.n > 5 then 'failed'::public.message_status else m.final_status end,
         claimed_at = null,
         claimed_by = null,
         updated_at = clock_timestamp(),
         metadata = coalesce(m.metadata, '{}'::jsonb)
                    || jsonb_build_object('reclaim_count', s.n, 'reclaimed_at', clock_timestamp())
    from stale s
   where m.id = s.id;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.release_stale_message_claims(interval) from public, anon, authenticated;
grant execute on function public.release_stale_message_claims(interval) to service_role;

create index if not exists message_claimed_at_idx on public.message (claimed_at) where status = 'claimed';

-- ── 6. audit-log partitions (DB-02) ───────────────────────────────────────────────────────────
-- Rows for a month with no partition fall into the default partition, which works but can never
-- be dropped by month. The next two months get their partitions now, and the list above creates
-- each following month on the 20th. The current month gets one only if none of its rows already
-- sits in the default partition: Postgres refuses to create a partition over rows the default
-- already holds, and this table is append-only, so those rows stay where they are.
--
-- A month's bounds are UTC midnights. The partitions made so far have UTC bounds, but the function
-- turned its dates into times in the session's time zone, and the database's is Asia/Karachi: a
-- partition made from a Karachi session started five hours before the previous one ended, and
-- Postgres refused it as overlapping.
create or replace function public.create_audit_partition(p_month date default (date_trunc('month', now()))::date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_name  text := 'audit_log_' || to_char(v_start, 'YYYY_MM');
begin
  if not exists (select 1 from pg_catalog.pg_class where relname = v_name) then
    execute format(
      'create table public.%I partition of public.audit_log for values from (%L) to (%L)',
      v_name, v_start::timestamp at time zone 'UTC', v_end::timestamp at time zone 'UTC'
    );
  end if;
  perform app.secure_audit_log_partition(v_name);
end;
$$;

do $$
declare
  v_month date := date_trunc('month', now())::date;
begin
  if to_regclass('public.audit_log_' || to_char(v_month, 'YYYY_MM')) is null
     and not exists (
       select 1 from public.audit_log_default d
        where d.occurred_at >= v_month::timestamp at time zone 'UTC'
          and d.occurred_at < (v_month + interval '1 month')::timestamp at time zone 'UTC'
     ) then
    perform public.create_audit_partition(v_month);
  end if;
  perform public.create_audit_partition((v_month + interval '1 month')::date);
  perform public.create_audit_partition((v_month + interval '2 months')::date);
end;
$$;

-- ── 7. register everything where pg_cron is on ────────────────────────────────────────────────
select * from app.ensure_schedules();
