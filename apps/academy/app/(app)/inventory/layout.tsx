import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Stores and assets module is switched off: see lib/module-switches.ts.
export default function InventoryLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/inventory">{children}</FeatureGate>;
}
