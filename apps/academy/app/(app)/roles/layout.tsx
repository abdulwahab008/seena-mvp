import { ModuleGate } from '@/components/module-gate';

// Closed to roles outside this area's list: see lib/auth/module-access.ts.
export default function RolesLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="/roles">{children}</ModuleGate>;
}
