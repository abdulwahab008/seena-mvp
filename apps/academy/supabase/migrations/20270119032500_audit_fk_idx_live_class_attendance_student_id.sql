-- Audit step 3.35 (DB-05): a student's online class attendance; removing a student record deletes it.
create index concurrently if not exists idx_fk_live_class_attendance_student_id
  on public.live_class_attendance (student_id);
