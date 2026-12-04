-- Branding is the owner's: a principal cannot change the logo or the printed campus address.
begin;
select plan(4);

select public.provision_tenant('test-brand-owner', 'Brand Owner Co', 'owner@brandowner.test');
select id as tenant_id from public.tenant where slug = 'test-brand-owner' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' limit 1 \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select throws_ok($$ select public.create_branding_asset('logo', 800, 600, 1000, 'image/png', 'png') $$, '42501', null, 'a principal cannot upload a logo');
select throws_ok(format($$ select public.set_campus_address(%L, 'Main Road', '') $$, :'campus_id'), '42501', null, 'or change the printed campus address');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select lives_ok($$ select public.create_branding_asset('logo', 800, 600, 1000, 'image/png', 'png') $$, 'the owner uploads a logo');
select lives_ok(format($$ select public.set_campus_address(%L, 'Main Road, Sohawa', '') $$, :'campus_id'), 'and sets the campus address');

select * from finish();
rollback;
