-- Audit step 3.35 (DB-05): a teacher's own timetable, free periods and substitutions.
create index concurrently if not exists idx_fk_timetable_slot_staff_id
  on public.timetable_slot (staff_id);
