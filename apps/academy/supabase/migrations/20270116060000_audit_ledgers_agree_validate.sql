-- Audit step 3.32b: check the widened list of account sources against the rows already there.
-- The list was replaced in 20270116030000 without that check, so the change did not hold the
-- table; checking afterwards only reads it.

set lock_timeout = '5s';

alter table public.journal_entry validate constraint journal_entry_source_kind_check;
