-- A staff member with a username (e.g. bilal006) could sign in only on their school's own link
-- (/login?school=code) or by typing bilal006@code. On the plain sign-in page the bare username was sent
-- to Supabase as if it were an email and always failed as a wrong password. When the username belongs to
-- exactly one active login across all schools, the plain page now finds it; when two schools use the same
-- username, nothing is guessed and the school's link is still needed.
create or replace function public.resolve_username_anywhere(p_username text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select min(u.email::text)
    from public.app_user a
    join public.tenant t on t.id = a.tenant_id and t.status = 'active' and t.deleted_at is null
    join auth.users u on u.id = a.user_id
   where a.username = lower(trim(p_username))::public.citext and a.status = 'active'
  having count(*) = 1;
$$;
revoke execute on function public.resolve_username_anywhere(text) from public, anon, authenticated;
grant execute on function public.resolve_username_anywhere(text) to service_role;
