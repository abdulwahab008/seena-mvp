begin;
select plan(3);

select public.provision_tenant('test-ledger-adm-co', 'Ledger Admissions Co', 'owner@ledgeradm.test');
select id as tenant_id from public.tenant where slug = 'test-ledger-adm-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset

select gen_random_uuid() as officer_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'officer_id', 'officer@ledgeradm.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'officer_id', :'tenant_id', 'admissions_officer', 'Front Desk');
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'officer_id', :'tenant_id', :'campus_id');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.ensure_chart_of_accounts();
select public.create_section(p_campus_id => :'campus_id', p_session_id => :'session_id', p_class_level_id => :'class1_id', p_name => 'A', p_capacity => 30) as section_id \gset
select public.create_cash_counter(:'campus_id'::uuid, 'Front desk') as counter_id \gset
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'admissions_officer', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'officer_id')::text, true);
select public.open_counter_session(:'counter_id'::uuid, 0);
select public.fn_quick_admission(:'campus_id'::uuid, :'session_id'::uuid, 'Ledger Kid', '2019-03-15', 'male', :'class1_id'::uuid, :'section_id'::uuid,
  'Parent L', '+923335559001', 4000, 'cash');

reset role;
select is(
  (select count(*)::int from public.journal_entry where tenant_id = :'tenant_id' and source_kind = 'admission_fee'),
  1,
  'a cash admission fee posts one journal entry'
);
select is(
  (select jl.debit from public.journal_line jl join public.journal_entry je on je.id = jl.entry_id join public.gl_account a on a.id = jl.account_id
    where je.tenant_id = :'tenant_id' and je.source_kind = 'admission_fee' and a.code = '1000'),
  400000::bigint,
  'cash in hand is debited with the fee'
);
select is(
  (select jl.credit from public.journal_line jl join public.journal_entry je on je.id = jl.entry_id join public.gl_account a on a.id = jl.account_id
    where je.tenant_id = :'tenant_id' and je.source_kind = 'admission_fee' and a.code = '4100'),
  400000::bigint,
  'admission fee income is credited'
);

select * from finish();
rollback;
