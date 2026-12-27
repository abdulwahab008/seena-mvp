import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Exams and results module is switched off: see lib/module-switches.ts.
export default function PortalResultsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/results" portal="parent">{children}</FeatureGate>;
}
