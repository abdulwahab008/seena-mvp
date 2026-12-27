import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Certificates module is switched off: see lib/module-switches.ts.
export default function CertificatesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/certificates">{children}</FeatureGate>;
}
