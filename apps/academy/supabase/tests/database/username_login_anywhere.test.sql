-- A bare staff username finds its login from the plain sign-in page, unless two schools share it.
begin;
select plan(3);

select public.provision_tenant('test-anywhere-a', 'Anywhere A', 'owner@anywhere-a.test');
select public.provision_tenant('test-anywhere-b', 'Anywhere B', 'owner@anywhere-b.test');
select id as tenant_a from public.tenant where slug = 'test-anywhere-a' \gset
select id as tenant_b from public.tenant where slug = 'test-anywhere-b' \gset

select gen_random_uuid() as u1 \gset
select gen_random_uuid() as u2 \gset
select gen_random_uuid() as u3 \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'u1', 'zz-only1@test-anywhere-a.users.seena.local', 'x', now(), 'authenticated', 'authenticated'),
  (:'u2', 'zz-shared@test-anywhere-a.users.seena.local', 'x', now(), 'authenticated', 'authenticated'),
  (:'u3', 'zz-shared@test-anywhere-b.users.seena.local', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name, username) values
  (:'u1', :'tenant_a', 'accountant', 'Only One', 'zz-only1'),
  (:'u2', :'tenant_a', 'accountant', 'Shared A', 'zz-shared'),
  (:'u3', :'tenant_b', 'accountant', 'Shared B', 'zz-shared');

select is(public.resolve_username_anywhere(' ZZ-Only1 '), 'zz-only1@test-anywhere-a.users.seena.local', 'a username used by one school finds its login, in any letter case');
select is(public.resolve_username_anywhere('zz-shared'), null, 'a username two schools use is not guessed');
select is(public.resolve_username_anywhere('nobody-here'), null, 'an unknown username finds nothing');

select * from finish();
rollback;
