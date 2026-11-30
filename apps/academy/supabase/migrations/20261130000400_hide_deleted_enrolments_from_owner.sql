-- An owner kept seeing a student moved to the Recycle Bin on the attendance register, mark
-- sheets and every other class list: this policy let owners read soft-deleted enrolments,
-- and those lists filter on status, not on deleted_at. The Recycle Bin lists students, and
-- restoring goes through restore_record(), so nothing needs deleted enrolments to be visible.
drop policy if exists enrolment_recycle_bin_read on public.enrolment;
