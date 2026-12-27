-- Audit step 3.35 (DB-05): removing a saved audience clears it from past snapshots.
create index concurrently if not exists idx_fk_message_audience_snapshot_segment_id
  on public.message_audience_snapshot (segment_id)
  where segment_id is not null;
