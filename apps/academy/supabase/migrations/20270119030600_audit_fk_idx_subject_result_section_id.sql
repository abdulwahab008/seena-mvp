-- Audit step 3.35 (DB-05): removing a section checks every stored subject result.
create index concurrently if not exists idx_fk_subject_result_section_id
  on public.subject_result (section_id);
