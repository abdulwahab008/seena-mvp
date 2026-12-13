-- Audit step 3.35 (DB-05): the GR register row of a student; removing a student record checks it.
create index concurrently if not exists idx_fk_gr_ledger_student_id
  on public.gr_ledger (student_id);
