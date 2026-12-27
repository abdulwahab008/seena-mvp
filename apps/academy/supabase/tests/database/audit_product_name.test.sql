-- pgTAP test for 20270121020000_audit_sample_portal_link.sql (audit finding UX-13).
begin;
select plan(2);

select is(
  (select count(*)::int from public.template_placeholder where sample_value ilike '%seena%' or description ilike '%seena%'),
  0,
  'UX-13: no sample shown in the template editor carries the old product name');
select is(
  (select count(*)::int from public.template_placeholder where token = 'portal_link' and sample_value = 'https://portal.example.edu.pk'),
  3,
  'UX-13: the portal link sample is a neutral example for all three audiences');

select * from finish();
rollback;
