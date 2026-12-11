-- Audit step 3.32a, second part: the wider staff-loan status rule (added in the migration before
-- this one) is now checked against the rows that already existed. Kept apart so that neither
-- migration holds the table for long.

set lock_timeout = '5s';

alter table public.staff_loan validate constraint staff_loan_status_check;
