-- Audit step 3.35 (DB-05): undoing an enrolment checks whether a later one points back at it.
create index concurrently if not exists idx_fk_enrolment_previous_enrolment_id
  on public.enrolment (previous_enrolment_id)
  where previous_enrolment_id is not null;
