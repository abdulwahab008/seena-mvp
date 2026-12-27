-- Audit step 3.35 (DB-05): removing a section checks the section move history.
create index concurrently if not exists idx_fk_section_membership_history_section_id
  on public.section_membership_history (section_id);
