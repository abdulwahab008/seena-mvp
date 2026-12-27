-- Audit step 3.35 (DB-05): class lists of past sessions; the existing index covers active enrolments only.
create index concurrently if not exists idx_fk_enrolment_section_id
  on public.enrolment (section_id);
