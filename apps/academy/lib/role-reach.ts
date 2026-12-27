import { isFeatureEnabled, type FeatureSet } from '@/lib/features';
import { NAV_SECTIONS, navSectionsForRole, type NavSection } from '@/lib/navigation';
import { STAFF_ROLE_OPTIONS, roleLabel } from '@/lib/staff-roles';

/**
 * What each built-in role is shown in the staff menu, for the Roles screen (audit finding HR-07).
 *
 * It is drawn from the menu itself (lib/navigation.ts), so it cannot say something different from
 * what a person with that role sees after signing in. Pages of a module the school has switched
 * off are left out.
 */
export type RoleReach = {
  role: string;
  label: string;
  /** Pages every member of staff has (dashboard, their own work, notifications): not repeated per role. */
  areas: { id: string; label: string; pages: string[] }[];
  pageCount: number;
};

function pagesOf(section: NavSection, features: FeatureSet | undefined): string[] {
  return section.items
    .filter((item) => !features || isFeatureEnabled(features, item.feature))
    .flatMap((item) => (item.tabs ? item.tabs.filter((t) => !features || isFeatureEnabled(features, t.feature)).map((t) => t.label) : [item.label]));
}

/** The pages no role list restricts: what a login sees whatever its role. */
function pagesForEveryone(features: FeatureSet | undefined): Set<string> {
  return new Set(navSectionsForRole(NAV_SECTIONS, '').flatMap((s) => pagesOf(s, features).map((p) => `${s.id}:${p}`)));
}

export function reachOf(role: string, features?: FeatureSet): RoleReach {
  const everyone = pagesForEveryone(features);
  const areas = navSectionsForRole(NAV_SECTIONS, role)
    .map((s) => ({ id: s.id, label: s.label, pages: pagesOf(s, features).filter((p) => !everyone.has(`${s.id}:${p}`)) }))
    .filter((a) => a.pages.length > 0);
  return { role, label: roleLabel(role), areas, pageCount: areas.reduce((n, a) => n + a.pages.length, 0) };
}

/** Every role a school can give a member of staff, the owner first, widest reach first after that. */
export function staffRoleReach(features?: FeatureSet): RoleReach[] {
  const roles = ['owner', ...STAFF_ROLE_OPTIONS.map((o) => o.value)];
  const rank = (r: RoleReach) => (r.role === 'owner' ? 0 : r.role === 'super_admin' ? 1 : 2);
  return roles.map((r) => reachOf(r, features)).sort((a, b) => rank(a) - rank(b) || b.pageCount - a.pageCount || a.label.localeCompare(b.label));
}

/** The pages every login has, by area, for the line above the table. */
export function everyoneReach(features?: FeatureSet): string[] {
  return navSectionsForRole(NAV_SECTIONS, '').flatMap((s) => pagesOf(s, features));
}
