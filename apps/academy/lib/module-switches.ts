/**
 * The parts of the app that belong to a module a school's plan can switch off.
 *
 * Each area listed here is closed at its top by <FeatureGate> in its layout.tsx: with the module
 * off, every page under it shows the "switched off" screen instead of rendering. For Transport,
 * Expenses and Homework the database also refuses the writes and hides the rows whatever the screen
 * does (20270112010000); the other modules are closed by their screens and the menu only. lib/module-switches.test.ts fails if an area loses its gate, or if the
 * staff menu or the parent portal hides a page by a switch that no gate enforces.
 */
export type SwitchedArea = { feature: string; name: string };

export const SWITCHED_AREAS: Record<string, SwitchedArea> = {
  '/transport': { feature: 'module.transport', name: 'Transport' },
  '/expenses': { feature: 'module.expenses', name: 'Expenses' },
  '/homework': { feature: 'module.homework', name: 'Homework' },
  '/portal/transport': { feature: 'module.transport', name: 'Transport' },
  '/portal/homework': { feature: 'module.homework', name: 'Homework' },
  '/student/homework': { feature: 'module.homework', name: 'Homework' },
  '/portal/fees': { feature: 'module.fees', name: 'Fees' },
  '/portal/results': { feature: 'module.exams', name: 'Exams and results' },
  '/portal/datesheet': { feature: 'module.exams', name: 'Exams and results' },
  '/portal/hostel': { feature: 'module.hostel', name: 'Hostel' },
  '/portal/circulars': { feature: 'module.messages', name: 'Messages' },
  '/portal/calendar': { feature: 'module.messages', name: 'Messages' },
  '/portal/certificates': { feature: 'module.certificates', name: 'Certificates' },
  '/student/results': { feature: 'module.exams', name: 'Exams and results' },
  '/student/quizzes': { feature: 'module.quizzes', name: 'Online quizzes' },
  '/student/live-classes': { feature: 'module.live_classes', name: 'Live classes' },
  '/admissions': { feature: 'module.admissions', name: 'Admissions' },
  '/front-desk': { feature: 'module.admissions', name: 'The front desk' },
  '/certificates': { feature: 'module.certificates', name: 'Certificates' },
  '/exams': { feature: 'module.exams', name: 'Exams and results' },
  '/transcripts': { feature: 'module.exams', name: 'Transcripts' },
  '/fees': { feature: 'module.fees', name: 'Fees' },
  '/accounts': { feature: 'module.accounts', name: 'Accounts' },
  '/payroll': { feature: 'module.payroll', name: 'Payroll' },
  '/communication': { feature: 'module.messages', name: 'Messages' },
  '/hostel': { feature: 'module.hostel', name: 'Hostel' },
  '/library': { feature: 'module.library', name: 'Library' },
  '/inventory': { feature: 'module.stores', name: 'Stores and assets' },
  '/hifz': { feature: 'module.hifz', name: 'Hifz and Quran' },
  '/quizzes': { feature: 'module.quizzes', name: 'Online quizzes' },
  '/live-classes': { feature: 'module.live_classes', name: 'Live classes' },
  '/lesson-plans': { feature: 'module.lesson_plans', name: 'Lesson plans' },
};

/** The switch that governs `href`, if it lies inside a switched area. */
export function switchFor(href: string): string | undefined {
  const area = Object.keys(SWITCHED_AREAS).find((root) => href === root || href.startsWith(`${root}/`));
  return area ? SWITCHED_AREAS[area]!.feature : undefined;
}
