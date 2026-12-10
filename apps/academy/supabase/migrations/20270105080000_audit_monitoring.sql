-- Audit step 1.10 (REL-01): what the health check and the job check need from the database.
--
-- 1. Something the public health check can ask.
--
-- /api/health has to find out whether the database is answering without signing in and without
-- the service key. This function does nothing but answer, so it is safe to leave open to a
-- signed-out caller: it takes no input and reads no table.
create or replace function public.health_ping()
returns text
language sql
stable
set search_path = ''
as $$ select 'ok'::text $$;

comment on function public.health_ping() is
  'Answers ''ok''. Called by /api/health to check that the database is reachable. Reads nothing.';

revoke all on function public.health_ping() from public;
grant execute on function public.health_ping() to anon, authenticated, service_role;

-- 2. The job check.
--
-- A job that fails inside the database never passes through the app, so the app cannot alert on
-- it. Every 15 minutes the database now asks the app to look at the job list and raise an alert
-- if a job is not registered, is paused, or failed its last run (/api/internal/health/watch).
-- Like the other worker jobs it does nothing until the app address and worker secret are stored
-- (public.configure_worker_endpoint), and nothing is posted unless ALERT_WEBHOOK_URL is set.
insert into app.scheduled_job (jobname, schedule, command, purpose, effect) values
  ('worker_health_watch', '*/15 * * * *', 'select app.call_worker(''/api/internal/health/watch'');',
   'Asks the app to raise an alert when a background job is not running or failed its last run', 'worker')
on conflict (jobname) do update
  set schedule = excluded.schedule, command = excluded.command, purpose = excluded.purpose,
      effect = excluded.effect, updated_at = clock_timestamp();

select * from app.ensure_schedules();
