import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Lesson plans module is switched off: see lib/module-switches.ts.
export default function LessonPlansLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/lesson-plans">{children}</FeatureGate>;
}
