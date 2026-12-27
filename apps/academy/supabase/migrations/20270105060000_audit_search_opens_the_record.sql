-- ============================================================================
-- Audit fix UX-12: a search result opens the record, not the list it lives in.
--
-- A staff hit opened the staff directory, where the person then had to be
-- found again; it now opens that person's page. A challan hit opened the
-- challan list; for the people who take fee payments (owner, accountant) it
-- now opens the cash counter with that challan already looked up. Everyone
-- else keeps the challan list, because they cannot use the counter.
--
-- global_search() is re-created exactly as it stood, with those two links
-- changed. It stays SECURITY INVOKER: what a user can find is still decided by
-- row-level security.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.global_search(p_q text, p_limit integer DEFAULT 20)
 RETURNS TABLE(entity_type text, entity_id uuid, campus_id uuid, display_label text, subtitle text, match_field text, href text, rank real, truncated boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_q       text := nullif(trim(p_q), '');
  v_roman   text;
  v_digits  text;
  v_limit   int  := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_is_id   boolean;
begin
  if app.auth_role() in ('none', 'parent', 'student') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- The `%>` operator reads its cutoff from pg_trgm.word_similarity_threshold,
  -- whose default (0.6) is too tight for AC2 — Ahmad/Ahmed scores 0.5.
  --
  -- Set here in the body rather than as a CREATE FUNCTION `SET` clause,
  -- which is what it wants to be: that form is rejected with "permission
  -- denied to set parameter" for any role that is not superuser, so it
  -- happens to apply under `supabase db reset` (migrations run as
  -- supabase_admin) and would then fail on a hosted deploy, where they
  -- run as postgres. set_config() has no such restriction. `true` scopes
  -- it to the current transaction, i.e. to one PostgREST request.
  perform set_config('pg_trgm.word_similarity_threshold', '0.3', true);

  -- A one-character query trigram-matches most of the school.
  if v_q is null or length(v_q) < 2 then
    return;
  end if;

  -- The query is normalised exactly the way the stored columns are, so an
  -- Urdu query lands in the same alphabet as an English one and a dashed
  -- CNIC lands on the same digits as a bare one.
  v_roman  := app.roman_ur(v_q);
  v_digits := app.digits(v_q);

  -- A query with no letters in it (a GR suffix, a CNIC, a phone, a challan
  -- number) cannot fuzzy-match a name: names carry no digits, so every
  -- word_similarity below would score ~0, far under the 0.3 threshold. So
  -- the fuzzy branches are SKIPPED for identifier queries. This changes no
  -- result — it removes work that provably finds nothing — and it matters
  -- because the fuzzy branches are the only ones that scan (see §3), while
  -- identifier lookups are index-backed. It is also the shape the user
  -- story describes: a parent at the desk reciting a GR number or a CNIC.
  v_is_id := v_q ~ '^[0-9][0-9[:space:]()+-]*$';

  return query
  with hits as (
    -- ── students: GR / B-Form (exact, tier 0) ─────────────────────────
    --
    -- gr_sequence is per CAMPUS, so 'MAIN-000001' and 'DHA-000001' share
    -- the digit string '000001' — a digits-only query is genuinely
    -- ambiguous across campuses, and returning both is the honest answer.
    -- Typing the whole GR disambiguates, so a full-string match scores
    -- above a digits-only one rather than tying with it.
    (select 'student'::text as entity_type,
            s.id            as entity_id,
            s.campus_id     as campus_id,
            s.name_en       as display_label,
            format('GR %s%s', s.gr_number,
                   case when s.father_name_en is null then '' else ' · c/o ' || s.father_name_en end) as subtitle,
            case when s.gr_digits = v_digits then 'gr_number' else 'b_form_no' end as match_field,
            '/students/' || s.id::text as href,
            0::smallint     as tier,
            case when upper(s.gr_number) = upper(v_q) then 1.0 else 0.9 end::real as score
       from public.student s
      where s.deleted_at is null
        and length(v_digits) >= 3
        and (s.gr_digits = v_digits
             or (s.b_form_no is not null and s.bform_digits = v_digits))
      order by 9 desc
      limit v_limit + 1)

    union all

    -- ── students: name, English or Urdu (fuzzy, tier 1) ────────────────
    (select 'student'::text,
            s.id,
            s.campus_id,
            s.name_en,
            format('GR %s%s', s.gr_number,
                   case when s.father_name_en is null then '' else ' · c/o ' || s.father_name_en end),
            case when s.name_en operator(public.%>) v_q then 'name_en' else 'name_ur' end,
            '/students/' || s.id::text,
            1::smallint,
            greatest(
              public.word_similarity(v_q, s.name_en),
              public.word_similarity(v_roman, s.name_ur_roman)
            )::real
       from public.student s
      where not v_is_id
        and s.deleted_at is null
        and (s.name_en operator(public.%>) v_q
             or (s.name_ur is not null and s.name_ur_roman operator(public.%>) v_roman))
      order by 9 desc
      limit v_limit + 1)

    union all

    -- ── guardians: CNIC / phone (exact, tier 0) ────────────────────────
    --
    -- Phone matches on the last 10 digits, so a 10-digit number is the
    -- minimum that can match. A shorter fragment would need a suffix
    -- LIKE, i.e. the unindexable branch this whole design exists to avoid.
    (select 'guardian'::text,
            g.id,
            child.campus_id,
            g.name_en,
            format('%s%s', coalesce(g.phone_e164, g.cnic, '—'),
                   case when child.name_en is null then '' else ' · guardian of ' || child.name_en end),
            case when g.cnic is not null and g.cnic_digits = v_digits then 'cnic' else 'phone' end,
            case when child.id is null then null else '/students/' || child.id::text end,
            0::smallint,
            1.0::real
       from public.guardian g
       left join lateral (
         select s.id, s.name_en, s.campus_id
           from public.student_guardian sg
           join public.student s on s.id = sg.student_id
          where sg.guardian_id = g.id and sg.to_date is null and s.deleted_at is null
          order by sg.is_primary desc, s.name_en
          limit 1
       ) child on true
      where length(v_digits) >= 10
        and ((g.cnic is not null and g.cnic_digits = v_digits)
             or (g.phone_e164 is not null and g.phone_last10 = right(v_digits, 10))
             or (g.alt_phone is not null and g.alt_phone_last10 = right(v_digits, 10)))
      limit v_limit + 1)

    union all

    -- ── guardians: name (fuzzy, tier 1) ────────────────────────────────
    (select 'guardian'::text,
            g.id,
            child.campus_id,
            g.name_en,
            format('%s%s', coalesce(g.phone_e164, '—'),
                   case when child.name_en is null then '' else ' · guardian of ' || child.name_en end),
            case when g.name_en operator(public.%>) v_q then 'name_en' else 'name_ur' end,
            case when child.id is null then null else '/students/' || child.id::text end,
            1::smallint,
            greatest(
              public.word_similarity(v_q, g.name_en),
              public.word_similarity(v_roman, g.name_ur_roman)
            )::real
       from public.guardian g
       left join lateral (
         select s.id, s.name_en, s.campus_id
           from public.student_guardian sg
           join public.student s on s.id = sg.student_id
          where sg.guardian_id = g.id and sg.to_date is null and s.deleted_at is null
          order by sg.is_primary desc, s.name_en
          limit 1
       ) child on true
      where not v_is_id
        and (g.name_en operator(public.%>) v_q
             or (g.name_ur is not null and g.name_ur_roman operator(public.%>) v_roman))
      order by 9 desc
      limit v_limit + 1)

    union all

    -- ── staff: employee code (exact) or name (fuzzy) ───────────────────
    (select 'staff'::text,
            st.id,
            st.campus_id,
            st.full_name,
            format('%s%s', st.employee_code,
                   case when st.employment_status = 'exited' then ' · former' else '' end),
            case when upper(st.employee_code) = upper(v_q) then 'employee_code'
                 when st.full_name operator(public.%>) v_q then 'full_name'
                 else 'full_name_ur' end,
            '/staff/' || st.id::text,
            case when upper(st.employee_code) = upper(v_q) then 0 else 1 end::smallint,
            case when upper(st.employee_code) = upper(v_q) then 1.0
                 else greatest(
                   public.word_similarity(v_q, st.full_name),
                   public.word_similarity(v_roman, st.name_ur_roman)
                 ) end::real
       from public.staff st
      where upper(st.employee_code) = upper(v_q)
         or (not v_is_id
             and (st.full_name operator(public.%>) v_q
                  or (st.full_name_ur is not null and st.name_ur_roman operator(public.%>) v_roman)))
      order by 8, 9 desc
      limit v_limit + 1)

    union all

    -- ── fee challans: challan number (exact, tier 0) ───────────────────
    (select 'fee_challan'::text,
            fc.id,
            fc.campus_id,
            fc.challan_no,
            format('%s · Rs %s · %s', s.name_en, (fc.net_paisa / 100)::text, fc.status::text),
            'challan_no'::text,
            -- Only a number made of plain characters is put in a link as it
            -- stands; anything else keeps the challan list.
            case when app.auth_role() in ('super_admin', 'owner', 'accountant')
                      and fc.challan_no ~ '^[A-Za-z0-9._~-]+$'
                 then '/fees/counter?challan=' || fc.challan_no
                 else '/fees/challans' end,
            0::smallint,
            1.0::real
       from public.fee_challan fc
       join public.enrolment e on e.id = fc.enrolment_id
       join public.student s on s.id = e.student_id
      where fc.deleted_at is null
        and (fc.challan_no = v_q
             or (length(v_digits) >= 3 and fc.challan_digits = v_digits))
      limit v_limit + 1)
  ),
  -- One row per entity: a student matched on both GR and name keeps the
  -- better (lower) tier rather than appearing twice.
  deduped as (
    select distinct on (h.entity_type, h.entity_id) h.*
      from hits h
     order by h.entity_type, h.entity_id, h.tier, h.score desc
  ),
  -- limit+1 is fetched so `truncated` can be told from a full page
  -- without a second count over the whole tenant.
  windowed as (
    select d.*, count(*) over () as total
      from (select * from deduped
             order by tier, score desc, display_label
             limit v_limit + 1) d
  )
  select w.entity_type,
         w.entity_id,
         w.campus_id,
         w.display_label,
         w.subtitle,
         w.match_field,
         w.href,
         w.score,
         (w.total > v_limit) as truncated
    from windowed w
   order by w.tier, w.score desc, w.display_label
   limit v_limit;
end;
$function$;
