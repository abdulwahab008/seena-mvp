-- Audit step 3.35 (DB-05): a student's behaviour ratings; undoing an enrolment deletes them.
create index concurrently if not exists idx_fk_behaviour_rating_enrolment_id
  on public.behaviour_rating (enrolment_id);
