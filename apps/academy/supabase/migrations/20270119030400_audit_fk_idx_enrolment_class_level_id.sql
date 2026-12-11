-- Audit step 3.35 (DB-05): strength and class reports; removing a class level checks this table.
create index concurrently if not exists idx_fk_enrolment_class_level_id
  on public.enrolment (class_level_id);
