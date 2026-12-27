create index concurrently if not exists idx_library_fine_settlement on public.library_fine (settlement_id) where settlement_id is not null;
