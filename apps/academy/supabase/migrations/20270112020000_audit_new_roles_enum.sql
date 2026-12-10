-- Audit step 2.27, part 2 (HR-15): two roles a school needs and could not give anyone.
--
-- In its own migration because a new enum value cannot be used in the transaction that adds it
-- (the same reason 20260730201512 is separate). What the roles may do is in 20270112030000.
alter type public.app_role add value if not exists 'storekeeper';
alter type public.app_role add value if not exists 'hostel_warden';
