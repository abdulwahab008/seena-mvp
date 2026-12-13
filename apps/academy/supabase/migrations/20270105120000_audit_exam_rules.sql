-- Audit step 1.15: exam safety.
--
-- What was wrong (ids are from ACADEMY_AUDIT.md):
--  ACAD-04  There was no "release results" step. The parents of a section saw its results the
--           moment its last paper was approved: before positions, before anyone had looked the
--           results over, and on a different day from the section next door.
--  ACAD-03  A paper's maximum marks or parts could be changed, or the paper deleted, after marks
--           were entered and even after some sections were approved. Deleting took every mark
--           with it.
--  ACAD-02  The mark sheet function handed a whole class's marks to any user of the campus. The
--           marks table itself lets only the exam office and the subject's own teacher read them.
-- (ACAD-05, the mark grid losing typed marks on a dropped connection, is fixed in the grid.)

-- ── 1. results reach families only once the school releases them (ACAD-04) ────────────────────
create table if not exists public.exam_result_release (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenant(id) on delete cascade,
  campus_id    uuid not null references public.campus(id) on delete cascade,
  exam_term_id uuid not null references public.exam_term(id) on delete cascade,
  section_id   uuid not null references public.class_section(id) on delete cascade,
  released_at  timestamptz not null default clock_timestamp(),
  released_by  uuid,
  constraint uq_exam_result_release unique (exam_term_id, section_id)
);
create index if not exists idx_exam_result_release_section on public.exam_result_release (section_id);
create index if not exists idx_exam_result_release_tenant on public.exam_result_release (tenant_id);
comment on table public.exam_result_release is
  'One row per exam term and section whose results the school has released to parents and students. No row: staff see the results, families do not. Written only by release_exam_results() and withdraw_exam_result_release().';

alter table public.exam_result_release enable row level security;
revoke all on public.exam_result_release from public, anon, authenticated;
grant select on public.exam_result_release to authenticated;
grant all on public.exam_result_release to service_role;

drop policy if exists release_campus_scope on public.exam_result_release;
create policy release_campus_scope on public.exam_result_release for select to authenticated
  using (
    tenant_id = (select app.auth_tenant_id())
    and ((select app.auth_role()) in ('super_admin', 'owner') or campus_id = any ((select app.auth_campus_ids())::uuid[]))
  );
drop policy if exists portal_roles_blocked on public.exam_result_release;
create policy portal_roles_blocked on public.exam_result_release as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

-- Nothing a family can see today disappears on the day this ships: every section that already
-- has results is recorded as released.
insert into public.exam_result_release (tenant_id, campus_id, exam_term_id, section_id, released_by)
select distinct sr.tenant_id, sr.campus_id, sr.exam_term_id, sr.section_id, null::uuid
  from public.subject_result sr
on conflict (exam_term_id, section_id) do nothing;

drop trigger if exists exam_result_release_audit on public.exam_result_release;
create trigger exam_result_release_audit after insert or delete or update on public.exam_result_release
  for each row execute function app.tg_audit_row();
drop trigger if exists trg_exam_result_release_no_truncate on public.exam_result_release;
create trigger trg_exam_result_release_no_truncate before truncate on public.exam_result_release
  for each statement execute function app.tg_table_no_truncate();
drop trigger if exists exam_result_release_block_impersonated_write on public.exam_result_release;
create trigger exam_result_release_block_impersonated_write before insert or delete or update on public.exam_result_release
  for each row execute function app.tg_block_impersonated_write();

-- The one question every family-facing read asks. The section is the one the result was computed
-- for, or the one the student sits in now.
create or replace function app.fn_results_released(p_enrolment_id uuid, p_exam_term_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.exam_result_release r
     where r.exam_term_id = p_exam_term_id
       and r.section_id in (
         select e.section_id from public.enrolment e where e.id = p_enrolment_id
         union
         select sr.section_id from public.subject_result sr
          where sr.enrolment_id = p_enrolment_id and sr.exam_term_id = p_exam_term_id
       )
  );
$$;
revoke all on function app.fn_results_released(uuid, uuid) from public, anon;
grant execute on function app.fn_results_released(uuid, uuid) to authenticated, service_role;

-- Every policy through which a parent or a student reads a term's results, positions, report
-- cards or result packets gains the same condition. Staff policies are untouched.
do $$
declare
  p record;
begin
  for p in
    select schemaname, tablename, policyname, qual
      from pg_policies
     where schemaname = 'public'
       and (tablename, policyname) in (
         ('subject_result', 'subject_result_parent_own_child'),
         ('subject_result', 'subject_result_student_own'),
         ('result_position', 'position_parent_own_child'),
         ('result_position', 'position_student_own'),
         ('report_card', 'report_card_parent_own_child'),
         ('report_card_packet', 'packet_parent_own_child')
       )
  loop
    if p.qual not like '%fn_results_released%' then
      execute format(
        'alter policy %I on %I.%I using ((%s) and app.fn_results_released(enrolment_id, exam_term_id))',
        p.policyname, p.schemaname, p.tablename, p.qual);
    end if;
  end loop;
end
$$;

-- Releasing. With no sections named, every section of the term whose results are ready.
create or replace function public.release_exam_results(p_exam_term_id uuid, p_section_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_term   record;
  v_names  text;
  v_n      integer;
begin
  if v_tenant is null
     or app.auth_role() not in ('super_admin', 'owner', 'principal', 'vice_principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select id, campus_id, session_id into v_term
    from public.exam_term where id = p_exam_term_id and tenant_id = v_tenant;
  if v_term.id is null then
    raise exception 'EXAM_TERM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_term.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if p_section_ids is not null then
    if exists (
      select 1 from unnest(p_section_ids) as s(id)
       where not exists (
         select 1 from public.class_section cs
          where cs.id = s.id and cs.tenant_id = v_tenant
            and cs.campus_id = v_term.campus_id and cs.session_id = v_term.session_id)
    ) then
      raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
    end if;

    select string_agg(cl.name_en || ' ' || cs.name, ', ' order by cl.ordinal, cs.name) into v_names
      from public.class_section cs
      join public.class_level cl on cl.id = cs.class_level_id
     where cs.id = any (p_section_ids)
       and not exists (select 1 from public.subject_result sr where sr.exam_term_id = p_exam_term_id and sr.section_id = cs.id);
    if v_names is not null then
      raise exception 'RESULTS_NOT_READY' using errcode = '55000',
        detail = format('No results yet for %s. Results appear once every paper of the section is approved.', v_names);
    end if;

    select string_agg(cl.name_en || ' ' || cs.name, ', ' order by cl.ordinal, cs.name) into v_names
      from public.class_section cs
      join public.class_level cl on cl.id = cs.class_level_id
     where cs.id = any (p_section_ids)
       and exists (select 1 from public.mark_lock l
                    where l.exam_term_id = p_exam_term_id and l.section_id = cs.id and l.result_stale_at is not null);
    if v_names is not null then
      raise exception 'RESULTS_UNDER_CORRECTION' using errcode = '55000',
        detail = format('Marks were corrected after the results of %s were worked out. Recompute the results first.', v_names);
    end if;
  end if;

  insert into public.exam_result_release (tenant_id, campus_id, exam_term_id, section_id, released_by)
  select v_tenant, v_term.campus_id, p_exam_term_id, cs.id, (select auth.uid())
    from public.class_section cs
   where cs.tenant_id = v_tenant
     and cs.campus_id = v_term.campus_id
     and cs.session_id = v_term.session_id
     and (p_section_ids is null or cs.id = any (p_section_ids))
     and exists (select 1 from public.subject_result sr where sr.exam_term_id = p_exam_term_id and sr.section_id = cs.id)
     and not exists (select 1 from public.mark_lock l
                      where l.exam_term_id = p_exam_term_id and l.section_id = cs.id and l.result_stale_at is not null)
  on conflict (exam_term_id, section_id) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.release_exam_results(uuid, uuid[]) from public, anon;
grant execute on function public.release_exam_results(uuid, uuid[]) to authenticated, service_role;

-- Taking a release back, for a section released by mistake.
create or replace function public.withdraw_exam_result_release(p_exam_term_id uuid, p_section_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_row    record;
begin
  if v_tenant is null
     or app.auth_role() not in ('super_admin', 'owner', 'principal', 'vice_principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select id, campus_id into v_row
    from public.exam_result_release
   where exam_term_id = p_exam_term_id and section_id = p_section_id and tenant_id = v_tenant;
  if v_row.id is null then
    raise exception 'RELEASE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_row.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.exam_result_release where id = v_row.id;
end;
$$;
revoke all on function public.withdraw_exam_result_release(uuid, uuid) from public, anon;
grant execute on function public.withdraw_exam_result_release(uuid, uuid) to authenticated, service_role;

-- What the release screen shows: every section of the term's campus and year, and where it stands.
create or replace function public.exam_result_release_board(p_exam_term_id uuid)
returns table (
  section_id       uuid,
  class_name       text,
  section_name     text,
  candidates       integer,
  with_result      integer,
  is_ready         boolean,
  is_stale         boolean,
  released_at      timestamptz,
  released_by_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_term   record;
begin
  if v_tenant is null
     or app.auth_role() not in ('super_admin', 'owner', 'principal', 'vice_principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select t.id, t.campus_id, t.session_id into v_term
    from public.exam_term t where t.id = p_exam_term_id and t.tenant_id = v_tenant;
  if v_term.id is null then
    raise exception 'EXAM_TERM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_term.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return query
  select cs.id,
         cl.name_en,
         cs.name,
         (select count(*)::int from public.enrolment e
           where e.section_id = cs.id and e.status = 'active' and e.deleted_at is null),
         (select count(distinct sr.enrolment_id)::int from public.subject_result sr
           where sr.exam_term_id = p_exam_term_id and sr.section_id = cs.id),
         exists (select 1 from public.subject_result sr
                  where sr.exam_term_id = p_exam_term_id and sr.section_id = cs.id),
         exists (select 1 from public.mark_lock l
                  where l.exam_term_id = p_exam_term_id and l.section_id = cs.id and l.result_stale_at is not null),
         r.released_at,
         u.full_name
    from public.class_section cs
    join public.class_level cl on cl.id = cs.class_level_id
    left join public.exam_result_release r on r.exam_term_id = p_exam_term_id and r.section_id = cs.id
    left join public.app_user u on u.user_id = r.released_by
   where cs.tenant_id = v_tenant
     and cs.campus_id = v_term.campus_id
     and cs.session_id = v_term.session_id
     and (cs.is_active or r.id is not null)
   order by cl.ordinal, cs.name;
end;
$$;
revoke all on function public.exam_result_release_board(uuid) from public, anon;
grant execute on function public.exam_result_release_board(uuid) to authenticated, service_role;

-- The parent portal's result for a term.
CREATE OR REPLACE FUNCTION public.fn_portal_term_result(p_enrolment_id uuid, p_exam_term_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_enr     record;
  v_term    record;
  v_terms   jsonb;
  v_rows    jsonb;
begin
  select e.id, e.tenant_id, e.campus_id, e.session_id, e.student_id into v_enr
    from public.enrolment e where e.id = p_enrolment_id and e.deleted_at is null;
  if v_enr.id is null then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- A guardian may ask about their own children and nobody else's.
  -- app.auth_guardian_student_ids() is FR-C11's, unchanged.
  if app.auth_tenant_id() is null or v_enr.tenant_id <> app.auth_tenant_id()
     or not (v_enr.student_id = any(app.auth_guardian_student_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('exam_term_id', t.id, 'name', t.name)
                            order by t.sequence), '[]'::jsonb)
    into v_terms
    from public.exam_term t
   where t.session_id = v_enr.session_id
     and t.campus_id = v_enr.campus_id
     and t.status <> 'draft';

  if p_exam_term_id is null then
    select t.id, t.name into v_term
      from public.exam_term t
     where t.session_id = v_enr.session_id
       and t.campus_id = v_enr.campus_id
       and t.status <> 'draft'
     order by t.sequence desc
     limit 1;
  else
    select t.id, t.name into v_term
      from public.exam_term t
     where t.id = p_exam_term_id
       and t.session_id = v_enr.session_id
       and t.campus_id = v_enr.campus_id;
  end if;
  if v_term.id is null then
    return jsonb_build_object('terms', v_terms, 'exam_term_id', null, 'exam_term_name', null,
                              'is_withheld', false, 'message', null, 'subjects', '[]'::jsonb);
  end if;

  -- Audit ACAD-04: nothing about a term is shown, not even that a result is withheld, until the
  -- school has released the results of the child's section.
  if not app.fn_results_released(p_enrolment_id, v_term.id) then
    return jsonb_build_object('terms', v_terms, 'exam_term_id', v_term.id, 'exam_term_name', v_term.name,
                              'is_withheld', false, 'is_released', false, 'message', null, 'subjects', '[]'::jsonb);
  end if;

  if app.fn_result_withheld(p_enrolment_id, v_term.id) then
    return jsonb_build_object(
      'terms',          v_terms,
      'exam_term_id',   v_term.id,
      'exam_term_name', v_term.name,
      'is_withheld',    true,
      'message',        'Result withheld — please contact the accounts office',
      'subjects',       '[]'::jsonb
    );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'subject_name', sub.name_en,
           'obtained',     sr.obtained,
           'max_marks',    sr.max_marks,
           'pct',          sr.pct,
           'grade_label',  sr.grade_label,
           'is_pass',      sr.is_pass,
           'is_blocked',   sr.is_blocked
         ) order by sub.name_en), '[]'::jsonb)
    into v_rows
    from public.subject_result sr
    join public.subject sub on sub.id = sr.subject_id
   where sr.enrolment_id = p_enrolment_id
     and sr.exam_term_id = v_term.id;

  return jsonb_build_object(
    'terms',          v_terms,
    'exam_term_id',   v_term.id,
    'exam_term_name', v_term.name,
    'is_withheld',    false,
    'message',        null,
    'subjects',       v_rows
  );
end;
$function$;

-- The parent portal's report cards.
CREATE OR REPLACE FUNCTION public.fn_portal_report_cards(p_enrolment_id uuid)
 RETURNS TABLE(report_card_id uuid, exam_term_id uuid, term_name text, revision_no integer, status text, under_review boolean, revised_on date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct on (rc.exam_term_id)
         rc.id, rc.exam_term_id, t.name, rc.revision_no, rc.status::text, (rc.status = 'stale'),
         case when rc.revision_no > 1 and rc.status = 'issued' then (rc.rendered_at at time zone 'Asia/Karachi')::date end
    from public.report_card rc
    join public.exam_term t on t.id = rc.exam_term_id
    join public.enrolment e on e.id = rc.enrolment_id
   where rc.enrolment_id = p_enrolment_id
     and rc.status in ('issued', 'stale')
     and e.student_id = any(app.auth_guardian_student_ids())
     and not app.fn_result_withheld(rc.enrolment_id, rc.exam_term_id)
     and app.fn_results_released(rc.enrolment_id, rc.exam_term_id)
   order by rc.exam_term_id, rc.revision_no desc;
$function$;

-- Chapter mastery: the list of papers with a result but no per-question marks.
CREATE OR REPLACE FUNCTION public.fn_topic_mastery_sheet(p_enrolment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_e      record;
  v_topics jsonb;
  v_unc    jsonb;
begin
  select e.id, e.tenant_id, e.campus_id, e.section_id, e.student_id, st.name_en as student_name
    into v_e from public.enrolment e join public.student st on st.id = e.student_id
   where e.id = p_enrolment_id and e.deleted_at is null;
  if v_e.id is null or v_e.tenant_id <> app.auth_tenant_id() then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Subject-agnostic check first: the caller must be allowed to see this child
  -- at all. Teachers are then narrowed to their subjects below.
  if not (case app.auth_role()
            when 'parent' then v_e.student_id = any (app.auth_guardian_student_ids())
            when 'student' then v_e.student_id = public.my_student_id()
            when 'super_admin' then true
            when 'owner' then true
            when 'principal' then v_e.campus_id = any (app.auth_campus_ids())
            when 'vice_principal' then v_e.campus_id = any (app.auth_campus_ids())
            when 'exam_controller' then v_e.campus_id = any (app.auth_campus_ids())
            when 'subject_teacher' then exists (select 1 from public.section_subject_teacher t where t.section_id = v_e.section_id and t.staff_id = (select auth.uid()) and t.validity @> app.fn_karachi_today())
            when 'class_teacher' then exists (select 1 from public.section_class_teacher c where c.section_id = v_e.section_id and c.staff_id = (select auth.uid()) and c.validity @> app.fn_karachi_today())
            else false end) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'subject_id', m.subject_id, 'subject_name', app.fn_subject_name(m.subject_id), 'topic_tag', m.topic_tag,
           'obtained', m.obtained, 'max_marks', m.max_marks, 'pct', m.pct,
           'question_count', m.question_count, 'low_confidence', m.question_count < 3)
           order by app.fn_subject_name(m.subject_id), m.pct, m.topic_tag), '[]'::jsonb)
    into v_topics
    from app.mv_topic_mastery m
   where m.enrolment_id = p_enrolment_id
     and app.fn_can_read_mastery(m.tenant_id, m.campus_id, m.section_id, m.subject_id, m.enrolment_id);

  -- A paper the candidate has a result for, with no per-question mark behind it.
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject_name', sub.name_en, 'term_name', t.name, 'exam_subject_id', sr.exam_subject_id,
           'reason', case when exists (select 1 from public.exam_question q where q.exam_subject_id = sr.exam_subject_id)
                          then 'no_marks_for_candidate' else 'no_question_scheme' end)
           order by t.sequence, sub.name_en), '[]'::jsonb)
    into v_unc
    from public.subject_result sr
    join public.subject sub on sub.id = sr.subject_id
    join public.exam_term t on t.id = sr.exam_term_id
   where sr.enrolment_id = p_enrolment_id
     and not sr.is_blocked
     and not app.fn_result_withheld(sr.enrolment_id, sr.exam_term_id)
     and (app.auth_role() not in ('parent', 'student') or app.fn_results_released(sr.enrolment_id, sr.exam_term_id))
     and not exists (select 1 from public.question_response_mark m join public.exam_question q on q.id = m.exam_paper_question_id
                      where m.enrolment_id = p_enrolment_id and q.exam_subject_id = sr.exam_subject_id)
     and (app.auth_role() not in ('subject_teacher', 'class_teacher') or app.fn_teacher_reads_section(v_e.section_id, sr.subject_id));

  return jsonb_build_object(
    'enrolment_id', p_enrolment_id, 'student_name', v_e.student_name,
    'has_breakdown', jsonb_array_length(v_topics) > 0,
    'topics', v_topics,
    'uncaptured', v_unc);
end;
$function$;

-- Results by SMS go out only for a section whose results are released.
CREATE OR REPLACE FUNCTION public.queue_result_messages(p_exam_term_id uuid, p_section_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_term     public.exam_term%rowtype;
  v_queued   int := 0;
  v_no_phone int := 0;
  r record;
  v_msg uuid;
begin
  select * into v_term from public.exam_term where id = p_exam_term_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'TERM_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_exam_admin(v_term.campus_id);
  -- Audit ACAD-04
  if not exists (select 1 from public.exam_result_release rr
                  where rr.exam_term_id = p_exam_term_id and rr.section_id = p_section_id) then
    raise exception 'RESULTS_NOT_RELEASED' using errcode = '55000',
      hint = 'Release this section''s results under Exams, Results, then send the messages.';
  end if;

  for r in
    select p.enrolment_id, s.name_en, p.total_obtained, p.total_max, p.rank_in_section, p.ranked_out_of,
           (select count(*) from public.subject_result sr where sr.exam_term_id = p.exam_term_id and sr.enrolment_id = p.enrolment_id and sr.is_pass = false) as failed,
           (select g.phone_e164 from public.student_guardian sg join public.guardian g on g.id = sg.guardian_id
             where sg.student_id = s.id and sg.receives_academic and (sg.to_date is null or sg.to_date >= current_date) and g.phone_e164 is not null
             order by sg.is_primary desc, sg.priority limit 1) as phone
      from public.result_position p
      join public.enrolment e on e.id = p.enrolment_id
      join public.student s on s.id = e.student_id
     where p.exam_term_id = p_exam_term_id and p.section_id = p_section_id
       and coalesce(p.exclusion_reason, '') <> 'withheld'
       and not exists (select 1 from public.subject_result sr where sr.exam_term_id = p.exam_term_id and sr.enrolment_id = p.enrolment_id and sr.is_blocked)
  loop
    if r.phone is null then
      v_no_phone := v_no_phone + 1;
      continue;
    end if;
    insert into public.message (tenant_id, campus_id, recipient_type, recipient_phone, channel, subject, body, status, idempotency_key, metadata)
    values (v_term.tenant_id, v_term.campus_id, 'guardian', r.phone, 'sms', v_term.name || ' result',
            format('Assalam o Alaikum. %s''s %s result: %s/%s (%s%%)%s%s.', r.name_en, v_term.name,
                   trim(to_char(r.total_obtained, 'FM999990.##')), r.total_max,
                   case when r.total_max > 0 then round(r.total_obtained * 100 / r.total_max, 1)::text else '0' end,
                   case when r.rank_in_section is not null then format(', position %s of %s', r.rank_in_section, r.ranked_out_of) else '' end,
                   case when r.failed > 0 then format(', needs to improve in %s subject%s', r.failed, case when r.failed = 1 then '' else 's' end) else '' end),
            'queued', 'result:' || p_exam_term_id || ':' || r.enrolment_id,
            jsonb_build_object('template', 'term_result', 'exam_term_id', p_exam_term_id, 'enrolment_id', r.enrolment_id))
    on conflict (tenant_id, idempotency_key) where idempotency_key is not null do nothing
    returning id into v_msg;
    if v_msg is not null then
      v_queued := v_queued + 1;
    end if;
  end loop;
  return jsonb_build_object('queued', v_queued, 'no_phone', v_no_phone);
end;
$function$;

-- ── 2. a paper with marks is no longer free to reshape (ACAD-03) ──────────────────────────────
-- Saving the same set-up again changes nothing. Once any section's marks are approved the paper
-- is fixed. Before that, a part that has marks cannot be removed and a maximum cannot go below
-- the highest mark already entered.
CREATE OR REPLACE FUNCTION public.upsert_exam_subject(p_exam_term_id uuid, p_class_subject_id uuid, p_components jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_term       record;
  v_cs         record;
  v_examinable boolean;
  v_count      int;
  v_distinct   int;
  v_bad        record;
  v_id         uuid;
  v_locked     int;
  v_part       text;
  v_over       record;
begin
  if v_tenant_id is null
     or app.auth_role() not in (
       'super_admin', 'owner', 'principal', 'exam_controller',
       'subject_teacher', 'class_teacher', 'head_of_department'
     ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select id, campus_id, session_id into v_term
    from public.exam_term
   where id = p_exam_term_id and tenant_id = v_tenant_id;
  if v_term.id is null then
    raise exception 'EXAM_TERM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner')
     and not (v_term.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select id, campus_id, session_id, subject_id into v_cs
    from public.class_subject
   where id = p_class_subject_id and tenant_id = v_tenant_id;
  if v_cs.id is null then
    raise exception 'CLASS_SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- The curriculum row and the exam term have to be talking about the same
  -- campus and the same year, or the configuration means nothing.
  if v_cs.campus_id <> v_term.campus_id or v_cs.session_id <> v_term.session_id then
    raise exception 'CLASS_SUBJECT_TERM_MISMATCH' using errcode = '23514',
      detail = 'The class-subject and the exam term belong to different campuses or sessions.';
  end if;

  -- If caller is a subject teacher or class teacher, ensure they are allocated to teach this subject
  if app.auth_role() in ('subject_teacher', 'class_teacher') then
    if not exists (
      select 1 from public.section_subject_teacher sst
       where sst.tenant_id = v_tenant_id
         and sst.campus_id = v_term.campus_id
         and sst.session_id = v_term.session_id
         and sst.subject_id = v_cs.subject_id
         and sst.staff_id = (select auth.uid())
    ) and not exists (
      select 1 from public.timetable_slot sl
        join public.timetable_version tv on tv.id = sl.timetable_version_id
       where sl.tenant_id = v_tenant_id
         and sl.campus_id = v_term.campus_id
         and tv.session_id = v_term.session_id
         and sl.subject_id = v_cs.subject_id
         and sl.staff_id = (select auth.uid())
    ) then
      raise exception 'TEACHER_NOT_ASSIGNED_TO_SUBJECT' using errcode = '42501',
        detail = 'Teachers can only configure assessment components for subjects assigned to them.';
    end if;
  end if;

  select is_examinable into v_examinable from public.subject where id = v_cs.subject_id;
  if not v_examinable then
    raise exception 'SUBJECT_NOT_EXAMINABLE' using errcode = '23514';
  end if;

  -- Once results ride on this denominator it stops being setup.
  if app.fn_exam_term_weight_frozen(p_exam_term_id) then
    raise exception 'exam setup is locked by approved marks — raise a result-recompute request'
      using errcode = '42501';
  end if;

  if p_components is null or jsonb_typeof(p_components) <> 'array' then
    raise exception 'COMPONENTS_REQUIRED' using errcode = '23514';
  end if;

  select count(*), count(distinct (c->>'component'))
    into v_count, v_distinct
    from jsonb_array_elements(p_components) as c;

  if v_count < 1 then
    raise exception 'COMPONENTS_REQUIRED' using errcode = '23514',
      detail = 'A subject needs at least one component before marks can be entered against it.';
  end if;
  if v_distinct <> v_count then
    raise exception 'COMPONENT_DUPLICATED' using errcode = '23514';
  end if;

  -- AC2, in the acceptance criteria's own words, ahead of chk_pass_le_max.
  select (c->>'component') as component,
         (c->>'max_marks')::int as max_marks,
         (c->>'pass_marks')::int as pass_marks
    into v_bad
    from jsonb_array_elements(p_components) as c
   where (c->>'pass_marks')::int > (c->>'max_marks')::int
   limit 1;
  if found then
    raise exception 'pass marks cannot exceed maximum marks'
      using errcode = '23514',
            detail = format('%s: pass %s of a maximum of %s',
                            v_bad.component, v_bad.pass_marks, v_bad.max_marks);
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_components) as c
     where (c->>'max_marks')::int <= 0 or (c->>'pass_marks')::int < 0
  ) then
    raise exception 'MARKS_OUT_OF_RANGE' using errcode = '23514',
      detail = 'Maximum marks must be above zero and pass marks cannot be negative.';
  end if;

  select es.id into v_id
    from public.exam_subject es
   where es.exam_term_id = p_exam_term_id and es.class_subject_id = p_class_subject_id;
  if v_id is not null then
    if (select count(*) from public.exam_subject_component c where c.exam_subject_id = v_id) = v_count
       and not exists (
         (select c.component::text, c.max_marks, c.pass_marks, c.sequence::int
            from public.exam_subject_component c where c.exam_subject_id = v_id)
         except
         (select n.value->>'component', (n.value->>'max_marks')::int, (n.value->>'pass_marks')::int, n.ordinality::int
            from jsonb_array_elements(p_components) with ordinality as n(value, ordinality))
       ) then
      return v_id;
    end if;

    select count(*) into v_locked from public.mark_lock l where l.exam_subject_id = v_id;
    if v_locked > 0 then
      raise exception 'PAPER_HAS_APPROVED_MARKS' using errcode = '55000',
        detail = format('Marks for this paper are approved in %s section%s.', v_locked, case when v_locked = 1 then '' else 's' end);
    end if;

    select m.component_code::text into v_part
      from public.mark_entry m
     where m.exam_subject_id = v_id and m.marks_obtained is not null
       and m.component_code::text not in (select n->>'component' from jsonb_array_elements(p_components) n)
     limit 1;
    if v_part is not null then
      raise exception 'COMPONENT_HAS_MARKS' using errcode = '55000',
        detail = format('Marks are already entered for the %s part.', v_part);
    end if;

    select m.component_code::text as part, max(m.marks_obtained) as top, (n->>'max_marks')::int as new_max
      into v_over
      from public.mark_entry m
      join jsonb_array_elements(p_components) n on n->>'component' = m.component_code::text
     where m.exam_subject_id = v_id and m.marks_obtained is not null
     group by m.component_code, (n->>'max_marks')::int
    having max(m.marks_obtained) > (n->>'max_marks')::int
     limit 1;
    if found then
      raise exception 'MAX_BELOW_ENTERED_MARKS' using errcode = '55000',
        detail = format('%s: the highest mark entered is %s, above the new maximum of %s.',
                        v_over.part, trim(to_char(v_over.top, 'FM999990.##')), v_over.new_max);
    end if;
  end if;

  insert into public.exam_subject (tenant_id, campus_id, exam_term_id, class_subject_id)
  values (v_tenant_id, v_term.campus_id, p_exam_term_id, p_class_subject_id)
  on conflict (exam_term_id, class_subject_id) do update set exam_term_id = excluded.exam_term_id
  returning id into v_id;

  delete from public.exam_subject_component where exam_subject_id = v_id;

  insert into public.exam_subject_component (
    tenant_id, exam_subject_id, component, max_marks, pass_marks, sequence
  )
  select v_tenant_id,
         v_id,
         (c.value->>'component')::public.mark_component_code,
         (c.value->>'max_marks')::int,
         (c.value->>'pass_marks')::int,
         c.ordinality::smallint
    from jsonb_array_elements(p_components) with ordinality as c(value, ordinality);

  return v_id;
end;
$function$;

-- Deleting a paper deletes every mark, absence and approval recorded against it, so it is
-- refused once any exist.
CREATE OR REPLACE FUNCTION public.delete_exam_subject(p_exam_subject_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_campus_id  uuid;
  v_term_id    uuid;
  v_subject_id uuid;
  v_marks      int;
  v_absences   int;
begin
  if v_tenant_id is null
     or app.auth_role() not in (
       'super_admin', 'owner', 'principal', 'exam_controller',
       'subject_teacher', 'class_teacher', 'head_of_department'
     ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select es.campus_id, es.exam_term_id, cs.subject_id
    into v_campus_id, v_term_id, v_subject_id
    from public.exam_subject es
    join public.class_subject cs on cs.id = es.class_subject_id
   where es.id = p_exam_subject_id and es.tenant_id = v_tenant_id;

  if v_campus_id is null then
    raise exception 'EXAM_SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner')
     and not (v_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if app.auth_role() in ('subject_teacher', 'class_teacher') then
    if not exists (
      select 1 from public.section_subject_teacher sst
       where sst.tenant_id = v_tenant_id
         and sst.campus_id = v_campus_id
         and sst.subject_id = v_subject_id
         and sst.staff_id = (select auth.uid())
    ) and not exists (
      select 1 from public.timetable_slot sl
       where sl.tenant_id = v_tenant_id
         and sl.campus_id = v_campus_id
         and sl.subject_id = v_subject_id
         and sl.staff_id = (select auth.uid())
    ) then
      raise exception 'TEACHER_NOT_ASSIGNED_TO_SUBJECT' using errcode = '42501',
        detail = 'Teachers can only delete assessment setup for subjects assigned to them.';
    end if;
  end if;

  if app.fn_exam_term_weight_frozen(v_term_id) then
    raise exception 'exam setup is locked by approved marks — raise a result-recompute request'
      using errcode = '42501';
  end if;

  if exists (select 1 from public.mark_lock l where l.exam_subject_id = p_exam_subject_id) then
    raise exception 'PAPER_HAS_APPROVED_MARKS' using errcode = '55000',
      detail = 'Marks for this paper are approved.';
  end if;
  select count(*) into v_marks from public.mark_entry m
   where m.exam_subject_id = p_exam_subject_id and m.marks_obtained is not null;
  select count(*) into v_absences from public.exam_attendance a
   where a.exam_subject_id = p_exam_subject_id and a.status <> 'present';
  if v_marks + v_absences > 0 then
    raise exception 'PAPER_HAS_MARKS' using errcode = '55000',
      detail = format('%s mark%s and %s absence or exemption record%s are entered for this paper.',
                      v_marks, case when v_marks = 1 then '' else 's' end,
                      v_absences, case when v_absences = 1 then '' else 's' end);
  end if;

  delete from public.exam_subject where id = p_exam_subject_id;
end;
$function$;

-- ── 3. the mark sheet shows marks only to those the marks table lets read them (ACAD-02) ──────
-- The exam office and the subject's own teacher, as mark_entry's own policy says. Anyone else
-- of the campus still gets the roster, read-only, with every mark blank.
CREATE OR REPLACE FUNCTION public.fn_mark_entry_sheet(p_exam_term_id uuid, p_section_id uuid, p_subject_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_readiness jsonb;
  v_es_id     uuid;
  v_campus_id uuid;
  v_students  jsonb;
  v_lock      jsonb;
  v_glass     jsonb;
  v_ocr       jsonb;
  -- Scalars rather than a record: the students query below reads the job id
  -- unconditionally, and an unassigned record would raise on a section with no
  -- exam subject at all.
  v_job_id    uuid;
  v_job_stat  public.ocr_job_status;
  v_job_comp  public.mark_component_code;
  v_job_eng   text;
  v_total     integer := 0;
  v_reviewed  integer := 0;
  v_has_lock  boolean := false;
  v_open      boolean := false;
  v_can_read  boolean := true;
begin
  v_readiness := public.fn_exam_entry_readiness(p_exam_term_id, p_section_id, p_subject_id);
  v_es_id := nullif(v_readiness ->> 'exam_subject_id', '')::uuid;
  v_can_read := v_es_id is null or app.fn_can_enter_marks(v_es_id, p_section_id);

  select campus_id into v_campus_id from public.class_section where id = p_section_id;

  if v_es_id is not null then
    select jsonb_build_object(
             'locked_at',       l.locked_at,
             'locked_by',       l.locked_by,
             'locked_by_name',  u.full_name,
             'unlock_state',    l.unlock_state,
             'candidate_count', l.candidate_count,
             'mark_count',      l.mark_count,
             'result_stale_at', l.result_stale_at
           )
      into v_lock
      from public.mark_lock l
      left join public.app_user u on u.user_id = l.locked_by
     where l.exam_subject_id = v_es_id and l.section_id = p_section_id;
    v_has_lock := v_lock is not null;
    v_open := app.fn_break_glass_open(v_es_id, p_section_id);

    if v_open then
      select jsonb_build_object(
               'request_id',        r.id,
               'reason',            r.reason,
               'approved_at',       r.approved_at,
               'expires_at',        r.expires_at,
               'approved_by_name',  ap.full_name,
               'requested_by_name', rq.full_name
             )
        into v_glass
        from public.mark_unlock_request r
        left join public.app_user ap on ap.user_id = r.approved_by
        left join public.app_user rq on rq.user_id = r.requested_by
       where r.exam_subject_id = v_es_id
         and r.section_id = p_section_id
         and r.status = 'approved'
         and r.expires_at > clock_timestamp();
    end if;

    -- FR-I14. At most one, by uq_ocr_job_open — and only ever one component's
    -- worth, because a job is one pile of paper.
    select j.id, j.status, j.component_code, j.engine
      into v_job_id, v_job_stat, v_job_comp, v_job_eng
      from public.ocr_mark_job j
     where j.exam_subject_id = v_es_id
       and j.section_id = p_section_id
       and j.status in ('pending', 'ready')
     limit 1;

    if v_job_id is not null then
      select t.total, t.reviewed into v_total, v_reviewed
        from app.fn_ocr_review_progress(v_job_id) t;
      v_ocr := jsonb_build_object(
        'job_id',         v_job_id,
        'status',         v_job_stat,
        'component',      v_job_comp,
        'engine',         v_job_eng,
        'script_count',   v_total,
        'reviewed_count', v_reviewed,
        'can_promote',    v_total > 0 and v_reviewed = v_total
      );
    end if;
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'enrolment_id',      s.enrolment_id,
               'roll_no',           s.roll_no,
               'student_name',      s.student_name,
               'gr_number',         s.gr_number,
               'marks',             s.marks,
               'mark_sources',      s.mark_sources,
               'status',            s.mark_status,
               'attendance_status', s.attendance_status,
               'absence_reason',    s.absence_reason,
               'report_symbol',     s.report_symbol,
               'ocr_questions',     s.ocr_questions
             )
             order by s.roll_no nulls last, s.student_name
           ),
           '[]'::jsonb
         )
    into v_students
    from (
      select e.id                as enrolment_id,
             e.roll_no,
             st.name_en          as student_name,
             st.gr_number,
             coalesce(
               (select jsonb_object_agg(m.component_code, m.marks_obtained)
                  from public.mark_entry m
                 where m.exam_subject_id = v_es_id and m.enrolment_id = e.id and v_can_read),
               '{}'::jsonb
             )                   as marks,
             -- FR-I14: which of these numbers a machine produced, so the grid
             -- can say so in the cell rather than in a tooltip nobody opens.
             coalesce(
               (select jsonb_object_agg(m.component_code, m.source)
                  from public.mark_entry m
                 where m.exam_subject_id = v_es_id and m.enrolment_id = e.id and v_can_read),
               '{}'::jsonb
             )                   as mark_sources,
             (select max(m.status::text)
                from public.mark_entry m
               where m.exam_subject_id = v_es_id and m.enrolment_id = e.id and v_can_read) as mark_status,
             coalesce(a.status::text, 'present')                            as attendance_status,
             a.reason::text                                                 as absence_reason,
             case a.status
               when 'absent'   then 'AB'
               when 'exempt'   then 'EX'
               when 'debarred' then 'DEB'
               else null
             end                                                            as report_symbol,
             coalesce(
               (select jsonb_agg(
                         jsonb_build_object(
                           'question_no', sg.question_no,
                           'ocr_value',   sg.ocr_value,
                           'confidence',  sg.confidence,
                           'final_value', lv.final_value,
                           'reviewed',    lv.final_value is not null,
                           'actor_name',  lv.actor_name,
                           'acted_at',    lv.acted_at
                         ) order by sg.question_no)
                  from public.ocr_mark_suggestion sg
                  left join lateral (
                    select r.final_value, r.acted_at, u.full_name as actor_name
                      from public.ocr_review_action r
                      left join public.app_user u on u.user_id = r.actor_id
                     where r.job_id = sg.job_id
                       and r.enrolment_id = sg.enrolment_id
                       and r.question_no = sg.question_no
                     order by r.acted_at desc, r.id desc
                     limit 1
                  ) lv on true
                 where sg.job_id = v_job_id and sg.enrolment_id = e.id and v_can_read),
               '[]'::jsonb
             )                   as ocr_questions
        from public.enrolment e
        join public.student st on st.id = e.student_id
        left join public.exam_attendance a
          on a.exam_subject_id = v_es_id and a.enrolment_id = e.id and v_can_read
       where e.section_id = p_section_id
         and e.status = 'active'
         and e.deleted_at is null
         and st.deleted_at is null
    ) s;

  return v_readiness
    || jsonb_build_object(
         'can_read_marks', v_can_read,
         'can_enter',      app.fn_can_enter_marks(v_es_id, p_section_id)
                             and (not v_has_lock or v_open),
         'mark_precision', app.fn_mark_precision(v_campus_id),
         'can_exempt',     app.auth_tenant_id() is null
                             or app.auth_role() in ('super_admin', 'owner', 'principal',
                                                    'vice_principal', 'exam_controller'),
         -- Still true during a window: the set IS signed off, it is simply
         -- open for the next few minutes and every keystroke is being recorded.
         'is_locked',      v_has_lock,
         'lock',           v_lock,
         'break_glass',    v_glass,
         'ocr',            v_ocr,
         'can_approve',    app.auth_tenant_id() is null
                             or app.auth_role() in ('super_admin', 'owner', 'principal', 'exam_controller'),
         'students',       v_students
       );
end;
$function$;
