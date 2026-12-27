-- Audit step 3.35b (ARCH-07 / REL-04): a file whose record was never saved can be handed back.
--
-- What was wrong: five forms upload the file first and save the record after it: a vehicle
-- document, a hostel visitor's photograph, a consent scan, a circular attachment and an expense
-- bill. When the save failed, the file stayed in storage with nothing pointing at it. The
-- retention purge follows records, so it could never find such a file: a visitor's photograph or
-- a consent scan was kept for ever.
--
-- What this does: public.discard_unused_upload(bucket, path) puts such a file on the existing
-- delete queue (storage_delete_queue), which the storage purge worker drains. The forms call it
-- when their save fails, and the circular form calls it when an attachment is taken off before
-- saving.
--
-- It only ever acts on positive evidence, so it cannot remove a file that is in use:
--   * the bucket is one of the five above;
--   * the caller uploaded this very file (storage records the uploader), in their own school's
--     folder;
--   * no record refers to it.
-- In every other case it returns false and changes nothing. It does not say which of the three
-- failed, so it cannot be used to probe for file names.

create function public.discard_unused_upload(p_bucket text, p_path text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_user   uuid := auth.uid();
  v_used   boolean;
begin
  if v_user is null or v_tenant is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_bucket is null or p_path is null or p_bucket not in
       ('transport-documents', 'hostel-visitor-photos', 'consent-evidence', 'circulars', 'expense-attachments') then
    raise exception 'BUCKET_NOT_SUPPORTED' using errcode = '22023';
  end if;

  if split_part(p_path, '/', 1) <> v_tenant::text then
    return false;
  end if;
  if not exists (
    select 1 from storage.objects o
     where o.bucket_id = p_bucket and o.name = p_path and o.owner_id = v_user::text
  ) then
    return false;
  end if;

  v_used := case p_bucket
    when 'transport-documents'   then exists (select 1 from public.transport_vehicle_document d where d.file_path = p_path)
    when 'hostel-visitor-photos' then exists (select 1 from public.hostel_visitor_log v where v.photo_path = p_path)
    when 'consent-evidence'      then exists (select 1 from public.consent_record c where c.evidence_path = p_path)
    when 'circulars'             then exists (select 1 from public.circular_attachment a where a.storage_path = p_path)
    when 'expense-attachments'   then exists (select 1 from public.expense_voucher e where e.attachment_path = p_path)
  end;
  if v_used then
    return false;
  end if;

  insert into public.storage_delete_queue (bucket, path)
  values (p_bucket, p_path)
  on conflict (bucket, path) where done_at is null do nothing;
  return true;
end;
$$;

comment on function public.discard_unused_upload(text, text) is
  'Queues the deletion of a file the caller uploaded and that no record refers to. Returns false, and does nothing, for any other file.';

revoke execute on function public.discard_unused_upload(text, text) from public, anon;
grant execute on function public.discard_unused_upload(text, text) to authenticated;
