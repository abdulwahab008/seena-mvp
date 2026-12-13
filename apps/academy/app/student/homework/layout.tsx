import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Homework module is switched off: see lib/module-switches.ts.
export default function StudentHomeworkLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/student/homework" portal="student">{children}</FeatureGate>;
}
