-- Audit step 3.35 (DB-05): a section's timetable across versions; removing a section deletes its slots.
create index concurrently if not exists idx_fk_timetable_slot_section_id
  on public.timetable_slot (section_id);
