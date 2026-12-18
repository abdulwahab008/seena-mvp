import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Certificates module is switched off: see lib/module-switches.ts.
export default function PortalCertificatesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/certificates" portal="parent">{children}</FeatureGate>;
}
