-- A new school's first session was named for April to March ("2026-27") but dated
-- January to December, and a session's dates cannot be edited afterwards. Start it
-- on 1 April of the school year that today falls in, so name and dates agree.

CREATE OR REPLACE FUNCTION public.provision_tenant(p_slug text, p_legal_name text, p_owner_email text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid;
  v_campus_id uuid;
begin
  if p_slug !~ '^[a-z0-9][a-z0-9-]{2,49}$' then
    raise exception 'TENANT_SLUG_INVALID' using errcode = '22023';
  end if;

  if exists (select 1 from public.tenant where lower(slug) = lower(p_slug)) then
    raise exception 'TENANT_SLUG_TAKEN' using errcode = '23505';
  end if;

  insert into public.tenant (slug, name, legal_name, status)
  values (p_slug, p_legal_name, p_legal_name, 'provisioning')
  returning id into v_tenant_id;

  perform public.seed_tenant_roles(v_tenant_id);
  perform public.seed_default_class_levels(v_tenant_id);
  perform public.seed_default_message_templates(v_tenant_id);
  perform public.seed_onboarding_progress(v_tenant_id);
  perform public.seed_default_expense_heads(v_tenant_id);

  insert into public.campus (tenant_id, code, name)
  values (v_tenant_id, 'MAIN', p_legal_name)
  returning id into v_campus_id;

  insert into public.academic_session (tenant_id, campus_id, name, starts_on, ends_on, is_current, status)
  values (
    v_tenant_id,
    v_campus_id,
    to_char(current_date - interval '3 months', 'YYYY') || '-' || to_char(current_date + interval '9 months', 'YY'),
    make_date(extract(year from current_date - interval '3 months')::int, 4, 1),
    make_date(extract(year from current_date + interval '9 months')::int, 3, 31),
    true,
    'active'
  );

  insert into public.tenant_invitation (tenant_id, email, app_role)
  values (v_tenant_id, p_owner_email, 'owner');

  update public.tenant set status = 'active' where id = v_tenant_id;

  return v_tenant_id;
end;
$function$;
