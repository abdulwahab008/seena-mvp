import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Admissions module is switched off: see lib/module-switches.ts.
export default function AdmissionsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/admissions">{children}</FeatureGate>;
}
