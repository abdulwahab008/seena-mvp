-- Audit step 3.35 (DB-05): a student's mark change history; undoing an enrolment deletes it.
create index concurrently if not exists idx_fk_mark_entry_audit_enrolment_id
  on public.mark_entry_audit (enrolment_id);
