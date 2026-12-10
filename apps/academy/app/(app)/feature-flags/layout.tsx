import { ModuleGate } from '@/components/module-gate';

// Closed to roles outside this area's list: see lib/auth/module-access.ts.
export default function FeatureFlagsLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="/feature-flags">{children}</ModuleGate>;
}
