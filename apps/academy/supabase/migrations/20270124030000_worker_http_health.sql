-- A successful cron SELECT only means pg_net accepted a request. Correlate it
-- with the response without keeping the URL, credentials or response body.
begin;
set local lock_timeout = '5s';

create table app.worker_dispatch (
  path text not null,
  request_id bigint not null,
  queued_at timestamptz not null default clock_timestamp(),
  primary key (path, request_id)
);
revoke all on app.worker_dispatch from public, anon, authenticated;

create or replace function app.call_worker(p_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_id bigint;
begin
  if p_path is null or p_path !~ '^/api/internal/[a-z0-9/_-]+$' then
    raise exception 'WORKER_PATH_INVALID' using errcode = '22023';
  end if;
  delete from app.worker_dispatch where queued_at < clock_timestamp() - interval '1 hour';
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_net') then
    delete from app.worker_dispatch where path = p_path;
    return 'skipped: pg_net is not installed';
  end if;

  select d.decrypted_secret into v_url from vault.decrypted_secrets d where d.name = 'app_base_url';
  select d.decrypted_secret into v_secret from vault.decrypted_secrets d where d.name = 'app_worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    delete from app.worker_dispatch where path = p_path;
    return 'skipped: the app address and worker secret are not stored yet';
  end if;

  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)'
     into v_id using v_url || p_path, '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret), 115000;
  insert into app.worker_dispatch (path, request_id) values (p_path, v_id)
    on conflict (path, request_id) do update set queued_at = excluded.queued_at;
  return 'requested';
end;
$$;
revoke all on function app.call_worker(text) from public, anon, authenticated;

-- Keep the previous completed result while the next call is in flight.
-- A job with no completed request, or a request beyond its timeout, fails closed.
create or replace function app.worker_http_problem(p_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problem text;
  v_rows bigint;
begin
  if to_regclass('net._http_response') is null then
    return 'Worker responses unavailable. Check pg_net';
  end if;
  execute $q$
    select case
      when r.id is null or r.timed_out then 'Worker response timed out'
      when r.error_msg is not null or r.status_code is null then 'Worker connection failed'
      when r.status_code <> 200 then 'Worker returned HTTP ' || r.status_code
      when coalesce(r.content_type, '') not ilike 'application/json%' then 'Worker did not return JSON'
      else null
    end
    from app.worker_dispatch d
    left join net._http_response r on r.id = d.request_id and r.created >= d.queued_at - interval '1 second'
    where d.path = $1 and d.queued_at > clock_timestamp() - interval '1 hour'
      and (r.id is not null or d.queued_at <= clock_timestamp() - interval '120 seconds')
    order by d.queued_at desc, d.request_id desc
    limit 1
  $q$ into v_problem using p_path;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return 'No completed worker request yet. Check the endpoint and worker secret';
  end if;
  return v_problem;
end;
$$;
revoke all on function app.worker_http_problem(text) from public, anon, authenticated;

create or replace function public.schedule_health()
returns table (
  jobname text, effect text, enabled boolean, schedule text, registered boolean,
  last_run_at timestamptz, last_status text, last_message text, problem text
)
language sql
security definer
set search_path = ''
as $$
  select h.jobname, h.effect, h.enabled, h.schedule, h.registered,
         h.last_run_at, h.last_status, h.last_message,
         case when h.enabled and h.effect = 'worker' and h.problem is null
              then app.worker_http_problem(substring(s.command from '/api/internal/[a-z0-9/_-]+'))
              else h.problem end
    from app.schedule_health() h
    join app.scheduled_job s on s.jobname = h.jobname
   order by h.jobname;
$$;
revoke all on function public.schedule_health() from public, anon, authenticated;
grant execute on function public.schedule_health() to service_role;
commit;
