-- Audit step 3.35 (DB-05): a staff member's appraisals on My Work; removing a staff record deletes them.
create index concurrently if not exists idx_fk_appraisal_staff_id
  on public.appraisal (staff_id);
