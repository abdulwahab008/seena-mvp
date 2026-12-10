-- Audit API-15: a payslip was printed again on every request, only to find that the
-- stored file was already the same.
--
-- The payslip store now remembers what each stored slip was built from: a hash of the
-- print source (the page that is sent to the PDF browser, plus the run's lock time).
-- When the next request builds the same source, nothing is printed; the stored file is
-- served. A slip whose figures or layout changed has a different source, is printed, and
-- becomes the next version exactly as before.
--
-- Slips stored before this change have no source hash. The first request after the
-- upgrade prints them once more; if the file comes out the same, the hash is noted on the
-- existing row (note_payslip_source) and later requests skip the print.

alter table public.payslip
  add column source_sha256 text check (source_sha256 is null or source_sha256 ~ '^[0-9a-f]{64}$');
comment on column public.payslip.source_sha256 is
  'Hash of the print source this file was built from. Equal source means the file does not need to be printed again.';

drop function public.register_payslip(uuid, int, text, text, uuid);
create function public.register_payslip(p_run_line_id uuid, p_version int, p_storage_path text, p_sha256 text, p_generated_by uuid, p_source_sha256 text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.payroll_run_line%rowtype;
  v_run  public.payroll_run%rowtype;
  v_id   uuid;
begin
  select * into v_line from public.payroll_run_line where id = p_run_line_id;
  if not found then
    raise exception 'LINE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_run from public.payroll_run where id = v_line.payroll_run_id;
  if v_run.status not in ('locked', 'paid') then
    raise exception 'run_not_locked' using errcode = '55000';
  end if;

  insert into public.payslip (tenant_id, campus_id, run_line_id, staff_id, version, storage_path, sha256, generated_by, source_sha256)
  values (v_run.tenant_id, v_run.campus_id, p_run_line_id, v_line.staff_id, p_version, p_storage_path, lower(p_sha256), p_generated_by, lower(p_source_sha256))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.register_payslip(uuid, int, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.register_payslip(uuid, int, text, text, uuid, text) to service_role;

-- Notes the source hash on a slip that is already stored. It changes nothing else: not the
-- file, not its hash, not its version.
create function public.note_payslip_source(p_payslip_id uuid, p_source_sha256 text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_source_sha256 is null or lower(p_source_sha256) !~ '^[0-9a-f]{64}$' then
    raise exception 'INVALID_SOURCE_HASH' using errcode = '22023';
  end if;
  update public.payslip set source_sha256 = lower(p_source_sha256)
   where id = p_payslip_id and source_sha256 is distinct from lower(p_source_sha256);
end;
$$;
revoke execute on function public.note_payslip_source(uuid, text) from public, anon, authenticated;
grant execute on function public.note_payslip_source(uuid, text) to service_role;
