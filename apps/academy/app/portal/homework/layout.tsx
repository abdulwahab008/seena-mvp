import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Homework module is switched off: see lib/module-switches.ts.
export default function PortalHomeworkLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/homework" portal="parent">{children}</FeatureGate>;
}
