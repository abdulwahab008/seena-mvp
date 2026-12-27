import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Messages module is switched off: see lib/module-switches.ts.
export default function PortalCircularsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/circulars" portal="parent">{children}</FeatureGate>;
}
