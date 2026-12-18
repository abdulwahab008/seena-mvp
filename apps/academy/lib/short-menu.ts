import {
  BadgeCheck,
  Banknote,
  BookOpen,
  Building2,
  FileBarChart,
  GraduationCap,
  LayoutDashboard,
  ListChecks,
  MessageSquare,
  Settings,
  UserCog,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { NavSection } from '@/lib/navigation';

export type MenuTask = { href: string; label: string; /** Other words people type when they look for this job. */ also?: string };

type ShortEntry = {
  id: string;
  label: string;
  /** One line under the title of the entry's front page. */
  about: string;
  /** "How this works": a few plain sentences, in the order things are done. */
  help: string[];
  icon: LucideIcon;
  /** Ids of the full menu's sections that this entry stands for. */
  sections: string[];
  /** The jobs people open this part of the app for, in the words they would use. */
  tasks: MenuTask[];
};

/**
 * The short menu: a dozen entries in place of the full menu's twenty-two sections. Each one opens a
 * front page (`/menu/<id>`) with its everyday jobs as buttons and every page of its sections under
 * them. Presentation only, like the full menu: what a person may open is decided by the pages.
 */
const SHORT_MENU: ShortEntry[] = [
  {
    id: 'students',
    label: 'Students',
    about: 'Admit, find and manage students, and give them certificates.',
    help: [
      'Admit students one at a time from Students, or bring a whole class list from an Excel file.',
      'Every student gets a GR number that never changes. Open a student to see their class, family, fees and certificates.',
      'When a student leaves, give a leaving or transfer certificate from their page.',
    ],
    icon: Users,
    sections: ['admissions', 'students', 'certificates'],
    tasks: [
      { href: '/students', label: 'Admit or find a student', also: 'admission new enrol add student register' },
      { href: '/students/import', label: 'Bring students from Excel', also: 'import upload csv bulk' },
      { href: '/admissions/enquiries', label: 'Note a new enquiry' },
      { href: '/id-cards', label: 'Print ID cards', also: 'identity card' },
      { href: '/certificates/issue', label: 'Give a certificate', also: 'issue transfer leaving character tc' },
      { href: '/students/promotion', label: 'Promote to the next class' },
    ],
  },
  {
    id: 'attendance',
    label: 'Attendance',
    about: 'Mark who is present and see who is away.',
    help: [
      'The class teacher marks each section once a day in the Daily Register.',
      "After the day's cut-off the register locks. A change after that is asked for under Corrections and approved by the owner or principal.",
      'Parents of absent students can be sent a message from Absentee Alerts.',
    ],
    icon: BadgeCheck,
    sections: ['attendance'],
    tasks: [
      { href: '/attendance/register', label: "Mark today's attendance", also: 'present absent roll call' },
      { href: '/attendance/daily-report', label: 'See who is absent today', also: 'absentees report' },
      { href: '/attendance/student-leaves', label: 'Answer leave requests' },
      { href: '/attendance/staff', label: 'Mark staff attendance' },
    ],
  },
  {
    id: 'classes',
    label: 'Classes & Timetable',
    about: 'Classes, subjects, the timetable and what is taught.',
    help: [
      'First add classes and sections, then set the school timings.',
      'Choose how many periods a week each class has of each subject, and who teaches what.',
      'Auto-fill builds the timetable. Change any period by clicking it, then publish so teachers see it.',
    ],
    icon: BookOpen,
    sections: ['academics'],
    tasks: [
      { href: '/academic-setup/classes-sections', label: 'Classes and sections' },
      { href: '/academic-setup/timetable', label: 'Make or change the timetable' },
      { href: '/academic-setup/substitutions', label: 'Cover an absent teacher', also: 'substitute replacement proxy' },
      { href: '/my-timetable', label: 'See my timetable' },
      { href: '/homework', label: 'Give homework' },
    ],
  },
  {
    id: 'exams',
    label: 'Exams & Results',
    about: 'Exam dates, marks, results and report cards.',
    help: [
      'Start an exam term, then set the exam dates.',
      'Teachers enter marks for their own subjects. The exam office checks and approves them.',
      'Results, positions and report cards come from the approved marks.',
    ],
    icon: GraduationCap,
    sections: ['exams', 'results'],
    tasks: [
      { href: '/exams/marks', label: 'Enter marks', also: 'numbers scores grades result' },
      { href: '/exams/terms', label: 'Start an exam term' },
      { href: '/exams/datesheet', label: 'Set exam dates' },
      { href: '/exams/results', label: 'See results' },
      { href: '/exams/packets', label: 'Print report cards', also: 'result card marksheet' },
    ],
  },
  {
    id: 'fees',
    label: 'Fees',
    about: 'Set fees, make challans and take payments.',
    help: [
      'Add your fee types (tuition, admission, exams), then set what each class pays.',
      'Each month, make the challans for every class and print them.',
      'Take payments at the cash counter. Who has not paid shows under Defaulters.',
    ],
    icon: Wallet,
    sections: ['fees'],
    tasks: [
      { href: '/fees/counter', label: 'Take a fee payment', also: 'collect receive pay cash receipt' },
      { href: '/fees/challans', label: "Make this month's challans", also: 'voucher slip bill generate print' },
      { href: '/fees/defaulters', label: 'See who has not paid', also: 'defaulters unpaid dues pending' },
      { href: '/fees/structure', label: 'Set the fees for each class' },
      { href: '/fees/reports', label: 'See what was collected' },
    ],
  },
  {
    id: 'accounts',
    label: 'Accounts & Salaries',
    about: 'Expenses, salaries and the school accounts.',
    help: [
      'Record each expense as a voucher. Larger ones wait for approval.',
      "Salaries are paid in a payroll run each month, from each person's salary set-up.",
      'The ledger shows every entry the school has made.',
    ],
    icon: Banknote,
    sections: ['accounts', 'expenses', 'payroll'],
    tasks: [
      { href: '/expenses/vouchers', label: 'Record an expense', also: 'spend bill payment' },
      { href: '/payroll/runs', label: 'Pay salaries', also: 'salary payroll pay staff' },
      { href: '/expenses/petty-cash', label: 'Petty cash' },
      { href: '/accounts', label: 'Open the ledger' },
    ],
  },
  {
    id: 'staff',
    label: 'Staff',
    about: 'Your teachers and office staff, their logins and leave.',
    help: [
      'Add staff one at a time, or bring them from an Excel file.',
      'Give each teacher a login so they can mark attendance and enter marks.',
      'Leave requests come in here for approval.',
    ],
    icon: UserCog,
    sections: ['staff'],
    tasks: [
      { href: '/staff', label: 'Add or find staff', also: 'teacher employee new hire' },
      { href: '/staff/logins', label: 'Give staff a login', also: 'password account username' },
      { href: '/leave', label: 'Leave requests' },
      { href: '/my-work', label: 'My work' },
    ],
  },
  {
    id: 'messages',
    label: 'Messages',
    about: 'Notices, SMS and WhatsApp to parents and staff.',
    help: [
      'Connect an SMS provider once under Connect SMS.',
      'Send notices to parents of a class or the whole school.',
      'See what was sent, and whether it arrived, under See what was sent.',
    ],
    icon: MessageSquare,
    sections: ['communication'],
    tasks: [
      { href: '/communication/circulars', label: 'Send a notice to parents', also: 'message sms whatsapp announcement circular' },
      { href: '/communication/calendar', label: 'School events' },
      { href: '/communication/outbox', label: 'See what was sent' },
      { href: '/communication/sms-gateway', label: 'Connect SMS' },
    ],
  },
  {
    id: 'campus',
    label: 'Transport, Hostel & Library',
    about: 'Buses, the hostel, the library and the school stores.',
    help: [
      'Transport, the hostel, the library and the stores each have their own pages here.',
      'A part your school does not use can be switched off by Classora support, and it leaves the menu.',
    ],
    icon: Building2,
    sections: ['transport', 'hostel', 'library', 'inventory'],
    tasks: [],
  },
  {
    id: 'reports',
    label: 'Reports',
    about: 'Reports across the whole school.',
    help: [
      'Reports across the school: build your own, export to Excel, and compare years.',
    ],
    icon: FileBarChart,
    sections: ['reports'],
    tasks: [],
  },
  {
    id: 'settings',
    label: 'Settings',
    about: 'School details, modules, roles and records.',
    help: [
      "Your school's name, logo, branches and school years.",
      'Who can sign in, and what each role may do.',
      'The set-up steps stay here after the school is set up.',
    ],
    icon: Settings,
    sections: ['setup', 'settings', 'compliance'],
    tasks: [
      { href: '/onboarding', label: 'Set-up steps' },
      { href: '/feature-flags', label: 'Choose your modules' },
      { href: '/users', label: 'User accounts' },
      { href: '/branding', label: 'School name and logo' },
    ],
  },
];

/** A person with one section of an entry (a storekeeper, of the campus entry) sees that section's own name. */
const labelFor = (entry: ShortEntry, mine: NavSection[]) => (mine.length === 1 && entry.sections.length > 1 ? mine[0]!.label : entry.label);

export type ShortLink = { id: string; label: string; icon: LucideIcon; href: string; sectionIds: string[] };

const hrefsOf = (sections: NavSection[]) => new Set(sections.flatMap((s) => s.items.flatMap((i) => [i.href, ...(i.tabs?.map((t) => t.href) ?? [])])));

/**
 * The short menu for the menu a person already has (`sections`: filtered by role and by the
 * school's modules). An entry with none of its sections left is dropped; one that comes down to a
 * single page links straight to it. Setup leads the list until the school has finished it, and
 * is then found under Settings.
 */
export function shortMenu(sections: NavSection[]): ShortLink[] {
  const present = new Set(sections.map((s) => s.id));
  const links: ShortLink[] = [{ id: 'home', label: 'Home', icon: LayoutDashboard, href: '/dashboard', sectionIds: ['overview'] }];
  if (sections[0]?.id === 'setup') links.unshift({ id: 'setup', label: 'Setup', icon: ListChecks, href: '/onboarding', sectionIds: ['setup'] });
  for (const entry of SHORT_MENU) {
    const mine = sections.filter((s) => entry.sections.includes(s.id));
    if (mine.length === 0) continue;
    const pages = mine.flatMap((s) => s.items);
    links.push({
      id: entry.id,
      label: labelFor(entry, mine),
      icon: entry.icon,
      href: pages.length === 1 ? pages[0]!.href : `/menu/${entry.id}`,
      sectionIds: entry.sections.filter((id) => present.has(id)),
    });
  }
  return links;
}

export type MenuFrontPage = { label: string; about: string; help: string[]; tasks: MenuTask[]; sections: NavSection[] };

/** What an entry's front page shows: its jobs this person can open, then its sections. Undefined for an unknown or empty entry. */
export function menuFrontPage(id: string, sections: NavSection[]): MenuFrontPage | undefined {
  const entry = SHORT_MENU.find((e) => e.id === id);
  if (!entry) return undefined;
  const mine = sections.filter((s) => entry.sections.includes(s.id));
  if (mine.length === 0) return undefined;
  const open = hrefsOf(mine);
  return { label: labelFor(entry, mine), about: entry.about, help: entry.help, tasks: entry.tasks.filter((t) => open.has(t.href)), sections: mine };
}

/** The front page that holds a section of the full menu, for the way back from one of its pages. */
export function frontPageOfSection(sectionId: string): string | undefined {
  const entry = SHORT_MENU.find((e) => e.sections.includes(sectionId));
  return entry && `/menu/${entry.id}`;
}

/** Every job this person can do, for the search box: found by its own words or by the others people use. */
export function searchableTasks(sections: NavSection[]): { href: string; label: string; section: string; keywords?: string }[] {
  return SHORT_MENU.flatMap((entry) => {
    const page = menuFrontPage(entry.id, sections);
    return (page?.tasks ?? []).map((t) => ({ href: t.href, label: t.label, section: page!.label, keywords: t.also }));
  });
}
