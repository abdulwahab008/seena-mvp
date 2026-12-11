-- Audit step 3.33b (HR-08): personal data is not shown on screen by the report builder.
--
-- What was wrong (ACADEMY_AUDIT.md, HR-08): a preview, or a saved report run on screen, returned
-- up to 1,000 rows of guardian CNIC, phone numbers and dates of birth. No reason was asked and
-- nothing was written to the report audit. Only the export asked for a reason and recorded it.
--
-- The rule now: on screen, the values of personal-data columns (the patterns in
-- report_pii_column: CNIC, B-Form, phone, mobile, address, email, date of birth) are replaced
-- by a fixed mark. Empty cells stay empty, so a missing phone number can still be seen. The
-- values leave the system only through the export, which asks for a reason and writes
-- report_audit. Filters and sorting still work on the hidden columns.

-- Counts are not personal data; a minimum or maximum of a personal-data column is.
create or replace function app.fn_report_mask_preview(p_res jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with keys as (
    select c ->> 'key' as k, c ->> 'label' as label
      from jsonb_array_elements(coalesce(p_res -> 'columns', '[]'::jsonb)) c
     where (c ->> 'key') !~ '^count_'
       and exists (select 1 from public.report_pii_column p where lower(c ->> 'key') ~ p.column_pattern)
  ),
  masked as (
    select coalesce(jsonb_agg(
             r.item || coalesce((select jsonb_object_agg(k.k, '••••'::text) from keys k
                                  where r.item ? k.k and jsonb_typeof(r.item -> k.k) <> 'null'), '{}'::jsonb)
             order by r.ord), '[]'::jsonb) as items
      from jsonb_array_elements(coalesce(p_res -> 'rows', '[]'::jsonb)) with ordinality as r(item, ord)
  )
  select case
           when not exists (select 1 from keys) then p_res || jsonb_build_object('masked_columns', '[]'::jsonb)
           else p_res || jsonb_build_object(
                  'rows', (select items from masked),
                  'masked_columns', (select jsonb_agg(k order by k) from keys),
                  'masked_notice', 'Personal data is hidden on screen (' || (select string_agg(label, ', ' order by label) from keys)
                                   || '). To get the values, save the report and export it with a reason; the export is recorded.')
         end;
$$;
revoke all on function app.fn_report_mask_preview(jsonb) from public, anon;
grant execute on function app.fn_report_mask_preview(jsonb) to authenticated, service_role;

create or replace function public.fn_preview_report(p_dataset_key text, p_definition jsonb, page int default 1, page_size int default 100)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_plan  jsonb := app.fn_report_plan(p_dataset_key, p_definition);
  v_size  int := least(greatest(coalesce(page_size, 100), 1), 1000);
  v_page  int := greatest(coalesce(page, 1), 1);
  v_start timestamptz := clock_timestamp();
  v_res   jsonb := app.fn_report_mask_preview(app.fn_report_execute(v_plan, (greatest(coalesce(page, 1), 1) - 1) * v_size, v_size));
begin
  return (v_res - 'masked_notice')
      || jsonb_build_object('page', v_page, 'page_size', v_size, 'dataset_key', p_dataset_key,
                            'elapsed_ms', round(extract(epoch from (clock_timestamp() - v_start)) * 1000),
                            'notice', nullif(concat_ws(' ',
                               case when (v_res ->> 'capped')::boolean
                                    then format('This report matches more than %s rows. The preview shows the first %s; use the asynchronous export for the full result.',
                                                v_plan ->> 'async_threshold_rows', v_plan ->> 'max_preview_rows') end,
                               v_res ->> 'masked_notice'), ''));
end;
$$;
revoke execute on function public.fn_preview_report(text, jsonb, int, int) from public, anon;
grant execute on function public.fn_preview_report(text, jsonb, int, int) to authenticated;

create or replace function public.fn_run_saved_report(saved_report_id uuid, page int default 1, page_size int default 100)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_def   public.saved_report%rowtype;
  v_plan  jsonb;
  v_size  int := least(greatest(coalesce(page_size, 100), 1), 1000);
  v_page  int := greatest(coalesce(page, 1), 1);
  v_start timestamptz := clock_timestamp();
  v_res   jsonb;
begin
  select * into v_def from public.saved_report s where s.id = fn_run_saved_report.saved_report_id;
  if not found then
    raise exception 'REPORT_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_plan := app.fn_report_plan(v_def.dataset_key, v_def.definition_json);
  v_res := app.fn_report_mask_preview(app.fn_report_execute(v_plan, (v_page - 1) * v_size, v_size));
  return (v_res - 'masked_notice')
      || jsonb_build_object('page', v_page, 'page_size', v_size, 'dataset_key', v_def.dataset_key, 'name', v_def.name,
                            'elapsed_ms', round(extract(epoch from (clock_timestamp() - v_start)) * 1000),
                            'notice', nullif(concat_ws(' ',
                               case when (v_res ->> 'capped')::boolean
                                    then format('This report matches more than %s rows. The preview shows the first %s; use the asynchronous export for the full result.',
                                                v_plan ->> 'async_threshold_rows', v_plan ->> 'max_preview_rows') end,
                               v_res ->> 'masked_notice'), ''));
end;
$$;
revoke execute on function public.fn_run_saved_report(uuid, int, int) from public, anon;
grant execute on function public.fn_run_saved_report(uuid, int, int) to authenticated;
