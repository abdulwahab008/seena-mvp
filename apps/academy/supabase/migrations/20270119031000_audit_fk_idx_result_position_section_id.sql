-- Audit step 3.35 (DB-05): removing a section checks every stored position.
create index concurrently if not exists idx_fk_result_position_section_id
  on public.result_position (section_id);
