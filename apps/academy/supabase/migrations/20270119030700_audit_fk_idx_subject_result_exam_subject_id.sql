-- Audit step 3.35 (DB-05): removing an exam subject deletes its results.
create index concurrently if not exists idx_fk_subject_result_exam_subject_id
  on public.subject_result (exam_subject_id);
