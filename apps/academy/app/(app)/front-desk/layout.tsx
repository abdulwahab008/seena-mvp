import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's The front desk module is switched off: see lib/module-switches.ts.
export default function FrontDeskLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/front-desk">{children}</FeatureGate>;
}
