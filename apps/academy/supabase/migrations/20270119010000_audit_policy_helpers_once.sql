-- Audit step 3.35 (DB-13): row-level rules that asked "which school / role / campuses is the caller"
-- again for every row.
--
-- A helper that takes no arguments (app.auth_tenant_id(), app.auth_role(), app.auth_campus_ids(),
-- auth.uid(), app.fn_fee_staff() and the like) gives one answer for a whole query. Written bare inside
-- a policy, Postgres evaluates it for every row the query touches. Written as (select helper()) it is
-- evaluated once and the answer reused. Most policies already use the second form. This file rewrites
-- the rest, on the app's tables and on the file store, and changes nothing else about them: the same
-- policy, the same rule, with the bare calls wrapped.
--
-- The rewrite is mechanical, so it is done by reading each policy back from the catalogue rather than by
-- retyping 120 of them. It stops with an error if any bare call is left. From here on
-- supabase/tests/database/audit_db_structure.test.sql refuses a new policy that calls one bare.
set lock_timeout = '5s';

do $$
declare
  v_names   text;
  v_arrays  text[];
  v_wrapped text;
  v_bare    text;
  r         record;
  v_texts   text[];
  v         text;
  a         text;
  v_changed int := 0;
  v_left    int;

  -- Open and close marks for the calls that are already wrapped, so the later passes leave them alone.
  c_open  constant text := chr(1);
  c_close constant text := chr(2);
begin
  -- With an empty search path the catalogue prints every table, type and function with its schema, so
  -- the text read back means the same thing when it is parsed again.
  perform set_config('search_path', '', true);

  -- Only helpers whose answer cannot change within a statement.
  select string_agg(n.nspname || '\.' || p.proname, '|' order by length(p.proname) desc, p.proname),
         array_agg(n.nspname || '\.' || p.proname || '=' || pg_catalog.format_type(p.prorettype, null))
           filter (where t.typcategory = 'A')
    into v_names, v_arrays
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    join pg_catalog.pg_type t on t.oid = p.prorettype
   where n.nspname in ('app', 'auth')
     and p.pronargs = 0 and p.prokind = 'f' and not p.proretset
     and p.provolatile in ('s', 'i');

  v_wrapped := '\(\s*SELECT ((?:' || v_names || '))\(\) AS [a-z_0-9]+\)';
  v_bare    := '\m(' || v_names || ')\(\)';

  for r in
    select n.nspname, c.relname, p.polname,
           pg_catalog.pg_get_expr(p.polqual, p.polrelid)      as using_text,
           pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) as check_text
      from pg_catalog.pg_policy p
      join pg_catalog.pg_class c on c.oid = p.polrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'storage')
     order by 1, 2, 3
  loop
    -- A policy with no bare call left once the wrapped ones are set aside is not touched at all.
    if regexp_replace(coalesce(r.using_text, '') || ' ' || coalesce(r.check_text, ''), v_wrapped, '', 'g') !~ v_bare then
      continue;
    end if;

    v_texts := array[r.using_text, r.check_text];
    for i in 1 .. 2 loop
      v := v_texts[i];
      continue when v is null;
      v := regexp_replace(v, v_wrapped, c_open || '\1' || c_close, 'g');
      -- A helper that returns a list is used as "= any (helper())". "= any ((select helper()))" would
      -- read as "any row of a sub-query", so the wrapped call is cast back to its list type.
      foreach a in array coalesce(v_arrays, '{}'::text[]) loop
        v := regexp_replace(v, '\m(' || split_part(a, '=', 1) || ')\(\)',
                            '((select \1())::' || split_part(a, '=', 2) || ')', 'g');
      end loop;
      v := regexp_replace(v, v_bare, '(select \1())', 'g');
      v := regexp_replace(v, c_open || '([a-z_0-9.]+)' || c_close, '(select \1())', 'g');
      v_texts[i] := v;
    end loop;

    execute format('alter policy %I on %I.%I%s%s',
      r.polname, r.nspname, r.relname,
      case when v_texts[1] is not null then ' using (' || v_texts[1] || ')' else '' end,
      case when v_texts[2] is not null then ' with check (' || v_texts[2] || ')' else '' end);
    v_changed := v_changed + 1;
  end loop;

  select count(*) into v_left
    from pg_catalog.pg_policy p
    join pg_catalog.pg_class c on c.oid = p.polrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'storage')
     and regexp_replace(
           coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid), '') || ' ' ||
           coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), ''),
           v_wrapped, '', 'g') ~ v_bare;
  if v_left > 0 then
    raise exception 'POLICY_HELPER_STILL_BARE: % policies still call a helper once per row', v_left;
  end if;

  raise notice 'policies rewritten: %', v_changed;
end
$$;
