-- Audit step 3.35 (DB-05): removing a student record deletes these notices.
create index concurrently if not exists idx_fk_teacher_remark_notification_student_id
  on public.teacher_remark_notification (student_id);
