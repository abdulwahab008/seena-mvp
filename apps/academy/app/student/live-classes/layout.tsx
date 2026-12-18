import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Live classes module is switched off: see lib/module-switches.ts.
export default function StudentLiveClassesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/student/live-classes" portal="student">{children}</FeatureGate>;
}
