-- Audit step 3.35 (DB-05): a student's whole fee history; the existing index covers unpaid challans only.
create index concurrently if not exists idx_fk_fee_challan_student_id
  on public.fee_challan (student_id);
