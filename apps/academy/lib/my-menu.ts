import { loadFrame } from '@/lib/frame';
import { resolveFeatureSet } from '@/lib/features';
import { visibleNavSections } from '@/lib/features';
import { HOSTEL_MENU_ROLES, NAV_SECTIONS, actsAsFor, arrangeNav, navSectionsForRole, type NavSection } from '@/lib/navigation';

/** The menu of the signed-in person, as the sidebar shows it: by role, by the school's modules, Setup first until it is finished. */
export async function myMenuSections(): Promise<NavSection[] | null> {
  const answer = await loadFrame();
  if (answer.kind !== 'staff') return null;
  const { appUser, tenant, features, featuresError, hostelWarden, staffId } = answer.frame;
  const actsAs = actsAsFor({ namedHostelWarden: !HOSTEL_MENU_ROLES.includes(appUser.app_role) && hostelWarden });
  const resolved = resolveFeatureSet(appUser.tenant_id, features, featuresError ? { message: featuresError } : null);
  const forRole = navSectionsForRole(NAV_SECTIONS, appUser.app_role, actsAs);
  return arrangeNav(visibleNavSections(forRole, resolved.features), { setupFinished: !!tenant?.setup_finished_at, hasStaffRecord: !!staffId, actsAs });
}
