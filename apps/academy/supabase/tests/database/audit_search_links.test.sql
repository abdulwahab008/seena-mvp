-- pgTAP tests for audit fix UX-12: a search result opens the record itself.
--
-- A staff hit opens that person's page. A challan hit opens the cash counter
-- with the challan looked up, for the roles that take payments there; other
-- roles, and challan numbers that are not safe to put in a link, keep the
-- challan list.
begin;
select plan(7);

select public.provision_tenant('search-links-co', 'Search Links Co', 'owner@searchlinks.test');
select id as tenant_id from public.tenant where slug = 'search-links-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class5 from public.class_level where tenant_id = :'tenant_id' and code = '5' \gset

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);

select public.create_section(:'campus_id', :'session_id', :'class5', 'A', 40) as sec \gset
select public.create_student(:'campus_id', 'Hamza Qureshi', '2014-01-01'::date, 'male') as st \gset
select public.enrol_student(:'sec', :'st') as enr \gset
select public.create_staff(:'campus_id'::uuid, 'Rukhsana Parveen', 'female',
  p_cnic => '42101-7771234-8') as staff_id \gset

reset role;
insert into public.fee_challan (tenant_id, campus_id, enrolment_id, session_id, student_id, billing_period, challan_no,
                                issue_date, due_date, gross_paisa, concession_paisa, arrears_paisa, net_paisa, status)
values
  (:'tenant_id', :'campus_id', :'enr', :'session_id', :'st', date_trunc('month', now())::date, 'CH-LINK-0001',
   current_date, current_date + 10, 500000, 0, 0, 500000, 'unpaid'),
  (:'tenant_id', :'campus_id', :'enr', :'session_id', :'st', (date_trunc('month', now()) + interval '1 month')::date, 'CH LINK&2',
   current_date, current_date + 40, 500000, 0, 0, 500000, 'unpaid');
set local role authenticated;

-- ── staff ───────────────────────────────────────────────────────────────
select is(
  (select href from public.global_search('Rukhsana') where entity_type = 'staff'),
  '/staff/' || :'staff_id',
  'a staff hit opens that staff member''s page'
);

-- ── challan, as the people who take payments ────────────────────────────
select is(
  (select href from public.global_search('CH-LINK-0001') where entity_type = 'fee_challan'),
  '/fees/counter?challan=CH-LINK-0001',
  'owner: a challan hit opens the cash counter with the challan number'
);

select set_config('request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is(
  (select href from public.global_search('CH-LINK-0001') where entity_type = 'fee_challan'),
  '/fees/counter?challan=CH-LINK-0001',
  'accountant: the same'
);
select is(
  (select href from public.global_search('CH LINK&2') where entity_type = 'fee_challan'),
  '/fees/challans',
  'a challan number with characters that are not safe in a link keeps the challan list'
);

-- ── challan, as someone who cannot use the counter ──────────────────────
select set_config('request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is(
  (select href from public.global_search('CH-LINK-0001') where entity_type = 'fee_challan'),
  '/fees/challans',
  'principal: a challan hit keeps the challan list'
);

-- ── unchanged ───────────────────────────────────────────────────────────
select is(
  (select href from public.global_search('Hamza') where entity_type = 'student'),
  '/students/' || :'st',
  'a student hit still opens the student'
);

select set_config('request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'parent', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select throws_ok(
  $$ select * from public.global_search('Hamza') $$,
  '42501', null,
  'a parent still cannot search'
);

select * from finish();
rollback;
