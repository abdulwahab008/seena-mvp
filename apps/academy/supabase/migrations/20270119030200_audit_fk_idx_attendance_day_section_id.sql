-- Audit step 3.35 (DB-05): the daily register reads one section on one date; removing an empty section checks this table.
create index concurrently if not exists idx_fk_attendance_day_section_id
  on public.attendance_day (section_id, attendance_date);
