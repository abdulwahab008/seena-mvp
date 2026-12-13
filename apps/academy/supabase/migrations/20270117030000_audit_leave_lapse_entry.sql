-- Audit step 3.33b (HR-12): 'lapse' is the leave-ledger entry that closes a leave year: the
-- unused days that do not carry over. In a file of its own, because a new value cannot be used
-- in the migration that adds it.
alter type public.leave_ledger_entry_type add value if not exists 'lapse';
