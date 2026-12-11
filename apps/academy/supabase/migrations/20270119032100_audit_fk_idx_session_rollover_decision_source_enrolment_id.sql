-- Audit step 3.35 (DB-05): undoing an enrolment checks the promotion decisions.
create index concurrently if not exists idx_fk_session_rollover_decision_source_enrolment_id
  on public.session_rollover_decision (source_enrolment_id);
