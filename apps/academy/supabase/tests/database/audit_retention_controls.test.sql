-- pgTAP tests for audit step 3.30 (HR-03, DB-12): the retention purge is off until a school
-- turns it on, removes nothing that an owner has not approved, honours legal holds, leaves the
-- fee history of enrolled children alone, and skips schools that are not active.
begin;
select plan(100);

select public.provision_tenant('test-rc-a', 'Retention Controls A', 'owner@rc-a.test');
select public.provision_tenant('test-rc-b', 'Retention Controls B', 'owner@rc-b.test');
select id as tenant_id from public.tenant where slug = 'test-rc-a' \gset
select id as other_tenant from public.tenant where slug = 'test-rc-b' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity) values (:'tenant_id', :'campus_id', :'session_id', :'class1', 'RC', 200) returning id as sec \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as sa_uid \gset
select gen_random_uuid() as principal_uid \gset
select gen_random_uuid() as teach_uid \gset
select gen_random_uuid() as other_owner_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@rc-a.test', 'authenticated', 'authenticated', 'x'), (:'sa_uid', 'sa@rc-a.test', 'authenticated', 'authenticated', 'x'),
  (:'principal_uid', 'p@rc-a.test', 'authenticated', 'authenticated', 'x'), (:'teach_uid', 't@rc-a.test', 'authenticated', 'authenticated', 'x'),
  (:'other_owner_uid', 'o@rc-b.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner A'), (:'sa_uid', :'tenant_id', 'super_admin', 'Super A'),
  (:'principal_uid', :'tenant_id', 'principal', 'Principal A'), (:'teach_uid', :'tenant_id', 'subject_teacher', 'Teacher A'),
  (:'other_owner_uid', :'other_tenant', 'owner', 'Owner B');

select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner')::text as owner_claims \gset
select json_build_object('sub', :'sa_uid', 'tenant_id', :'tenant_id', 'app_role', 'super_admin')::text as sa_claims \gset
select json_build_object('sub', :'principal_uid', 'tenant_id', :'tenant_id', 'app_role', 'principal')::text as principal_claims \gset
select json_build_object('sub', :'teach_uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher')::text as teach_claims \gset
select json_build_object('sub', :'other_owner_uid', 'tenant_id', :'other_tenant', 'app_role', 'owner')::text as other_claims \gset

-- Everyone but E1 left on 2014-05-31, so on 2027-02-01 every period has passed for them.
--   L1  identifiers; put on hold AFTER the list is approved
--   L2  identifiers; on hold BEFORE the list is written
--   L3  identifiers; comes back to school after the list is approved
--   L4  no identifiers; a 2015 fee history with a reversal in it
--   L5  no identifiers; a fee history with one entry from 2026
--   L6  identifiers; nothing special: the one that is purged
--   E1  still enrolled, with a 2015 fee entry
select set_config('request.jwt.claims', :'owner_claims', true);
insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender, b_form_no) values
  (:'tenant_id', :'campus_id', 'RC-L1', 'Held Later', '2000-01-01', 'male', '35202-0000001-1'),
  (:'tenant_id', :'campus_id', 'RC-L2', 'Held First', '2000-01-01', 'male', '35202-0000002-1'),
  (:'tenant_id', :'campus_id', 'RC-L3', 'Comes Back', '2000-01-01', 'female', '35202-0000003-1'),
  (:'tenant_id', :'campus_id', 'RC-L4', 'Old Ledger', '2000-01-01', 'male', null),
  (:'tenant_id', :'campus_id', 'RC-L5', 'Recent Ledger', '2000-01-01', 'male', null),
  (:'tenant_id', :'campus_id', 'RC-L6', 'Simply Gone', '2000-01-01', 'female', '35202-0000006-1'),
  (:'tenant_id', :'campus_id', 'RC-E1', 'Still Here', '2015-01-01', 'male', '35202-0000007-1');
insert into public.enrolment (tenant_id, campus_id, session_id, student_id, class_level_id, section_id, joined_on, left_on, status)
select :'tenant_id', :'campus_id', :'session_id', id, :'class1', :'sec', date '2010-04-01',
       case gr_number when 'RC-E1' then null else date '2014-05-31' end,
       case gr_number when 'RC-E1' then 'active'::public.enrolment_status else 'left'::public.enrolment_status end
  from public.student where tenant_id = :'tenant_id' and gr_number like 'RC-%';
select id as l1 from public.student where tenant_id = :'tenant_id' and gr_number = 'RC-L1' \gset
select id as l2 from public.student where tenant_id = :'tenant_id' and gr_number = 'RC-L2' \gset
select id as l3 from public.student where tenant_id = :'tenant_id' and gr_number = 'RC-L3' \gset
select id as l6 from public.student where tenant_id = :'tenant_id' and gr_number = 'RC-L6' \gset
select e.id as enr_l4 from public.enrolment e join public.student s on s.id = e.student_id where s.tenant_id = :'tenant_id' and s.gr_number = 'RC-L4' \gset
select e.id as enr_l5 from public.enrolment e join public.student s on s.id = e.student_id where s.tenant_id = :'tenant_id' and s.gr_number = 'RC-L5' \gset
select e.id as enr_e1 from public.enrolment e join public.student s on s.id = e.student_id where s.tenant_id = :'tenant_id' and s.gr_number = 'RC-E1' \gset

insert into public.guardian (tenant_id, name_en, cnic, phone_e164) values
  (:'tenant_id', 'Guardian Of L1', '35202-1111111-1', '+923011111111'),
  (:'tenant_id', 'Guardian Of L2', '35202-2222222-1', '+923022222222'),
  (:'tenant_id', 'Guardian Of L6', '35202-6666666-1', '+923066666666');
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing)
select :'tenant_id', s.id, g.id, 'father', true, true
  from public.student s join public.guardian g on g.tenant_id = s.tenant_id and g.name_en = 'Guardian Of ' || substr(s.gr_number, 4)
 where s.tenant_id = :'tenant_id';

insert into public.fee_ledger (tenant_id, campus_id, enrolment_id, session_id, entry_type, amount_paisa, direction, value_date)
values (:'tenant_id', :'campus_id', :'enr_l4', :'session_id', 'charge', 50000, 'debit', '2015-03-01') returning id as l4_charge \gset
insert into public.fee_ledger (tenant_id, campus_id, enrolment_id, session_id, entry_type, amount_paisa, direction, value_date, reversal_of_id, reason)
values (:'tenant_id', :'campus_id', :'enr_l4', :'session_id', 'reversal', 50000, 'credit', '2015-04-01', :'l4_charge', 'charged twice by mistake');
insert into public.fee_ledger (tenant_id, campus_id, enrolment_id, session_id, entry_type, amount_paisa, direction, value_date) values
  (:'tenant_id', :'campus_id', :'enr_l4', :'session_id', 'charge', 70000, 'debit', '2015-05-01'),
  (:'tenant_id', :'campus_id', :'enr_l5', :'session_id', 'charge', 60000, 'debit', '2015-03-01'),
  (:'tenant_id', :'campus_id', :'enr_l5', :'session_id', 'payment', 60000, 'credit', '2026-06-01'),
  (:'tenant_id', :'campus_id', :'enr_e1', :'session_id', 'charge', 40000, 'debit', '2015-03-01');

-- ── 1. off until the school turns it on ───────────────────────────────────
select is((select count(*)::int from public.retention_setting where tenant_id = :'tenant_id'), 0, 'a school starts with no purge setting at all');
select is(app.fn_retention_nightly('2027-02-01'::date, interval '20 minutes'), 0, 'HR-03: the nightly job works on no school that has not turned purging on, even on the 1st');
select is((select count(*)::int from public.retention_purge_run where tenant_id = :'tenant_id'), 0, 'HR-03: it writes no list for such a school');
select is((select b_form_no from public.student where id = :'l6'), '35202-0000006-1', 'HR-03: and removes nothing');

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok($$ select public.start_retention_run(false) $$, 'RETENTION_PURGE_OFF', 'HR-03: a list for approval cannot be prepared while purging is off');
select lives_ok($$ select public.start_retention_run(true) $$, 'an owner can still ask "what would go?" (a dry run) while it is off');
select is((select count(*)::int from public.retention_purge_run where dry_run and status = 'done'), 1, 'and the dry run is recorded as one');

select set_config('request.jwt.claims', :'teach_claims', true);
select throws_ok($$ select public.set_retention_purge(true) $$, 'FORBIDDEN', 'a teacher cannot turn purging on');
select set_config('request.jwt.claims', :'principal_claims', true);
select throws_ok($$ select public.set_retention_purge(true) $$, 'FORBIDDEN', 'nor can a principal');
select throws_ok($$ select public.start_retention_run(true) $$, 'FORBIDDEN', 'and a principal cannot start even a dry run');
select throws_ok($$ insert into public.retention_setting (tenant_id, purge_enabled) select tenant_id, true from public.app_user where user_id = auth.uid() $$, '42501', null,
  'nobody writes the setting directly');

select set_config('request.jwt.claims', :'owner_claims', true);
select lives_ok($$ select public.set_retention_purge(true) $$, 'the owner turns purging on');
select is((select purge_enabled::text || '/' || (changed_by = auth.uid())::text from public.retention_setting), 'true/true', 'the choice is stored with who made it');
select set_config('request.jwt.claims', :'other_claims', true);
select is((select count(*)::int from public.retention_setting), 0, 'another school''s owner cannot see it');
reset role;
select ok((select count(*) from public.audit_log where tenant_id = :'tenant_id' and table_name = 'retention_setting' and action = 'insert') = 1, 'turning purging on is in the audit log');
select is(app.fn_retention_nightly('2027-02-02'::date, interval '20 minutes'), 1, 'the nightly job now visits the school');
select is((select count(*)::int from public.retention_purge_run where tenant_id = :'tenant_id' and not dry_run), 0, 'but on an ordinary night, with nothing approved, it prepares and removes nothing');

-- ── 2. legal holds ────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'teach_claims', true);
select throws_ok(format($$ select public.place_retention_hold(%L, 'fee dispute before the court') $$, :'l2'), 'FORBIDDEN', 'a teacher cannot place a hold');
select set_config('request.jwt.claims', :'other_claims', true);
select throws_ok(format($$ select public.place_retention_hold(%L, 'fee dispute before the court') $$, :'l2'), 'STUDENT_NOT_FOUND', 'another school''s owner cannot place a hold on this school''s student');
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.place_retention_hold(%L, 'because') $$, :'l2'), 'HOLD_REASON_REQUIRED', 'a hold needs a reason');
select lives_ok(format($$ select public.place_retention_hold(%L, 'fee dispute before the court') $$, :'l2'), 'the owner places a hold');
select throws_ok(format($$ select public.place_retention_hold(%L, 'a second hold on the same student') $$, :'l2'), 'HOLD_EXISTS', 'one open hold per student');
select set_config('request.jwt.claims', :'teach_claims', true);
select is((select count(*)::int from public.retention_hold), 0, 'a teacher cannot read the holds');
select set_config('request.jwt.claims', :'other_claims', true);
select is((select count(*)::int from public.retention_hold), 0, 'nor can another school');
reset role;

create temp table cand as select * from public.find_retention_candidates(:'tenant_id'::uuid, '2027-02-01'::date);
select is((select string_agg(data_category || '=' || coalesce(exemption_reason, 'due'), ', ' order by data_category) from cand where table_name = 'student' and row_pk = :'l2'),
  'student_identity=legal_hold, student_name_gr=legal_hold', 'HR-03: a student on hold is listed as kept, identifiers and name both');
select is((select exemption_reason from cand c join public.guardian g on g.id = c.row_pk where c.table_name = 'guardian' and g.name_en = 'Guardian Of L2'), 'legal_hold',
  'HR-03: and so are the contact details of that student''s guardian');
select is((select string_agg(data_category || '=' || coalesce(exemption_reason, 'due'), ', ' order by data_category) from cand where table_name = 'student' and row_pk = :'l6'),
  'student_identity=due, student_name_gr=due', 'a student with no hold is due');

-- ── 3. fee history: only for those who left, and in one piece ─────────────
select is((select count(*)::int from cand c join public.fee_ledger l on l.id = c.row_pk where c.table_name = 'fee_ledger' and l.enrolment_id = :'enr_e1'), 0,
  'HR-03: a 2015 fee entry of a child who is still enrolled is not a candidate');
select is((select count(*)::int from cand c join public.fee_ledger l on l.id = c.row_pk where c.table_name = 'fee_ledger' and l.enrolment_id = :'enr_l5'), 0,
  'HR-03: a history with a 2026 entry is kept whole: the 2015 charge does not go a year before its payment');
select is((select count(*)::int from cand c join public.fee_ledger l on l.id = c.row_pk where c.table_name = 'fee_ledger' and l.enrolment_id = :'enr_l4' and c.exemption_reason is null), 3,
  'a history that ended in 2015, of a student who left, is due as a whole');

-- purge_hold rows are honoured as well
insert into public.purge_hold (tenant_id, table_name, row_id, reason) values (:'tenant_id', 'fee_ledger', :'l4_charge', 'kept for the auditor');
select is((select exemption_reason from public.find_retention_candidates(:'tenant_id'::uuid, '2027-02-01'::date) where row_pk = :'l4_charge'), 'purge_hold', 'DB-12: a row flagged in purge_hold is kept');
delete from public.purge_hold where row_id = :'l4_charge';

-- ── 4. a list first; nothing happens until it is approved ─────────────────
select is(app.fn_retention_nightly('2027-02-01'::date, interval '20 minutes'), 1, 'on the 1st the nightly job visits the school');
select id as run_id from public.retention_purge_run where tenant_id = :'tenant_id' and not dry_run \gset
select is((select status from public.retention_purge_run where id = :'run_id'), 'awaiting_approval', 'HR-03: and writes a list that waits for approval');
select ok((select expires_at between now() + interval '20 days' and now() + interval '22 days' from public.retention_purge_run where id = :'run_id'), 'the list lapses in 21 days');
select is((select count(*)::int from public.user_notification where tenant_id = :'tenant_id' and kind = 'retention_list' and user_id in (:'owner_uid', :'sa_uid')), 2, 'the owner and the super admin are told a list is waiting');
select is((select count(*)::int from public.user_notification where tenant_id = :'tenant_id' and kind = 'retention_list' and user_id not in (:'owner_uid', :'sa_uid')), 0, 'nobody else is');
select is((select b_form_no from public.student where id = :'l6'), '35202-0000006-1', 'HR-03: writing the list removes nothing');
select is(app.fn_retention_nightly('2027-02-01'::date, interval '20 minutes'), 1, 'the job can run again the same night');
select is((select count(*)::int from public.retention_purge_run where tenant_id = :'tenant_id' and not dry_run), 1, 'without writing a second list');
select is(public.apply_retention_purge(:'run_id'::uuid, 500), 0, 'HR-03: carrying out an unapproved list does nothing');
select is((select count(*)::int from public.retention_purge_item where run_id = :'run_id' and action_taken = 'pending') > 0
          and (select b_form_no from public.student where id = :'l6') is not null, true, 'HR-03: every item is still pending and the data is still there');
select has_index('public', 'retention_purge_run', 'uq_retention_run_open', 'the database itself allows one open list per school');

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok($$ select public.start_retention_run(false) $$, 'RETENTION_RUN_OPEN', 'a second list cannot be prepared while one is open');
select ok((select count(*) from public.retention_run_summary(:'run_id'::uuid)) > 0, 'the owner sees what is on the list, in numbers');
select is((select string_agg(name_en || ':' || coalesce(identifiers, '-') || ':' || coalesce(kept_because, '-'), ', ' order by name_en) from public.retention_run_students(:'run_id'::uuid) where name_en in ('Held First', 'Simply Gone')),
  'Held First:exempt:legal_hold, Simply Gone:pending:-', 'and by name, with what is kept and why');
select is((select fee_entries from public.retention_run_students(:'run_id'::uuid) where name_en = 'Old Ledger'), 3, 'fee entries are counted per student');
select set_config('request.jwt.claims', :'teach_claims', true);
select is((select count(*)::int from public.retention_run_students(:'run_id'::uuid)), 0, 'a teacher sees none of it');
select throws_ok(format($$ select public.approve_retention_run(%L) $$, :'run_id'), 'FORBIDDEN', 'HR-03: a teacher cannot approve');
select set_config('request.jwt.claims', :'principal_claims', true);
select throws_ok(format($$ select public.approve_retention_run(%L) $$, :'run_id'), 'FORBIDDEN', 'HR-03: nor can a principal');
select set_config('request.jwt.claims', :'other_claims', true);
select throws_ok(format($$ select public.approve_retention_run(%L) $$, :'run_id'), 'RETENTION_RUN_NOT_FOUND', 'HR-03: another school''s owner cannot approve this school''s list');
select is((select count(*)::int from public.retention_run_summary(:'run_id'::uuid)), 0, 'or read it');
select throws_ok(format($$ select public.apply_retention_purge(%L, 500) $$, :'run_id'), '42501', null, 'no signed-in user can carry a list out directly');
select throws_ok($$ select public.retention_purge_nightly() $$, '42501', null, 'or run the nightly job');
reset role;

-- a lapsed list cannot be approved
update public.retention_purge_run set expires_at = now() - interval '1 minute' where id = :'run_id';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.approve_retention_run(%L) $$, :'run_id'), 'RETENTION_RUN_LAPSED', 'a list older than 21 days cannot be approved');
reset role;
update public.retention_purge_run set expires_at = now() + interval '21 days' where id = :'run_id';

-- nor can the list of a suspended school
update public.tenant set status = 'suspended' where id = :'tenant_id';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.approve_retention_run(%L) $$, :'run_id'), 'TENANT_NOT_ACTIVE', 'HR-17: a suspended school''s list cannot be approved');
reset role;
update public.tenant set status = 'active' where id = :'tenant_id';

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select lives_ok(format($$ select public.approve_retention_run(%L) $$, :'run_id'), 'the owner approves the list');
select throws_ok(format($$ select public.approve_retention_run(%L) $$, :'run_id'), 'RETENTION_RUN_NOT_AWAITING', 'it cannot be approved twice');
-- between approval and the night it is carried out: one student is put on hold
select lives_ok(format($$ select public.place_retention_hold(%L, 'parents asked for the file') $$, :'l1'), 'a hold is placed after approval');
reset role;
select is((select status || '/' || (approved_by = :'owner_uid')::text from public.retention_purge_run where id = :'run_id'), 'running/true', 'the list is approved, by name');
-- and another comes back to school, in a new session
insert into public.academic_session (tenant_id, campus_id, name, starts_on, ends_on, is_current, status)
values (:'tenant_id', :'campus_id', 'RC 2031-32', '2031-04-01', '2032-03-31', false, 'planned') returning id as session2 \gset
insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity) values (:'tenant_id', :'campus_id', :'session2', :'class1', 'RC2', 200) returning id as sec2 \gset
insert into public.enrolment (tenant_id, campus_id, session_id, student_id, class_level_id, section_id, joined_on, status)
values (:'tenant_id', :'campus_id', :'session2', :'l3', :'class1', :'sec2', date '2027-01-15', 'active');

-- ── 5. a suspended school is left alone ───────────────────────────────────
update public.tenant set status = 'suspended' where id = :'tenant_id';
select is(app.fn_retention_nightly('2027-02-02'::date, interval '20 minutes'), 0, 'HR-17: the nightly job skips a suspended school');
select is((select b_form_no from public.student where id = :'l6'), '35202-0000006-1', 'HR-17: even its approved list is not carried out');
select throws_ok(format($$ select public.apply_retention_purge(%L, 500) $$, :'run_id'), 'TENANT_NOT_ACTIVE', 'HR-17: nor by a direct call');
update public.tenant set status = 'active' where id = :'tenant_id';

-- ── 6. carried out: each item checked again ───────────────────────────────
select is(app.fn_retention_nightly('2027-02-02'::date, interval '20 minutes'), 1, 'the next night the approved list is carried out');
select is((select status from public.retention_purge_run where id = :'run_id'), 'done', 'and finishes');
select is((select (b_form_no is null)::text || '/' || (gr_number like 'PSEUDO-%')::text from public.student where id = :'l6'), 'true/true', 'the student with nothing special is purged');
select is((select cnic is null and phone_e164 is null from public.guardian where tenant_id = :'tenant_id' and name_en = 'Guardian Of L6'), true, 'with their guardian''s contact details');
select is((select b_form_no || '/' || gr_number from public.student where id = :'l2'), '35202-0000002-1/RC-L2', 'HR-03: the student on hold from the start is untouched');
select is((select b_form_no || '/' || gr_number from public.student where id = :'l1'), '35202-0000001-1/RC-L1', 'HR-03: the student put on hold after approval is untouched too');
select is((select string_agg(distinct action_taken || ':' || exemption_reason, ', ') from public.retention_purge_item where run_id = :'run_id' and table_name = 'student' and row_pk = :'l1'),
  'exempt:legal_hold', 'and the list says why');
select is((select cnic from public.guardian where tenant_id = :'tenant_id' and name_en = 'Guardian Of L1'), '35202-1111111-1', 'that student''s guardian keeps their details');
select is((select b_form_no || '/' || gr_number from public.student where id = :'l3'), '35202-0000003-1/RC-L3', 'HR-03: the student who came back is untouched');
select is((select string_agg(distinct action_taken || ':' || exemption_reason, ', ') from public.retention_purge_item where run_id = :'run_id' and table_name = 'student' and row_pk = :'l3'),
  'skipped:no_longer_due', 'and is recorded as no longer due');
select is((select count(*)::int from public.fee_ledger where enrolment_id = :'enr_l4'), 0, 'the old fee history is gone, reversal and all');
select is((select count(*)::int from public.retention_purge_item where run_id = :'run_id' and table_name = 'fee_ledger' and action_taken = 'delete'), 3, 'each of its three entries is recorded as deleted');
select is((select count(*)::int from public.fee_ledger where enrolment_id in (:'enr_e1', :'enr_l5')), 3, 'HR-03: the enrolled child''s entry and the recent history are still there');
select is((select skipped_count from public.retention_purge_run where id = :'run_id'), 2, 'the run counts what it skipped');
select is((select purged_count from public.retention_purge_run where id = :'run_id'),
          (select count(*)::int from public.retention_purge_item where run_id = :'run_id' and action_taken in ('null_out', 'pseudonymise', 'delete')), 'and what it removed');
select is((select count(*)::int from public.retention_purge_item where run_id = :'run_id' and action_taken = 'pending'), 0, 'nothing is left pending');
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'student' and (before::text like '%35202-0000006-1%' or after::text like '%35202-0000006-1%') and occurred_at >= (select approved_at from public.retention_purge_run where id = :'run_id')), 0,
  'the purge''s own audit rows do not copy the number it removed');

-- ── 7. releasing a hold, cancelling, turning off ──────────────────────────
select id as hold_l2 from public.retention_hold where student_id = :'l2' and released_at is null \gset
set local role authenticated;
select set_config('request.jwt.claims', :'teach_claims', true);
select throws_ok(format($$ select public.release_retention_hold(%L, 'the case is closed now') $$, :'hold_l2'), 'FORBIDDEN', 'a teacher cannot release a hold');
select set_config('request.jwt.claims', :'other_claims', true);
select throws_ok(format($$ select public.release_retention_hold(%L, 'the case is closed now') $$, :'hold_l2'), 'HOLD_NOT_FOUND', 'nor can another school''s owner');
select set_config('request.jwt.claims', :'sa_claims', true);
select throws_ok(format($$ select public.release_retention_hold(%L, 'done') $$, :'hold_l2'), 'HOLD_NOTE_REQUIRED', 'releasing needs a note');
select lives_ok(format($$ select public.release_retention_hold(%L, 'the case is closed now') $$, :'hold_l2'), 'the super admin releases the hold');
select lives_ok($$ select public.start_retention_run(false) $$, 'and prepares a new list');
reset role;
select id as run2 from public.retention_purge_run where tenant_id = :'tenant_id' and not dry_run and status = 'awaiting_approval' \gset
select is((select count(*)::int from public.retention_purge_item where run_id = :'run2' and row_pk = :'l2' and action_taken = 'pending'), 2, 'the released student is due again');
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'retention_hold'), 3, 'placing and releasing holds is in the audit log');

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.cancel_retention_run(%L, 'no') $$, :'run2'), 'CANCEL_REASON_REQUIRED', 'cancelling needs a reason');
select lives_ok($$ select public.set_retention_purge(false) $$, 'the owner turns purging off');
reset role;
select is((select status || '/' || cancel_reason from public.retention_purge_run where id = :'run2'), 'cancelled/Purging was turned off.', 'HR-03: turning purging off cancels the open list');
select is((select count(*)::int from public.retention_purge_item where run_id = :'run2' and action_taken = 'pending'), 0, 'with nothing left pending on it');
select is(app.fn_retention_nightly('2027-03-01'::date, interval '20 minutes'), 0, 'HR-03: and the school is not visited again, even on the 1st');
select is((select b_form_no from public.student where id = :'l2'), '35202-0000002-1', 'the released student still has their B-Form');

-- an unapproved list lapses
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.set_retention_purge(true);
select public.start_retention_run(false) as run3 \gset
select throws_ok(format($$ select public.cancel_retention_run(%L, 'not this month') $$, :'run_id'), 'RETENTION_RUN_CLOSED', 'a finished list cannot be cancelled');
reset role;
update public.retention_purge_run set expires_at = now() - interval '1 minute' where id = :'run3';
select app.fn_retention_nightly('2027-03-02'::date, interval '20 minutes');
select is((select status from public.retention_purge_run where id = :'run3'), 'expired', 'HR-03: a list nobody approved in 21 days lapses');
select is((select string_agg(distinct action_taken || ':' || exemption_reason, ', ') from public.retention_purge_item where run_id = :'run3' and row_pk = :'l2'), 'skipped:lapsed', 'and its items are recorded as lapsed');
select is((select b_form_no from public.student where id = :'l2'), '35202-0000002-1', 'having removed nothing');

-- the owner cancels a list by hand
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.start_retention_run(false) as run4 \gset
select lives_ok(format($$ select public.cancel_retention_run(%L, 'not this month') $$, :'run4'), 'the owner cancels a list');
reset role;
select is((select status || '/' || (cancelled_by = :'owner_uid')::text from public.retention_purge_run where id = :'run4'), 'cancelled/true', 'and it is recorded as cancelled, by name');

-- ── 8. the rule in the database ───────────────────────────────────────────
select is((select convalidated from pg_constraint where conname = 'retention_purge_run_status_check'), true, 'the list of run states is checked against every row');
select throws_ok(format($$ insert into public.retention_purge_run (tenant_id, as_of, dry_run, status) values (%L, current_date, false, 'approved') $$, :'tenant_id'), '23514', null, 'an unknown state is refused');

select * from finish();
rollback;
