import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Online quizzes module is switched off: see lib/module-switches.ts.
export default function QuizzesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/quizzes">{children}</FeatureGate>;
}
