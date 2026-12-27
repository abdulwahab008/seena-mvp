-- campus_class_level and staff_department were added without the portal block every other staff-only table has,
-- so a parent or student login could read them. Same restrictive policy as the rest (20260806000800_portal_roles_boundary).
create policy portal_roles_blocked on public.campus_class_level as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

create policy portal_roles_blocked on public.staff_department as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));
