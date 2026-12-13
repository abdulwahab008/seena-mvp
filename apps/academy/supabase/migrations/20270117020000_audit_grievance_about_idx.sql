create index concurrently if not exists idx_staff_grievance_about on public.staff_grievance (about_user_id) where about_user_id is not null;
