-- Audit follow-up found while testing the PDF step: two exports could never be built.
--
-- "Export defaulters" (Fees > Defaulters) and the monthly export on the collection
-- dashboard both queued a job and showed "Export queued", and the worker then failed
-- the job three times with DATASET_NOT_IMPLEMENTED. The row functions exist
-- (app.fn_export_fee_defaulters, app.fn_export_fee_collection_monthly); a later
-- redefinition of export_job_page replaced the dispatch-by-name with a fixed list that
-- left both out. This restores dispatch by naming convention, so a new dataset is one
-- function (app.fn_export_<dataset_key>) and cannot be forgotten here again.
--
-- The same failure showed a second weakness: a job that fails goes straight back to the
-- queue and, being the oldest, is claimed again at once. One broken job therefore used
-- all three claims of a worker run and every newer export waited for the next run.
-- Jobs with fewer attempts are now claimed first.

create or replace function public.export_job_page(p_job_id uuid, p_offset int, p_limit int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.report_export_job%rowtype;
  v_prev text := current_setting('request.jwt.claims', true);
  v_fn   regprocedure;
  v_rows jsonb;
begin
  select * into v_job from public.report_export_job where id = p_job_id and status = 'running';
  if not found then
    raise exception 'JOB_NOT_RUNNING' using errcode = '55000';
  end if;
  -- The key comes from report_dataset (foreign key), but it is spliced into a function
  -- name below, so it is checked against a strict pattern first all the same.
  if v_job.dataset_key !~ '^[a-z][a-z0-9_]{1,60}$' then
    raise exception 'DATASET_NOT_IMPLEMENTED' using errcode = '0A000';
  end if;

  perform set_config('request.jwt.claims', v_job.claims::text, true);
  if v_job.params ? 'saved_report_id' then
    v_rows := app.fn_export_saved_report(v_job.params, p_offset, p_limit);
  elsif v_job.dataset_key like 'drilldown\_%' then
    v_rows := app.fn_export_drilldown(v_job.dataset_key, v_job.params, p_offset, p_limit);
  else
    v_fn := to_regprocedure(format('app.fn_export_%s(jsonb,integer,integer)', v_job.dataset_key));
    if v_fn is not null then
      execute format('select %s($1, $2, $3)', v_fn::oid::regproc) into v_rows using v_job.params, p_offset, p_limit;
    end if;
  end if;
  perform set_config('request.jwt.claims', coalesce(v_prev, ''), true);

  if v_rows is null then
    raise exception 'DATASET_NOT_IMPLEMENTED' using errcode = '0A000';
  end if;
  return v_rows;
exception when others then
  perform set_config('request.jwt.claims', coalesce(v_prev, ''), true);
  raise;
end;
$$;
revoke execute on function public.export_job_page(uuid, int, int) from public, anon, authenticated;
grant execute on function public.export_job_page(uuid, int, int) to service_role;

-- Same body as before except for the ORDER BY: fewest attempts first, then oldest.
create or replace function public.claim_export_job()
returns table (job_id uuid, tenant_id uuid, requested_by uuid, dataset_key text, params jsonb, columns jsonb, display_name text, requester_name text, format text, campus_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select j.id into v_id from public.report_export_job j
   where (j.status = 'queued' or (j.status = 'running' and j.started_at < now() - interval '10 minutes')) and j.attempts < 3
   order by j.attempts, j.created_at
   for update skip locked limit 1;
  if v_id is null then
    return;
  end if;
  update public.report_export_job set status = 'running', started_at = now(), attempts = attempts + 1 where id = v_id;

  return query
  select j.id, j.tenant_id, j.requested_by, j.dataset_key, j.params,
         app.fn_job_columns(j.dataset_key, j.params, j.claims, d.columns),
         coalesce((select 'Saved report: ' || s.name from public.saved_report s where s.id = nullif(j.params ->> 'saved_report_id', '')::uuid), d.display_name),
         coalesce((select u.full_name from public.app_user u where u.user_id = j.requested_by), 'unknown'),
         j.format,
         coalesce(nullif(j.params ->> 'campus_id', '')::uuid, nullif(j.claims -> 'campus_ids' ->> 0, '')::uuid)
    from public.report_export_job j join public.report_dataset d on d.dataset_key = j.dataset_key where j.id = v_id;
end;
$$;
revoke execute on function public.claim_export_job() from public, anon, authenticated;
grant execute on function public.claim_export_job() to service_role;
