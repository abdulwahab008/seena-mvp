-- Audit step 2.27, part 2 (HR-15): a storekeeper and a hostel warden.
--
-- What was wrong
--   The school shop and stores had no role of their own. The database let the librarian keep
--   stock (items, stores, goods received, stock counts) and the admissions officer sell at the
--   counter, and the menu showed neither of them the pages; whoever ran the shop was given the
--   accountant's login. A hostel warden had access only by being named on a block, which no menu
--   knew about, so a full-time warden was given a vice principal's login.
--
-- What this does
--   1. Adds both roles to every school's role list.
--   2. Hostel warden: the same reach inside the hostel as a principal has at that campus
--      (blocks and beds, allocations, mess, roll call, gate passes, visitors). Not hostel fees,
--      and not creating or changing blocks and rooms: those keep their own, narrower checks.
--   3. Storekeeper, at their own campus: everything the librarian could already do with stock,
--      moving stock between stores, and selling at the counter (sales, returns, uniform and book
--      entitlements, receipts). Not purchase approval, shop settings or the profit report.
--
-- Nobody gains access by this migration: the roles are new and no one holds them. Every other
-- role's access is unchanged. The menus are brought in line in lib/navigation.ts.

-- ── 1. the role list ───────────────────────────────────────────────────────────────────────────

insert into public.role (tenant_id, code, name, is_system)
select null, v.code, v.name, true
  from (values ('storekeeper', 'Storekeeper'), ('hostel_warden', 'Hostel Warden')) as v(code, name)
 where not exists (select 1 from public.role r where r.tenant_id is null and r.code = v.code);

insert into public.role (tenant_id, code, name, name_ur, is_system)
select t.id, tmpl.code, tmpl.name, tmpl.name_ur, true
  from public.tenant t
 cross join public.role tmpl
 where tmpl.tenant_id is null and tmpl.code in ('storekeeper', 'hostel_warden')
   and not exists (select 1 from public.role r where r.tenant_id = t.id and r.code = tmpl.code);

-- ── 2. hostel warden ───────────────────────────────────────────────────────────────────────────

-- As before, plus the role. A member of staff named as a block's warden keeps the access that
-- gives them, whatever their role.
create or replace function app.fn_hostel_staff(p_tenant uuid, p_campus uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_tenant = app.auth_tenant_id()
     and (app.auth_role() in ('owner', 'super_admin')
          or (p_campus = any (app.auth_campus_ids())
              and (app.auth_role() in ('principal', 'vice_principal', 'hostel_warden')
                   or exists (select 1 from public.hostel_block b join public.staff s on s.id = b.warden_staff_id
                               where b.tenant_id = p_tenant and b.campus_id = p_campus and s.user_id = (select auth.uid())))));
$$;

-- Whether the signed-in user is named as the warden of a block. The staff menu uses it to show
-- the hostel pages to a teacher who is also a warden.
create or replace function public.am_i_hostel_warden()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.hostel_block b join public.staff s on s.id = b.warden_staff_id
                  where b.tenant_id = app.auth_tenant_id() and s.user_id = (select auth.uid()));
$$;
revoke execute on function public.am_i_hostel_warden() from public, anon;
grant execute on function public.am_i_hostel_warden() to authenticated;

-- ── 3. storekeeper ─────────────────────────────────────────────────────────────────────────────

-- What a storekeeper reads. Each rule is the one in force with 'storekeeper' added to its list.
alter policy inv_item_tenant_read on public.inv_item
  using (tenant_id = (select app.auth_tenant_id())
         and (select app.auth_role()) in ('owner', 'super_admin', 'accountant', 'librarian', 'principal', 'vice_principal', 'admissions_officer', 'storekeeper'));

alter policy inv_campus_scope on public.inv_store
  using (tenant_id = (select app.auth_tenant_id())
         and (select app.auth_role()) in ('owner', 'super_admin', 'accountant', 'librarian', 'principal', 'vice_principal', 'admissions_officer', 'storekeeper')
         and ((select app.auth_role()) in ('owner', 'super_admin') or campus_id = any ((select app.auth_campus_ids())::uuid[])));

alter policy inv_movement_campus_scope on public.inv_stock_movement
  using (tenant_id = (select app.auth_tenant_id())
         and (select app.auth_role()) in ('owner', 'super_admin', 'accountant', 'librarian', 'principal', 'vice_principal', 'admissions_officer', 'storekeeper')
         and ((select app.auth_role()) in ('owner', 'super_admin') or campus_id = any ((select app.auth_campus_ids())::uuid[])));

alter policy inv_reorder_alert_campus_scope on public.inv_reorder_alert
  using (tenant_id = (select app.auth_tenant_id())
         and (select app.auth_role()) in ('owner', 'super_admin', 'accountant', 'librarian', 'principal', 'vice_principal', 'storekeeper')
         and ((select app.auth_role()) in ('owner', 'super_admin') or campus_id = any ((select app.auth_campus_ids())::uuid[])));

alter policy inv_sale_campus_scope on public.inv_sale
  using (tenant_id = (select app.auth_tenant_id())
         and (select app.auth_role()) in ('owner', 'super_admin', 'accountant', 'admissions_officer', 'principal', 'vice_principal', 'storekeeper')
         and ((select app.auth_role()) in ('owner', 'super_admin') or campus_id = any ((select app.auth_campus_ids())::uuid[])));

alter policy inv_entitlement_read on public.inv_student_entitlement
  using (tenant_id = (select app.auth_tenant_id())
         and ((select app.auth_role()) in ('owner', 'super_admin', 'accountant', 'admissions_officer', 'principal', 'vice_principal', 'storekeeper')
              or student_id = any ((select app.auth_guardian_student_ids())::uuid[])));

alter policy purchase_order_scope on public.purchase_order
  using (tenant_id = (select app.auth_tenant_id())
         and (select app.auth_role()) in ('owner', 'super_admin', 'principal', 'vice_principal', 'accountant', 'librarian', 'storekeeper')
         and ((select app.auth_role()) in ('owner', 'super_admin') or campus_id = any ((select app.auth_campus_ids())::uuid[])));

alter policy goods_receipt_scope on public.goods_receipt
  using (tenant_id = (select app.auth_tenant_id())
         and (select app.auth_role()) in ('owner', 'super_admin', 'principal', 'vice_principal', 'accountant', 'librarian', 'storekeeper')
         and ((select app.auth_role()) in ('owner', 'super_admin') or campus_id = any ((select app.auth_campus_ids())::uuid[])));

-- What a storekeeper does. Twelve functions decide by a list of roles written inside them. Rather
-- than repeat their 550 lines here with one word added (and risk a copy drifting from the
-- original), each function's current definition is read, 'storekeeper' is added to that one list,
-- and the function is put back. Its grants and everything else stay as they were. If a function
-- does not contain the list it is expected to, the migration stops instead of guessing.
do $$
declare
  r     record;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      -- stock keeping: the list the librarian is on
      ('create_inv_item',     $q$('owner', 'super_admin', 'accountant', 'librarian')$q$),
      ('update_inv_item',     $q$('owner', 'super_admin', 'accountant', 'librarian')$q$),
      ('create_inv_store',    $q$('owner', 'super_admin', 'accountant', 'librarian')$q$),
      ('post_goods_receipt',  $q$('owner', 'super_admin', 'accountant', 'librarian')$q$),
      ('post_stock_variance', $q$('owner', 'super_admin', 'accountant', 'librarian')$q$),
      ('post_stock_movement', $q$('owner', 'super_admin', 'accountant', 'librarian')$q$),
      -- moving stock between stores
      ('transfer_stock',      $q$('owner', 'super_admin', 'accountant')$q$),
      -- the counter: the list the admissions officer is on
      ('create_sale',               $q$('owner', 'super_admin', 'accountant', 'admissions_officer')$q$),
      ('get_sale_context',          $q$('owner', 'super_admin', 'accountant', 'admissions_officer')$q$),
      ('grant_student_entitlement', $q$('owner', 'super_admin', 'accountant', 'admissions_officer')$q$),
      ('return_sale_items',         $q$('owner', 'super_admin', 'accountant', 'admissions_officer')$q$),
      ('get_sale_receipt',          $q$('owner', 'super_admin', 'accountant', 'admissions_officer', 'principal', 'vice_principal')$q$)
    ) as f(name, roles)
  loop
    if (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = r.name) <> 1 then
      raise exception 'expected exactly one public.%()', r.name;
    end if;
    select pg_catalog.pg_get_functiondef(p.oid) into v_def
      from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = r.name;
    if position('''storekeeper''' in v_def) > 0 then
      continue; -- already done
    end if;
    -- The list appears once, in the function's role check.
    if (length(v_def) - length(replace(v_def, r.roles, ''))) / length(r.roles) <> 1 then
      raise exception 'public.%() does not contain the role list % exactly once', r.name, r.roles;
    end if;
    v_new := replace(v_def, r.roles, left(r.roles, length(r.roles) - 1) || ', ''storekeeper'')');
    execute v_new;
  end loop;
end;
$$;
