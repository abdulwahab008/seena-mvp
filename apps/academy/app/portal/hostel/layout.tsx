import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Hostel module is switched off: see lib/module-switches.ts.
export default function PortalHostelLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/hostel" portal="parent">{children}</FeatureGate>;
}
