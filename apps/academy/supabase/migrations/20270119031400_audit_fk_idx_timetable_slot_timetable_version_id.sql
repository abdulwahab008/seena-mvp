-- Audit step 3.35 (DB-05): all slots of a version; the existing index leaves out parallel groups.
create index concurrently if not exists idx_fk_timetable_slot_timetable_version_id
  on public.timetable_slot (timetable_version_id);
