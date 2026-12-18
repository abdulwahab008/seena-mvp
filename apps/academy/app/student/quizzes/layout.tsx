import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Online quizzes module is switched off: see lib/module-switches.ts.
export default function StudentQuizzesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/student/quizzes" portal="student">{children}</FeatureGate>;
}
