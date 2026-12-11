-- Audit step 3.35 (DB-05): removing a section checks every stored annual result.
create index concurrently if not exists idx_fk_annual_result_section_id
  on public.annual_result (section_id);
