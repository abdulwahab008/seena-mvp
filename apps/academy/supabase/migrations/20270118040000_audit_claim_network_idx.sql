-- Audit step 3.34 (PORTAL-08): the per-network claim limit looks attempts up by network key.
create index concurrently if not exists idx_claim_attempt_network
  on public.guardian_claim_attempt (network_hash, created_at desc)
  where outcome = 'failed' and network_hash is not null;
