import {
  Award,
  BadgeCheck,
  Banknote,
  BookOpen,
  Landmark,
  Boxes,
  Building2,
  Bus,
  BedDouble,
  ClipboardCheck,
  FileBarChart,
  GraduationCap,
  LayoutDashboard,
  Library,
  ListChecks,
  Receipt,
  ScrollText,
  ShieldCheck,
  UserCog,
  Users,
  Wallet,
  MessageSquare,
  type LucideIcon,
} from 'lucide-react';
import { FEE_COLLECTOR_ROLES, FEE_STAFF_ROLES, FRONT_DESK_ROLES } from '@/lib/auth/fee-access';
import { switchFor } from '@/lib/module-switches';

export type NavTab = { href: string; label: string; roles?: readonly string[]; feature?: string };

export type NavItem = {
  href: string;
  /** Related pages shown as tabs across the top of each other instead of as separate sidebar links. */
  tabs?: NavTab[];
  label: string;
  /** Extra path prefixes that should also light this item up. */
  match?: string[];
  /**
   * FR-A17 feature code. The item is hidden when the tenant's resolved flag
   * set says the module is off — presentation only; the route and its RPCs
   * are gated in the database.
   */
  feature?: string;
  /**
   * Roles that see the item. Presentation only, like `feature`: the route and the data behind it
   * are gated by the route's own guard and by row-level security. An item with no `roles` is for
   * everyone; a session whose role is unknown sees none of the items that have them.
   */
  roles?: readonly string[];
};

export const NAV_GROUPS = ['Teaching', 'Students', 'Exams', 'Finance', 'People', 'Campus', 'Administration'] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

export type NavSection = {
  id: string;
  label: string;
  /** Heading the sidebar shows above the first section of each group; absent for the top items. */
  group?: NavGroup;
  icon: LucideIcon;
  items: NavItem[];
};

// Who sees which modules in the sidebar. Presentation only (see NavItem.roles): every page and
// its data are still gated by the route and by row-level security. The point is that a teacher,
// a librarian or a nurse is not shown dozens of screens that would only refuse them.
export const LEADERSHIP = ['super_admin', 'owner', 'principal', 'vice_principal'] as const;
export const OWNERS = ['super_admin', 'owner'] as const;
const SCHOOL_ADMIN = ['super_admin', 'owner', 'principal'] as const;
// The three below name exactly the roles the database lets work in each area (audit HR-15). The
// menu used to offer these pages to roles the database then refused (an accountant in the hostel,
// a vice principal at the library desk) and hid them from roles it allowed (a receptionist logging
// hostel visitors, an admissions officer selling at the counter).
// app.fn_hostel_staff: leadership at the campus, and the hostel warden.
export const HOSTEL_MENU_ROLES: readonly string[] = [...LEADERSHIP, 'hostel_warden'];
// app.fn_library_staff. A vice principal keeps the one library page that works for them, the
// shelf stock audit.
const LIBRARY_STAFF = [...SCHOOL_ADMIN, 'librarian'] as const;
// Who reads the stores (the inv_* read rules), who keeps stock, and who sells at the counter.
const STORES_READERS = [...LEADERSHIP, 'accountant', 'librarian', 'storekeeper'] as const;
const COUNTER_STAFF = [...LEADERSHIP, 'accountant', 'admissions_officer', 'storekeeper'] as const;
const FRONT_OFFICE = [...LEADERSHIP, 'admissions_officer', 'receptionist'] as const;
const HR_ROLES = [...LEADERSHIP, 'hr_manager'] as const;
const SCHOOL_ADMIN_HR = [...SCHOOL_ADMIN, 'hr_manager'] as const;
const PAYROLL_ROLES = ['super_admin', 'owner', 'principal', 'hr_manager', 'accountant'] as const;
export const FINANCE_ROLES = ['super_admin', 'owner', 'principal', 'accountant'] as const;
const ACADEMIC_LEADS = [...LEADERSHIP, 'head_of_department', 'hr_manager'] as const;
// The teaching sections are for the people who teach, run exams or lead the school; the finance, front-desk, library,
// health, transport and HR roles open the few pages they use from their own sections.
const TEACHING_ROLES = [...LEADERSHIP, 'head_of_department', 'class_teacher', 'subject_teacher', 'exam_controller'] as const;
// Set-up lists the two teacher roles can only look at (the pages themselves say who may change them): the
// people who keep them, without the class and subject teachers, whose menu is for daily work (audit UX-02).
const TEACHING_SETUP_ROLES = [...LEADERSHIP, 'head_of_department', 'exam_controller'] as const;
// The exam office, as the mark review pages check it (EXAM_OFFICE_ROLES and MARK_APPROVER_ROLES). Everyone else
// was shown three screens that each open with "this is the exam office's". navigation.test.ts keeps the lists in step.
const EXAM_OFFICE = ['super_admin', 'owner', 'principal', 'exam_controller'] as const;
// Who may raise or decide a break-glass unlock (MARK_UNLOCK_REQUESTER_ROLES).
const MARK_UNLOCK_ROLES = [...EXAM_OFFICE, 'vice_principal'] as const;
// Who the consent page opens for (its own CONSENT_ROLES).
const CONSENT_ROLES = ['super_admin', 'owner', 'principal', 'admissions_officer', 'receptionist'] as const;
// Every role that has an approval queue of its own in approvals_inbox() (audit UX-04). The inbox page shows
// whatever that function returns, so someone outside this list who opens it still sees what is theirs.
const APPROVER_ROLES = [...LEADERSHIP, 'admissions_officer', 'receptionist', 'class_teacher', 'head_of_department', 'hr_manager', 'transport_manager', 'exam_controller'] as const;
/** Gives every item of a section that names no roles of its own the section's roles. */
const forRoles = (roles: readonly string[], items: NavItem[]): NavItem[] => items.map((i) => (i.roles ? i : { ...i, roles }));

/** The fee staff, plus the admissions officer for the two fees pages their admissions work uses. */
const FEES_ADMISSIONS_ROLES = [...FEE_STAFF_ROLES, 'admissions_officer'] as const;

/**
 * The app's information architecture, in the order a school is set up and then run: setup, classes and
 * timetable, students, exams, money, people, campus, administration. Inside each module, set-up pages
 * come first, then daily work, then reports.
 *
 * Every entry here points at a route that exists. Nothing aspirational.
 */
const SECTIONS: NavSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    items: [
      {
        href: '/dashboard',
        label: 'Dashboard',
        tabs: [
          { href: '/dashboard', label: 'Overview' },
          { href: '/dashboard/today', label: 'Today', roles: LEADERSHIP },
          { href: '/dashboard/owner', label: 'School KPIs', roles: OWNERS },
          { href: '/dashboard/collection', label: 'Billing vs Collection', roles: FINANCE_ROLES },
        ],
      },
      { href: '/approvals', label: 'Approvals Inbox', roles: APPROVER_ROLES },
      { href: '/office', label: 'Tasks & Contacts' },
    ],
  },
  // Top level rather than inside Settings: a school that has not finished
  // setting up needs this to be the most findable thing in the product, and a
  // collapsed section hides it exactly when it matters most.
  {
    id: 'setup',
    label: 'Setup',
    icon: ListChecks,
    items: [
      {
        href: '/onboarding',
        label: 'Setup',
        // The pages a new school fills in first, as tabs behind one always-visible link.
        tabs: [
          { href: '/onboarding', label: 'Steps', roles: SCHOOL_ADMIN },
          { href: '/onboarding/move', label: 'Move your school', roles: SCHOOL_ADMIN },
          { href: '/campuses', label: 'Branches', roles: SCHOOL_ADMIN },
          { href: '/sessions', label: 'School years', roles: SCHOOL_ADMIN },
          // The school's name, logo, signature and stamp are the owner's to set.
          { href: '/branding', label: 'Name & logo', roles: ['super_admin', 'owner'] },
          { href: '/users', label: 'User accounts', roles: SCHOOL_ADMIN },
        ],
      },
    ],
  },
  {
    id: 'academics',
    group: 'Teaching',
    label: 'Academics',
    icon: BookOpen,
    items: forRoles(TEACHING_ROLES, [
      { href: '/academic-setup/classes-sections', label: 'Classes & Sections', roles: [...TEACHING_ROLES, 'admissions_officer'] },
      { href: '/academic-setup/subjects', label: 'Subjects', roles: [...TEACHING_SETUP_ROLES, 'admissions_officer'] },
      { href: '/academic-setup/rooms', label: 'Rooms', roles: TEACHING_SETUP_ROLES },
      { href: '/academic-setup/streams', label: 'Board, Groups & Rules', roles: ['super_admin', 'owner', 'principal'] },
      {
        href: '/academic-setup/competency',
        label: 'Teacher Subjects',
        roles: ACADEMIC_LEADS,
        tabs: [
          { href: '/academic-setup/competency', label: 'Competency', roles: ACADEMIC_LEADS },
          { href: '/academic-setup/teachable-subjects', label: 'Teachable Subjects', roles: ACADEMIC_LEADS },
        ],
      },
      {
        href: '/academic-setup/bell-templates',
        label: 'Timetable',
        // Left to right is the order a new school sets a timetable up in.
        tabs: [
          { href: '/academic-setup/bell-templates', label: 'School Timings', roles: TEACHING_SETUP_ROLES },
          { href: '/academic-setup/curriculum', label: 'Subjects & Periods', roles: TEACHING_SETUP_ROLES },
          { href: '/academic-setup/timetable-teachers', label: 'Teachers', roles: ACADEMIC_LEADS },
          { href: '/academic-setup/timetable', label: 'Timetable' },
          { href: '/academic-setup/substitutions', label: 'Substitutions' },
          { href: '/academic-setup/free-periods', label: 'Free Teachers & Rooms' },
          { href: '/academic-setup/timetable-export', label: 'Print' },
          { href: '/my-timetable', label: 'My Timetable' },
        ],
      },
      {
        href: '/academic-setup/syllabus',
        label: 'Syllabus',
        tabs: [
          { href: '/academic-setup/syllabus', label: 'Syllabus' },
          { href: '/syllabus-coverage', label: 'Coverage' },
          { href: '/syllabus-variance', label: 'Variance' },
          { href: '/academic-setup/curriculum-reports', label: 'Curriculum Reports', roles: ACADEMIC_LEADS },
        ],
      },
      { href: '/lesson-plans', label: 'Lesson Plans' },
      { href: '/homework', label: 'Homework', feature: 'module.homework' },
      { href: '/quizzes', label: 'Online Quizzes' },
      { href: '/live-classes', label: 'Live Classes' },
      {
        href: '/hifz',
        label: 'Hifz & Quran',
        tabs: [
          { href: '/hifz', label: 'Hifz & Quran' },
          { href: '/hifz/progress', label: 'Progress Register' },
        ],
      },
      { href: '/downloads', label: 'Download Centre', roles: ['super_admin', 'owner', 'principal', 'vice_principal', 'head_of_department', 'class_teacher', 'subject_teacher', 'exam_controller', 'admissions_officer'] },
      { href: '/academic-setup/class-reports', label: 'Class Reports' },
      { href: '/academic-setup/rollover', label: 'Start a New School Year', roles: LEADERSHIP },
    ]),
  },
  {
    id: 'admissions',
    group: 'Students',
    label: 'Admissions',
    icon: ClipboardCheck,
    items: [
      { href: '/admissions/checklist', label: 'Document Checklist', roles: FRONT_OFFICE },
      { href: '/front-desk', label: 'Front Desk', roles: FRONT_OFFICE },
      { href: '/admissions/walk-in', label: 'Walk-in Desk', roles: ['super_admin', 'owner', 'principal', 'admissions_officer'] },
      { href: '/admissions/enquiries', label: 'Enquiries', roles: ['super_admin', 'owner', 'principal', 'admissions_officer'] },
      { href: '/admissions/follow-ups', label: 'Follow-ups', roles: ['super_admin', 'owner', 'principal', 'admissions_officer'] },
      { href: '/admissions/applications', label: 'Applications', roles: FRONT_OFFICE },
      { href: '/admissions/test-sittings', label: 'Test Sittings', roles: FRONT_OFFICE },
      { href: '/admissions/interviews', label: 'Interviews', roles: FRONT_OFFICE },
      { href: '/admissions/reminders', label: 'Reminders', roles: FRONT_OFFICE },
      { href: '/admissions/guardian-claims', label: 'Parent Claims', roles: FRONT_OFFICE },
    ],
  },
  {
    id: 'students',
    group: 'Students',
    label: 'Students',
    icon: Users,
    items: [
      { href: '/students/dashboard', label: 'Students Dashboard', roles: FRONT_OFFICE },
      { href: '/students', label: 'All Students' },
      {
        href: '/students/import',
        label: 'Import & Clean-up',
        tabs: [
          { href: '/students/import', label: 'Bulk Import', roles: FRONT_OFFICE },
          { href: '/students/merge', label: 'Merge Duplicates', roles: ['super_admin', 'owner', 'principal'] },
          { href: '/students/recycle-bin', label: 'Recycle Bin', roles: FRONT_OFFICE },
        ],
      },
      { href: '/students/families', label: 'Family List', roles: FRONT_OFFICE },
      { href: '/students/documents', label: 'Student Documents', roles: FRONT_OFFICE },
      { href: '/id-cards', label: 'Student & Staff ID Cards', roles: [...FRONT_OFFICE, 'hr_manager'] },
      { href: '/houses', label: 'Houses' },
      { href: '/consent', label: 'Consent', roles: CONSENT_ROLES },
      { href: '/ptm', label: 'Parent-Teacher Meetings' },
      { href: '/students/coaching', label: 'Extra Coaching', roles: [...LEADERSHIP, 'accountant'] },
      { href: '/students/vaccinations', label: 'Vaccinations', roles: [...LEADERSHIP, 'nurse'] },
      { href: '/students/transfers', label: 'Campus Transfers', roles: FRONT_OFFICE },
      {
        href: '/students/promotion',
        label: 'Promotion',
        tabs: [
          { href: '/students/promotion', label: 'Promote Students', roles: [...LEADERSHIP, 'exam_controller'] },
          { href: '/exams/promotion', label: 'Promotion Decisions', roles: TEACHING_ROLES },
        ],
      },
      {
        href: '/students/admission-register',
        label: 'Registers',
        tabs: [
          { href: '/students/admission-register', label: 'Admissions', roles: FRONT_OFFICE },
          { href: '/students/withdrawals', label: 'Withdrawals', roles: FRONT_OFFICE },
          { href: '/students/discipline', label: 'Discipline', roles: LEADERSHIP },
          { href: '/students/alumni', label: 'Alumni' },
        ],
      },
      { href: '/students/reports', label: 'Student Reports', roles: FRONT_OFFICE },
    ],
  },
  {
    id: 'attendance',
    group: 'Students',
    label: 'Attendance',
    icon: BadgeCheck,
    items: forRoles(TEACHING_ROLES, [
      { href: '/academic-setup/attendance-policy', label: 'Attendance Policy', roles: LEADERSHIP },
      { href: '/attendance/register', label: 'Daily Register' },
      { href: '/attendance/periods', label: 'Period Attendance' },
      { href: '/attendance/student-leaves', label: 'Student Leave Requests', roles: ['super_admin', 'owner', 'principal', 'vice_principal', 'admissions_officer', 'receptionist', 'class_teacher', 'head_of_department'] },
      { href: '/attendance/corrections', label: 'Corrections' },
      { href: '/attendance/staff', label: 'Staff Attendance', roles: ['super_admin', 'owner', 'principal', 'hr_manager'] },
      { href: '/attendance/absentee-notifications', label: 'Absentee Alerts', roles: [...TEACHING_ROLES, 'admissions_officer', 'receptionist'] },
      {
        href: '/attendance/daily-report',
        label: 'Attendance Reports',
        roles: [...TEACHING_ROLES, 'admissions_officer', 'receptionist'],
        tabs: [
          { href: '/attendance/daily-report', label: 'Daily Report' },
          { href: '/attendance/monthly-summary', label: 'Monthly Summary' },
          { href: '/attendance/unmarked', label: 'Unmarked Registers' },
          { href: '/attendance/shortage', label: 'Shortage Warnings' },
        ],
      },
    ]),
  },
  {
    id: 'certificates',
    group: 'Students',
    label: 'Certificates',
    icon: Award,
    items: [
      {
        href: '/certificates/templates',
        label: 'Certificate Settings',
        tabs: [
          { href: '/certificates/templates', label: 'Templates', roles: [...FRONT_OFFICE, 'exam_controller'] },
          { href: '/certificates/serials', label: 'Certificate Numbers', roles: [...FRONT_OFFICE, 'exam_controller'] },
          { href: '/certificates/signing', label: 'Who Signs', roles: [...FRONT_OFFICE, 'exam_controller'] },
        ],
      },
      {
        href: '/certificates/issue',
        label: 'Issue Certificate',
        tabs: [
          { href: '/certificates/issue', label: 'Transfer', roles: [...FRONT_OFFICE, 'exam_controller'] },
          { href: '/certificates/issue/character', label: 'Character', roles: [...FRONT_OFFICE, 'exam_controller'] },
          { href: '/certificates/issue/leaving', label: 'Leaving', roles: [...FRONT_OFFICE, 'exam_controller'] },
        ],
      },
      { href: '/certificates/requests', label: 'Bonafide Requests', roles: [...FRONT_OFFICE, 'exam_controller'] },
      { href: '/certificates/register', label: 'Register', roles: [...FRONT_OFFICE, 'exam_controller'] },
      { href: '/certificates/verification', label: 'Certificate Checks', roles: [...FRONT_OFFICE, 'exam_controller'] },
      { href: '/certificates/board-export', label: 'Board Registration Export', roles: [...FRONT_OFFICE, 'exam_controller'] },
    ],
  },
  {
    id: 'exams',
    group: 'Exams',
    label: 'Examinations',
    icon: GraduationCap,
    items: forRoles(TEACHING_ROLES, [
      { href: '/exams/dashboard', label: 'Exams Dashboard', roles: [...LEADERSHIP, 'exam_controller', 'head_of_department'] },
      { href: '/exams/terms', label: 'Exam Terms', roles: TEACHING_SETUP_ROLES },
      { href: '/exams/subjects', label: 'Subjects & Components' },
      { href: '/exams/paper-scope', label: 'What Each Paper Covers' },
      {
        href: '/exams/datesheet',
        label: 'Exam Schedule',
        tabs: [
          { href: '/exams/datesheet', label: 'Datesheet' },
          { href: '/exams/invigilation', label: 'Invigilation' },
          { href: '/exams/seating', label: 'Seating Plans' },
        ],
      },
      { href: '/exams/question-bank', label: 'Question Bank', roles: ['super_admin', 'owner', 'principal', 'exam_controller', 'head_of_department', 'class_teacher', 'subject_teacher'] },
      { href: '/exams/papers', label: 'Question Papers' },
      { href: '/exams/class-tests', label: 'Class Tests', roles: ['super_admin', 'owner', 'principal', 'vice_principal', 'head_of_department', 'exam_controller', 'class_teacher', 'subject_teacher'] },
      { href: '/exams/marks', label: 'Mark Entry' },
      { href: '/exams/remarks', label: 'Teacher Remarks' },
      {
        href: '/exams/moderation',
        label: 'Mark Review',
        roles: MARK_UNLOCK_ROLES,
        tabs: [
          { href: '/exams/moderation', label: 'Check Marks', roles: EXAM_OFFICE },
          { href: '/exams/approvals', label: 'Mark Approval', roles: EXAM_OFFICE },
          { href: '/exams/unlocks', label: 'Emergency unlocks', roles: MARK_UNLOCK_ROLES },
        ],
      },
    ]),
  },
  {
    id: 'results',
    group: 'Exams',
    label: 'Results',
    icon: FileBarChart,
    items: forRoles(TEACHING_ROLES, [
      { href: '/exams/grading', label: 'Grading Schemes' },
      {
        href: '/exams/results',
        label: 'Results',
        tabs: [
          { href: '/exams/results', label: 'Term Results & Positions' },
          { href: '/exams/annual', label: 'Annual Results' },
          { href: '/exams/external-results', label: 'Board Results' },
        ],
      },
      {
        href: '/exams/tabulation',
        label: 'Result Sheets',
        tabs: [
          { href: '/exams/tabulation', label: 'Result Sheet & Merit List' },
          { href: '/exams/failures', label: 'Failure List' },
        ],
      },
      { href: '/exams/behaviour', label: 'Behaviour Ratings' },
      { href: '/exams/packets', label: 'Report Card Packets' },
      { href: '/exams/rechecks', label: 'Re-checks' },
      { href: '/exams/resits', label: 'Re-sits & Improvements' },
      { href: '/exams/analytics', label: 'Subject Analytics' },
      { href: '/exams/mastery', label: 'Topic Mastery' },
      { href: '/exams/board-forms', label: 'Board Exam Forms' },
      { href: '/transcripts', label: 'Transcripts', roles: [...TEACHING_ROLES, 'admissions_officer'] },
    ]),
  },
  {
    id: 'fees',
    group: 'Finance',
    label: 'Fees',
    icon: Wallet,
    items: [
      {
        href: '/fees/heads',
        label: 'Fee Types',
        tabs: [
          { href: '/fees/heads', label: 'Fee Types', roles: FEE_STAFF_ROLES },
          { href: '/fees/late-fee-rules', label: 'Late Fee Rules', roles: FEE_STAFF_ROLES },
        ],
      },
      { href: '/fees/structure', label: 'Fee Structure', roles: FEE_STAFF_ROLES },
      {
        href: '/fees/concessions',
        label: 'Discounts',
        tabs: [
          { href: '/fees/concessions', label: 'Concessions', roles: FEES_ADMISSIONS_ROLES },
          { href: '/fees/sibling-discounts', label: 'Sibling Discounts', roles: FEES_ADMISSIONS_ROLES },
          { href: '/fees/attendance-concessions', label: 'Attendance Concessions', roles: FEE_STAFF_ROLES },
        ],
      },
      { href: '/fees/installments', label: 'Installments', roles: FEE_STAFF_ROLES },
      { href: '/fees/student-fees', label: 'Student Fees', roles: FEE_STAFF_ROLES },
      { href: '/fees/challans', label: 'Challans', roles: FEE_STAFF_ROLES },
      { href: '/fees/opening-balances', label: 'Previous Dues', roles: [...FEE_COLLECTOR_ROLES] },
      { href: '/fees/counter', label: 'Cash Counter', roles: [...FEE_STAFF_ROLES, ...FRONT_DESK_ROLES] },
      { href: '/fees/reminders', label: 'Reminders', roles: FEE_STAFF_ROLES },
      { href: '/fees/defaulters', label: 'Defaulters', roles: FEE_STAFF_ROLES },
      { href: '/fees/commitments', label: 'Promises & Bad Debts', roles: FEE_STAFF_ROLES },
      { href: '/fees/settlements', label: 'Withdrawal Settlements', roles: FEE_STAFF_ROLES },
      { href: '/fees/no-dues', label: 'Deposits and No-Dues', roles: FEE_STAFF_ROLES },
      { href: '/fees/donors', label: 'Donors & Sponsorships', roles: ['super_admin', 'owner', 'principal', 'accountant'] },
      {
        href: '/fees/gateways',
        label: 'Online & Bank',
        tabs: [
          { href: '/fees/gateways', label: 'Online Payments', roles: FEE_STAFF_ROLES },
          { href: '/fees/gateway-settlements', label: 'Gateway Settlements', roles: FEE_STAFF_ROLES },
          { href: '/fees/bank-statements', label: 'Bank Statements', roles: FEE_STAFF_ROLES },
        ],
      },
      {
        href: '/fees/class-report',
        label: 'Fee Reports',
        tabs: [
          { href: '/fees/class-report', label: 'Class Report', roles: FEE_STAFF_ROLES },
          { href: '/fees/reports', label: 'Collection Reports', roles: FEE_STAFF_ROLES },
          { href: '/fees/analytics', label: 'Fee Analytics', roles: FEE_STAFF_ROLES },
        ],
      },
    ],
  },
  {
    id: 'accounts',
    group: 'Finance',
    label: 'Accounts',
    icon: Landmark,
    items: [
      { href: '/accounts/cost-centres', label: 'Cost Centres', roles: ['super_admin', 'owner', 'principal', 'accountant'] },
      { href: '/accounts', label: 'General Ledger', roles: ['super_admin', 'owner', 'principal', 'accountant'] },
      { href: '/accounts/recurring', label: 'Recurring Vouchers', roles: ['super_admin', 'owner', 'principal', 'accountant'] },
      { href: '/accounts/budgets', label: 'Budget vs Actual', roles: ['super_admin', 'owner', 'principal', 'accountant'] },
    ],
  },
  {
    id: 'expenses',
    group: 'Finance',
    label: 'Expenses',
    icon: Receipt,
    items: [
      { href: '/expenses/chart', label: 'Chart & Budgets', feature: 'module.expenses', roles: FINANCE_ROLES },
      { href: '/expenses/vouchers', label: 'Vouchers', feature: 'module.expenses', roles: FINANCE_ROLES },
      { href: '/expenses/approvals', label: 'Approvals', feature: 'module.expenses', roles: FINANCE_ROLES },
      { href: '/expenses/petty-cash', label: 'Petty Cash', feature: 'module.expenses', roles: FINANCE_ROLES },
    ],
  },
  {
    id: 'payroll',
    group: 'Finance',
    label: 'Payroll',
    icon: Banknote,
    items: [
      {
        href: '/payroll/components',
        label: 'Salary Setup',
        tabs: [
          { href: '/payroll/components', label: 'Components', roles: PAYROLL_ROLES },
          { href: '/payroll/structures', label: 'Structures', roles: PAYROLL_ROLES },
          { href: '/payroll/pay-scales', label: 'Pay Scales', roles: PAYROLL_ROLES },
          { href: '/payroll/tax-slabs', label: 'Tax Slabs', roles: PAYROLL_ROLES },
        ],
      },
      { href: '/payroll/runs', label: 'Payroll Runs', roles: PAYROLL_ROLES },
      { href: '/payroll/loans', label: 'Staff Loans', roles: PAYROLL_ROLES },
      { href: '/payroll/security-deposits', label: 'Security Deposits', roles: PAYROLL_ROLES },
      { href: '/payroll/gratuity', label: 'Gratuity & Provident Fund', roles: ['super_admin', 'owner', 'hr_manager', 'accountant'] },
      {
        href: '/payroll/reports',
        label: 'Payroll Reports',
        tabs: [
          { href: '/payroll/reports', label: 'Payroll Reports', roles: PAYROLL_ROLES },
          { href: '/payroll/statutory', label: 'Statutory Report', roles: PAYROLL_ROLES },
        ],
      },
    ],
  },
  {
    id: 'staff',
    group: 'People',
    label: 'Staff',
    icon: UserCog,
    items: [
      { href: '/my-work', label: 'My Work' },
      { href: '/staff/hr-dashboard', label: 'HR Dashboard', roles: ['super_admin', 'owner', 'principal', 'vice_principal', 'hr_manager'] },
      { href: '/staff/departments', label: 'Departments', roles: HR_ROLES },
      {
        href: '/staff',
        label: 'All Staff',
        tabs: [
          { href: '/staff', label: 'All Staff' },
          { href: '/staff/import', label: 'Import Staff', roles: SCHOOL_ADMIN_HR },
          { href: '/staff/logins', label: 'User accounts', roles: SCHOOL_ADMIN },
          { href: '/staff/invitations', label: 'Invitations', roles: HR_ROLES },
        ],
      },
      {
        href: '/staff/qualifications',
        label: 'Staff Records',
        tabs: [
          { href: '/staff/qualifications', label: 'Qualifications', roles: HR_ROLES },
          { href: '/staff/compliance', label: 'Compliance', roles: HR_ROLES },
          { href: '/staff/certificates', label: 'Certificates', roles: HR_ROLES },
        ],
      },
      { href: '/staff/recruitment', label: 'Recruitment', roles: HR_ROLES },
      { href: '/staff/org-chart', label: 'Org Chart' },
      { href: '/leave', label: 'Leave' },
      { href: '/staff/biometric', label: 'Biometric Attendance', roles: HR_ROLES },
      { href: '/staff/workload', label: 'Teacher Workload', roles: [...ACADEMIC_LEADS, 'exam_controller'] },
      {
        href: '/staff/appraisals',
        label: 'Development',
        tabs: [
          { href: '/staff/appraisals', label: 'Appraisals', roles: HR_ROLES },
          { href: '/staff/training', label: 'Training & CPD', roles: SCHOOL_ADMIN_HR },
        ],
      },
      { href: '/staff/remarks', label: 'Notes for Parents', roles: [...LEADERSHIP, 'head_of_department', 'class_teacher', 'subject_teacher'] },
      { href: '/staff/grievances', label: 'Grievances' },
      { href: '/staff/discipline', label: 'Disciplinary', roles: HR_ROLES },
      { href: '/staff/tickets', label: 'Complaints' },
      { href: '/staff/exits', label: 'Exits', roles: HR_ROLES },
      { href: '/staff/reports', label: 'Staff Reports', roles: HR_ROLES },
    ],
  },
  {
    id: 'communication',
    group: 'People',
    label: 'Communication',
    icon: MessageSquare,
    items: [
      {
        href: '/communication/sms-gateway',
        label: 'Messaging Settings',
        tabs: [
          { href: '/communication/sms-gateway', label: 'SMS Gateway', roles: OWNERS },
          { href: '/communication/wallet', label: 'Credit & Wallet', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
          { href: '/communication/fallback-chains', label: 'Backup channels', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
          { href: '/communication/whatsapp', label: 'WhatsApp Compliance', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
          { href: '/communication/opt-outs', label: 'Opt-Outs', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
        ],
      },
      { href: '/communication/templates', label: 'Template Library', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
      { href: '/communication/segments', label: 'Audience Segments', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
      { href: '/communication/triggers', label: 'Trigger Rules', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
      { href: '/communication/circulars', label: 'Circulars', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
      { href: '/communication/calendar', label: 'Events Calendar', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
      { href: '/communication/scheduled', label: 'Scheduled Sends', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
      { href: '/communication/discussions', label: 'Staff Discussions' },
      {
        href: '/communication/outbox',
        label: 'Message Log',
        tabs: [
          { href: '/communication/outbox', label: 'Outbox', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
          { href: '/communication/receipts', label: 'Delivery Receipts', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
          { href: '/communication/emails', label: 'Email Log', roles: [...LEADERSHIP, 'admissions_officer', 'receptionist'] },
        ],
      },
    ],
  },
  {
    id: 'transport',
    group: 'Campus',
    label: 'Transport',
    icon: Bus,
    items: [
      { href: '/transport/dashboard', label: 'Transport Dashboard', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
      { href: '/transport/routes', label: 'Routes & Fares', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
      { href: '/transport/fleet', label: 'Fleet & Documents', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
      { href: '/transport/crew', label: 'Drivers & Crew', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
      { href: '/transport/assignments', label: 'Assignments', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
      { href: '/transport/allocations', label: 'Student Allocation', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
      { href: '/transport/requests', label: 'Parent Requests', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager'] },
      { href: '/transport/boarding', label: 'Boarding', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
      { href: '/transport/live', label: 'Live Tracking', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
      { href: '/transport/report', label: 'Transport Reports', feature: 'module.transport', roles: [...LEADERSHIP, 'transport_manager', 'accountant'] },
    ],
  },
  {
    id: 'hostel',
    group: 'Campus',
    label: 'Hostel',
    icon: BedDouble,
    items: [
      { href: '/hostel', label: 'Blocks & Beds', roles: HOSTEL_MENU_ROLES },
      { href: '/hostel/allocations', label: 'Bed Allocation', roles: HOSTEL_MENU_ROLES },
      // Tariffs and deposits are the accountant's (app.fn_hostel_fee_staff), not the warden's.
      { href: '/hostel/fees', label: 'Hostel & Mess Fees', roles: [...LEADERSHIP, 'accountant'] },
      { href: '/hostel/mess', label: 'Mess Menu & Mess-off', roles: HOSTEL_MENU_ROLES },
      { href: '/hostel/roll-call', label: 'Roll Call', roles: HOSTEL_MENU_ROLES },
      { href: '/hostel/gate-passes', label: 'Gate Passes', roles: HOSTEL_MENU_ROLES },
      // The receptionist logs visitors at the gate (app.fn_visitor_staff).
      { href: '/hostel/visitors', label: 'Visitors', roles: [...HOSTEL_MENU_ROLES, 'receptionist'] },
      { href: '/hostel/reports', label: 'Hostel Reports', roles: HOSTEL_MENU_ROLES },
    ],
  },
  {
    id: 'library',
    group: 'Campus',
    label: 'Library',
    icon: Library,
    items: [
      { href: '/library/dashboard', label: 'Library Dashboard', roles: LIBRARY_STAFF },
      { href: '/library/policies', label: 'Borrowing Policy', roles: LIBRARY_STAFF },
      { href: '/library/titles', label: 'Catalogue', roles: LIBRARY_STAFF },
      { href: '/library/copies', label: 'Copies', roles: LIBRARY_STAFF },
      { href: '/library/circulation', label: 'Circulation Desk', roles: LIBRARY_STAFF },
      { href: '/library/reservations', label: 'Reservations', roles: LIBRARY_STAFF },
      // The accountant takes the money for a fine (settle_library_fines).
      { href: '/library/fines', label: 'Fines', roles: [...LIBRARY_STAFF, 'accountant'] },
      // A shelf check only reads the copies of a campus, which a vice principal may do too.
      { href: '/library/stock-audit', label: 'Stock Audit', roles: [...LIBRARY_STAFF, 'vice_principal'] },
      { href: '/library/write-offs', label: 'Write-offs', roles: LIBRARY_STAFF },
      { href: '/library/reports', label: 'Library Reports', roles: LIBRARY_STAFF },
    ],
  },
  {
    id: 'inventory',
    group: 'Campus',
    label: 'Stores & Assets',
    icon: Boxes,
    items: [
      { href: '/inventory/dashboard', label: 'Shop Dashboard', roles: [...LEADERSHIP, 'accountant'] },
      { href: '/inventory', label: 'Stores and Stock', roles: STORES_READERS },
      { href: '/purchasing', label: 'Requisitions', roles: STORES_READERS },
      // Goods are received against a purchase order by whoever keeps the stock.
      { href: '/purchasing/orders', label: 'Purchase Orders', roles: STORES_READERS },
      { href: '/inventory/sales', label: 'Counter Sales', roles: COUNTER_STAFF },
      { href: '/inventory/movements', label: 'Stock Movements', roles: STORES_READERS },
      { href: '/assets', label: 'Asset Register', roles: [...LEADERSHIP, 'accountant'] },
      { href: '/assets/custody', label: 'Asset Custody', roles: [...LEADERSHIP, 'accountant'] },
      { href: '/assets/maintenance', label: 'Maintenance', roles: [...LEADERSHIP, 'accountant'] },
      {
        href: '/inventory/sales-report',
        label: 'Shop Reports',
        tabs: [
          { href: '/inventory/sales-report', label: 'Sales Report', roles: [...LEADERSHIP, 'accountant'] },
          { href: '/inventory/profit', label: 'Shop Profit', roles: [...LEADERSHIP, 'accountant'] },
          { href: '/inventory/dues', label: 'Shop Dues', roles: [...LEADERSHIP, 'accountant'] },
        ],
      },
      { href: '/assets/reports', label: 'Asset & Stock Reports', roles: [...LEADERSHIP, 'accountant'] },
      { href: '/purchasing/suppliers', label: 'Supplier Report', roles: [...LEADERSHIP, 'accountant'] },
    ],
  },
  {
    id: 'reports',
    group: 'Administration',
    label: 'Reports',
    icon: FileBarChart,
    items: [
      { href: '/reports/builder', label: 'Report Builder', roles: [...LEADERSHIP, 'accountant'] },
      {
        href: '/reports/exports',
        label: 'Excel Exports',
        tabs: [
          { href: '/reports/exports', label: 'Excel Exports', roles: [...LEADERSHIP, 'accountant'] },
          { href: '/reports/audit', label: 'Export Audit', roles: [...LEADERSHIP, 'accountant'] },
        ],
      },
      { href: '/reports/digests', label: 'Scheduled Digests', roles: [...LEADERSHIP, 'accountant'] },
      { href: '/reports/year-on-year', label: 'Year on Year', roles: [...LEADERSHIP, 'accountant'] },
    ],
  },
  {
    id: 'compliance',
    group: 'Administration',
    label: 'Compliance',
    icon: ShieldCheck,
    items: [
      { href: '/audit-export', label: 'Audit Trail Export', roles: SCHOOL_ADMIN },
      { href: '/compliance/census', label: 'Census & EMIS Returns', roles: SCHOOL_ADMIN },
      { href: '/impersonation', label: 'Support Access', roles: SCHOOL_ADMIN },
    ],
  },
  {
    id: 'settings',
    group: 'Administration',
    label: 'Settings',
    icon: Building2,
    items: [
      { href: '/roles', label: 'Roles', roles: SCHOOL_ADMIN },
      { href: '/feature-flags', label: 'Modules', roles: SCHOOL_ADMIN },
      { href: '/settings/finance-rules', label: 'Finance Rules', roles: ['super_admin', 'owner'] },
      { href: '/settings/student-lists', label: 'Student Lists', roles: [...SCHOOL_ADMIN, 'admissions_officer'] },
      { href: '/settings/retention', label: 'Data Retention', roles: SCHOOL_ADMIN },
      { href: '/settings/data-export', label: 'Export School Data', roles: SCHOOL_ADMIN },
    ],
  },
];

/** A page inside an area a module switch closes (lib/module-switches.ts) is hidden by that switch, without saying so page by page. */
const switched = <T extends { href: string; feature?: string }>(page: T): T => {
  const feature = page.feature ?? switchFor(page.href);
  return feature ? { ...page, feature } : page;
};

export const NAV_SECTIONS: NavSection[] = SECTIONS.map((section) => ({
  ...section,
  items: section.items.map((item) => switched(item.tabs ? { ...item, tabs: item.tabs.map(switched) } : item)),
}));

/**
 * Longest-prefix match over each item's own href and its tabs, so `/students/import` selects the
 * item holding Bulk Import rather than All Students. Exact match always wins.
 */
export function findActiveItem(pathname: string, sections: NavSection[] = NAV_SECTIONS) {
  const candidates = sections.flatMap((section) =>
    section.items.flatMap((item) => [item.href, ...(item.tabs?.map((t) => t.href) ?? [])].map((href) => ({ href, item: { ...item, section } }))),
  );
  const exact = candidates.find((c) => c.href === pathname);
  if (exact) return exact.item;

  const prefixed = candidates.filter(
    (c) => pathname.startsWith(`${c.href}/`) || c.item.match?.some((m) => pathname.startsWith(m)),
  );
  if (prefixed.length === 0) return undefined;

  return prefixed.reduce((best, cur) => (cur.href.length > best.href.length ? cur : best)).item;
}

/** The tab of `item` that `pathname` is on: exact, else the longest tab href it sits under. */
export function activeTabHref(item: NavItem, pathname: string): string | undefined {
  const hits = (item.tabs ?? []).filter((t) => t.href === pathname || pathname.startsWith(`${t.href}/`));
  return hits.reduce<NavTab | undefined>((best, t) => (!best || t.href.length > best.href.length ? t : best), undefined)?.href;
}

/** Keeps the tabs `keep` allows; an item whose tabs are all gone is dropped, and it opens on its first remaining tab. */
export function filterNavTabs(sections: NavSection[], keep: (tab: NavTab) => boolean): NavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.flatMap((item) => {
        if (!item.tabs) return [item];
        const tabs = item.tabs.filter(keep);
        return tabs.length ? [{ ...item, href: tabs[0]!.href, tabs }] : [];
      }),
    }))
    .filter((section) => section.items.length > 0);
}

export function isSectionActive(section: NavSection, pathname: string) {
  return findActiveItem(pathname)?.section.id === section.id;
}

export type Crumb = { label: string; href?: string };

// Pages below a sidebar page whose address reads badly as a crumb, by full path or by last segment.
const SUB_PAGE_BY_PATH: Record<string, string> = {
  '/staff/reports/strength': 'Staff strength',
  '/staff/reports/staff-list': 'Staff list',
  '/staff/reports/attendance': 'Attendance by month',
  '/staff/reports/leave': 'Leave taken',
  '/students/reports/strength': 'Student strength',
};
const SUB_PAGE_BY_SEGMENT: Record<string, string> = { settlement: 'Final settlement' };
const ID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-|^\d+$/i;

function subPageLabel(pathname: string): string {
  if (SUB_PAGE_BY_PATH[pathname]) return SUB_PAGE_BY_PATH[pathname];
  const segment = pathname.split('/').filter(Boolean).pop() ?? '';
  if (ID_SEGMENT.test(segment)) return 'Details';
  const words = (SUB_PAGE_BY_SEGMENT[segment] ?? segment.replace(/-/g, ' ')).trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function breadcrumbsFor(pathname: string): Crumb[] {
  const active = findActiveItem(pathname);
  if (!active) return [];
  const crumbs: Crumb[] = [{ label: active.section.label }];
  // A single-item section would otherwise read "Overview / Dashboard".
  if (active.section.items.length > 1 || active.section.items[0]?.label !== active.section.label) {
    crumbs.push({ label: active.label, href: activeTabHref(active, pathname) ?? active.href });
  }
  // A page below the sidebar page (a report, a record's detail) gets its own last crumb, so the one
  // above it becomes a link back.
  const onSidebarPage = active.href === pathname || active.tabs?.some((t) => t.href === pathname);
  if (!onSidebarPage) crumbs.push({ label: subPageLabel(pathname) });
  return crumbs;
}

/**
 * Drops the items the role may not see, and any section left with nothing in it. Presentation
 * only: see NavItem.roles.
 *
 * `actsAs` adds the pages of a role the person fills without holding it: a teacher named as the
 * warden of a hostel block is shown the hostel warden's pages (see actsAsFor).
 */
export function navSectionsForRole(sections: NavSection[], role: string | undefined, actsAs: readonly string[] = []): NavSection[] {
  const allowed = (roles?: readonly string[]) => !roles || (role !== undefined && roles.includes(role)) || actsAs.some((r) => roles.includes(r));
  return filterNavTabs(sections, (tab) => allowed(tab.roles))
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => allowed(item.roles)),
    }))
    .filter((section) => section.items.length > 0);
}

/**
 * True when `pathname` is exactly a sidebar page (or tab) that `role` is not shown. Presentation only:
 * used to keep dashboard shortcuts to the role's own pages. Some roles open pages their sidebar omits
 * (a teacher reading borrowing policies), so it must never be used to block a page.
 */
export function isPageHiddenFromRole(pathname: string, role: string | undefined): boolean {
  const allowed = (roles?: readonly string[]) => !roles || (role !== undefined && roles.includes(role));
  for (const section of NAV_SECTIONS) {
    for (const item of section.items) {
      if (item.href === pathname && !item.tabs) return !allowed(item.roles);
      const tab = item.tabs?.find((t) => t.href === pathname);
      if (tab) return !allowed(item.roles) || !allowed(tab.roles);
    }
  }
  return false;
}

export type NavState = { setupFinished: boolean; hasStaffRecord: boolean; actsAs?: readonly string[] };

/** The roles a person fills without holding them, from what the layout read about them. */
export function actsAsFor(person: { namedHostelWarden: boolean }): string[] {
  return person.namedHostelWarden ? ['hostel_warden'] : [];
}

/**
 * Setup leads the menu until the school first finishes it, then moves to the bottom for good. My Work is
 * a staff member's own page, so it is left out for a login with no staff record (an owner, usually).
 */
export function arrangeNav(sections: NavSection[], state: NavState | undefined): NavSection[] {
  if (!state) return sections;
  const setup = sections.find((s) => s.id === 'setup');
  const rest = sections
    .filter((s) => s.id !== 'setup')
    .map((s) => (state.hasStaffRecord ? s : { ...s, items: s.items.filter((i) => i.href !== '/my-work') }))
    .filter((s) => s.items.length > 0);
  if (!setup) return rest;
  return state.setupFinished ? [...rest, setup] : [setup, ...rest];
}
