import { ModuleGate } from '@/components/module-gate';

// Closed to roles outside this area's list: see lib/auth/module-access.ts.
export default function PayrollLayout({ children }: { children: React.ReactNode }) {
  return <ModuleGate module="/payroll">{children}</ModuleGate>;
}
