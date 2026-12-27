begin;
select plan(3);

select public.provision_tenant('test-head-accounts-co', 'Head Accounts Co', 'owner@headaccounts.test');
select id as tenant_id from public.tenant where slug = 'test-head-accounts-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
update public.expense_head set gl_code = '5900' where tenant_id = :'tenant_id' and code = 'REPAIRS';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.ensure_chart_of_accounts();
select public.seed_default_fee_heads(:'tenant_id');
reset role;

select is((select gl_code from public.expense_head where tenant_id = :'tenant_id' and code = 'UTILITIES'), '5100', 'setting up the chart links Utilities to 5100');
select is((select gl_code from public.expense_head where tenant_id = :'tenant_id' and code = 'REPAIRS'), '5900', 'a head the school already linked keeps its account');
select is((select gl_code from public.fee_head where tenant_id = :'tenant_id' and code = 'ADMISSION'), '4100', 'the admission fee head is linked to 4100');

select * from finish();
rollback;
