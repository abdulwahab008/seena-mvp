begin;
select plan(4);

select public.provision_tenant('test-provision-session', 'Provision Session Co', 'owner@provisionsession.test') as tenant_id \gset

select is((select extract(month from starts_on)::int from public.academic_session where tenant_id = :'tenant_id'), 4, 'the first session starts in April');
select is((select ends_on from public.academic_session where tenant_id = :'tenant_id'),
          (select (starts_on + interval '1 year' - interval '1 day')::date from public.academic_session where tenant_id = :'tenant_id'),
          'it ends on 31 March a year later');
select ok((select current_date between starts_on and ends_on from public.academic_session where tenant_id = :'tenant_id'), 'today falls inside it');
select is((select name from public.academic_session where tenant_id = :'tenant_id'),
          (select to_char(starts_on, 'YYYY') || '-' || to_char(ends_on, 'YY') from public.academic_session where tenant_id = :'tenant_id'),
          'its name matches its dates');

select * from finish();
rollback;
