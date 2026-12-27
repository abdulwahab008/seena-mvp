-- The owner sets the school's name, shown in the app and printed on every paper.
begin;
select plan(4);

select public.provision_tenant('test-school-name', 'Old Name', 'owner@schoolname.test');
select id as tenant_id from public.tenant where slug = 'test-school-name' \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal')::text, true);
select throws_ok($$ select public.set_school_name('Hijack') $$, '42501', null, 'a principal cannot rename the school');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner')::text, true);
select throws_ok($$ select public.set_school_name('   ') $$, '22023', 'NAME_INVALID', 'the name cannot be empty');
select public.set_school_name('  Seena Academy Sohawa ', 'سینا اکیڈمی سوہاوہ');
reset role;

select is((select name || '|' || legal_name from public.tenant where id = :'tenant_id'), 'Seena Academy Sohawa|Seena Academy Sohawa', 'the owner sets the name shown in the app and the one printed');
select is((select name_ur from public.tenant where id = :'tenant_id'), 'سینا اکیڈمی سوہاوہ', 'with an Urdu name');

select * from finish();
rollback;
