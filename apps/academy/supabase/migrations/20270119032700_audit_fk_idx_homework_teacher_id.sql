-- Audit step 3.35 (DB-05): the teacher dashboard lists the teacher's own homework.
create index concurrently if not exists idx_fk_homework_teacher_id
  on public.homework (teacher_id);
