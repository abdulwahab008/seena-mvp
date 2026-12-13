-- Audit UX-07: the staff directory lists every member of staff, not the first 50.
begin;
select plan(4);

select public.provision_tenant('test-dir-all', 'Directory All Co', 'owner@dirall.test');
select id as tenant_id from public.tenant where slug = 'test-dir-all' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text,
  true
);

-- 60 teachers, more than the 50 the directory used to stop at.
select count(public.create_staff(:'campus_id'::uuid, format('Teacher %s', lpad(n::text, 2, '0')), 'female', p_cnic => format('42101-12345%s-1', lpad(n::text, 2, '0'))))
from generate_series(1, 60) as n;
select count(*)::int as staff_total from public.staff where tenant_id = :'tenant_id'::uuid and employment_status <> 'exited' \gset

select cmp_ok(:staff_total, '>=', 60, 'the school has at least 60 serving staff');

select is(
  (select count(*)::int from public.search_staff()),
  :staff_total,
  'with nothing typed, the directory lists every serving member of staff'
);

select is(
  (select full_name from public.search_staff() offset 59 limit 1),
  (select full_name from public.staff where tenant_id = :'tenant_id'::uuid and employment_status <> 'exited' order by full_name offset 59 limit 1),
  'the full list is in name order, past the 50th name'
);

select is(
  (select count(*)::int from public.search_staff('Teacher')),
  50,
  'a search still returns its 50 closest matches'
);

select * from finish();
rollback;
