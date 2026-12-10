-- Audit HR-03. One open purge list per school: at most one that is waiting for approval or
-- being carried out. The functions already refuse a second one; this makes the database refuse
-- it too. (20270114010000 cancelled every run that was open before lists needed approval, so no
-- school has two.)
-- Alone in its file: an index built without blocking writes cannot share a file (docs/migrations.md).
create unique index concurrently if not exists uq_retention_run_open
  on public.retention_purge_run (tenant_id) where status in ('awaiting_approval', 'running') and not dry_run;
