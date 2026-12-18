import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Live classes module is switched off: see lib/module-switches.ts.
export default function LiveClassesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/live-classes">{children}</FeatureGate>;
}
