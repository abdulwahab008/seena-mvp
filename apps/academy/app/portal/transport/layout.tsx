import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Transport module is switched off: see lib/module-switches.ts.
export default function PortalTransportLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/transport" portal="parent">{children}</FeatureGate>;
}
