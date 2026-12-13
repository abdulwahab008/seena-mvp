-- pgTAP tests for audit step 1.15: exam safety.
--
--   ACAD-03  a paper that has marks cannot be reshaped or deleted freely
--   ACAD-02  the mark sheet shows marks only to the subject's teacher and the exam office
--   ACAD-04  parents and students see a term's results only once the section is released
begin;
select plan(47);

select public.provision_tenant('test-exam-rules', 'Exam Rules School', 'owner@examrules.test');
select id as tenant_id from public.tenant where slug = 'test-exam-rules' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_id' \gset
select id as session_a from public.academic_session where tenant_id = :'tenant_id' \gset
select public.provision_tenant('test-exam-rules-b', 'Other School', 'owner@examrulesb.test');
select id as tenant_b from public.tenant where slug = 'test-exam-rules-b' \gset
select id as campus_b from public.campus where tenant_id = :'tenant_b' \gset

-- people
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as ec_uid \gset
select gen_random_uuid() as phy_uid \gset
select gen_random_uuid() as urdu_uid \gset
select gen_random_uuid() as acct_uid \gset
select gen_random_uuid() as parent_uid \gset
select gen_random_uuid() as other_owner_uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_uid', 'o@examrules.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'ec_uid', 'ec@examrules.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'phy_uid', 'phy@examrules.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'urdu_uid', 'urdu@examrules.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'acct_uid', 'acct@examrules.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'parent_uid', 'mother@examrules.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'other_owner_uid', 'o@examrulesb.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Rules Owner'),
  (:'ec_uid', :'tenant_id', 'exam_controller', 'Exam Controller'),
  (:'phy_uid', :'tenant_id', 'subject_teacher', 'Physics Teacher'),
  (:'urdu_uid', :'tenant_id', 'subject_teacher', 'Urdu Teacher'),
  (:'acct_uid', :'tenant_id', 'accountant', 'The Accountant'),
  (:'other_owner_uid', :'tenant_b', 'owner', 'Other Owner');

select json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_uid')::text as owner_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'exam_controller', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'ec_uid')::text as ec_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'phy_uid')::text as phy_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'urdu_uid')::text as urdu_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'acct_uid')::text as acct_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'parent', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'parent_uid')::text as parent_claims \gset
select json_build_object('tenant_id', :'tenant_b', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_b'), 'sub', :'other_owner_uid')::text as other_claims \gset

select id as class9 from public.class_level where tenant_id = :'tenant_id' and code = '9' \gset

-- a class with two sections, two papers, three candidates
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_subject('PHY', 'Physics', 'طبیعیات') as subj_phy \gset
select public.create_subject('URD', 'Urdu', 'اردو') as subj_urd \gset
select public.upsert_class_subject(:'campus_a', :'session_a', :'class9', :'subj_phy', 6::smallint) as cs_phy \gset
select public.upsert_class_subject(:'campus_a', :'session_a', :'class9', :'subj_urd', 5::smallint) as cs_urd \gset
select public.create_section(:'campus_a', :'session_a', :'class9', 'A', 40) as sec_a \gset
select public.create_section(:'campus_a', :'session_a', :'class9', 'B', 40) as sec_b \gset
select public.assign_subject_teacher(:'sec_a', :'subj_phy', :'phy_uid', current_date - 30) as _t1 \gset
select public.upsert_exam_term(:'campus_a', :'session_a', 'MID', 'Mid Term', 1::smallint, 100.00) as term_m \gset
select public.activate_exam_terms(:'session_a'::uuid, :'campus_a'::uuid) as _a \gset
select public.upsert_exam_subject(:'term_m', :'cs_phy',
  '[{"component":"theory","max_marks":65,"pass_marks":22},{"component":"practical","max_marks":20,"pass_marks":7}]'::jsonb) as es_phy \gset
select public.upsert_exam_subject(:'term_m', :'cs_urd', '[{"component":"theory","max_marks":75,"pass_marks":25}]'::jsonb) as es_urd \gset

select public.create_student(:'campus_a', 'Ayesha Noor', '2011-01-01'::date, 'female') as st_ayesha \gset
select public.create_student(:'campus_a', 'Bilal Ahmed', '2011-02-01'::date, 'male') as st_bilal \gset
select public.create_student(:'campus_a', 'Sameer B', '2011-06-01'::date, 'male') as st_sameer \gset
select public.enrol_student(:'sec_a', :'st_ayesha') as enr_ayesha \gset
select public.enrol_student(:'sec_a', :'st_bilal') as enr_bilal \gset
select public.enrol_student(:'sec_b', :'st_sameer') as enr_sameer \gset
select public.fn_find_or_create_guardian(p_name_en => 'Ayesha Mother', p_phone_e164 => '+923005550101') as g_ayesha \gset
select public.link_guardian(:'st_ayesha'::uuid, :'g_ayesha'::uuid, 'mother'::public.guardian_relationship, true, true);
reset role;
update public.guardian set auth_user_id = :'parent_uid'::uuid where id = :'g_ayesha'::uuid;

-- ═══ ACAD-03: the paper's set-up ════════════════════════════════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'ec_claims', true);
-- results are worked out on approval only where a grade scale is in force
select public.save_grading_scheme(
  'FBISE'::public.board, 'FBISE 2025', date '2000-01-01',
  '[{"grade_label":"A1","min_pct":80,"max_pct":100,"gpa_point":4.00},
    {"grade_label":"A", "min_pct":70,"max_pct":79.99,"gpa_point":3.70},
    {"grade_label":"B", "min_pct":60,"max_pct":69.99,"gpa_point":3.30},
    {"grade_label":"C", "min_pct":50,"max_pct":59.99,"gpa_point":3.00},
    {"grade_label":"D", "min_pct":40,"max_pct":49.99,"gpa_point":2.50},
    {"grade_label":"E", "min_pct":33,"max_pct":39.99,"gpa_point":2.00},
    {"grade_label":"F", "min_pct":0, "max_pct":32.99,"gpa_point":0.00,"is_pass":false}]'::jsonb
) as fbise \gset
select public.activate_grading_scheme(:'fbise') as _act \gset

-- before any mark: free to change, and to delete
select lives_ok(format($$ select public.upsert_exam_subject(%L, %L, '[{"component":"theory","max_marks":60,"pass_marks":20},{"component":"practical","max_marks":20,"pass_marks":7}]'::jsonb) $$, :'term_m', :'cs_phy'),
  'ACAD-03: a paper with no marks can still be changed');
select public.upsert_exam_subject(:'term_m', :'cs_phy',
  '[{"component":"theory","max_marks":65,"pass_marks":22},{"component":"practical","max_marks":20,"pass_marks":7}]'::jsonb) as _back \gset

select public.fn_upsert_marks(jsonb_build_object('exam_subject_id', :'es_phy', 'marks', jsonb_build_array(
  jsonb_build_object('enrolment_id', :'enr_ayesha', 'component', 'theory', 'marks_obtained', 48),
  jsonb_build_object('enrolment_id', :'enr_ayesha', 'component', 'practical', 'marks_obtained', 16),
  jsonb_build_object('enrolment_id', :'enr_bilal', 'component', 'theory', 'marks_obtained', 61),
  jsonb_build_object('enrolment_id', :'enr_bilal', 'component', 'practical', 'marks_obtained', 19)))) as _m1 \gset

select throws_ok(format($$ select public.delete_exam_subject(%L) $$, :'es_phy'), '55000', 'PAPER_HAS_MARKS',
  'ACAD-03: a paper with marks entered cannot be deleted');
select is((select count(*)::int from public.mark_entry where exam_subject_id = :'es_phy'), 4, 'and every mark is still there');
select throws_ok(format($$ select public.upsert_exam_subject(%L, %L, '[{"component":"theory","max_marks":85,"pass_marks":28}]'::jsonb) $$, :'term_m', :'cs_phy'),
  '55000', 'COMPONENT_HAS_MARKS', 'ACAD-03: a part that has marks cannot be removed');
select throws_ok(format($$ select public.upsert_exam_subject(%L, %L, '[{"component":"theory","max_marks":60,"pass_marks":20},{"component":"practical","max_marks":20,"pass_marks":7}]'::jsonb) $$, :'term_m', :'cs_phy'),
  '55000', 'MAX_BELOW_ENTERED_MARKS', 'ACAD-03: the maximum cannot go below a mark already entered (61 of 60)');
select is((select max_marks from public.exam_subject_component where exam_subject_id = :'es_phy' and component = 'theory'), 65, 'the refused change left the paper as it was');
select lives_ok(format($$ select public.upsert_exam_subject(%L, %L, '[{"component":"theory","max_marks":70,"pass_marks":24},{"component":"practical","max_marks":20,"pass_marks":7}]'::jsonb) $$, :'term_m', :'cs_phy'),
  'ACAD-03: before approval the maximum can still be raised and the pass mark corrected');
select is((select max_marks from public.exam_subject_component where exam_subject_id = :'es_phy' and component = 'theory'), 70, 'and the change is saved');
select public.upsert_exam_subject(:'term_m', :'cs_phy',
  '[{"component":"theory","max_marks":65,"pass_marks":22},{"component":"practical","max_marks":20,"pass_marks":7}]'::jsonb) as _back2 \gset
-- an absence is exam data too
select public.set_exam_attendance(:'es_urd', :'enr_bilal', 'absent', 'medical') as _x1 \gset
select throws_ok(format($$ select public.delete_exam_subject(%L) $$, :'es_urd'), '55000', 'PAPER_HAS_MARKS',
  'ACAD-03: a paper with only an absence recorded cannot be deleted either');
select public.fn_upsert_marks(jsonb_build_object('exam_subject_id', :'es_urd', 'marks', jsonb_build_array(
  jsonb_build_object('enrolment_id', :'enr_ayesha', 'component', 'theory', 'marks_obtained', 60)))) as _m2 \gset

-- ═══ ACAD-02: who the mark sheet shows marks to ══════════════════════════════════════════════
select set_config('request.jwt.claims', :'phy_claims', true);
select public.fn_mark_entry_sheet(:'term_m', :'sec_a', :'subj_phy') as sheet_phy \gset
select is((:'sheet_phy'::jsonb ->> 'can_read_marks')::boolean, true, 'ACAD-02: the subject''s own teacher reads the sheet');
select is((select (s -> 'marks' ->> 'theory')::numeric from jsonb_array_elements(:'sheet_phy'::jsonb -> 'students') s where s ->> 'enrolment_id' = :'enr_ayesha'), 48::numeric,
  'and sees the marks');

select set_config('request.jwt.claims', :'urdu_claims', true);
select public.fn_mark_entry_sheet(:'term_m', :'sec_a', :'subj_phy') as sheet_other \gset
select is((:'sheet_other'::jsonb ->> 'can_read_marks')::boolean, false, 'ACAD-02: a teacher who does not teach the subject is told the marks are not theirs to read');
select is((:'sheet_other'::jsonb ->> 'can_enter')::boolean, false, 'and cannot enter any');
select is(jsonb_array_length(:'sheet_other'::jsonb -> 'students'), 2, 'the roster is still there, so the grid reads as a class and not as an error');
select is((select count(*)::int from jsonb_array_elements(:'sheet_other'::jsonb -> 'students') s where s -> 'marks' <> '{}'::jsonb), 0,
  'ACAD-02: with every mark blank');

select set_config('request.jwt.claims', :'acct_claims', true);
select is((select count(*)::int from jsonb_array_elements(public.fn_mark_entry_sheet(:'term_m', :'sec_a', :'subj_phy') -> 'students') s where s -> 'marks' <> '{}'::jsonb), 0,
  'ACAD-02: an accountant of the same campus gets no marks');
select is((select count(*)::int from jsonb_array_elements(public.fn_mark_entry_sheet(:'term_m', :'sec_a', :'subj_urd') -> 'students') s
            where s ->> 'attendance_status' <> 'present'), 0,
  'nor who was absent from a paper');

select set_config('request.jwt.claims', :'ec_claims', true);
select is((select count(*)::int from jsonb_array_elements(public.fn_mark_entry_sheet(:'term_m', :'sec_a', :'subj_phy') -> 'students') s where s -> 'marks' <> '{}'::jsonb), 2,
  'ACAD-02: the exam office reads every sheet of its campus');

-- ═══ approval: the paper is now fixed, and results are worked out ════════════════════════════
select public.fn_approve_marks(:'es_phy', :'sec_a') as _ap1 \gset
select throws_ok(format($$ select public.upsert_exam_subject(%L, %L, '[{"component":"theory","max_marks":70,"pass_marks":24},{"component":"practical","max_marks":20,"pass_marks":7}]'::jsonb) $$, :'term_m', :'cs_phy'),
  '55000', 'PAPER_HAS_APPROVED_MARKS', 'ACAD-03: once a section''s marks are approved the paper cannot be changed');
select throws_ok(format($$ select public.delete_exam_subject(%L) $$, :'es_phy'), '55000', 'PAPER_HAS_APPROVED_MARKS',
  'ACAD-03: nor deleted');
select lives_ok(format($$ select public.upsert_exam_subject(%L, %L, '[{"component":"theory","max_marks":65,"pass_marks":22},{"component":"practical","max_marks":20,"pass_marks":7}]'::jsonb) $$, :'term_m', :'cs_phy'),
  'ACAD-03: saving the same set-up again is not a change and is not refused');
select public.fn_approve_marks(:'es_urd', :'sec_a') as _ap2 \gset
reset role;
select ok((select count(*) from public.subject_result where exam_term_id = :'term_m' and section_id = :'sec_a') >= 3,
  'fixture: section A''s results are worked out once its last paper is approved');
select is((select count(*)::int from public.exam_result_release where exam_term_id = :'term_m'), 0, 'ACAD-04: working results out releases nothing');

-- ═══ ACAD-04: families see nothing until the section is released ═════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'parent_claims', true);
select is((select count(*)::int from public.subject_result), 0, 'ACAD-04: before release a parent reads no results');
select is((select count(*)::int from public.result_position), 0, 'no position');
select public.fn_portal_term_result(:'enr_ayesha') as portal_before \gset
select is(jsonb_array_length(:'portal_before'::jsonb -> 'subjects'), 0, 'ACAD-04: the portal shows no subjects for the term');
select is((:'portal_before'::jsonb ->> 'is_released')::boolean, false, 'and says the term is not released');
select is((:'portal_before'::jsonb ->> 'is_withheld')::boolean, false, 'without saying anything about a withheld result');

-- staff are not held back
select set_config('request.jwt.claims', :'ec_claims', true);
select ok((select count(*) from public.subject_result where section_id = :'sec_a') >= 3, 'ACAD-04: staff see the results before release');
select throws_ok(format($$ select public.queue_result_messages(%L, %L) $$, :'term_m', :'sec_a'), '55000', 'RESULTS_NOT_RELEASED',
  'ACAD-04: results cannot be sent by SMS for a section that is not released');

-- who may release, and what
select set_config('request.jwt.claims', :'phy_claims', true);
select throws_ok(format($$ select public.release_exam_results(%L, array[%L]::uuid[]) $$, :'term_m', :'sec_a'), '42501', 'FORBIDDEN',
  'ACAD-04: a teacher cannot release results');
select throws_ok(format($$ select * from public.exam_result_release_board(%L) $$, :'term_m'), '42501', 'FORBIDDEN', 'nor open the release board');
select set_config('request.jwt.claims', :'other_claims', true);
select throws_ok(format($$ select public.release_exam_results(%L, null) $$, :'term_m'), 'P0002', 'EXAM_TERM_NOT_FOUND',
  'ACAD-04: another school cannot release this school''s results');

select set_config('request.jwt.claims', :'ec_claims', true);
select throws_ok(format($$ select public.release_exam_results(%L, array[%L]::uuid[]) $$, :'term_m', :'sec_b'), '55000', 'RESULTS_NOT_READY',
  'ACAD-04: a section with no results yet cannot be released by name');
select is((select count(*)::int from public.exam_result_release_board(:'term_m') b where b.is_ready and b.released_at is null), 1,
  'the board shows one section ready and not released');
select is(public.release_exam_results(:'term_m'), 1, 'ACAD-04: "release all" releases the one section that is ready, and skips the one that is not');
select is(public.release_exam_results(:'term_m'), 0, 'releasing again changes nothing');
select is((select b.released_by_name from public.exam_result_release_board(:'term_m') b where b.section_id = :'sec_a'), 'Exam Controller',
  'the board says who released it');
reset role;
select is((select count(*)::int from public.audit_log where table_name = 'exam_result_release' and tenant_id = :'tenant_id'), 1, 'the release is in the audit log');

-- after release
set local role authenticated;
select set_config('request.jwt.claims', :'parent_claims', true);
select is((select count(distinct enrolment_id)::int from public.subject_result), 1, 'ACAD-04: after release the parent reads their own child''s results, and only theirs');
select is(jsonb_array_length(public.fn_portal_term_result(:'enr_ayesha') -> 'subjects'), 2, 'and the portal lists both subjects');
select set_config('request.jwt.claims', :'ec_claims', true);
select lives_ok(format($$ select public.queue_result_messages(%L, %L) $$, :'term_m', :'sec_a'), 'ACAD-04: a released section''s results can go out by SMS');

-- taking it back
select set_config('request.jwt.claims', :'phy_claims', true);
select throws_ok(format($$ select public.withdraw_exam_result_release(%L, %L) $$, :'term_m', :'sec_a'), '42501', 'FORBIDDEN', 'a teacher cannot take a release back');
select set_config('request.jwt.claims', :'ec_claims', true);
select lives_ok(format($$ select public.withdraw_exam_result_release(%L, %L) $$, :'term_m', :'sec_a'), 'ACAD-04: the exam office can take a release back');
select throws_ok(format($$ select public.withdraw_exam_result_release(%L, %L) $$, :'term_m', :'sec_a'), 'P0002', 'RELEASE_NOT_FOUND', 'once');
select set_config('request.jwt.claims', :'parent_claims', true);
select is((select count(*)::int from public.subject_result), 0, 'and the parent no longer sees the results');
select is((select count(*)::int from public.exam_result_release), 0, 'ACAD-04: a parent cannot read the release table itself');

select * from finish();
rollback;
