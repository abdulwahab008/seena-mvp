import { ModuleGate } from '@/components/module-gate';

// Closed to roles outside this area's list: see lib/auth/module-access.ts.
export default function AuditExportLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="/audit-export">{children}</ModuleGate>;
}
