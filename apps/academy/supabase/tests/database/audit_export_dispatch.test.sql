-- pgTAP tests for the export dispatch repair: every dataset the app lets a user request
-- can be built by the worker, and one failing job does not hold up newer ones.
begin;
select plan(17);

select public.provision_tenant('test-dispatch-co', 'Dispatch Co', 'owner@dispatchco.test');
select id as tenant_id from public.tenant where slug = 'test-dispatch-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset

-- The queue is global: park anything another run left behind so only this test's jobs are claimable.
update public.report_export_job set status = 'failed', attempts = 3 where status in ('queued', 'running');

select gen_random_uuid() as accountant \gset
insert into auth.users (id, email, aud, role, encrypted_password) values (:'accountant', 'a@dispatchco.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'accountant', :'tenant_id', 'accountant', 'Ayesha Accountant');

select set_config('t.campus', :'campus_id', false), set_config('t.session', :'session_id', false), set_config('t.class', :'class1_id', false);
create temp table kid (n int primary key, enrol_id uuid, student_id uuid);
grant all on kid to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 20) as section_id \gset
select public.seed_default_fee_heads(:'tenant_id'::uuid);
select id as tuition_id from public.fee_head where tenant_id = :'tenant_id' and code = 'TUITION' \gset
select public.create_draft_structure(:'campus_id'::uuid, :'session_id'::uuid) as structure_id \gset
select public.add_structure_line(:'structure_id'::uuid, :'class1_id'::uuid, :'tuition_id'::uuid, 500000::bigint, 'monthly'::public.fee_frequency);
select public.publish_fee_structure(:'structure_id'::uuid);
do $$
declare i int; v_stu uuid;
begin
  for i in 1..2 loop
    v_stu := public.create_student(current_setting('t.campus')::uuid, 'Dispatch Kid ' || i, '2015-01-01'::date, 'male');
    insert into kid values (i, public.enrol_student((select id from public.class_section where campus_id = current_setting('t.campus')::uuid limit 1), v_stu), v_stu);
  end loop;
end $$;
select public.generate_challans(:'campus_id'::uuid, :'session_id'::uuid, (date_trunc('month', (now() at time zone 'Asia/Karachi')::date)::date + 14), false);
reset role;

-- Kid 1 is 65 days overdue; kid 2 is not due yet.
update public.fee_challan set due_date = (now() at time zone 'Asia/Karachi')::date - 65 where enrolment_id = (select enrol_id from kid where n = 1);
update public.fee_challan set due_date = (now() at time zone 'Asia/Karachi')::date + 30 where enrolment_id = (select enrol_id from kid where n = 2);
select public.refresh_fee_defaulters();
select public.refresh_fee_collection_metrics();

-- ── every requestable dataset has a builder ───────────────────────────────
-- Saved-report datasets (ds_*) and drill-downs (drilldown_*) have their own shared builders;
-- every other dataset needs app.fn_export_<dataset_key>(jsonb, integer, integer).
select is(
  (select coalesce(string_agg(d.dataset_key, ', ' order by d.dataset_key), '')
     from public.report_dataset d
    where d.dataset_key not like 'ds\_%' and d.dataset_key not like 'drilldown\_%'
      and to_regprocedure(format('app.fn_export_%s(jsonb,integer,integer)', d.dataset_key)) is null),
  '', 'every directly requestable dataset has its row builder');
select is(has_function_privilege('authenticated', 'public.export_job_page(uuid,int,int)', 'execute'), false, 'a signed-in user still cannot read job pages');
select is(has_function_privilege('anon', 'public.claim_export_job()', 'execute'), false, 'a visitor still cannot claim jobs');
select is(has_function_privilege('service_role', 'public.claim_export_job()', 'execute'), true, 'the worker can claim jobs');

-- ── the two exports that could not be built ───────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'accountant', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.request_report_export('fee_defaulters', '{}'::jsonb, 'Weekly fee follow-up call list for the accounts team') ->> 'job_id' as defaulters_job \gset
reset role;

set local role service_role;
select job_id as claimed_1 from public.claim_export_job() limit 1 \gset
select is(:'claimed_1'::uuid, :'defaulters_job'::uuid, 'the worker claims the fee-defaulters job');
select lives_ok(format($$ select public.export_job_page(%L::uuid, 0, 5000) $$, :'defaulters_job'), 'the fee-defaulters export builds (it used to stop with DATASET_NOT_IMPLEMENTED)');
select is(jsonb_array_length(public.export_job_page(:'defaulters_job'::uuid, 0, 5000)), 1, 'with the one overdue student');
select is(public.export_job_page(:'defaulters_job'::uuid, 0, 5000) -> 0 ->> 'bucket', '61-90', 'in the right ageing bucket');
select is(public.export_job_page(:'defaulters_job'::uuid, 0, 5000) -> 0 ->> 'student_name', 'Dispatch Kid 1', 'and the right name');
select public.complete_export_job(:'defaulters_job'::uuid, 1, 'x/y/defaulters.xlsx', null, null);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'accountant', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.request_report_export('fee_collection_monthly', '{}'::jsonb, 'Monthly collection review for the accounts team') ->> 'job_id' as monthly_job \gset
reset role;

set local role service_role;
select job_id as claimed_2 from public.claim_export_job() limit 1 \gset
select is(:'claimed_2'::uuid, :'monthly_job'::uuid, 'the worker claims the monthly collection job');
select lives_ok(format($$ select public.export_job_page(%L::uuid, 0, 5000) $$, :'monthly_job'), 'the monthly collection export builds (it used to stop with DATASET_NOT_IMPLEMENTED)');
select is(public.export_job_page(:'monthly_job'::uuid, 0, 5000) -> 0 ->> 'billed_paisa', '1000000', 'with the month''s billing for the class (two students at Rs 5,000)');
select public.complete_export_job(:'monthly_job'::uuid, 1, 'x/y/monthly.xlsx', null, null);
reset role;

-- ── a dataset with no builder still stops cleanly ─────────────────────────
insert into public.report_dataset (dataset_key, display_name, allowed_roles, columns)
values ('no_builder_yet', 'No builder yet', array['owner'], '[{"key":"a","label":"A","type":"text"}]'::jsonb);
insert into public.report_export_job (tenant_id, requested_by, dataset_key, params, params_hash, claims, created_at)
values (:'tenant_id', :'accountant', 'no_builder_yet', '{}'::jsonb, 'h-none',
        json_build_object('sub', :'accountant', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::jsonb,
        now() - interval '5 minutes')
returning id as broken_job \gset

set local role service_role;
select job_id as claimed_3 from public.claim_export_job() limit 1 \gset
select is(:'claimed_3'::uuid, :'broken_job'::uuid, 'the worker claims the job with no builder');
select throws_ok(format($$ select public.export_job_page(%L::uuid, 0, 100) $$, :'broken_job'), '0A000', 'DATASET_NOT_IMPLEMENTED', 'and stops with a clear error instead of an empty file');
select public.fail_export_job(:'broken_job'::uuid, 'DATASET_NOT_IMPLEMENTED');
reset role;
select is((select status || '/' || attempts from public.report_export_job where id = :'broken_job'::uuid), 'queued/1', 'the failed job goes back to the queue for a retry');

-- ── one failing job does not hold up newer ones ───────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'accountant', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.request_report_export('fee_defaulters', '{"bucket":"61-90"}'::jsonb, 'Weekly fee follow-up call list for the accounts team') ->> 'job_id' as fresh_job \gset
reset role;

set local role service_role;
select job_id as claimed_4 from public.claim_export_job() limit 1 \gset
select is(:'claimed_4'::uuid, :'fresh_job'::uuid, 'a new job is claimed before an older job that has already failed once');
select job_id as claimed_5 from public.claim_export_job() limit 1 \gset
select is(:'claimed_5'::uuid, :'broken_job'::uuid, 'and the failed job still gets its retry afterwards');
reset role;

select * from finish();
rollback;
