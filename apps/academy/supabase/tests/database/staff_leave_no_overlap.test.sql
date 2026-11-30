-- pgTAP tests for 20261130000900_staff_leave_no_overlap.sql.
begin;
select plan(5);

select public.provision_tenant('test-leave-overlap-co', 'Leave Overlap Co', 'owner@leaveoverlap.test');
select id as tenant_id from public.tenant where slug = 'test-leave-overlap-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset

select gen_random_uuid() as owner_uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'owner_uid', 'owner@leaveoverlap.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name)
values (:'owner_uid', :'tenant_id', 'owner', 'Overlap Owner');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text,
  true
);

select public.create_staff(:'campus_id'::uuid, 'Ms Overlap', 'female', p_cnic => '4210112345679') as staff_id \gset
select public.create_leave_type('CASUAL', 'Casual Leave', 10) as casual_id \gset
select public.create_leave_type('SICK', 'Sick Leave', 10) as sick_id \gset
select public.fn_grant_leave_balance(:'staff_id'::uuid, :'casual_id'::uuid, 10.00);
select public.fn_grant_leave_balance(:'staff_id'::uuid, :'sick_id'::uuid, 10.00);

-- 2026-06-01 is a Monday.
select public.apply_for_leave(:'staff_id'::uuid, :'casual_id'::uuid, '2026-06-01', '2026-06-02') as first_id \gset

select throws_ok(
  format($$select public.apply_for_leave(%L::uuid, %L::uuid, '2026-06-02', '2026-06-03')$$, :'staff_id', :'casual_id'),
  'LEAVE_OVERLAP',
  'an application overlapping a pending one is refused'
);

select throws_ok(
  format($$select public.apply_for_leave(%L::uuid, %L::uuid, '2026-06-02', '2026-06-02')$$, :'staff_id', :'sick_id'),
  'LEAVE_OVERLAP',
  'the overlap check spans leave types'
);

select lives_ok(
  format($$select public.apply_for_leave(%L::uuid, %L::uuid, '2026-06-03', '2026-06-03')$$, :'staff_id', :'casual_id'),
  'the next day is still free'
);

select public.apply_for_leave(:'staff_id'::uuid, :'casual_id'::uuid, '2026-06-04', '2026-06-04', true);
select lives_ok(
  format($$select public.apply_for_leave(%L::uuid, %L::uuid, '2026-06-04', '2026-06-04', true)$$, :'staff_id', :'casual_id'),
  'two half days on one date are allowed'
);

reset role;
update public.leave_application set status = 'cancelled' where id = :'first_id';
set local role authenticated;

select lives_ok(
  format($$select public.apply_for_leave(%L::uuid, %L::uuid, '2026-06-01', '2026-06-01')$$, :'staff_id', :'casual_id'),
  'dates freed by a cancelled application can be applied for again'
);

select * from finish();
rollback;
