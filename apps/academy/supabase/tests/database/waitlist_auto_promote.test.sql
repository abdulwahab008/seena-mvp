begin;
select plan(8);

select public.provision_tenant('test-autopromote-co', 'Autopromote Co', 'owner@autopromoteco.test');
select id as tenant_id from public.tenant where slug = 'test-autopromote-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class6_id from public.class_level where tenant_id = :'tenant_id' and code = '6' \gset

insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender, status)
values (:'tenant_id', :'campus_id', 'GR-1', 'Seated Kid', '2015-01-01', 'male', 'active') returning id as kid \gset

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);

-- One seat, taken by an enrolled student; four applicants wait.
select public.create_section(p_campus_id => :'campus_id', p_session_id => :'session_id', p_class_level_id => :'class6_id', p_name => 'A', p_capacity => 1) as section_a \gset
reset role;
insert into public.enrolment (tenant_id, campus_id, session_id, class_level_id, section_id, student_id, joined_on)
values (:'tenant_id', :'campus_id', :'session_id', :'class6_id', :'section_a', :'kid', '2026-04-01') returning id as enrolment_id \gset
set local role authenticated;

select set_config('t.campus', :'campus_id', true), set_config('t.session', :'session_id', true), set_config('t.class', :'class6_id', true);
do $$
declare n int;
begin
  for n in 1..5 loop
    perform public.join_waitlist(public.fn_submit_application(public.create_enquiry(
      p_campus_id => current_setting('t.campus')::uuid, p_session_id => current_setting('t.session')::uuid,
      p_child_name => 'Wait ' || n, p_dob => '2015-01-01'::date, p_class_applied_id => current_setting('t.class')::uuid,
      p_parent_name => 'Parent ' || n, p_phone => '0300100000' || n, p_whatsapp_opt_in => false, p_source => 'walk_in')));
  end loop;
end $$;

create or replace function pg_temp.pending() returns bigint language sql as $$
  select count(*) from public.admission_waitlist w join public.admission_application a on a.id = w.application_id
   where a.campus_id = current_setting('t.campus')::uuid and w.status = 'offer_pending' $$;

select is(pg_temp.pending(), 0::bigint, 'sanity: with the one seat taken, nobody is promoted on joining');

-- A seat freed by raising capacity promotes as many as it frees, in queue order.
reset role;
update public.class_section set capacity = 3 where id = :'section_a';
select is(pg_temp.pending(), 2::bigint, 'raising capacity by 2 promotes two applicants');
select is(
  (select array_agg(e.child_name order by e.child_name) from public.admission_waitlist w
     join public.admission_application a on a.id = w.application_id join public.admission_enquiry e on e.id = a.enquiry_id
    where a.campus_id = :'campus_id' and w.status = 'offer_pending'),
  array['Wait 1', 'Wait 2'], 'the first two in the queue are the ones promoted');
select is((select min(position) from public.admission_waitlist w join public.admission_application a on a.id = w.application_id where a.campus_id = :'campus_id' and w.status = 'waiting'), 1, 'the rest of the queue closes up from position 1');

-- A new section promotes too.
set local role authenticated;
select public.create_section(p_campus_id => :'campus_id', p_session_id => :'session_id', p_class_level_id => :'class6_id', p_name => 'B', p_capacity => 1);
select is(pg_temp.pending(), 3::bigint, 'a new section with one seat promotes one applicant');

-- An enrolled student leaving frees their seat, even when a service-role job writes it.
reset role;
set local role service_role;
update public.enrolment set status = 'left', left_on = '2026-11-30' where id = :'enrolment_id';
select is(pg_temp.pending(), 4::bigint, 'an enrolled student leaving promotes the next applicant, from a service-role write too');

reset role;
update public.class_section set capacity = 3 where id = :'section_a';
select is(pg_temp.pending(), 4::bigint, 'saving the same capacity again promotes nobody');

-- A finished session never promotes.
update public.academic_session set starts_on = '2024-04-01', ends_on = '2025-03-31' where id = :'session_id';
update public.class_section set capacity = 10 where id = :'section_a';
select is(pg_temp.pending(), 4::bigint, 'seats freed in a finished session promote nobody');

select * from finish();
rollback;
