-- The HTTP result matters even when cron records a successful SELECT.
-- Roll back the queued requests so this test never contacts a worker.
begin;
select plan(12);
create extension if not exists pg_cron;
select * from app.ensure_schedules();
delete from app.worker_dispatch;

select ok(not has_table_privilege('authenticated', 'app.worker_dispatch', 'select'), 'dispatch data stays private');
select ok(not has_function_privilege('anon', 'app.worker_http_problem(text)', 'execute'), 'anonymous callers cannot read worker responses');
select ok(not has_function_privilege('authenticated', 'public.schedule_health()', 'execute'), 'only backend callers read job status');
select is((select problem from public.schedule_health() where jobname = 'worker_messages'),
  'No completed worker request yet. Check the endpoint and worker secret', 'registration alone cannot prove delivery');

select public.configure_worker_endpoint('https://school.example.com', 'disposable-scheduler-test');
select app.call_worker('/api/internal/messages');
select request_id as first_id from app.worker_dispatch where path = '/api/internal/messages' order by queued_at desc limit 1 \gset
insert into net._http_response(id, status_code, content_type, created) values (:first_id, 401, 'application/json', clock_timestamp());
select is((select problem from public.schedule_health() where jobname = 'worker_messages'), 'Worker returned HTTP 401', 'refused credentials fail readiness');
update net._http_response set status_code = 200, content_type = 'text/html' where id = :first_id;
select is(app.worker_http_problem('/api/internal/messages'), 'Worker did not return JSON', 'a sign-in page is not a worker response');
update net._http_response set content_type = 'application/json; charset=utf-8' where id = :first_id;
select is((select problem from public.schedule_health() where jobname = 'worker_messages'), null, 'a successful JSON response restores readiness');
select app.call_worker('/api/internal/messages');
select is(app.worker_http_problem('/api/internal/messages'), null, 'an in-flight request retains the last completed result');
update net._http_response set timed_out = true where id = :first_id;
select is(app.worker_http_problem('/api/internal/messages'), 'Worker response timed out', 'reports timeouts');
update net._http_response set timed_out = false, error_msg = 'private details' where id = :first_id;
select is(app.worker_http_problem('/api/internal/messages'), 'Worker connection failed', 'does not forward raw network errors');
delete from net._http_response where id = :first_id;
update app.worker_dispatch set queued_at = clock_timestamp() - interval '3 minutes' where path = '/api/internal/messages';
select is(app.worker_http_problem('/api/internal/messages'), 'Worker response timed out', 'lost responses are detected');
select is((select problem from public.schedule_health() where jobname = 'worker_exports'),
  'No completed worker request yet. Check the endpoint and worker secret', 'each worker needs its own response');
select * from finish();
rollback;
