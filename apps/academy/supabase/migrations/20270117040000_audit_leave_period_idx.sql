create unique index concurrently if not exists uq_leave_ledger_period on public.leave_ledger (staff_id, leave_type_id, entry_type, period_key) where period_key is not null;
