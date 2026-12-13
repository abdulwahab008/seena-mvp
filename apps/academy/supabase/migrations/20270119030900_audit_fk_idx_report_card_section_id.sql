-- Audit step 3.35 (DB-05): removing a section checks every stored report card.
create index concurrently if not exists idx_fk_report_card_section_id
  on public.report_card (section_id);
