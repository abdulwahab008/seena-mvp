import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Fees module is switched off: see lib/module-switches.ts.
export default function PortalFeesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/fees" portal="parent">{children}</FeatureGate>;
}
