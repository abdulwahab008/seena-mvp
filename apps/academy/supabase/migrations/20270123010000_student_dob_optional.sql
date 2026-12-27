-- A school moving its records in often has no date of birth for many students (a strength report
-- lists names, fathers, classes and phones only). The bulk import now lets the column be blank, so
-- the student table must too. chk_dob_reasonable still checks any date that is given; the census
-- already counts a student with no date under 'unknown', and the board export flags it per row.
set lock_timeout = '5s';
alter table public.student alter column dob drop not null;
