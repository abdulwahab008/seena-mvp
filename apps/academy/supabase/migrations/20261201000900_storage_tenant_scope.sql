-- Storage policies found open across schools in the 2026-12-01 smoke test.
-- The app reads and writes staff-docs only through the server (service role), and nothing uses the tickets
-- bucket yet, so signed-in users get no direct write access and reads are limited to their own school.

-- staff-docs: any school's owner could list, read and delete another school's staff documents, and any
-- signed-in user (even a student) could upload. Keep only "staff read their own document in their own school".
drop policy if exists staff_docs_insert on storage.objects;
drop policy if exists staff_docs_delete on storage.objects;
drop policy if exists staff_docs_read on storage.objects;
create policy staff_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'staff-docs' and exists (
    select 1 from public.staff_document sd
     where sd.storage_path = objects.name and sd.tenant_id = app.auth_tenant_id() and sd.staff_id = auth.uid()));

-- tickets: anyone signed in could upload, and any staff member of any school could read.
drop policy if exists tickets_storage_insert on storage.objects;
drop policy if exists tickets_storage_select on storage.objects;

-- circulars: staff of any school could read any circular file; uploads must sit under the school's own folder.
drop policy if exists circulars_storage_select_scoped on storage.objects;
create policy circulars_storage_select_scoped on storage.objects for select to authenticated
  using (bucket_id = 'circulars' and exists (
    select 1 from public.circular_attachment ca join public.circular c on c.id = ca.circular_id
     where ca.storage_path = objects.name
       and ((c.tenant_id = app.auth_tenant_id() and app.auth_role() not in ('parent', 'student'))
            or public.guardian_can_read_circular(ca.circular_id, null::uuid))));
drop policy if exists circulars_storage_insert_staff on storage.objects;
create policy circulars_storage_insert_staff on storage.objects for insert to authenticated
  with check (bucket_id = 'circulars'
              and app.auth_role() in ('super_admin', 'owner', 'principal', 'admin', 'coordinator')
              and (storage.foldername(name))[1] = app.auth_tenant_id()::text);
