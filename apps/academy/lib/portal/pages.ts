import type { MessageKey } from '@/lib/i18n/messages';
import { isFeatureEnabled, type FeatureSet } from '@/lib/features';
import { switchFor } from '@/lib/module-switches';

/**
 * Every page of the parent portal, once.
 *
 * The menu (app/portal/layout.tsx) and the home screen (app/portal/home/page.tsx) are both drawn
 * from this list, so a page added here appears in both and neither can fall out of step.
 */
export type PortalGroup = 'daily' | 'exams' | 'school' | 'requests';

export type PortalPage = {
  href: string;
  label: MessageKey;
  /** One line under the tile on the home screen, saying what is inside. */
  hint: MessageKey;
  group: PortalGroup;
  /** Always in the phone's menu. The others are one tap away, under "More". */
  primary?: boolean;
};

export const PORTAL_HOME = '/portal/home';

export const PORTAL_GROUPS: { id: PortalGroup; title: MessageKey }[] = [
  { id: 'daily', title: 'home.group.daily' },
  { id: 'exams', title: 'home.group.exams' },
  { id: 'school', title: 'home.group.school' },
  { id: 'requests', title: 'home.group.requests' },
];

// In menu order.
export const PORTAL_PAGES: PortalPage[] = [
  { href: '/portal/attendance', label: 'nav.attendance', hint: 'home.hint.attendance', group: 'daily', primary: true },
  { href: '/portal/fees', label: 'nav.fees', hint: 'home.hint.fees', group: 'daily', primary: true },
  { href: '/portal/homework', label: 'nav.homework', hint: 'home.hint.homework', group: 'daily', primary: true },
  { href: '/portal/timetable', label: 'nav.timetable', hint: 'home.hint.timetable', group: 'daily' },
  { href: '/portal/results', label: 'nav.results', hint: 'home.hint.results', group: 'exams', primary: true },
  { href: '/portal/datesheet', label: 'nav.datesheet', hint: 'home.hint.datesheet', group: 'exams' },
  { href: '/portal/consent', label: 'nav.consent', hint: 'home.hint.consent', group: 'school' },
  { href: '/portal/circulars', label: 'nav.circulars', hint: 'home.hint.circulars', group: 'school' },
  { href: '/portal/calendar', label: 'nav.calendar', hint: 'home.hint.calendar', group: 'school' },
  { href: '/portal/leave', label: 'nav.leave', hint: 'home.hint.leave', group: 'requests' },
  { href: '/portal/transport', label: 'nav.transport', hint: 'home.hint.transport', group: 'requests' },
  { href: '/portal/hostel', label: 'nav.hostel', hint: 'home.hint.hostel', group: 'requests' },
  { href: '/portal/remarks', label: 'nav.remarks', hint: 'home.hint.remarks', group: 'school' },
  { href: '/portal/syllabus', label: 'nav.syllabus', hint: 'home.hint.syllabus', group: 'exams' },
  { href: '/portal/downloads', label: 'nav.downloads', hint: 'home.hint.downloads', group: 'school' },
  { href: '/portal/ptm', label: 'nav.ptm', hint: 'home.hint.ptm', group: 'school' },
  { href: '/portal/tickets', label: 'nav.tickets', hint: 'home.hint.tickets', group: 'requests' },
  { href: '/portal/certificates', label: 'nav.certificates', hint: 'home.hint.certificates', group: 'requests' },
  { href: '/portal/link-child', label: 'nav.linkChild', hint: 'home.hint.linkChild', group: 'requests' },
];

/**
 * The pages to offer a parent at this school: every page except those of a module the school has
 * switched off (lib/module-switches.ts). The page itself is closed by its layout; this only keeps
 * the menu and the home screen from offering a tile that leads to a "switched off" screen.
 */
export function portalPagesFor(features: FeatureSet): PortalPage[] {
  return PORTAL_PAGES.filter((page) => isFeatureEnabled(features, switchFor(page.href)));
}
