-- Storage buckets found open across schools (2026-12-01): staff-docs, tickets and circulars.
begin;
select plan(7);

select public.provision_tenant('test-stscope-a', 'Storage Scope A', 'owner@stscope-a.test');
select id as tenant_a from public.tenant where slug = 'test-stscope-a' \gset
select public.provision_tenant('test-stscope-b', 'Storage Scope B', 'owner@stscope-b.test');
select id as tenant_b from public.tenant where slug = 'test-stscope-b' \gset
select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as owner_b \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_a', 'oa@stscope.test', 'authenticated', 'authenticated', 'x'), (:'owner_b', 'ob@stscope.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'tenant_a', 'owner', 'Owner A'), (:'owner_b', :'tenant_b', 'owner', 'Owner B');

-- A staff document of school A, written by the server as the app does.
insert into storage.objects (bucket_id, name, owner) values ('staff-docs', 'staff-a/qualification.pdf', null);
insert into storage.objects (bucket_id, name, owner) values ('tickets', 'probe/x.txt', null);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_b', 'tenant_id', :'tenant_b', 'app_role', 'owner', 'campus_ids', '[]'::jsonb)::text, true);
select is((select count(*)::int from storage.objects where bucket_id = 'staff-docs'), 0, 'another school''s owner cannot list or read staff documents');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('staff-docs', 'staff-a/planted.pdf') $$, '42501', null, 'nor upload into staff documents');
select is((select count(*)::int from storage.objects where bucket_id = 'tickets'), 0, 'nor read ticket files');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('tickets', 'probe/y.txt') $$, '42501', null, 'nor upload ticket files');
select throws_ok(format($$ insert into storage.objects (bucket_id, name) values ('circulars', '%s/c.pdf') $$, :'tenant_a'), '42501', null, 'a circular file must sit under the uploader''s own school folder');
select lives_ok(format($$ insert into storage.objects (bucket_id, name) values ('circulars', '%s/c.pdf') $$, :'tenant_b'), 'but the school can upload into its own folder');
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a', 'tenant_id', :'tenant_a', 'app_role', 'owner', 'campus_ids', '[]'::jsonb)::text, true);
select is((select count(*)::int from storage.objects where bucket_id = 'circulars'), 0, 'and another school cannot see that circular file');

select * from finish();
rollback;
