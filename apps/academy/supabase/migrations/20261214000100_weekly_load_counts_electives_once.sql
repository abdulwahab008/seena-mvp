-- The weekly load counted every subject in an elective group, though a group's subjects run side by
-- side: Biology 3 or Computer 2 is 3 periods of the week, not 5. An elective group now counts once,
-- by its subject with the most periods, as auto-fill places it. Alternates (Islamiyat or Ethics)
-- still count once, now by the larger of the pair rather than whichever row came first.
create or replace view public.v_class_weekly_period_load
with (security_invoker = true) as
with grouped as (
  select
    cs.tenant_id, cs.campus_id, cs.session_id, cs.class_level_id, cs.stream_id,
    coalesce('bucket:' || cs.elective_bucket, coalesce(s.alternate_of_subject_id, s.id)::text) as period_group,
    max(cs.weekly_periods) as weekly_periods
  from public.class_subject cs
  join public.subject s on s.id = cs.subject_id
  group by 1, 2, 3, 4, 5, 6
)
select tenant_id, campus_id, session_id, class_level_id, stream_id, sum(weekly_periods)::int as total_weekly_periods
  from grouped
 group by tenant_id, campus_id, session_id, class_level_id, stream_id;
