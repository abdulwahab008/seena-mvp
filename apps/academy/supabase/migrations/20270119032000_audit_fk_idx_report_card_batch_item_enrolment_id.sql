-- Audit step 3.35 (DB-05): undoing an enrolment deletes its print batch items.
create index concurrently if not exists idx_fk_report_card_batch_item_enrolment_id
  on public.report_card_batch_item (enrolment_id);
