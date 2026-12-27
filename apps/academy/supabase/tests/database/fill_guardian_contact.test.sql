begin;
select plan(4);

select public.provision_tenant('test-fill-guardian', 'Fill Guardian Co', 'owner@fillguardian.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
insert into public.student (tenant_id, campus_id, name_en, dob, gender, gr_number)
values (:'tenant_id', :'campus_id', 'Child', current_date - interval '8 years', 'male', 'FG-1') returning id as student_id \gset
insert into public.guardian (tenant_id, name_en) values (:'tenant_id', 'Father') returning id as guardian_id \gset
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing)
values (:'tenant_id', :'student_id', :'guardian_id', 'father', true, true);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner')::text, true);

select lives_ok(
  format($$ select public.fill_guardian_contact(%L, %L, '+923001234567', '12345-1234567-1') $$, :'student_id', :'guardian_id'),
  'an owner fills in a linked guardian''s missing phone and CNIC'
);
reset role;
select is((select phone_e164 from public.guardian where id = :'guardian_id'), '+923001234567', 'the phone is saved');
select is((select cnic from public.guardian where id = :'guardian_id'), '12345-1234567-1', 'the CNIC is saved');

set local role authenticated;
select throws_ok(
  format($$ select public.fill_guardian_contact(gen_random_uuid(), %L, '+923001234568') $$, :'guardian_id'),
  'GUARDIAN_NOT_LINKED',
  'a guardian not linked to that student is refused'
);

select * from finish();
rollback;
