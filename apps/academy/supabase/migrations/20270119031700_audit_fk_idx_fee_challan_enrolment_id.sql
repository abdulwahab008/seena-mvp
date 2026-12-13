-- Audit step 3.35 (DB-05): a student's challans including cancelled ones; undoing an enrolment deletes them.
create index concurrently if not exists idx_fk_fee_challan_enrolment_id
  on public.fee_challan (enrolment_id);
