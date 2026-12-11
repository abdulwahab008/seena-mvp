create index concurrently if not exists idx_library_fine_counter_session on public.library_fine (counter_session_id) where counter_session_id is not null;
