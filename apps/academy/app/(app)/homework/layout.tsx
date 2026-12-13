import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Homework module is switched off: see lib/module-switches.ts.
export default function HomeworkLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/homework">{children}</FeatureGate>;
}
