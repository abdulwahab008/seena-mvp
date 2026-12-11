import { ModuleGate } from '@/components/module-gate';

// Closed to roles outside this area's list: see lib/auth/module-access.ts.
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="/settings">{children}</ModuleGate>;
}
