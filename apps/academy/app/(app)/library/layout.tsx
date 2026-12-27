import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Library module is switched off: see lib/module-switches.ts.
export default function LibraryLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/library">{children}</FeatureGate>;
}
