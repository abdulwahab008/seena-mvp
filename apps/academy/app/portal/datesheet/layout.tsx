import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Exams and results module is switched off: see lib/module-switches.ts.
export default function PortalDatesheetLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/datesheet" portal="parent">{children}</FeatureGate>;
}
