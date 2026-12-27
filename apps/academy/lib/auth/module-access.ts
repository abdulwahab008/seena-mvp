/**
 * Whole areas of the staff app that belong to a fixed set of roles.
 *
 * Three layers used to answer "may this user open this page?" separately: the menu, each page's
 * own check (where it had one) and the database. They disagreed, so a class teacher who typed
 * /payroll/runs got the page, its Generate button and no data (audit finding ARCH-04).
 *
 * An area listed here is closed at its top: `app/(app)/<area>/layout.tsx` renders <ModuleGate>,
 * which shows the "no access" screen to everyone else, for every page under it, present and
 * future. The database remains the real protection; this decides what the user is shown.
 *
 * Only areas where the menu, the pages' own checks and the database functions already agree are
 * listed. Areas that several kinds of staff reach from each other's screens (students, exams,
 * attendance, library and so on) are deliberately not here: their pages keep their own checks.
 * The same holds for an area that a notice or the approvals inbox opens for people the menu does
 * not offer it to (the list of export files under Reports, a library title, a hostel gate pass,
 * a transport request): closing it by the menu's list would lock those people out of their own work.
 * Fees is closed the same way by its own finer rule (lib/auth/fee-access.ts, app/(app)/fees/layout.tsx).
 * lib/auth/module-access.test.ts fails if the menu ever offers a role a page that its area refuses.
 */

const SCHOOL_ADMIN = ['super_admin', 'owner', 'principal'] as const;

export type RestrictedModule = {
  /** How the area is named on the "no access" screen. */
  area: string;
  roles: readonly string[];
};

export const RESTRICTED_MODULES: Record<string, RestrictedModule> = {
  '/payroll': { area: 'Payroll', roles: ['super_admin', 'owner', 'principal', 'hr_manager', 'accountant'] },
  '/accounts': { area: 'Accounts', roles: ['super_admin', 'owner', 'principal', 'accountant'] },
  // The vice principal approves expense vouchers, although the menu lists Expenses under Finance.
  '/expenses': { area: 'Expenses', roles: ['super_admin', 'owner', 'principal', 'vice_principal', 'accountant'] },
  '/users': { area: 'User accounts', roles: SCHOOL_ADMIN },
  '/roles': { area: 'Roles and permissions', roles: SCHOOL_ADMIN },
  // /campuses is deliberately not here: every member of staff may open it to see the campus they
  // were given (e2e/staff-invitation.spec.ts). Editing a campus is checked on the page itself.
  '/feature-flags': { area: 'The feature list', roles: SCHOOL_ADMIN },
  '/impersonation': { area: 'Support access', roles: SCHOOL_ADMIN },
  '/audit-export': { area: 'The audit trail export', roles: SCHOOL_ADMIN },
  '/compliance': { area: 'Compliance returns', roles: SCHOOL_ADMIN },
  '/onboarding': { area: 'School set-up', roles: SCHOOL_ADMIN },
  // Added in the second pass over ARCH-04. Each of these is reached only from the menu or from a
  // screen its own roles use, and no notice the database writes points anybody else into it.
  '/branding': { area: 'School branding', roles: ['super_admin', 'owner'] },
  '/sessions': { area: 'School years', roles: SCHOOL_ADMIN },
  // The same list the page and the menu use (lib/navigation.ts, CONSENT_ROLES).
  '/consent': { area: 'Consent', roles: [...SCHOOL_ADMIN, 'admissions_officer', 'receptionist'] },
  // The admissions officer keeps Student Lists; the pages for owners only check again themselves.
  '/settings': { area: 'School settings', roles: [...SCHOOL_ADMIN, 'admissions_officer'] },
};

/** Whether `role` (as read from the signed token) may open the restricted area `module`. */
export function canOpenModule(role: unknown, module: string): boolean {
  const entry = RESTRICTED_MODULES[module];
  if (!entry) return true;
  return typeof role === 'string' && entry.roles.includes(role);
}
