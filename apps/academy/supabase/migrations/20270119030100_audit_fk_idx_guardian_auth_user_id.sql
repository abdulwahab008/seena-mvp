-- Audit step 3.35 (DB-05): the parent portal's access check finds the signed-in parent's record by this column on every request.
create index concurrently if not exists idx_fk_guardian_auth_user_id
  on public.guardian (auth_user_id)
  where auth_user_id is not null;
