-- Audit step 3.35 (DB-05): removing a section checks the mark change history.
create index concurrently if not exists idx_fk_mark_entry_audit_section_id
  on public.mark_entry_audit (section_id);
