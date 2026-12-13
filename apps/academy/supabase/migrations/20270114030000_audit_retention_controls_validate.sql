-- Audit HR-03, second half. The wider list of run states added in 20270114010000 is checked
-- against the rows that already exist. In a file of its own, so that the lock taken to add it
-- was not held through the check (docs/migrations.md).
set lock_timeout = '5s';

alter table public.retention_purge_run validate constraint retention_purge_run_status_check;
