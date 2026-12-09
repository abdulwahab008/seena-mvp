-- Timetable editing:
-- * Move a lesson to another period of the same class; onto another lesson, the two swap. The moved
--   lessons go through the normal save checks, so a clash refuses the whole move.
-- * A draft can be deleted.
-- * "Make changes" names the copy "Term 1 (changes 9 Dec)" instead of piling up "(rev) (rev)".

CREATE OR REPLACE FUNCTION public.clone_timetable_version(p_version_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_source    public.timetable_version%rowtype;
  v_new_id    uuid;
  v_next_no   smallint;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_source from public.timetable_version where id = p_version_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_source.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select coalesce(max(version_no), 0) + 1 into v_next_no
    from public.timetable_version where campus_id = v_source.campus_id and session_id = v_source.session_id;

  insert into public.timetable_version (tenant_id, campus_id, session_id, shift, name, status, version_no)
  values (v_tenant_id, v_source.campus_id, v_source.session_id, v_source.shift, regexp_replace(v_source.name, '( \(rev\)| \(changes [^)]*\))+$', '') || ' (changes ' || to_char(app.fn_karachi_today(), 'FMDD Mon') || ')', 'DRAFT', v_next_no)
  returning id into v_new_id;

  -- Clone parallel groups first, remapping old id -> new id, so the
  -- cloned slots below point at the NEW version's own group rows —
  -- never left referencing the source version's (see this migration's
  -- own header for the bug this fixes).
  -- authenticated's session preloads the safeupdate extension (blocks any
  -- UPDATE/DELETE with no WHERE clause) — "where true" satisfies it without
  -- changing which rows get cleared.
  create temporary table if not exists tmp_parallel_group_remap (old_id uuid primary key, new_id uuid) on commit drop;
  delete from tmp_parallel_group_remap where true;
  insert into tmp_parallel_group_remap (old_id, new_id)
  select pg.id, gen_random_uuid() from public.timetable_parallel_group pg where pg.timetable_version_id = p_version_id;

  insert into public.timetable_parallel_group (id, tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no, elective_bucket)
  select r.new_id, pg.tenant_id, pg.campus_id, v_new_id, pg.section_id, pg.weekday, pg.period_no, pg.elective_bucket
    from public.timetable_parallel_group pg
    join tmp_parallel_group_remap r on r.old_id = pg.id
   where pg.timetable_version_id = p_version_id;

  insert into public.timetable_slot (
    tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no,
    subject_id, staff_id, room_id, elective_bucket, parallel_group_id, note
  )
  select ts.tenant_id, ts.campus_id, v_new_id, ts.section_id, ts.weekday, ts.period_no,
         ts.subject_id, ts.staff_id, ts.room_id, ts.elective_bucket, r.new_id, ts.note
    from public.timetable_slot ts
    left join tmp_parallel_group_remap r on r.old_id = ts.parallel_group_id
   where ts.timetable_version_id = p_version_id;

  return v_new_id;
end;
$function$;

-- Existing copies get the same kind of name.
update public.timetable_version
   set name = regexp_replace(name, '( \(rev\))+$', '') || ' (changes ' || to_char(created_at at time zone 'Asia/Karachi', 'FMDD Mon') || ')'
 where name like '% (rev)';

create function public.move_timetable_lesson(p_version_id uuid, p_section_id uuid, p_from_weekday smallint, p_from_period smallint,
                                             p_to_weekday smallint, p_to_period smallint)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_from public.timetable_slot%rowtype;
  v_to   public.timetable_slot%rowtype;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'exam_controller') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_from from public.timetable_slot
   where timetable_version_id = p_version_id and section_id = p_section_id and weekday = p_from_weekday and period_no = p_from_period;
  if not found then
    raise exception 'LESSON_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_from.parallel_group_id is not null
     or exists (select 1 from public.timetable_slot where timetable_version_id = p_version_id and section_id = p_section_id
                  and weekday = p_to_weekday and period_no = p_to_period and parallel_group_id is not null) then
    raise exception 'GROUP_LESSON_MOVE' using errcode = '23514';
  end if;
  select * into v_to from public.timetable_slot
   where timetable_version_id = p_version_id and section_id = p_section_id and weekday = p_to_weekday and period_no = p_to_period;

  -- A lesson saved with an override keeps its reason when it moves.
  -- clear_timetable_slot checks the caller, the campus and that the timetable is a draft.
  perform public.clear_timetable_slot(p_version_id, p_section_id, p_from_weekday, p_from_period);
  perform public.clear_timetable_slot(p_version_id, p_section_id, p_to_weekday, p_to_period);
  perform public.upsert_timetable_slot(p_version_id, p_section_id, p_to_weekday, p_to_period, v_from.subject_id, v_from.staff_id, v_from.room_id,
                                       p_note => v_from.note,
                                       p_override_reason => coalesce((select o.reason from public.teach_scope_override o where o.assignment_type = 'timetable_slot' and o.assignment_id = v_from.id), 'Moved in the timetable'));
  if v_to.id is not null then
    perform public.upsert_timetable_slot(p_version_id, p_section_id, p_from_weekday, p_from_period, v_to.subject_id, v_to.staff_id, v_to.room_id,
                                         p_note => v_to.note,
                                       p_override_reason => coalesce((select o.reason from public.teach_scope_override o where o.assignment_type = 'timetable_slot' and o.assignment_id = v_to.id), 'Moved in the timetable'));
  end if;
  return v_to.id is not null;
end;
$$;
revoke all on function public.move_timetable_lesson(uuid, uuid, smallint, smallint, smallint, smallint) from public, anon;
grant execute on function public.move_timetable_lesson(uuid, uuid, smallint, smallint, smallint, smallint) to authenticated;

create function public.delete_timetable_draft(p_version_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  -- Clearing checks the caller, the campus and that it is a draft.
  perform public.clear_section_timetable(p_version_id);
  delete from public.timetable_room_capacity_warning where timetable_version_id = p_version_id;
  delete from public.timetable_version where id = p_version_id and status = 'DRAFT';
end;
$$;
revoke all on function public.delete_timetable_draft(uuid) from public, anon;
grant execute on function public.delete_timetable_draft(uuid) to authenticated;
