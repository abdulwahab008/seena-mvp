import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Hifz and Quran module is switched off: see lib/module-switches.ts.
export default function HifzLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/hifz">{children}</FeatureGate>;
}
