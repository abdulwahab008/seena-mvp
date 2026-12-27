-- Staff attendance is personal: until now anyone working on a campus (every teacher, the receptionist,
-- the librarian) could read every colleague's arrivals, lates and absences there. Now the owner reads
-- the whole school, the principal, vice principal and HR read their own campuses, and everyone else
-- reads only their own rows (My Work). Writers are unchanged: marking still goes through the functions.

drop policy if exists staff_attendance_campus_scope on public.staff_attendance;
create policy staff_attendance_campus_scope on public.staff_attendance
  for select to authenticated
  using (
    tenant_id = app.auth_tenant_id()
    and (
      app.auth_role() in ('super_admin', 'owner')
      or (app.auth_role() in ('principal', 'vice_principal', 'hr_manager') and campus_id = any (app.auth_campus_ids()))
      or exists (select 1 from public.staff s where s.id = staff_attendance.staff_id and s.user_id = (select auth.uid()))
    )
  );
