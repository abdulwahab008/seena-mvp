-- pgTAP tests for the follow-up to audit fix SEC-05.
--
-- The adjustment guard on the payment tables must not get in the way of a
-- back-end process writing a payment with the service key, and must still
-- refuse an adjustment from anyone but the owner.
begin;
select plan(9);

select public.provision_tenant('pay-guard-co', 'Pay Guard Co', 'owner@payguard.test');
select id as tenant_id from public.tenant where slug = 'pay-guard-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class5 from public.class_level where tenant_id = :'tenant_id' and code = '5' \gset

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.create_section(:'campus_id', :'session_id', :'class5', 'A', 40) as sec \gset
select public.create_student(:'campus_id', 'Guard Child', '2014-01-01'::date, 'male') as st \gset
select public.enrol_student(:'sec', :'st') as enr \gset
reset role;

-- ── a back-end process using the service key ────────────────────────────
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

select lives_ok(
  format($$ insert into public.fee_payment (tenant_id, campus_id, enrolment_id, amount_paisa, mode)
            values (%L, %L, %L, 265000, 'cash') $$, :'tenant_id', :'campus_id', :'enr'),
  'the service key can record a cash payment (this was refused with "permission denied for function auth_tenant_id")'
);
select lives_ok(
  format($$ insert into public.fee_payment (tenant_id, campus_id, enrolment_id, amount_paisa, mode)
            values (%L, %L, %L, 100000, 'bank_challan') $$, :'tenant_id', :'campus_id', :'enr'),
  'and a bank payment'
);
select lives_ok(
  format($$ insert into public.fee_payment (tenant_id, campus_id, enrolment_id, amount_paisa, mode)
            values (%L, %L, %L, 5000, 'adjustment') $$, :'tenant_id', :'campus_id', :'enr'),
  'a back-end process, which has no school in its session, may record an adjustment'
);
select is(app.fn_is_backend_session(), true, 'the back-end check can be asked directly with the service key');

-- ── signed-in staff: the rule of SEC-05 is unchanged ────────────────────
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text, true);

-- A row trigger runs before the row-security check, so the refusal a direct
-- insert gets here is the guard's own ("FORBIDDEN"), not the table policy's.
select throws_ok(
  format($$ insert into public.fee_payment (tenant_id, campus_id, enrolment_id, amount_paisa, mode, reference_no)
            values (%L, %L, %L, 5000, 'adjustment', 'waived by the accountant alone') $$, :'tenant_id', :'campus_id', :'enr'),
  '42501', 'FORBIDDEN',
  'an accountant still cannot record an adjustment'
);
select is(app.fn_is_backend_session(), false, 'a signed-in user is not a back-end session');

select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
-- Staff record payments through record_payment(); the guard fires inside it.
select throws_ok(
  format($$ select public.record_payment(%L, 5000, 'adjustment', 'short') $$, :'enr'),
  '23514', 'ADJUSTMENT_NEEDS_REASON',
  'the owner must still give a reason of at least 10 characters'
);
select lives_ok(
  format($$ select public.record_payment(%L, 5000, 'adjustment', 'Fee waived after flood damage, approved 3 Dec') $$, :'enr'),
  'and with a reason the owner can'
);

reset role;
select is(
  (select bool_and(p.prosecdef) from pg_proc p where p.oid in ('app.tg_adjustment_payment_guard'::regproc, 'app.fn_is_backend_session'::regproc)),
  true,
  'both run with their owner''s rights, so the role writing the row does not matter'
);

select * from finish();
rollback;
