-- Audit step 3.35 (DB-05): undoing an enrolment checks the promotion decisions.
create index concurrently if not exists idx_fk_session_rollover_decision_new_enrolment_id
  on public.session_rollover_decision (new_enrolment_id)
  where new_enrolment_id is not null;
