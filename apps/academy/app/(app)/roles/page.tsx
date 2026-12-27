import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { allRows } from '@/lib/supabase/all-rows';
import { schoolFeatureState } from '@/lib/features-server';
import { everyoneReach, staffRoleReach } from '@/lib/role-reach';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { EarlierCustomRoles, type CustomRole } from './roles-view';

export const metadata = { title: 'Roles' };

/**
 * What each role can open (audit finding HR-07).
 *
 * This page used to let a school create "custom roles" from a list of permissions. The app decides
 * what a person may do from their built-in role, in the menu and in the database, so a custom role
 * changed nothing, and there was no screen to give one to anybody. Offering it told a principal
 * they had restricted someone when they had not. The page now shows what the built-in roles
 * actually open, which is what someone choosing a role for a new member of staff needs to see.
 *
 * Custom roles made earlier are listed so they can be removed. The database functions behind them
 * are untouched (supabase/migrations/20260801100000_custom_role_creation.sql).
 */
export default async function RolesPage() {
  const supabase = await supabaseServer();
  const [{ features, known }, people, { data: custom }] = await Promise.all([
    schoolFeatureState(),
    // Staff logins only: parents and students have accounts too, and far more of them.
    allRows((from, to) => supabase.rpc('list_user_accounts').not('app_role', 'in', '(parent,student,none)').order('user_id').range(from, to)),
    supabase.from('role').select('id, code, name, role_permission(permission_code)').not('tenant_id', 'is', null).eq('is_system', false).is('deleted_at', null).order('name'),
  ]);

  const holders = new Map<string, number>();
  for (const p of people.data ?? []) if (p.active) holders.set(p.app_role, (holders.get(p.app_role) ?? 0) + 1);

  const roles = staffRoleReach(known ? features : undefined);
  const forEveryone = everyoneReach(known ? features : undefined);

  const customRoles: CustomRole[] = (custom ?? []).map((r) => ({
    id: r.id as string,
    code: r.code as string,
    name: r.name as string,
    permissions: ((r.role_permission ?? []) as { permission_code: string }[]).length,
  }));
  const { data: holderRows } = customRoles.length
    ? await supabase.rpc('custom_role_holder_counts', { p_role_ids: customRoles.map((r) => r.id) })
    : { data: [] };
  const holdersByRole = new Map((holderRows ?? []).map((h) => [h.role_id, h.holders ?? 0] as const));
  const counts = customRoles.map((r) => [r.id, holdersByRole.get(r.id) ?? 0] as const);

  return (
    <div className="space-y-6" data-testid="roles-view">
      <PageHeader
        title="Roles"
        description="What each role can open. A person has one role; you choose it when you invite them, and can change it on the Users page."
        actions={
          <Link href="/users" className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted" data-testid="roles-to-users">
            Go to Users
          </Link>
        }
      />

      <p className="text-sm text-muted-foreground" data-testid="roles-everyone">
        Every member of staff has: {forEveryone.join(', ')}. The table lists what each role opens beyond that. A role limited to a campus sees only that campus.
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        {roles.map((r) => (
          <Card key={r.role} data-testid={`role-reach-${r.role}`}>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-baseline justify-between gap-3 text-base">
                <span>{r.label}</span>
                <span className="text-xs font-normal text-muted-foreground" data-testid={`role-people-${r.role}`}>
                  {holders.get(r.role) ?? 0} {(holders.get(r.role) ?? 0) === 1 ? 'person' : 'people'}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {r.areas.length === 0 ? (
                <p className="text-muted-foreground">Nothing beyond what every member of staff has.</p>
              ) : (
                <>
                  <p className="text-muted-foreground">
                    {r.pageCount} {r.pageCount === 1 ? 'page' : 'pages'} in {r.areas.map((a) => a.label).join(', ')}.
                  </p>
                  <details>
                    <summary className="cursor-pointer text-primary">Show the pages</summary>
                    <ul className="mt-2 space-y-1" data-testid={`role-pages-${r.role}`}>
                      {r.areas.map((a) => (
                        <li key={a.id}>
                          <span className="font-medium">{a.label}:</span> {a.pages.join(', ')}
                        </li>
                      ))}
                    </ul>
                  </details>
                </>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="text-sm text-muted-foreground">
        If a post at your school does not fit any of these, tell Classora support which post is missing. New roles are added for every school, as Storekeeper and Hostel Warden were.
      </p>

      {customRoles.length > 0 && <EarlierCustomRoles roles={customRoles} holderCounts={Object.fromEntries(counts)} />}
    </div>
  );
}
