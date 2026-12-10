import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Transport module is switched off: see lib/module-switches.ts.
export default function TransportLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/transport">{children}</FeatureGate>;
}
