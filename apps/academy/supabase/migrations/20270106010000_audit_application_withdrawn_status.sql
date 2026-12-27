-- Audit ACAD-13. An application could end only by an offer being declined or lapsing: the school
-- could not turn one down and a family could not pull out, so it stayed "submitted" for good.
-- "rejected" has been in the list from the start but nothing ever set it; "withdrawn" is new.
--
-- Split into its own migration: ALTER TYPE ... ADD VALUE cannot run in the same transaction that
-- later references the new value (same reason as application_status_enum_extend.sql).
alter type public.application_status add value if not exists 'withdrawn';
