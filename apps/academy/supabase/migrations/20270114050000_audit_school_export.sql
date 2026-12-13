-- Audit step 3.30 (HR-16): "Export school data" gives the school all of its records, and files a person can read.
--
-- What was wrong
--   The archive held ten tables. Each was the rows as stored: a student's class was an id, a
--   payment's student was an id, and the tables those ids point to (classes, sections, sessions,
--   fee heads, subjects, exams) were not in the archive, so the ids could not be resolved by
--   anyone. Nothing of HR, payroll, staff attendance, leave, exam results, the lines of a
--   challan, admissions, transport, hostel, library, stock or accounts was there at all.
--   "attendance" was the daily register only. The screen called it a complete copy.
--
-- What this does
--   1. data/      Every table that holds a school's records, one file per table, the rows as
--                 stored. Every id in these files resolves inside the archive: a table an
--                 exported table points to is exported too (a test holds this).
--   2. readable/  Fourteen files for people: students with their class, section and guardian;
--                 daily attendance, challans, challan lines, payments, the fee ledger, marks
--                 and results with names; staff, staff attendance, payroll and leave.
--   3. Every table is on one of two lists: exported (tenant_export_source) or left out, with
--      the reason (tenant_export_exclusion). A test fails when a new table is on neither, so
--      the export cannot fall behind the schema without someone deciding.
--   4. Columns that are secrets are never exported (a device key's hash, an initial password).
--   5. Large tables are read by key, a page after the last id, in place of an offset that
--      made every later page slower than the one before.
--
-- Still true afterwards
--   Uploaded files (photographs, scanned documents, generated PDFs) are not in the archive: the
--   rows that describe them are. There is no button that loads an archive back in.

set lock_timeout = '5s';

-- ── the two lists ───────────────────────────────────────────────────────────────────────────
alter table public.tenant_export_source
  add column folder       text not null default 'data',
  add column title        text,
  add column tenant_filter text,
  add column key_column   text,
  add column omit_columns text[] not null default '{}';
comment on table public.tenant_export_source is
  'What goes into a school data export. folder data: a table, its rows as stored. folder readable: a view in app with names in place of ids. Written by migrations only.';
comment on column public.tenant_export_source.tenant_filter is
  'For a table with no tenant_id: the condition, on alias t with $1 as the school, that says a row is the school''s. Null: t.tenant_id = $1.';
comment on column public.tenant_export_source.key_column is
  'A unique column the rows are read in order of, a page after the last value. Null: read by offset, in order_by order.';
comment on column public.tenant_export_source.omit_columns is 'Columns that never leave the database.';

create table public.tenant_export_exclusion (
  source_table text primary key,
  reason       text not null check (reason in ('platform', 'secret', 'log', 'queue', 'notice', 'derived', 'own_export'))
);
comment on table public.tenant_export_exclusion is
  'Tables deliberately left out of a school data export, and why. Every table is here or in tenant_export_source. Written by migrations only.';
alter table public.tenant_export_exclusion enable row level security;
revoke all on public.tenant_export_exclusion from public, anon, authenticated;
grant select on public.tenant_export_exclusion to authenticated, service_role;
create policy tenant_export_exclusion_read on public.tenant_export_exclusion for select to authenticated
  using ((select app.has_permission('tenant.export')));
create policy portal_roles_blocked on public.tenant_export_exclusion as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

-- ── readable files: names in place of ids ───────────────────────────────────────────────────
-- Plain views in app, which the API does not serve. Only the export functions read them, and
-- those add the school to every query.
create view app.export_students as
select s.tenant_id, s.id as record_id, c.name as campus, s.gr_number, s.name_en as name, s.name_ur as name_urdu,
       s.father_name_en as father_name, s.dob as date_of_birth, s.gender::text as gender, s.b_form_no, s.status::text as status,
       ses.name as session, cl.name_en as class, sec.name as section, e.roll_no, e.joined_on, e.left_on,
       g.name_en as guardian, g.relationship as guardian_relationship, g.phone_e164 as guardian_phone, g.cnic as guardian_cnic,
       s.address, s.created_at as added_at
  from public.student s
  join public.campus c on c.id = s.campus_id
  left join lateral (select e.* from public.enrolment e where e.student_id = s.id and e.deleted_at is null
                      order by e.joined_on desc nulls last, e.created_at desc limit 1) e on true
  left join public.academic_session ses on ses.id = e.session_id
  left join public.class_level cl on cl.id = e.class_level_id
  left join public.class_section sec on sec.id = e.section_id
  left join lateral (select g.name_en, g.phone_e164, g.cnic, sg.relationship::text as relationship
                       from public.student_guardian sg join public.guardian g on g.id = sg.guardian_id
                      where sg.student_id = s.id and sg.to_date is null
                      order by sg.is_primary desc, sg.priority, g.id limit 1) g on true
 where s.deleted_at is null;

create view app.export_guardians as
select sg.tenant_id, s.gr_number, s.name_en as student, g.name_en as guardian, g.name_ur as guardian_urdu, sg.relationship::text as relationship,
       sg.is_primary, g.cnic, g.phone_e164 as phone, g.alt_phone, g.email, g.occupation, sg.receives_billing, sg.receives_academic,
       sg.may_collect_child, sg.from_date, sg.to_date, sg.student_id, sg.guardian_id
  from public.student_guardian sg
  join public.student s on s.id = sg.student_id
  join public.guardian g on g.id = sg.guardian_id
 where s.deleted_at is null;

create view app.export_attendance as
select a.tenant_id, a.id as record_id, a.attendance_date as date, c.name as campus, ses.name as session, cl.name_en as class, sec.name as section,
       s.gr_number, s.name_en as student, a.status::text as status, a.source::text as source, a.arrival_time, a.departure_time, a.marked_at
  from public.attendance_day a
  join public.enrolment e on e.id = a.enrolment_id
  join public.student s on s.id = e.student_id
  join public.campus c on c.id = a.campus_id
  left join public.academic_session ses on ses.id = a.session_id
  left join public.class_section sec on sec.id = a.section_id
  left join public.class_level cl on cl.id = sec.class_level_id;

create view app.export_fee_challans as
select f.tenant_id, f.id as record_id, f.challan_no, c.name as campus, ses.name as session, f.billing_period, s.gr_number, s.name_en as student,
       cl.name_en as class, sec.name as section, f.issue_date, f.due_date,
       round(f.gross_paisa / 100.0, 2) as gross_rupees, round(f.concession_paisa / 100.0, 2) as concession_rupees,
       round(f.arrears_paisa / 100.0, 2) as arrears_rupees, round(f.net_paisa / 100.0, 2) as net_rupees, f.status::text as status
  from public.fee_challan f
  join public.campus c on c.id = f.campus_id
  left join public.enrolment e on e.id = f.enrolment_id
  left join public.student s on s.id = coalesce(f.student_id, e.student_id)
  left join public.academic_session ses on ses.id = f.session_id
  left join public.class_level cl on cl.id = e.class_level_id
  left join public.class_section sec on sec.id = e.section_id
 where f.deleted_at is null;

create view app.export_fee_challan_lines as
select f.tenant_id, l.id as record_id, f.challan_no, f.billing_period, s.gr_number, s.name_en as student, h.name_en as fee_head, l.line_type::text as line_type,
       round(l.amount_paisa / 100.0, 2) as amount_rupees, round(l.concession_paisa / 100.0, 2) as concession_rupees, round(l.net_paisa / 100.0, 2) as net_rupees
  from public.fee_challan_line l
  join public.fee_challan f on f.id = l.challan_id
  left join public.fee_head h on h.id = l.fee_head_id
  left join public.enrolment e on e.id = f.enrolment_id
  left join public.student s on s.id = coalesce(f.student_id, e.student_id)
 where f.deleted_at is null;

create view app.export_fee_payments as
select p.tenant_id, p.id as record_id, p.received_at, p.value_date, r.receipt_no, c.name as campus, s.gr_number, s.name_en as student,
       cl.name_en as class, sec.name as section, round(p.amount_paisa / 100.0, 2) as amount_rupees, p.mode::text as mode, p.reference_no,
       u.full_name as collected_by, p.reversed_at, p.reversal_reason
  from public.fee_payment p
  join public.campus c on c.id = p.campus_id
  left join public.enrolment e on e.id = p.enrolment_id
  left join public.student s on s.id = e.student_id
  left join public.class_level cl on cl.id = e.class_level_id
  left join public.class_section sec on sec.id = e.section_id
  left join lateral (select r.receipt_no from public.fee_receipt r where r.payment_id = p.id order by r.created_at, r.id limit 1) r on true
  left join public.app_user u on u.user_id = p.collected_by;

create view app.export_fee_ledger as
select l.tenant_id, l.id as record_id, l.posted_at, l.value_date, c.name as campus, ses.name as session, s.gr_number, s.name_en as student,
       l.entry_type::text as entry_type, h.name_en as fee_head, l.direction::text as direction, round(l.amount_paisa / 100.0, 2) as amount_rupees,
       f.challan_no, l.reason, (l.reversal_of_id is not null) as is_reversal
  from public.fee_ledger l
  join public.campus c on c.id = l.campus_id
  left join public.enrolment e on e.id = l.enrolment_id
  left join public.student s on s.id = e.student_id
  left join public.academic_session ses on ses.id = l.session_id
  left join public.fee_head h on h.id = l.fee_head_id
  left join public.fee_challan f on f.id = l.challan_id;

create view app.export_exam_marks as
select m.tenant_id, m.id as record_id, ses.name as session, et.name as exam, cl.name_en as class, sec.name as section, sub.name_en as subject,
       m.component_code as component, s.gr_number, s.name_en as student, m.marks_obtained, cs.max_marks as subject_max_marks,
       m.status::text as status, m.entered_at
  from public.mark_entry m
  join public.exam_subject es on es.id = m.exam_subject_id
  join public.exam_term et on et.id = es.exam_term_id
  join public.class_subject cs on cs.id = es.class_subject_id
  join public.subject sub on sub.id = cs.subject_id
  join public.enrolment e on e.id = m.enrolment_id
  join public.student s on s.id = e.student_id
  left join public.academic_session ses on ses.id = et.session_id
  left join public.class_level cl on cl.id = e.class_level_id
  left join public.class_section sec on sec.id = e.section_id;

create view app.export_exam_results as
select r.tenant_id, r.id as record_id, ses.name as session, et.name as exam, cl.name_en as class, sec.name as section, sub.name_en as subject,
       s.gr_number, s.name_en as student, r.obtained, r.max_marks, r.pct as percentage, r.grade_label as grade, r.is_pass, r.computed_at
  from public.subject_result r
  join public.exam_term et on et.id = r.exam_term_id
  join public.subject sub on sub.id = r.subject_id
  join public.enrolment e on e.id = r.enrolment_id
  join public.student s on s.id = e.student_id
  left join public.academic_session ses on ses.id = et.session_id
  left join public.class_level cl on cl.id = e.class_level_id
  left join public.class_section sec on sec.id = r.section_id;

create view app.export_annual_results as
select r.tenant_id, r.id as record_id, ses.name as session, cl.name_en as class, sec.name as section, sub.name_en as subject, s.gr_number, s.name_en as student,
       r.weighted_pct as percentage, r.grade_label as grade, r.gpa_point, r.is_pass, r.status::text as status, r.terms_counted, r.terms_total, r.computed_at
  from public.annual_result r
  join public.enrolment e on e.id = r.enrolment_id
  join public.student s on s.id = e.student_id
  left join public.academic_session ses on ses.id = r.session_id
  left join public.class_level cl on cl.id = r.class_level_id
  left join public.class_section sec on sec.id = r.section_id
  left join public.subject sub on sub.id = r.subject_id;

create view app.export_staff as
select st.tenant_id, st.id as record_id, c.name as campus, st.employee_code, st.full_name as name, st.full_name_ur as name_urdu, st.gender::text as gender,
       st.cnic, st.passport_no, de.name_en as designation, dp.name_en as department, st.contract_type::text as contract_type, st.doj as date_of_joining,
       st.dob as date_of_birth, st.employment_status::text as employment_status, pc.mobile, pc.address, boss.full_name as reports_to
  from public.staff st
  join public.campus c on c.id = st.campus_id
  left join public.designation de on de.id = st.designation_id
  left join public.department dp on dp.id = st.department_id
  left join public.staff_private_contact pc on pc.staff_id = st.id
  left join public.staff boss on boss.id = st.reports_to_staff_id;

create view app.export_staff_attendance as
select a.tenant_id, a.id as record_id, a.att_date as date, c.name as campus, st.employee_code, st.full_name as name, a.status::text as status,
       a.source::text as source, a.first_punch_at, a.last_punch_at, a.remarks
  from public.staff_attendance a
  join public.staff st on st.id = a.staff_id
  join public.campus c on c.id = a.campus_id;

create view app.export_payroll as
select pr.tenant_id, l.id as record_id, pr.period_month, c.name as campus, st.employee_code, st.full_name as name,
       round(l.basic_paisa / 100.0, 2) as basic_rupees, round(l.gross_paisa / 100.0, 2) as gross_rupees,
       round(l.attendance_deduction_paisa / 100.0, 2) as attendance_deduction_rupees, round(l.tax_withholding_paisa / 100.0, 2) as tax_rupees,
       round(l.loan_recovery_paisa / 100.0, 2) as loan_recovery_rupees, round(l.other_deductions_paisa / 100.0, 2) as other_deductions_rupees,
       round(l.net_paisa / 100.0, 2) as net_rupees, l.payable_days, l.unpaid_days, pr.status::text as run_status, pr.paid_on
  from public.payroll_run_line l
  join public.payroll_run pr on pr.id = l.payroll_run_id
  join public.staff st on st.id = l.staff_id
  join public.campus c on c.id = pr.campus_id;

create view app.export_staff_leave as
select la.tenant_id, la.id as record_id, c.name as campus, st.employee_code, st.full_name as name, lt.name_en as leave_type, la.from_date, la.to_date,
       la.is_half_day, la.working_days, la.status::text as status, la.reason, la.submitted_at, la.decided_at, la.decision_comment
  from public.leave_application la
  join public.staff st on st.id = la.staff_id
  join public.campus c on c.id = la.campus_id
  left join public.leave_type lt on lt.id = la.leave_type_id;

do $$
declare
  v record;
begin
  for v in select c.oid::regclass as rel from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'app' and c.relkind = 'v' and c.relname like 'export\_%' loop
    execute format('revoke all on %s from public, anon, authenticated', v.rel);
    execute format('grant select on %s to service_role', v.rel);
  end loop;
end;
$$;

-- ── what is exported ────────────────────────────────────────────────────────────────────────
delete from public.tenant_export_source;
insert into public.tenant_export_source (table_key, file_name, source_table, order_by, folder, title, tenant_filter, key_column, omit_columns) values
  ('academic_session', 'data/academic_session.csv', 'public.academic_session', 'id', 'data', null, null, 'id', '{}'),
  ('academic_term', 'data/academic_term.csv', 'public.academic_term', 'id', 'data', null, null, 'id', '{}'),
  ('admission_application', 'data/admission_application.csv', 'public.admission_application', 'id', 'data', null, null, 'id', '{}'),
  ('admission_document', 'data/admission_document.csv', 'public.admission_document', 'id', 'data', null, null, 'id', '{}'),
  ('admission_document_requirement', 'data/admission_document_requirement.csv', 'public.admission_document_requirement', 'id', 'data', null, null, 'id', '{}'),
  ('admission_document_submission', 'data/admission_document_submission.csv', 'public.admission_document_submission', 'id', 'data', null, null, 'id', '{}'),
  ('admission_enquiry', 'data/admission_enquiry.csv', 'public.admission_enquiry', 'id', 'data', null, null, 'id', '{}'),
  ('admission_fee_payment', 'data/admission_fee_payment.csv', 'public.admission_fee_payment', 'id', 'data', null, null, 'id', '{}'),
  ('admission_fee_waiver', 'data/admission_fee_waiver.csv', 'public.admission_fee_waiver', 'id', 'data', null, null, 'id', '{}'),
  ('admission_followup', 'data/admission_followup.csv', 'public.admission_followup', 'id', 'data', null, null, 'id', '{}'),
  ('admission_interview', 'data/admission_interview.csv', 'public.admission_interview', 'id', 'data', null, null, 'id', '{}'),
  ('admission_interview_outcome', 'data/admission_interview_outcome.csv', 'public.admission_interview_outcome', 'id', 'data', null, null, 'id', '{}'),
  ('admission_interview_score', 'data/admission_interview_score.csv', 'public.admission_interview_score', 'id', 'data', null, null, 'id', '{}'),
  ('admission_merit_snapshot', 'data/admission_merit_snapshot.csv', 'public.admission_merit_snapshot', 'sitting_id, application_id', 'data', null, 'exists (select 1 from public.admission_test_sitting p0 where p0.id = t.sitting_id and p0.tenant_id = $1)', null, '{}'),
  ('admission_offer', 'data/admission_offer.csv', 'public.admission_offer', 'id', 'data', null, null, 'id', '{}'),
  ('admission_test_candidate', 'data/admission_test_candidate.csv', 'public.admission_test_candidate', 'id', 'data', null, null, 'id', '{}'),
  ('admission_test_score', 'data/admission_test_score.csv', 'public.admission_test_score', 'id', 'data', null, null, 'id', '{}'),
  ('admission_test_sitting', 'data/admission_test_sitting.csv', 'public.admission_test_sitting', 'id', 'data', null, null, 'id', '{}'),
  ('admission_waitlist', 'data/admission_waitlist.csv', 'public.admission_waitlist', 'id', 'data', null, null, 'id', '{}'),
  ('annual_result', 'data/annual_result.csv', 'public.annual_result', 'id', 'data', null, null, 'id', '{}'),
  ('app_user', 'data/app_user.csv', 'public.app_user', 'user_id', 'data', null, null, 'user_id', '{}'),
  ('application_no_counter', 'data/application_no_counter.csv', 'public.application_no_counter', 'campus_id, session_id', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', null, '{}'),
  ('appraisal', 'data/appraisal.csv', 'public.appraisal', 'id', 'data', null, null, 'id', '{}'),
  ('appraisal_competency', 'data/appraisal_competency.csv', 'public.appraisal_competency', 'id', 'data', null, null, 'id', '{}'),
  ('appraisal_cycle', 'data/appraisal_cycle.csv', 'public.appraisal_cycle', 'id', 'data', null, null, 'id', '{}'),
  ('appraisal_score', 'data/appraisal_score.csv', 'public.appraisal_score', 'appraisal_id, competency_id', 'data', null, null, null, '{}'),
  ('approval_threshold', 'data/approval_threshold.csv', 'public.approval_threshold', 'id', 'data', null, null, 'id', '{}'),
  ('asset', 'data/asset.csv', 'public.asset', 'id', 'data', null, null, 'id', '{}'),
  ('asset_custody', 'data/asset_custody.csv', 'public.asset_custody', 'id', 'data', null, null, 'id', '{}'),
  ('asset_depreciation_entry', 'data/asset_depreciation_entry.csv', 'public.asset_depreciation_entry', 'id', 'data', null, null, 'id', '{}'),
  ('asset_disposal', 'data/asset_disposal.csv', 'public.asset_disposal', 'id', 'data', null, null, 'id', '{}'),
  ('asset_maintenance', 'data/asset_maintenance.csv', 'public.asset_maintenance', 'id', 'data', null, null, 'id', '{}'),
  ('asset_setting', 'data/asset_setting.csv', 'public.asset_setting', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('attendance_audit', 'data/attendance_audit.csv', 'public.attendance_audit', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_correction_request', 'data/attendance_correction_request.csv', 'public.attendance_correction_request', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_day', 'data/attendance_day.csv', 'public.attendance_day', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_eligibility_adjustment', 'data/attendance_eligibility_adjustment.csv', 'public.attendance_eligibility_adjustment', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_eligibility_flag', 'data/attendance_eligibility_flag.csv', 'public.attendance_eligibility_flag', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_lock', 'data/attendance_lock.csv', 'public.attendance_lock', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_period', 'data/attendance_period.csv', 'public.attendance_period', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_policy', 'data/attendance_policy.csv', 'public.attendance_policy', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_shortage_warning', 'data/attendance_shortage_warning.csv', 'public.attendance_shortage_warning', 'id', 'data', null, null, 'id', '{}'),
  ('attendance_status_weight', 'data/attendance_status_weight.csv', 'public.attendance_status_weight', 'id', 'data', null, null, 'id', '{}'),
  ('bank_mapping_profile', 'data/bank_mapping_profile.csv', 'public.bank_mapping_profile', 'id', 'data', null, null, 'id', '{}'),
  ('bank_recon_exception', 'data/bank_recon_exception.csv', 'public.bank_recon_exception', 'id', 'data', null, null, 'id', '{}'),
  ('bank_statement_import', 'data/bank_statement_import.csv', 'public.bank_statement_import', 'id', 'data', null, null, 'id', '{}'),
  ('bank_statement_line', 'data/bank_statement_line.csv', 'public.bank_statement_line', 'id', 'data', null, null, 'id', '{}'),
  ('behaviour_rating', 'data/behaviour_rating.csv', 'public.behaviour_rating', 'id', 'data', null, null, 'id', '{}'),
  ('behaviour_trait', 'data/behaviour_trait.csv', 'public.behaviour_trait', 'id', 'data', null, null, 'id', '{}'),
  ('bell_calendar_rule', 'data/bell_calendar_rule.csv', 'public.bell_calendar_rule', 'id', 'data', null, null, 'id', '{}'),
  ('bell_period', 'data/bell_period.csv', 'public.bell_period', 'id', 'data', null, 'exists (select 1 from public.bell_template p0 where p0.id = t.bell_template_id and p0.tenant_id = $1)', 'id', '{}'),
  ('bell_template', 'data/bell_template.csv', 'public.bell_template', 'id', 'data', null, null, 'id', '{}'),
  ('biometric_device', 'data/biometric_device.csv', 'public.biometric_device', 'id', 'data', null, null, 'id', '{api_key_hash}'),
  ('board_fee_schedule', 'data/board_fee_schedule.csv', 'public.board_fee_schedule', 'id', 'data', null, null, 'id', '{}'),
  ('board_group_rule', 'data/board_group_rule.csv', 'public.board_group_rule', 'id', 'data', null, null, 'id', '{}'),
  ('board_pattern_ref', 'data/board_pattern_ref.csv', 'public.board_pattern_ref', 'id', 'data', null, null, 'id', '{}'),
  ('board_profile', 'data/board_profile.csv', 'public.board_profile', 'id', 'data', null, null, 'id', '{}'),
  ('board_result', 'data/board_result.csv', 'public.board_result', 'id', 'data', null, null, 'id', '{}'),
  ('branding_asset', 'data/branding_asset.csv', 'public.branding_asset', 'id', 'data', null, null, 'id', '{}'),
  ('campus', 'data/campus.csv', 'public.campus', 'id', 'data', null, null, 'id', '{}'),
  ('campus_bank_account', 'data/campus_bank_account.csv', 'public.campus_bank_account', 'id', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', 'id', '{}'),
  ('campus_branding', 'data/campus_branding.csv', 'public.campus_branding', 'campus_id', 'data', null, null, 'campus_id', '{}'),
  ('campus_class_level', 'data/campus_class_level.csv', 'public.campus_class_level', 'campus_id, class_level_id', 'data', null, null, null, '{}'),
  ('campus_event', 'data/campus_event.csv', 'public.campus_event', 'id', 'data', null, null, 'id', '{}'),
  ('campus_event_override', 'data/campus_event_override.csv', 'public.campus_event_override', 'id', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', 'id', '{}'),
  ('campus_feature_flag', 'data/campus_feature_flag.csv', 'public.campus_feature_flag', 'campus_id, flag_key', 'data', null, null, null, '{}'),
  ('campus_portal_policy', 'data/campus_portal_policy.csv', 'public.campus_portal_policy', 'campus_id', 'data', null, null, 'campus_id', '{}'),
  ('campus_setting', 'data/campus_setting.csv', 'public.campus_setting', 'campus_id, key', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', null, '{}'),
  ('campus_staff_attendance_rule', 'data/campus_staff_attendance_rule.csv', 'public.campus_staff_attendance_rule', 'campus_id', 'data', null, null, 'campus_id', '{}'),
  ('campus_transfer', 'data/campus_transfer.csv', 'public.campus_transfer', 'id', 'data', null, null, 'id', '{}'),
  ('cash_book_day', 'data/cash_book_day.csv', 'public.cash_book_day', 'tenant_id, campus_id, book_date', 'data', null, null, null, '{}'),
  ('cash_counter', 'data/cash_counter.csv', 'public.cash_counter', 'id', 'data', null, null, 'id', '{}'),
  ('cash_counter_session', 'data/cash_counter_session.csv', 'public.cash_counter_session', 'id', 'data', null, null, 'id', '{}'),
  ('cash_denomination_count', 'data/cash_denomination_count.csv', 'public.cash_denomination_count', 'session_id, denomination', 'data', null, 'exists (select 1 from public.cash_counter_session p0 where p0.id = t.session_id and p0.tenant_id = $1)', null, '{}'),
  ('census_cell', 'data/census_cell.csv', 'public.census_cell', 'run_id, metric, dimension_key', 'data', null, 'exists (select 1 from public.census_return_run p0 where p0.id = t.run_id and p0.tenant_id = $1)', null, '{}'),
  ('census_return_run', 'data/census_return_run.csv', 'public.census_return_run', 'id', 'data', null, null, 'id', '{}'),
  ('certificate_issue', 'data/certificate_issue.csv', 'public.certificate_issue', 'id', 'data', null, null, 'id', '{}'),
  ('certificate_request', 'data/certificate_request.csv', 'public.certificate_request', 'id', 'data', null, null, 'id', '{}'),
  ('certificate_serial_counter', 'data/certificate_serial_counter.csv', 'public.certificate_serial_counter', 'campus_id, certificate_type, session_id', 'data', null, null, null, '{}'),
  ('certificate_template', 'data/certificate_template.csv', 'public.certificate_template', 'id', 'data', null, null, 'id', '{}'),
  ('challan_counter', 'data/challan_counter.csv', 'public.challan_counter', 'tenant_id, campus_id, session_id', 'data', null, null, null, '{}'),
  ('challan_series', 'data/challan_series.csv', 'public.challan_series', 'tenant_id, campus_id, session_id', 'data', null, null, null, '{}'),
  ('challan_template', 'data/challan_template.csv', 'public.challan_template', 'campus_id', 'data', null, null, 'campus_id', '{}'),
  ('circular', 'data/circular.csv', 'public.circular', 'id', 'data', null, null, 'id', '{}'),
  ('circular_attachment', 'data/circular_attachment.csv', 'public.circular_attachment', 'id', 'data', null, 'exists (select 1 from public.circular p0 where p0.id = t.circular_id and p0.tenant_id = $1)', 'id', '{}'),
  ('circular_audience', 'data/circular_audience.csv', 'public.circular_audience', 'id', 'data', null, 'exists (select 1 from public.circular p0 where p0.id = t.circular_id and p0.tenant_id = $1)', 'id', '{}'),
  ('circular_read_receipt', 'data/circular_read_receipt.csv', 'public.circular_read_receipt', 'id', 'data', null, null, 'id', '{}'),
  ('class_level', 'data/class_level.csv', 'public.class_level', 'id', 'data', null, null, 'id', '{}'),
  ('class_section', 'data/class_section.csv', 'public.class_section', 'id', 'data', null, null, 'id', '{}'),
  ('class_subject', 'data/class_subject.csv', 'public.class_subject', 'id', 'data', null, null, 'id', '{}'),
  ('class_test', 'data/class_test.csv', 'public.class_test', 'id', 'data', null, null, 'id', '{}'),
  ('class_test_mark', 'data/class_test_mark.csv', 'public.class_test_mark', 'test_id, student_id', 'data', null, null, null, '{}'),
  ('clearance_item_template', 'data/clearance_item_template.csv', 'public.clearance_item_template', 'tenant_id, item_code', 'data', null, null, null, '{}'),
  ('coaching_batch', 'data/coaching_batch.csv', 'public.coaching_batch', 'id', 'data', null, null, 'id', '{}'),
  ('coaching_enrolment', 'data/coaching_enrolment.csv', 'public.coaching_enrolment', 'id', 'data', null, null, 'id', '{}'),
  ('comm_channel_chain', 'data/comm_channel_chain.csv', 'public.comm_channel_chain', 'id', 'data', null, null, 'id', '{}'),
  ('comm_opt_out', 'data/comm_opt_out.csv', 'public.comm_opt_out', 'id', 'data', null, null, 'id', '{}'),
  ('comm_opt_out_audit', 'data/comm_opt_out_audit.csv', 'public.comm_opt_out_audit', 'id', 'data', null, null, 'id', '{}'),
  ('comm_quiet_hours_override', 'data/comm_quiet_hours_override.csv', 'public.comm_quiet_hours_override', 'id', 'data', null, null, 'id', '{}'),
  ('comm_trigger_rule', 'data/comm_trigger_rule.csv', 'public.comm_trigger_rule', 'id', 'data', null, null, 'id', '{}'),
  ('concession_award', 'data/concession_award.csv', 'public.concession_award', 'id', 'data', null, null, 'id', '{}'),
  ('concession_award_document', 'data/concession_award_document.csv', 'public.concession_award_document', 'id', 'data', null, 'exists (select 1 from public.concession_award p0 where p0.id = t.award_id and p0.tenant_id = $1)', 'id', '{}'),
  ('concession_scheme', 'data/concession_scheme.csv', 'public.concession_scheme', 'id', 'data', null, null, 'id', '{}'),
  ('consent_record', 'data/consent_record.csv', 'public.consent_record', 'id', 'data', null, null, 'id', '{}'),
  ('consent_text_version', 'data/consent_text_version.csv', 'public.consent_text_version', 'id', 'data', null, null, 'id', '{}'),
  ('curriculum_stage', 'data/curriculum_stage.csv', 'public.curriculum_stage', 'id', 'data', null, null, 'id', '{}'),
  ('curriculum_stage_subject', 'data/curriculum_stage_subject.csv', 'public.curriculum_stage_subject', 'stage_id, subject_id', 'data', null, null, null, '{}'),
  ('data_export_request', 'data/data_export_request.csv', 'public.data_export_request', 'id', 'data', null, null, 'id', '{}'),
  ('datesheet', 'data/datesheet.csv', 'public.datesheet', 'id', 'data', null, null, 'id', '{}'),
  ('datesheet_slot', 'data/datesheet_slot.csv', 'public.datesheet_slot', 'id', 'data', null, null, 'id', '{}'),
  ('datesheet_slot_snapshot', 'data/datesheet_slot_snapshot.csv', 'public.datesheet_slot_snapshot', 'id', 'data', null, null, 'id', '{}'),
  ('datesheet_version', 'data/datesheet_version.csv', 'public.datesheet_version', 'id', 'data', null, null, 'id', '{}'),
  ('department', 'data/department.csv', 'public.department', 'id', 'data', null, null, 'id', '{}'),
  ('designation', 'data/designation.csv', 'public.designation', 'id', 'data', null, null, 'id', '{}'),
  ('discussion_reply', 'data/discussion_reply.csv', 'public.discussion_reply', 'id', 'data', null, null, 'id', '{}'),
  ('discussion_thread', 'data/discussion_thread.csv', 'public.discussion_thread', 'id', 'data', null, null, 'id', '{}'),
  ('document_type_policy', 'data/document_type_policy.csv', 'public.document_type_policy', 'tenant_id, document_type', 'data', null, null, null, '{}'),
  ('donation', 'data/donation.csv', 'public.donation', 'id', 'data', null, null, 'id', '{}'),
  ('donor', 'data/donor.csv', 'public.donor', 'id', 'data', null, null, 'id', '{}'),
  ('download_item', 'data/download_item.csv', 'public.download_item', 'id', 'data', null, null, 'id', '{}'),
  ('employee_bank_detail', 'data/employee_bank_detail.csv', 'public.employee_bank_detail', 'id', 'data', null, null, 'id', '{}'),
  ('employee_code_counter', 'data/employee_code_counter.csv', 'public.employee_code_counter', 'campus_id', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', 'campus_id', '{}'),
  ('employee_salary_structure', 'data/employee_salary_structure.csv', 'public.employee_salary_structure', 'id', 'data', null, null, 'id', '{}'),
  ('enquiry_duplicate_dismissed', 'data/enquiry_duplicate_dismissed.csv', 'public.enquiry_duplicate_dismissed', 'enquiry_a, enquiry_b', 'data', null, null, null, '{}'),
  ('enquiry_no_counter', 'data/enquiry_no_counter.csv', 'public.enquiry_no_counter', 'campus_id, session_id', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', null, '{}'),
  ('enrolment', 'data/enrolment.csv', 'public.enrolment', 'id', 'data', null, null, 'id', '{}'),
  ('exam_attempt', 'data/exam_attempt.csv', 'public.exam_attempt', 'id', 'data', null, null, 'id', '{}'),
  ('exam_attendance', 'data/exam_attendance.csv', 'public.exam_attendance', 'id', 'data', null, null, 'id', '{}'),
  ('exam_hall', 'data/exam_hall.csv', 'public.exam_hall', 'id', 'data', null, null, 'id', '{}'),
  ('exam_hall_seat', 'data/exam_hall_seat.csv', 'public.exam_hall_seat', 'id', 'data', null, null, 'id', '{}'),
  ('exam_paper', 'data/exam_paper.csv', 'public.exam_paper', 'id', 'data', null, null, 'id', '{}'),
  ('exam_paper_access', 'data/exam_paper_access.csv', 'public.exam_paper_access', 'id', 'data', null, null, 'id', '{}'),
  ('exam_paper_item', 'data/exam_paper_item.csv', 'public.exam_paper_item', 'id', 'data', null, null, 'id', '{}'),
  ('exam_paper_question', 'data/exam_paper_question.csv', 'public.exam_paper_question', 'id', 'data', null, null, 'id', '{}'),
  ('exam_paper_request', 'data/exam_paper_request.csv', 'public.exam_paper_request', 'id', 'data', null, null, 'id', '{}'),
  ('exam_paper_set_group', 'data/exam_paper_set_group.csv', 'public.exam_paper_set_group', 'id', 'data', null, null, 'id', '{}'),
  ('exam_question', 'data/exam_question.csv', 'public.exam_question', 'id', 'data', null, null, 'id', '{}'),
  ('exam_registration', 'data/exam_registration.csv', 'public.exam_registration', 'id', 'data', null, null, 'id', '{}'),
  ('exam_registration_subject', 'data/exam_registration_subject.csv', 'public.exam_registration_subject', 'id', 'data', null, null, 'id', '{}'),
  ('exam_result_release', 'data/exam_result_release.csv', 'public.exam_result_release', 'id', 'data', null, null, 'id', '{}'),
  ('exam_seat_allocation', 'data/exam_seat_allocation.csv', 'public.exam_seat_allocation', 'id', 'data', null, null, 'id', '{}'),
  ('exam_settings', 'data/exam_settings.csv', 'public.exam_settings', 'id', 'data', null, null, 'id', '{}'),
  ('exam_subject', 'data/exam_subject.csv', 'public.exam_subject', 'id', 'data', null, null, 'id', '{}'),
  ('exam_subject_component', 'data/exam_subject_component.csv', 'public.exam_subject_component', 'id', 'data', null, null, 'id', '{}'),
  ('exam_term', 'data/exam_term.csv', 'public.exam_term', 'id', 'data', null, null, 'id', '{}'),
  ('expense_budget', 'data/expense_budget.csv', 'public.expense_budget', 'id', 'data', null, null, 'id', '{}'),
  ('expense_head', 'data/expense_head.csv', 'public.expense_head', 'id', 'data', null, null, 'id', '{}'),
  ('expense_head_campus', 'data/expense_head_campus.csv', 'public.expense_head_campus', 'head_id, campus_id', 'data', null, 'exists (select 1 from public.expense_head p0 where p0.id = t.head_id and p0.tenant_id = $1)', null, '{}'),
  ('expense_voucher', 'data/expense_voucher.csv', 'public.expense_voucher', 'id', 'data', null, null, 'id', '{}'),
  ('expense_voucher_approval', 'data/expense_voucher_approval.csv', 'public.expense_voucher_approval', 'id', 'data', null, null, 'id', '{}'),
  ('external_result', 'data/external_result.csv', 'public.external_result', 'id', 'data', null, null, 'id', '{}'),
  ('family_group', 'data/family_group.csv', 'public.family_group', 'id', 'data', null, null, 'id', '{}'),
  ('fee_bad_debt', 'data/fee_bad_debt.csv', 'public.fee_bad_debt', 'id', 'data', null, null, 'id', '{}'),
  ('fee_challan', 'data/fee_challan.csv', 'public.fee_challan', 'id', 'data', null, null, 'id', '{}'),
  ('fee_challan_batch', 'data/fee_challan_batch.csv', 'public.fee_challan_batch', 'id', 'data', null, null, 'id', '{}'),
  ('fee_challan_ledger_link', 'data/fee_challan_ledger_link.csv', 'public.fee_challan_ledger_link', 'ledger_id, challan_id', 'data', null, null, null, '{}'),
  ('fee_challan_line', 'data/fee_challan_line.csv', 'public.fee_challan_line', 'id', 'data', null, 'exists (select 1 from public.fee_challan p0 where p0.id = t.challan_id and p0.tenant_id = $1)', 'id', '{}'),
  ('fee_commitment', 'data/fee_commitment.csv', 'public.fee_commitment', 'id', 'data', null, null, 'id', '{}'),
  ('fee_follow_up_task', 'data/fee_follow_up_task.csv', 'public.fee_follow_up_task', 'id', 'data', null, null, 'id', '{}'),
  ('fee_head', 'data/fee_head.csv', 'public.fee_head', 'id', 'data', null, null, 'id', '{}'),
  ('fee_head_priority', 'data/fee_head_priority.csv', 'public.fee_head_priority', 'tenant_id, fee_head_id', 'data', null, null, null, '{}'),
  ('fee_increase_approval', 'data/fee_increase_approval.csv', 'public.fee_increase_approval', 'id', 'data', null, 'exists (select 1 from public.fee_structure p0 where p0.id = t.structure_id and p0.tenant_id = $1)', 'id', '{}'),
  ('fee_installment', 'data/fee_installment.csv', 'public.fee_installment', 'id', 'data', null, null, 'id', '{}'),
  ('fee_ledger', 'data/fee_ledger.csv', 'public.fee_ledger', 'id', 'data', null, null, 'id', '{}'),
  ('fee_payment', 'data/fee_payment.csv', 'public.fee_payment', 'id', 'data', null, null, 'id', '{}'),
  ('fee_payment_allocation', 'data/fee_payment_allocation.csv', 'public.fee_payment_allocation', 'id', 'data', null, 'exists (select 1 from public.fee_payment p0 where p0.id = t.payment_id and p0.tenant_id = $1)', 'id', '{}'),
  ('fee_plan', 'data/fee_plan.csv', 'public.fee_plan', 'id', 'data', null, null, 'id', '{}'),
  ('fee_plan_line', 'data/fee_plan_line.csv', 'public.fee_plan_line', 'id', 'data', null, 'exists (select 1 from public.fee_plan p0 where p0.id = t.plan_id and p0.tenant_id = $1)', 'id', '{}'),
  ('fee_policy', 'data/fee_policy.csv', 'public.fee_policy', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('fee_receipt', 'data/fee_receipt.csv', 'public.fee_receipt', 'id', 'data', null, null, 'id', '{}'),
  ('fee_receipt_counter', 'data/fee_receipt_counter.csv', 'public.fee_receipt_counter', 'tenant_id, campus_id, session_id', 'data', null, null, null, '{}'),
  ('fee_receipt_print_log', 'data/fee_receipt_print_log.csv', 'public.fee_receipt_print_log', 'id', 'data', null, 'exists (select 1 from public.fee_receipt p0 where p0.id = t.receipt_id and p0.tenant_id = $1)', 'id', '{}'),
  ('fee_reminder_log', 'data/fee_reminder_log.csv', 'public.fee_reminder_log', 'id', 'data', null, null, 'id', '{}'),
  ('fee_reminder_rule', 'data/fee_reminder_rule.csv', 'public.fee_reminder_rule', 'id', 'data', null, null, 'id', '{}'),
  ('fee_settlement', 'data/fee_settlement.csv', 'public.fee_settlement', 'id', 'data', null, null, 'id', '{}'),
  ('fee_settlement_approval', 'data/fee_settlement_approval.csv', 'public.fee_settlement_approval', 'id', 'data', null, null, 'id', '{}'),
  ('fee_settlement_policy', 'data/fee_settlement_policy.csv', 'public.fee_settlement_policy', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('fee_structure', 'data/fee_structure.csv', 'public.fee_structure', 'id', 'data', null, null, 'id', '{}'),
  ('fee_structure_line', 'data/fee_structure_line.csv', 'public.fee_structure_line', 'id', 'data', null, 'exists (select 1 from public.fee_structure p0 where p0.id = t.structure_id and p0.tenant_id = $1)', 'id', '{}'),
  ('front_desk_entry', 'data/front_desk_entry.csv', 'public.front_desk_entry', 'id', 'data', null, null, 'id', '{}'),
  ('gateway_commission', 'data/gateway_commission.csv', 'public.gateway_commission', 'id', 'data', null, null, 'id', '{}'),
  ('gateway_settlement_import', 'data/gateway_settlement_import.csv', 'public.gateway_settlement_import', 'id', 'data', null, null, 'id', '{}'),
  ('gateway_settlement_line', 'data/gateway_settlement_line.csv', 'public.gateway_settlement_line', 'id', 'data', null, null, 'id', '{}'),
  ('gateway_settlement_policy', 'data/gateway_settlement_policy.csv', 'public.gateway_settlement_policy', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('gl_account', 'data/gl_account.csv', 'public.gl_account', 'id', 'data', null, null, 'id', '{}'),
  ('gl_budget', 'data/gl_budget.csv', 'public.gl_budget', 'id', 'data', null, null, 'id', '{}'),
  ('gl_cost_center', 'data/gl_cost_center.csv', 'public.gl_cost_center', 'id', 'data', null, null, 'id', '{}'),
  ('gl_recurring_journal', 'data/gl_recurring_journal.csv', 'public.gl_recurring_journal', 'id', 'data', null, null, 'id', '{}'),
  ('gl_recurring_journal_line', 'data/gl_recurring_journal_line.csv', 'public.gl_recurring_journal_line', 'id', 'data', null, null, 'id', '{}'),
  ('gl_recurring_journal_run', 'data/gl_recurring_journal_run.csv', 'public.gl_recurring_journal_run', 'template_id, run_date', 'data', null, null, null, '{}'),
  ('gl_setting', 'data/gl_setting.csv', 'public.gl_setting', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('goods_receipt', 'data/goods_receipt.csv', 'public.goods_receipt', 'id', 'data', null, null, 'id', '{}'),
  ('goods_receipt_line', 'data/goods_receipt_line.csv', 'public.goods_receipt_line', 'id', 'data', null, null, 'id', '{}'),
  ('gr_ledger', 'data/gr_ledger.csv', 'public.gr_ledger', 'campus_id, gr_number', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', null, '{}'),
  ('gr_sequence', 'data/gr_sequence.csv', 'public.gr_sequence', 'campus_id', 'data', null, null, 'campus_id', '{}'),
  ('grading_band', 'data/grading_band.csv', 'public.grading_band', 'id', 'data', null, null, 'id', '{}'),
  ('grading_scheme', 'data/grading_scheme.csv', 'public.grading_scheme', 'id', 'data', null, null, 'id', '{}'),
  ('guardian', 'data/guardian.csv', 'public.guardian', 'id', 'data', null, null, 'id', '{}'),
  ('halqa', 'data/halqa.csv', 'public.halqa', 'id', 'data', null, null, 'id', '{}'),
  ('halqa_member', 'data/halqa_member.csv', 'public.halqa_member', 'halqa_id, student_id', 'data', null, null, null, '{}'),
  ('hifz_lesson', 'data/hifz_lesson.csv', 'public.hifz_lesson', 'id', 'data', null, null, 'id', '{}'),
  ('holiday_calendar', 'data/holiday_calendar.csv', 'public.holiday_calendar', 'id', 'data', null, null, 'id', '{}'),
  ('homework', 'data/homework.csv', 'public.homework', 'id', 'data', null, null, 'id', '{}'),
  ('homework_attachment', 'data/homework_attachment.csv', 'public.homework_attachment', 'id', 'data', null, null, 'id', '{}'),
  ('homework_feedback_history', 'data/homework_feedback_history.csv', 'public.homework_feedback_history', 'id', 'data', null, null, 'id', '{}'),
  ('homework_load_policy', 'data/homework_load_policy.csv', 'public.homework_load_policy', 'id', 'data', null, null, 'id', '{}'),
  ('homework_notification_policy', 'data/homework_notification_policy.csv', 'public.homework_notification_policy', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('homework_submission', 'data/homework_submission.csv', 'public.homework_submission', 'id', 'data', null, null, 'id', '{}'),
  ('homework_submission_file', 'data/homework_submission_file.csv', 'public.homework_submission_file', 'id', 'data', null, null, 'id', '{}'),
  ('homework_submission_version', 'data/homework_submission_version.csv', 'public.homework_submission_version', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_allocation', 'data/hostel_allocation.csv', 'public.hostel_allocation', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_bed', 'data/hostel_bed.csv', 'public.hostel_bed', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_block', 'data/hostel_block.csv', 'public.hostel_block', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_gate_pass', 'data/hostel_gate_pass.csv', 'public.hostel_gate_pass', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_gate_pass_counter', 'data/hostel_gate_pass_counter.csv', 'public.hostel_gate_pass_counter', 'tenant_id, campus_id, year', 'data', null, null, null, '{}'),
  ('hostel_mess_menu', 'data/hostel_mess_menu.csv', 'public.hostel_mess_menu', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_mess_off', 'data/hostel_mess_off.csv', 'public.hostel_mess_off', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_roll_call', 'data/hostel_roll_call.csv', 'public.hostel_roll_call', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_room', 'data/hostel_room.csv', 'public.hostel_room', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_security_deposit', 'data/hostel_security_deposit.csv', 'public.hostel_security_deposit', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_tariff', 'data/hostel_tariff.csv', 'public.hostel_tariff', 'id', 'data', null, null, 'id', '{}'),
  ('hostel_visitor_log', 'data/hostel_visitor_log.csv', 'public.hostel_visitor_log', 'id', 'data', null, null, 'id', '{}'),
  ('house', 'data/house.csv', 'public.house', 'id', 'data', null, null, 'id', '{}'),
  ('house_point', 'data/house_point.csv', 'public.house_point', 'id', 'data', null, null, 'id', '{}'),
  ('house_setting', 'data/house_setting.csv', 'public.house_setting', 'campus_id', 'data', null, null, 'campus_id', '{}'),
  ('interview_score', 'data/interview_score.csv', 'public.interview_score', 'id', 'data', null, null, 'id', '{}'),
  ('inv_item', 'data/inv_item.csv', 'public.inv_item', 'id', 'data', null, null, 'id', '{}'),
  ('inv_receipt_counter', 'data/inv_receipt_counter.csv', 'public.inv_receipt_counter', 'tenant_id, campus_id, financial_year', 'data', null, null, null, '{}'),
  ('inv_sale', 'data/inv_sale.csv', 'public.inv_sale', 'id', 'data', null, null, 'id', '{}'),
  ('inv_sale_challan_link', 'data/inv_sale_challan_link.csv', 'public.inv_sale_challan_link', 'sale_id', 'data', null, 'exists (select 1 from public.inv_sale p0 where p0.id = t.sale_id and p0.tenant_id = $1)', 'sale_id', '{}'),
  ('inv_sale_line', 'data/inv_sale_line.csv', 'public.inv_sale_line', 'id', 'data', null, null, 'id', '{}'),
  ('inv_setting', 'data/inv_setting.csv', 'public.inv_setting', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('inv_stock_lock', 'data/inv_stock_lock.csv', 'public.inv_stock_lock', 'store_id, item_id', 'data', null, 'exists (select 1 from public.inv_store p0 where p0.id = t.store_id and p0.tenant_id = $1)', null, '{}'),
  ('inv_stock_movement', 'data/inv_stock_movement.csv', 'public.inv_stock_movement', 'id', 'data', null, null, 'id', '{}'),
  ('inv_store', 'data/inv_store.csv', 'public.inv_store', 'id', 'data', null, null, 'id', '{}'),
  ('inv_student_entitlement', 'data/inv_student_entitlement.csv', 'public.inv_student_entitlement', 'id', 'data', null, null, 'id', '{}'),
  ('invigilation_constraint', 'data/invigilation_constraint.csv', 'public.invigilation_constraint', 'id', 'data', null, null, 'id', '{}'),
  ('invigilation_duty', 'data/invigilation_duty.csv', 'public.invigilation_duty', 'id', 'data', null, null, 'id', '{}'),
  ('invigilation_substitution_task', 'data/invigilation_substitution_task.csv', 'public.invigilation_substitution_task', 'id', 'data', null, null, 'id', '{}'),
  ('job_application', 'data/job_application.csv', 'public.job_application', 'id', 'data', null, null, 'id', '{}'),
  ('job_application_event', 'data/job_application_event.csv', 'public.job_application_event', 'id', 'data', null, null, 'id', '{}'),
  ('job_opening', 'data/job_opening.csv', 'public.job_opening', 'id', 'data', null, null, 'id', '{}'),
  ('journal_counter', 'data/journal_counter.csv', 'public.journal_counter', 'tenant_id, year', 'data', null, null, null, '{}'),
  ('journal_entry', 'data/journal_entry.csv', 'public.journal_entry', 'id', 'data', null, null, 'id', '{}'),
  ('journal_line', 'data/journal_line.csv', 'public.journal_line', 'id', 'data', null, null, 'id', '{}'),
  ('late_fee_rule', 'data/late_fee_rule.csv', 'public.late_fee_rule', 'id', 'data', null, null, 'id', '{}'),
  ('leave_application', 'data/leave_application.csv', 'public.leave_application', 'id', 'data', null, null, 'id', '{}'),
  ('leave_approval_chain', 'data/leave_approval_chain.csv', 'public.leave_approval_chain', 'id', 'data', null, null, 'id', '{}'),
  ('leave_approval_step', 'data/leave_approval_step.csv', 'public.leave_approval_step', 'id', 'data', null, 'exists (select 1 from public.leave_application p0 where p0.id = t.application_id and p0.tenant_id = $1)', 'id', '{}'),
  ('leave_ledger', 'data/leave_ledger.csv', 'public.leave_ledger', 'id', 'data', null, null, 'id', '{}'),
  ('leave_type', 'data/leave_type.csv', 'public.leave_type', 'id', 'data', null, null, 'id', '{}'),
  ('lesson_plan', 'data/lesson_plan.csv', 'public.lesson_plan', 'id', 'data', null, null, 'id', '{}'),
  ('lesson_plan_topic', 'data/lesson_plan_topic.csv', 'public.lesson_plan_topic', 'lesson_plan_id, syllabus_topic_id', 'data', null, null, null, '{}'),
  ('library_borrower_policy', 'data/library_borrower_policy.csv', 'public.library_borrower_policy', 'id', 'data', null, null, 'id', '{}'),
  ('library_copy', 'data/library_copy.csv', 'public.library_copy', 'id', 'data', null, null, 'id', '{}'),
  ('library_fine', 'data/library_fine.csv', 'public.library_fine', 'id', 'data', null, null, 'id', '{}'),
  ('library_loan', 'data/library_loan.csv', 'public.library_loan', 'id', 'data', null, null, 'id', '{}'),
  ('library_reservation', 'data/library_reservation.csv', 'public.library_reservation', 'id', 'data', null, null, 'id', '{}'),
  ('library_title', 'data/library_title.csv', 'public.library_title', 'id', 'data', null, null, 'id', '{}'),
  ('library_write_off', 'data/library_write_off.csv', 'public.library_write_off', 'id', 'data', null, null, 'id', '{}'),
  ('live_class', 'data/live_class.csv', 'public.live_class', 'id', 'data', null, null, 'id', '{}'),
  ('live_class_attendance', 'data/live_class_attendance.csv', 'public.live_class_attendance', 'live_class_id, student_id', 'data', null, null, null, '{}'),
  ('mark_entry', 'data/mark_entry.csv', 'public.mark_entry', 'id', 'data', null, null, 'id', '{}'),
  ('mark_entry_audit', 'data/mark_entry_audit.csv', 'public.mark_entry_audit', 'id', 'data', null, null, 'id', '{}'),
  ('mark_entry_batch', 'data/mark_entry_batch.csv', 'public.mark_entry_batch', 'id', 'data', null, null, 'id', '{}'),
  ('mark_lock', 'data/mark_lock.csv', 'public.mark_lock', 'id', 'data', null, null, 'id', '{}'),
  ('mark_moderation', 'data/mark_moderation.csv', 'public.mark_moderation', 'id', 'data', null, null, 'id', '{}'),
  ('mark_moderation_entry', 'data/mark_moderation_entry.csv', 'public.mark_moderation_entry', 'id', 'data', null, null, 'id', '{}'),
  ('mark_unlock_request', 'data/mark_unlock_request.csv', 'public.mark_unlock_request', 'id', 'data', null, null, 'id', '{}'),
  ('message', 'data/message.csv', 'public.message', 'id', 'data', null, null, 'id', '{}'),
  ('message_attempt', 'data/message_attempt.csv', 'public.message_attempt', 'id', 'data', null, 'exists (select 1 from public.message p0 where p0.id = t.message_id and p0.tenant_id = $1)', 'id', '{}'),
  ('message_batch', 'data/message_batch.csv', 'public.message_batch', 'id', 'data', null, null, 'id', '{}'),
  ('message_campaign', 'data/message_campaign.csv', 'public.message_campaign', 'id', 'data', null, null, 'id', '{}'),
  ('message_cost_ledger', 'data/message_cost_ledger.csv', 'public.message_cost_ledger', 'id', 'data', null, null, 'id', '{}'),
  ('message_segment', 'data/message_segment.csv', 'public.message_segment', 'id', 'data', null, null, 'id', '{}'),
  ('message_template', 'data/message_template.csv', 'public.message_template', 'id', 'data', null, null, 'id', '{}'),
  ('message_template_version', 'data/message_template_version.csv', 'public.message_template_version', 'id', 'data', null, 'exists (select 1 from public.message_template p0 where p0.id = t.template_id and p0.tenant_id = $1)', 'id', '{}'),
  ('no_dues_clearance', 'data/no_dues_clearance.csv', 'public.no_dues_clearance', 'id', 'data', null, null, 'id', '{}'),
  ('no_dues_item', 'data/no_dues_item.csv', 'public.no_dues_item', 'id', 'data', null, null, 'id', '{}'),
  ('no_dues_policy', 'data/no_dues_policy.csv', 'public.no_dues_policy', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('ocr_mark_job', 'data/ocr_mark_job.csv', 'public.ocr_mark_job', 'id', 'data', null, null, 'id', '{}'),
  ('ocr_mark_suggestion', 'data/ocr_mark_suggestion.csv', 'public.ocr_mark_suggestion', 'id', 'data', null, null, 'id', '{}'),
  ('ocr_review_action', 'data/ocr_review_action.csv', 'public.ocr_review_action', 'id', 'data', null, null, 'id', '{}'),
  ('office_contact', 'data/office_contact.csv', 'public.office_contact', 'id', 'data', null, null, 'id', '{}'),
  ('onboarding_progress', 'data/onboarding_progress.csv', 'public.onboarding_progress', 'tenant_id, step_key', 'data', null, null, null, '{}'),
  ('paper_generation_job', 'data/paper_generation_job.csv', 'public.paper_generation_job', 'id', 'data', null, null, 'id', '{}'),
  ('paper_publish_override', 'data/paper_publish_override.csv', 'public.paper_publish_override', 'id', 'data', null, null, 'id', '{}'),
  ('pay_scale', 'data/pay_scale.csv', 'public.pay_scale', 'id', 'data', null, null, 'id', '{}'),
  ('payment_intent', 'data/payment_intent.csv', 'public.payment_intent', 'id', 'data', null, null, 'id', '{}'),
  ('payroll_adjustment', 'data/payroll_adjustment.csv', 'public.payroll_adjustment', 'id', 'data', null, 'exists (select 1 from public.payroll_run_line p0 where p0.id = t.line_id and exists (select 1 from public.payroll_run p1 where p1.id = p0.payroll_run_id and p1.tenant_id = $1))', 'id', '{}'),
  ('payroll_arrear', 'data/payroll_arrear.csv', 'public.payroll_arrear', 'id', 'data', null, null, 'id', '{}'),
  ('payroll_config', 'data/payroll_config.csv', 'public.payroll_config', 'campus_id', 'data', null, null, 'campus_id', '{}'),
  ('payroll_run', 'data/payroll_run.csv', 'public.payroll_run', 'id', 'data', null, null, 'id', '{}'),
  ('payroll_run_line', 'data/payroll_run_line.csv', 'public.payroll_run_line', 'id', 'data', null, 'exists (select 1 from public.payroll_run p0 where p0.id = t.payroll_run_id and p0.tenant_id = $1)', 'id', '{}'),
  ('payroll_run_line_component', 'data/payroll_run_line_component.csv', 'public.payroll_run_line_component', 'id', 'data', null, 'exists (select 1 from public.payroll_run_line p0 where p0.id = t.line_id and exists (select 1 from public.payroll_run p1 where p1.id = p0.payroll_run_id and p1.tenant_id = $1))', 'id', '{}'),
  ('payslip', 'data/payslip.csv', 'public.payslip', 'id', 'data', null, null, 'id', '{}'),
  ('petty_cash_account', 'data/petty_cash_account.csv', 'public.petty_cash_account', 'id', 'data', null, null, 'id', '{}'),
  ('petty_cash_reconciliation', 'data/petty_cash_reconciliation.csv', 'public.petty_cash_reconciliation', 'id', 'data', null, null, 'id', '{}'),
  ('petty_cash_txn', 'data/petty_cash_txn.csv', 'public.petty_cash_txn', 'id', 'data', null, null, 'id', '{}'),
  ('phi_access_log', 'data/phi_access_log.csv', 'public.phi_access_log', 'id', 'data', null, 'exists (select 1 from public.student p0 where p0.id = t.student_id and p0.tenant_id = $1)', 'id', '{}'),
  ('procurement_vendor', 'data/procurement_vendor.csv', 'public.procurement_vendor', 'id', 'data', null, null, 'id', '{}'),
  ('promotion_decision', 'data/promotion_decision.csv', 'public.promotion_decision', 'id', 'data', null, null, 'id', '{}'),
  ('promotion_rule', 'data/promotion_rule.csv', 'public.promotion_rule', 'id', 'data', null, null, 'id', '{}'),
  ('ptm_booking', 'data/ptm_booking.csv', 'public.ptm_booking', 'id', 'data', null, null, 'id', '{}'),
  ('ptm_event', 'data/ptm_event.csv', 'public.ptm_event', 'id', 'data', null, null, 'id', '{}'),
  ('ptm_slot', 'data/ptm_slot.csv', 'public.ptm_slot', 'id', 'data', null, null, 'id', '{}'),
  ('ptm_waitlist', 'data/ptm_waitlist.csv', 'public.ptm_waitlist', 'id', 'data', null, null, 'id', '{}'),
  ('purchase_approval', 'data/purchase_approval.csv', 'public.purchase_approval', 'id', 'data', null, null, 'id', '{}'),
  ('purchase_counter', 'data/purchase_counter.csv', 'public.purchase_counter', 'tenant_id, campus_id, kind, financial_year', 'data', null, null, null, '{}'),
  ('purchase_order', 'data/purchase_order.csv', 'public.purchase_order', 'id', 'data', null, null, 'id', '{}'),
  ('purchase_order_line', 'data/purchase_order_line.csv', 'public.purchase_order_line', 'id', 'data', null, null, 'id', '{}'),
  ('purchase_requisition', 'data/purchase_requisition.csv', 'public.purchase_requisition', 'id', 'data', null, null, 'id', '{}'),
  ('purchase_requisition_line', 'data/purchase_requisition_line.csv', 'public.purchase_requisition_line', 'id', 'data', null, null, 'id', '{}'),
  ('purchase_threshold', 'data/purchase_threshold.csv', 'public.purchase_threshold', 'id', 'data', null, null, 'id', '{}'),
  ('purge_hold', 'data/purge_hold.csv', 'public.purge_hold', 'id', 'data', null, null, 'id', '{}'),
  ('question_bank_item', 'data/question_bank_item.csv', 'public.question_bank_item', 'id', 'data', null, null, 'id', '{}'),
  ('question_response_mark', 'data/question_response_mark.csv', 'public.question_response_mark', 'id', 'data', null, null, 'id', '{}'),
  ('question_usage', 'data/question_usage.csv', 'public.question_usage', 'id', 'data', null, null, 'id', '{}'),
  ('quiz', 'data/quiz.csv', 'public.quiz', 'id', 'data', null, null, 'id', '{}'),
  ('quiz_attempt', 'data/quiz_attempt.csv', 'public.quiz_attempt', 'id', 'data', null, null, 'id', '{}'),
  ('quiz_question', 'data/quiz_question.csv', 'public.quiz_question', 'id', 'data', null, null, 'id', '{}'),
  ('remark_library', 'data/remark_library.csv', 'public.remark_library', 'id', 'data', null, null, 'id', '{}'),
  ('remark_moderation_log', 'data/remark_moderation_log.csv', 'public.remark_moderation_log', 'id', 'data', null, null, 'id', '{}'),
  ('report_audit', 'data/report_audit.csv', 'public.report_audit', 'id', 'data', null, null, 'id', '{}'),
  ('report_card', 'data/report_card.csv', 'public.report_card', 'id', 'data', null, null, 'id', '{}'),
  ('report_subscription', 'data/report_subscription.csv', 'public.report_subscription', 'id', 'data', null, null, 'id', '{}'),
  ('resit_eligibility', 'data/resit_eligibility.csv', 'public.resit_eligibility', 'id', 'data', null, null, 'id', '{}'),
  ('result_position', 'data/result_position.csv', 'public.result_position', 'id', 'data', null, null, 'id', '{}'),
  ('result_recheck', 'data/result_recheck.csv', 'public.result_recheck', 'id', 'data', null, null, 'id', '{}'),
  ('result_withhold', 'data/result_withhold.csv', 'public.result_withhold', 'id', 'data', null, null, 'id', '{}'),
  ('retention_hold', 'data/retention_hold.csv', 'public.retention_hold', 'id', 'data', null, null, 'id', '{}'),
  ('retention_policy', 'data/retention_policy.csv', 'public.retention_policy', 'id', 'data', null, null, 'id', '{}'),
  ('retention_purge_item', 'data/retention_purge_item.csv', 'public.retention_purge_item', 'id', 'data', null, 'exists (select 1 from public.retention_purge_run p0 where p0.id = t.run_id and p0.tenant_id = $1)', 'id', '{}'),
  ('retention_purge_run', 'data/retention_purge_run.csv', 'public.retention_purge_run', 'id', 'data', null, null, 'id', '{}'),
  ('retention_setting', 'data/retention_setting.csv', 'public.retention_setting', 'id', 'data', null, null, 'id', '{}'),
  ('role', 'data/role.csv', 'public.role', 'id', 'data', null, null, 'id', '{}'),
  ('role_change_log', 'data/role_change_log.csv', 'public.role_change_log', 'id', 'data', null, null, 'id', '{}'),
  ('role_permission', 'data/role_permission.csv', 'public.role_permission', 'role_id, permission_code', 'data', null, 'exists (select 1 from public.role p0 where p0.id = t.role_id and p0.tenant_id = $1)', null, '{}'),
  ('roll_number_change_log', 'data/roll_number_change_log.csv', 'public.roll_number_change_log', 'id', 'data', null, 'exists (select 1 from public.enrolment p0 where p0.id = t.enrolment_id and p0.tenant_id = $1)', 'id', '{}'),
  ('room', 'data/room.csv', 'public.room', 'id', 'data', null, null, 'id', '{}'),
  ('salary_component', 'data/salary_component.csv', 'public.salary_component', 'id', 'data', null, null, 'id', '{}'),
  ('saved_report', 'data/saved_report.csv', 'public.saved_report', 'id', 'data', null, null, 'id', '{}'),
  ('section_class_teacher', 'data/section_class_teacher.csv', 'public.section_class_teacher', 'id', 'data', null, null, 'id', '{}'),
  ('section_membership_history', 'data/section_membership_history.csv', 'public.section_membership_history', 'id', 'data', null, 'exists (select 1 from public.enrolment p0 where p0.id = t.enrolment_id and p0.tenant_id = $1)', 'id', '{}'),
  ('section_subject_teacher', 'data/section_subject_teacher.csv', 'public.section_subject_teacher', 'id', 'data', null, null, 'id', '{}'),
  ('security_deposit', 'data/security_deposit.csv', 'public.security_deposit', 'id', 'data', null, null, 'id', '{}'),
  ('session_rollover_decision', 'data/session_rollover_decision.csv', 'public.session_rollover_decision', 'id', 'data', null, 'exists (select 1 from public.session_rollover_run p0 where p0.id = t.run_id and p0.tenant_id = $1)', 'id', '{}'),
  ('session_rollover_run', 'data/session_rollover_run.csv', 'public.session_rollover_run', 'id', 'data', null, null, 'id', '{}'),
  ('sibling_discount_scheme_rank', 'data/sibling_discount_scheme_rank.csv', 'public.sibling_discount_scheme_rank', 'tenant_id, sibling_rank', 'data', null, null, null, '{}'),
  ('sibling_group', 'data/sibling_group.csv', 'public.sibling_group', 'id', 'data', null, null, 'id', '{}'),
  ('signing_identity', 'data/signing_identity.csv', 'public.signing_identity', 'id', 'data', null, null, 'id', '{}'),
  ('sponsorship', 'data/sponsorship.csv', 'public.sponsorship', 'id', 'data', null, null, 'id', '{}'),
  ('sponsorship_payment', 'data/sponsorship_payment.csv', 'public.sponsorship_payment', 'sponsorship_id, month', 'data', null, null, null, '{}'),
  ('staff', 'data/staff.csv', 'public.staff', 'id', 'data', null, null, 'id', '{}'),
  ('staff_attendance', 'data/staff_attendance.csv', 'public.staff_attendance', 'id', 'data', null, null, 'id', '{}'),
  ('staff_bank_account', 'data/staff_bank_account.csv', 'public.staff_bank_account', 'staff_id', 'data', null, null, 'staff_id', '{}'),
  ('staff_biometric_punch', 'data/staff_biometric_punch.csv', 'public.staff_biometric_punch', 'id', 'data', null, null, 'id', '{}'),
  ('staff_campus', 'data/staff_campus.csv', 'public.staff_campus', 'staff_id, campus_id', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', null, '{}'),
  ('staff_certificate', 'data/staff_certificate.csv', 'public.staff_certificate', 'id', 'data', null, null, 'id', '{}'),
  ('staff_certificate_counter', 'data/staff_certificate_counter.csv', 'public.staff_certificate_counter', 'tenant_id, cert_type, year', 'data', null, null, null, '{}'),
  ('staff_certificate_override', 'data/staff_certificate_override.csv', 'public.staff_certificate_override', 'id', 'data', null, null, 'id', '{}'),
  ('staff_certificate_template', 'data/staff_certificate_template.csv', 'public.staff_certificate_template', 'id', 'data', null, null, 'id', '{}'),
  ('staff_clearance_item', 'data/staff_clearance_item.csv', 'public.staff_clearance_item', 'id', 'data', null, null, 'id', '{}'),
  ('staff_contract', 'data/staff_contract.csv', 'public.staff_contract', 'id', 'data', null, null, 'id', '{}'),
  ('staff_contract_pay', 'data/staff_contract_pay.csv', 'public.staff_contract_pay', 'contract_id', 'data', null, 'exists (select 1 from public.staff_contract p0 where p0.id = t.contract_id and p0.tenant_id = $1)', 'contract_id', '{}'),
  ('staff_department', 'data/staff_department.csv', 'public.staff_department', 'staff_id, department_id', 'data', null, null, null, '{}'),
  ('staff_designation_history', 'data/staff_designation_history.csv', 'public.staff_designation_history', 'id', 'data', null, null, 'id', '{}'),
  ('staff_device_map', 'data/staff_device_map.csv', 'public.staff_device_map', 'staff_id, device_id', 'data', null, null, null, '{}'),
  ('staff_disciplinary', 'data/staff_disciplinary.csv', 'public.staff_disciplinary', 'id', 'data', null, null, 'id', '{}'),
  ('staff_document', 'data/staff_document.csv', 'public.staff_document', 'id', 'data', null, null, 'id', '{}'),
  ('staff_exit', 'data/staff_exit.csv', 'public.staff_exit', 'id', 'data', null, null, 'id', '{}'),
  ('staff_grievance', 'data/staff_grievance.csv', 'public.staff_grievance', 'id', 'data', null, null, 'id', '{}'),
  ('staff_loan', 'data/staff_loan.csv', 'public.staff_loan', 'id', 'data', null, null, 'id', '{}'),
  ('staff_loan_recovery', 'data/staff_loan_recovery.csv', 'public.staff_loan_recovery', 'id', 'data', null, 'exists (select 1 from public.staff_loan p0 where p0.id = t.loan_id and p0.tenant_id = $1)', 'id', '{}'),
  ('staff_private_contact', 'data/staff_private_contact.csv', 'public.staff_private_contact', 'staff_id', 'data', null, 'exists (select 1 from public.staff p0 where p0.id = t.staff_id and p0.tenant_id = $1)', 'staff_id', '{}'),
  ('staff_qualification', 'data/staff_qualification.csv', 'public.staff_qualification', 'id', 'data', null, null, 'id', '{}'),
  ('staff_settlement', 'data/staff_settlement.csv', 'public.staff_settlement', 'id', 'data', null, null, 'id', '{}'),
  ('staff_settlement_line', 'data/staff_settlement_line.csv', 'public.staff_settlement_line', 'id', 'data', null, null, 'id', '{}'),
  ('staff_suspension', 'data/staff_suspension.csv', 'public.staff_suspension', 'id', 'data', null, null, 'id', '{}'),
  ('staff_teachable_subject', 'data/staff_teachable_subject.csv', 'public.staff_teachable_subject', 'id', 'data', null, null, 'id', '{}'),
  ('stream', 'data/stream.csv', 'public.stream', 'id', 'data', null, null, 'id', '{}'),
  ('student', 'data/student.csv', 'public.student', 'id', 'data', null, null, 'id', '{}'),
  ('student_elective_choice', 'data/student_elective_choice.csv', 'public.student_elective_choice', 'id', 'data', null, null, 'id', '{}'),
  ('student_guardian', 'data/student_guardian.csv', 'public.student_guardian', 'student_id, guardian_id', 'data', null, null, null, '{}'),
  ('student_house_history', 'data/student_house_history.csv', 'public.student_house_history', 'id', 'data', null, null, 'id', '{}'),
  ('student_incident', 'data/student_incident.csv', 'public.student_incident', 'id', 'data', null, null, 'id', '{}'),
  ('student_leave_application', 'data/student_leave_application.csv', 'public.student_leave_application', 'id', 'data', null, null, 'id', '{}'),
  ('student_leave_attachment', 'data/student_leave_attachment.csv', 'public.student_leave_attachment', 'id', 'data', null, null, 'id', '{}'),
  ('student_lookup', 'data/student_lookup.csv', 'public.student_lookup', 'id', 'data', null, null, 'id', '{}'),
  ('student_medical', 'data/student_medical.csv', 'public.student_medical', 'student_id', 'data', null, null, 'student_id', '{}'),
  ('student_portal_account', 'data/student_portal_account.csv', 'public.student_portal_account', 'id', 'data', null, null, 'id', '{initial_password}'),
  ('student_remark', 'data/student_remark.csv', 'public.student_remark', 'id', 'data', null, null, 'id', '{}'),
  ('student_remark_version', 'data/student_remark_version.csv', 'public.student_remark_version', 'id', 'data', null, null, 'id', '{}'),
  ('student_status_history', 'data/student_status_history.csv', 'public.student_status_history', 'id', 'data', null, 'exists (select 1 from public.student p0 where p0.id = t.student_id and p0.tenant_id = $1)', 'id', '{}'),
  ('student_transport', 'data/student_transport.csv', 'public.student_transport', 'id', 'data', null, null, 'id', '{}'),
  ('student_vaccination', 'data/student_vaccination.csv', 'public.student_vaccination', 'id', 'data', null, null, 'id', '{}'),
  ('subject', 'data/subject.csv', 'public.subject', 'id', 'data', null, null, 'id', '{}'),
  ('subject_board_code', 'data/subject_board_code.csv', 'public.subject_board_code', 'subject_id, board', 'data', null, 'exists (select 1 from public.subject p0 where p0.id = t.subject_id and p0.tenant_id = $1)', null, '{}'),
  ('subject_result', 'data/subject_result.csv', 'public.subject_result', 'id', 'data', null, null, 'id', '{}'),
  ('support_ticket', 'data/support_ticket.csv', 'public.support_ticket', 'id', 'data', null, null, 'id', '{}'),
  ('syllabus_coverage', 'data/syllabus_coverage.csv', 'public.syllabus_coverage', 'id', 'data', null, null, 'id', '{}'),
  ('syllabus_coverage_history', 'data/syllabus_coverage_history.csv', 'public.syllabus_coverage_history', 'id', 'data', null, null, 'id', '{}'),
  ('syllabus_topic', 'data/syllabus_topic.csv', 'public.syllabus_topic', 'id', 'data', null, null, 'id', '{}'),
  ('syllabus_unit', 'data/syllabus_unit.csv', 'public.syllabus_unit', 'id', 'data', null, null, 'id', '{}'),
  ('syllabus_unit_source_chapter', 'data/syllabus_unit_source_chapter.csv', 'public.syllabus_unit_source_chapter', 'id', 'data', null, null, 'id', '{}'),
  ('syllabus_variance_ack', 'data/syllabus_variance_ack.csv', 'public.syllabus_variance_ack', 'id', 'data', null, null, 'id', '{}'),
  ('teach_scope_override', 'data/teach_scope_override.csv', 'public.teach_scope_override', 'id', 'data', null, null, 'id', '{}'),
  ('teacher_subject_competency', 'data/teacher_subject_competency.csv', 'public.teacher_subject_competency', 'id', 'data', null, null, 'id', '{}'),
  ('team_task', 'data/team_task.csv', 'public.team_task', 'id', 'data', null, null, 'id', '{}'),
  ('tenant', 'data/tenant.csv', 'public.tenant', 'id', 'data', null, 't.id = $1', 'id', '{}'),
  ('tenant_comm_policy', 'data/tenant_comm_policy.csv', 'public.tenant_comm_policy', 'id', 'data', null, null, 'id', '{}'),
  ('tenant_comm_wallet', 'data/tenant_comm_wallet.csv', 'public.tenant_comm_wallet', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('tenant_comm_wallet_txn', 'data/tenant_comm_wallet_txn.csv', 'public.tenant_comm_wallet_txn', 'id', 'data', null, null, 'id', '{}'),
  ('tenant_export_audit', 'data/tenant_export_audit.csv', 'public.tenant_export_audit', 'id', 'data', null, null, 'id', '{}'),
  ('tenant_setting', 'data/tenant_setting.csv', 'public.tenant_setting', 'tenant_id, key', 'data', null, null, null, '{}'),
  ('tenant_theme', 'data/tenant_theme.csv', 'public.tenant_theme', 'tenant_id', 'data', null, null, 'tenant_id', '{}'),
  ('term_remark', 'data/term_remark.csv', 'public.term_remark', 'id', 'data', null, null, 'id', '{}'),
  ('ticket_attachment', 'data/ticket_attachment.csv', 'public.ticket_attachment', 'id', 'data', null, null, 'id', '{}'),
  ('ticket_counter', 'data/ticket_counter.csv', 'public.ticket_counter', 'campus_id, year', 'data', null, 'exists (select 1 from public.campus p0 where p0.id = t.campus_id and p0.tenant_id = $1)', null, '{}'),
  ('ticket_message', 'data/ticket_message.csv', 'public.ticket_message', 'id', 'data', null, null, 'id', '{}'),
  ('timetable_constraint', 'data/timetable_constraint.csv', 'public.timetable_constraint', 'id', 'data', null, null, 'id', '{}'),
  ('timetable_parallel_group', 'data/timetable_parallel_group.csv', 'public.timetable_parallel_group', 'id', 'data', null, null, 'id', '{}'),
  ('timetable_publish_exception', 'data/timetable_publish_exception.csv', 'public.timetable_publish_exception', 'id', 'data', null, null, 'id', '{}'),
  ('timetable_slot', 'data/timetable_slot.csv', 'public.timetable_slot', 'id', 'data', null, null, 'id', '{}'),
  ('timetable_substitution', 'data/timetable_substitution.csv', 'public.timetable_substitution', 'id', 'data', null, null, 'id', '{}'),
  ('timetable_version', 'data/timetable_version.csv', 'public.timetable_version', 'id', 'data', null, null, 'id', '{}'),
  ('training_attendance', 'data/training_attendance.csv', 'public.training_attendance', 'program_id, staff_id', 'data', null, null, null, '{}'),
  ('training_program', 'data/training_program.csv', 'public.training_program', 'id', 'data', null, null, 'id', '{}'),
  ('transcript_issue', 'data/transcript_issue.csv', 'public.transcript_issue', 'id', 'data', null, null, 'id', '{}'),
  ('transcript_serial_counter', 'data/transcript_serial_counter.csv', 'public.transcript_serial_counter', 'tenant_id, year', 'data', null, null, null, '{}'),
  ('transport_allocation', 'data/transport_allocation.csv', 'public.transport_allocation', 'id', 'data', null, null, 'id', '{}'),
  ('transport_boarding_event', 'data/transport_boarding_event.csv', 'public.transport_boarding_event', 'id', 'data', null, null, 'id', '{}'),
  ('transport_crew', 'data/transport_crew.csv', 'public.transport_crew', 'id', 'data', null, null, 'id', '{}'),
  ('transport_fare_slab', 'data/transport_fare_slab.csv', 'public.transport_fare_slab', 'id', 'data', null, null, 'id', '{}'),
  ('transport_request', 'data/transport_request.csv', 'public.transport_request', 'id', 'data', null, null, 'id', '{}'),
  ('transport_route', 'data/transport_route.csv', 'public.transport_route', 'id', 'data', null, null, 'id', '{}'),
  ('transport_stop', 'data/transport_stop.csv', 'public.transport_stop', 'id', 'data', null, null, 'id', '{}'),
  ('transport_trip_assignment', 'data/transport_trip_assignment.csv', 'public.transport_trip_assignment', 'id', 'data', null, null, 'id', '{}'),
  ('transport_trip_leg', 'data/transport_trip_leg.csv', 'public.transport_trip_leg', 'id', 'data', null, null, 'id', '{}'),
  ('transport_vehicle', 'data/transport_vehicle.csv', 'public.transport_vehicle', 'id', 'data', null, null, 'id', '{}'),
  ('transport_vehicle_document', 'data/transport_vehicle_document.csv', 'public.transport_vehicle_document', 'id', 'data', null, null, 'id', '{}'),
  ('transport_vehicle_override', 'data/transport_vehicle_override.csv', 'public.transport_vehicle_override', 'id', 'data', null, null, 'id', '{}'),
  ('transport_waitlist', 'data/transport_waitlist.csv', 'public.transport_waitlist', 'id', 'data', null, null, 'id', '{}'),
  ('user_campus', 'data/user_campus.csv', 'public.user_campus', 'user_id, campus_id', 'data', null, null, null, '{}'),
  ('wa_template', 'data/wa_template.csv', 'public.wa_template', 'id', 'data', null, null, 'id', '{}'),
  ('readable_students', 'readable/students.csv', 'app.export_students', 'campus, class, section, gr_number, record_id', 'readable', 'One row per student: class, section and first guardian by name.', null, null, '{}'),
  ('readable_guardians', 'readable/guardians.csv', 'app.export_guardians', 'gr_number, guardian, student_id, guardian_id', 'readable', 'Every guardian of every student, with the relationship and contact details.', null, null, '{student_id,guardian_id}'),
  ('readable_attendance', 'readable/attendance.csv', 'app.export_attendance', 'record_id', 'readable', 'The daily register: one row per student per day.', null, 'record_id', '{}'),
  ('readable_fee_challans', 'readable/fee_challans.csv', 'app.export_fee_challans', 'record_id', 'readable', 'Every challan, with the student and the amounts in rupees.', null, 'record_id', '{}'),
  ('readable_fee_challan_lines', 'readable/fee_challan_lines.csv', 'app.export_fee_challan_lines', 'record_id', 'readable', 'What each challan charged, fee head by fee head.', null, 'record_id', '{}'),
  ('readable_fee_payments', 'readable/fee_payments.csv', 'app.export_fee_payments', 'record_id', 'readable', 'Every payment received, with the receipt number and who collected it.', null, 'record_id', '{}'),
  ('readable_fee_ledger', 'readable/fee_ledger.csv', 'app.export_fee_ledger', 'record_id', 'readable', 'Every entry in every student''s fee account.', null, 'record_id', '{}'),
  ('readable_exam_marks', 'readable/exam_marks.csv', 'app.export_exam_marks', 'record_id', 'readable', 'Marks as entered: exam, subject, component and student by name.', null, 'record_id', '{}'),
  ('readable_exam_results', 'readable/exam_results.csv', 'app.export_exam_results', 'record_id', 'readable', 'The result worked out for each student in each subject of each exam.', null, 'record_id', '{}'),
  ('readable_annual_results', 'readable/annual_results.csv', 'app.export_annual_results', 'record_id', 'readable', 'The annual result for each student in each subject.', null, 'record_id', '{}'),
  ('readable_staff', 'readable/staff.csv', 'app.export_staff', 'campus, employee_code, record_id', 'readable', 'One row per member of staff, with designation and department by name.', null, null, '{}'),
  ('readable_staff_attendance', 'readable/staff_attendance.csv', 'app.export_staff_attendance', 'record_id', 'readable', 'Staff attendance: one row per person per day.', null, 'record_id', '{}'),
  ('readable_payroll', 'readable/payroll.csv', 'app.export_payroll', 'record_id', 'readable', 'One row per person per payroll month, in rupees.', null, 'record_id', '{}'),
  ('readable_staff_leave', 'readable/staff_leave.csv', 'app.export_staff_leave', 'from_date, employee_code, record_id', 'readable', 'Every leave application and its outcome.', null, null, '{}');

insert into public.tenant_export_exclusion (source_table, reason) values
  ('agg_campus_day', 'derived'),
  ('attendance_derivation_conflict', 'derived'),
  ('attendance_gap_log', 'derived'),
  ('attendance_month_summary', 'derived'),
  ('staff_showcause_overdue_flag', 'derived'),
  ('transport_trip_distance_daily', 'derived'),
  ('transport_vehicle_position_latest', 'derived'),
  ('agg_refresh_log', 'log'),
  ('attendance_sync_log', 'log'),
  ('audit_chain_verification', 'log'),
  ('biometric_unmatched_punch', 'log'),
  ('certificate_verify_log', 'log'),
  ('comm_trigger_fire', 'log'),
  ('dead_letter_receipt', 'log'),
  ('inbound_sms', 'log'),
  ('message_receipt', 'log'),
  ('payment_webhook_event', 'log'),
  ('payslip_denied_access', 'log'),
  ('public_enquiry_attempt', 'log'),
  ('quiet_hours_bypass_log', 'log'),
  ('security_event', 'log'),
  ('transport_vehicle_ping', 'log'),
  ('wa_inbound_message', 'log'),
  ('wa_session_window', 'log'),
  ('asset_service_reminder', 'notice'),
  ('attendance_notification', 'notice'),
  ('homework_notification', 'notice'),
  ('inv_reorder_alert', 'notice'),
  ('payment_alert', 'notice'),
  ('report_audit_alert', 'notice'),
  ('report_delivery', 'notice'),
  ('staff_document_reminder', 'notice'),
  ('teacher_remark_notification', 'notice'),
  ('ticket_escalation_notification', 'notice'),
  ('timetable_room_capacity_warning', 'notice'),
  ('transport_document_alert', 'notice'),
  ('transport_exception_alert', 'notice'),
  ('user_notification', 'notice'),
  ('wa_compliance_alert', 'notice'),
  ('audit_log', 'own_export'),
  ('audit_owner_only_table', 'platform'),
  ('audit_redacted_column', 'platform'),
  ('bank_file_format', 'platform'),
  ('census_framework_spec', 'platform'),
  ('certificate_request_purpose', 'platform'),
  ('certificate_type_field_catalog', 'platform'),
  ('class_structure_preset', 'platform'),
  ('comm_provider', 'platform'),
  ('consent_purpose', 'platform'),
  ('digest_report', 'platform'),
  ('feature_flag', 'platform'),
  ('fee_job_run', 'platform'),
  ('impersonation_consent', 'platform'),
  ('impersonation_session', 'platform'),
  ('metric_definition', 'platform'),
  ('permission', 'platform'),
  ('plan', 'platform'),
  ('plan_feature', 'platform'),
  ('platform_admin', 'platform'),
  ('platform_audit_log', 'platform'),
  ('provider_rate_card', 'platform'),
  ('report_dataset', 'platform'),
  ('report_pii_column', 'platform'),
  ('retention_bypass_tx', 'platform'),
  ('school_registration_request', 'platform'),
  ('student_status_transition', 'platform'),
  ('tax_slab', 'platform'),
  ('tax_slab_version', 'platform'),
  ('template_placeholder', 'platform'),
  ('tenant_export_exclusion', 'platform'),
  ('tenant_export_source', 'platform'),
  ('tenant_feature_override', 'platform'),
  ('tenant_inactive_period', 'platform'),
  ('tenant_subscription', 'platform'),
  ('academic_clone_run', 'queue'),
  ('audit_export_job', 'queue'),
  ('board_exam_form_error', 'queue'),
  ('board_exam_form_export', 'queue'),
  ('board_export_row_error', 'queue'),
  ('board_export_run', 'queue'),
  ('fee_challan_batch_error', 'queue'),
  ('fee_challan_pdf', 'queue'),
  ('import_batch', 'queue'),
  ('import_row', 'queue'),
  ('marketing_gallery_export', 'queue'),
  ('marketing_gallery_export_exclusion', 'queue'),
  ('marketing_gallery_export_item', 'queue'),
  ('message_audience_snapshot', 'queue'),
  ('outbound_message', 'queue'),
  ('report_card_batch', 'queue'),
  ('report_card_batch_item', 'queue'),
  ('report_card_packet', 'queue'),
  ('report_export_job', 'queue'),
  ('storage_delete_queue', 'queue'),
  ('timetable_export_job', 'queue'),
  ('asset_custody_otp', 'secret'),
  ('asset_custody_otp_dispatch', 'secret'),
  ('certificate_share_link', 'secret'),
  ('comm_provider_credential', 'secret'),
  ('guardian_claim', 'secret'),
  ('guardian_claim_attempt', 'secret'),
  ('guardian_ics_token', 'secret'),
  ('guardian_invite', 'secret'),
  ('guardian_otp_attempt', 'secret'),
  ('login_attempt', 'secret'),
  ('otp_attempt', 'secret'),
  ('password_reset_request', 'secret'),
  ('payment_gateway_config', 'secret'),
  ('tenant_invitation', 'secret'),
  ('transport_gps_credential', 'secret');

-- The list says how the export is built. Only someone who may export needs to read it.
drop policy if exists tenant_export_source_read on public.tenant_export_source;
create policy tenant_export_source_read on public.tenant_export_source for select to authenticated
  using ((select app.has_permission('tenant.export')));

-- ── reading (service_role only) ─────────────────────────────────────────────────────────────
-- The columns of a source that go into its file, in table order.
create or replace function app.fn_export_columns(p_src public.tenant_export_source)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(a.attname::text order by a.attnum), '{}')
    from pg_catalog.pg_attribute a
   where a.attrelid = (p_src).source_table::regclass and a.attnum > 0 and not a.attisdropped
     and a.attname <> all ((p_src).omit_columns)
     -- a readable file has no ids of its own: the school is the reader's, and record_id is only how its pages are read
     and not ((p_src).folder = 'readable' and a.attname in ('tenant_id', 'record_id'));
$$;
revoke execute on function app.fn_export_columns(public.tenant_export_source) from public, anon, authenticated;
grant execute on function app.fn_export_columns(public.tenant_export_source) to service_role;

-- The query that reads one page of a source. $1 is the school, $2 the offset or the last key, $3 the page size.
create or replace function app.fn_export_query(p_src public.tenant_export_source, p_by_key boolean)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cols  text[] := app.fn_export_columns(p_src);
  v_list  text;
  v_from  text;
  v_type  text;
begin
  if p_by_key and not (p_src.key_column = any (v_cols)) then
    v_cols := v_cols || p_src.key_column;
  end if;
  select string_agg(format('t.%I', u.c), ', ' order by u.ord) into v_list from unnest(v_cols) with ordinality u(c, ord);
  v_from := format('from %s t where (%s)', p_src.source_table::regclass, coalesce(p_src.tenant_filter, 't.tenant_id = $1'));
  if not p_by_key then
    return format('select coalesce(jsonb_agg(to_jsonb(x)), %L::jsonb) from (select %s %s order by %s offset $2 limit $3) x',
                  '[]', v_list, v_from, p_src.order_by);
  end if;
  select pg_catalog.format_type(a.atttypid, a.atttypmod) into v_type
    from pg_catalog.pg_attribute a
   where a.attrelid = p_src.source_table::regclass and a.attname = p_src.key_column and a.attnum > 0 and not a.attisdropped;
  return format(
    'select jsonb_build_object(%L, coalesce(jsonb_agg(to_jsonb(x) order by x.%I), %L::jsonb), %L, (array_agg(x.%I order by x.%I desc))[1]::text) '
    'from (select %s %s and ($2::text is null or t.%I > $2::%s) order by t.%I limit $3) x',
    'rows', p_src.key_column, '[]', 'last', p_src.key_column, p_src.key_column,
    v_list, v_from, p_src.key_column, v_type, p_src.key_column);
end;
$$;
revoke execute on function app.fn_export_query(public.tenant_export_source, boolean) from public, anon, authenticated;
grant execute on function app.fn_export_query(public.tenant_export_source, boolean) to service_role;

drop function public.tenant_export_tables();
create function public.tenant_export_tables()
returns table (table_key text, file_name text, columns text[], folder text, title text, key_column text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.table_key, s.file_name, app.fn_export_columns(s), s.folder, s.title, s.key_column
    from public.tenant_export_source s
   order by s.folder desc, s.table_key;
$$;
revoke execute on function public.tenant_export_tables() from public, anon, authenticated;
grant execute on function public.tenant_export_tables() to service_role;

-- One page of one source by offset. The school comes from the request, never from the caller.
create or replace function public.tenant_export_page(p_request_id uuid, p_table_key text, p_offset int, p_limit int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_src    public.tenant_export_source%rowtype;
  v_rows   jsonb;
begin
  select tenant_id into v_tenant from public.data_export_request where id = p_request_id and status = 'running';
  if v_tenant is null then
    raise exception 'EXPORT_NOT_RUNNING' using errcode = '55000';
  end if;
  select * into v_src from public.tenant_export_source where table_key = p_table_key;
  if not found then
    raise exception 'EXPORT_TABLE_UNKNOWN' using errcode = '22023';
  end if;
  execute app.fn_export_query(v_src, false) into v_rows using v_tenant, greatest(p_offset, 0), least(greatest(p_limit, 1), 20000);
  return v_rows;
end;
$$;
revoke execute on function public.tenant_export_page(uuid, text, int, int) from public, anon, authenticated;
grant execute on function public.tenant_export_page(uuid, text, int, int) to service_role;

-- One page of one source by key: the rows after p_after (null: from the start), and the key to pass next.
-- Every page costs the same, however far into the table it is.
create or replace function public.tenant_export_rows(p_request_id uuid, p_table_key text, p_limit int, p_after text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_src    public.tenant_export_source%rowtype;
  v_out    jsonb;
begin
  select tenant_id into v_tenant from public.data_export_request where id = p_request_id and status = 'running';
  if v_tenant is null then
    raise exception 'EXPORT_NOT_RUNNING' using errcode = '55000';
  end if;
  select * into v_src from public.tenant_export_source where table_key = p_table_key;
  if not found then
    raise exception 'EXPORT_TABLE_UNKNOWN' using errcode = '22023';
  end if;
  if v_src.key_column is null then
    raise exception 'EXPORT_TABLE_NO_KEY' using errcode = '22023';
  end if;
  execute app.fn_export_query(v_src, true) into v_out using v_tenant, p_after, least(greatest(p_limit, 1), 20000);
  return v_out;
end;
$$;
revoke execute on function public.tenant_export_rows(uuid, text, int, text) from public, anon, authenticated;
grant execute on function public.tenant_export_rows(uuid, text, int, text) to service_role;

-- Which sources hold at least one row of the school. A school uses a fraction of the tables; the
-- worker reads only these, and the archive carries no empty data files.
create or replace function public.tenant_export_nonempty(p_request_id uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_src    public.tenant_export_source%rowtype;
  v_has    boolean;
  v_out    text[] := '{}';
begin
  select tenant_id into v_tenant from public.data_export_request where id = p_request_id and status = 'running';
  if v_tenant is null then
    raise exception 'EXPORT_NOT_RUNNING' using errcode = '55000';
  end if;
  for v_src in select * from public.tenant_export_source order by table_key loop
    execute format('select exists (select 1 from %s t where (%s))', v_src.source_table::regclass, coalesce(v_src.tenant_filter, 't.tenant_id = $1'))
       into v_has using v_tenant;
    if v_has then
      v_out := v_out || v_src.table_key;
    end if;
  end loop;
  return v_out;
end;
$$;
revoke execute on function public.tenant_export_nonempty(uuid) from public, anon, authenticated;
grant execute on function public.tenant_export_nonempty(uuid) to service_role;
