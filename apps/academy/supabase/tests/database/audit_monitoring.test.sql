-- pgTAP tests for audit fix REL-01: the question /api/health asks the database, and the job
-- that has the app check the other jobs.
begin;
select plan(8);

select has_function('public', 'health_ping', array[]::text[], 'the health check has something to ask');
select ok(has_function_privilege('anon', 'public.health_ping()', 'execute'), 'a signed-out caller may ask it, so the check needs no key');
select is(
  (select p.provolatile::text || '/' || p.prosecdef::text from pg_proc p where p.oid = 'public.health_ping()'::regprocedure),
  's/false',
  'it only reads, and runs with the caller''s own rights'
);

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is(public.health_ping(), 'ok', 'signed out, it answers');
reset role;

-- The detailed job report stays closed: only the coarse ok/failing flag is public.
select ok(not has_function_privilege('anon', 'public.schedule_health()', 'execute'), 'the background-job report is still closed to signed-out callers');

-- The watcher is on the job list like every other job, so app.ensure_schedules() registers it.
select is(
  (select schedule || ' | ' || effect || ' | ' || enabled::text from app.scheduled_job where jobname = 'worker_health_watch'),
  '*/15 * * * * | worker | true',
  'every 15 minutes the database asks the app to check the job list'
);
select is(
  (select command from app.scheduled_job where jobname = 'worker_health_watch'),
  'select app.call_worker(''/api/internal/health/watch'');',
  'through the same authenticated call the other worker jobs use'
);
select ok(
  exists (select 1 from app.schedule_health() h where h.jobname = 'worker_health_watch'),
  'and the watcher is itself on the health report'
);

select * from finish();
rollback;
