-- Audit step 3.35 (DB-05): removing a student record checks the promotion decisions.
create index concurrently if not exists idx_fk_session_rollover_decision_student_id
  on public.session_rollover_decision (student_id);
